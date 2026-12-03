#include "mod/Plugin.h"

#include "io/LamiumPlacements.h"
#include "core/StructureExport.h"

#include "mc/deps/game_refs/WeakRef.h"
#include "mc/world/level/BlockSource.h"
#include "mc/world/level/dimension/Dimension.h"

#include "ll/api/event/Event.h"
#include "ll/api/event/EventBus.h"
#include "ll/api/event/world/ClientLevelTickEvent.h"
#include "ll/api/event/world/ServerLevelTickEvent.h"
#include "ll/api/input/KeyRegistry.h"
#include "ll/api/memory/Hook.h"
#include "ll/api/memory/Symbol.h"
#include "ll/api/mod/RegisterHelper.h"
#include "ll/api/service/Bedrock.h"
#include "ll/api/service/ServerInfo.h"

#include "ll/api/service/TargetedBedrock.h"
#include "mc/client/game/ClientInstance.h"
#include "mc/client/input/MinecraftInputHandler.h"
#include "mc/client/multiplayer/ClientLevel.h"
#include "mc/deps/input/InputHandler.h"
#include "mc/server/ServerLevel.h"
#include "mc/world/level/Level.h"
#include "mc/world/scores/Objective.h"
#include "mc/world/scores/PlayerScoreSetFunction.h"
#include "mc/world/scores/Scoreboard.h"
#include "mc/world/scores/ScoreboardOperationResult.h"

#include <windows.h>

#ifndef MOUSE_MOUSEWHEEL
#define MOUSE_MOUSEWHEEL 0x0100
#endif

#include <fstream>
#include <regex>
#include <sstream>
#include <chrono>

#include <array>
#include <functional>
#include <string>

using namespace ll::literals;

namespace blueprintplus {
namespace {

using ClientTickFn = void (*)(ClientLevel*);
using ServerTickFn = void (*)(ServerLevel*);

ClientTickFn g_originalClientTick = nullptr;
ServerTickFn g_originalServerTick = nullptr;

void clientTickDetour(ClientLevel* level) {
    if (g_originalClientTick) g_originalClientTick(level);
    Plugin::getInstance().onClientTick();
}

void serverTickDetour(ServerLevel* level) {
    if (g_originalServerTick) g_originalServerTick(level);
    Plugin::getInstance().onServerTick();
}

std::string fileBase(std::string const& file) {
    auto pos = file.find_last_of('.');
    return pos == std::string::npos ? file : file.substr(0, pos);
}

// UTF-8 -> UTF-16 码元，保证和行为包里的 JS 哈希一致
std::wstring utf8ToWide(std::string const& text) {
    std::wstring out;
    size_t       i = 0;
    while (i < text.size()) {
        unsigned char c = static_cast<unsigned char>(text[i]);
        unsigned int  cp = 0;
        size_t        extra = 0;
        if (c < 0x80) { cp = c; extra = 0; }
        else if ((c & 0xE0) == 0xC0) { cp = c & 0x1F; extra = 1; }
        else if ((c & 0xF0) == 0xE0) { cp = c & 0x0F; extra = 2; }
        else if ((c & 0xF8) == 0xF0) { cp = c & 0x07; extra = 3; }
        else { ++i; continue; }
        if (i + extra >= text.size()) break;
        for (size_t k = 1; k <= extra; ++k) {
            cp = (cp << 6) | (static_cast<unsigned char>(text[i + k]) & 0x3F);
        }
        i += extra + 1;
        if (cp <= 0xFFFF) {
            out.push_back(static_cast<wchar_t>(cp));
        } else {
            cp -= 0x10000;
            out.push_back(static_cast<wchar_t>(0xD800 + (cp >> 10)));
            out.push_back(static_cast<wchar_t>(0xDC00 + (cp & 0x3FF)));
        }
    }
    return out;
}

int fnv1a(std::string const& text) {
    std::wstring const wide = utf8ToWide(text);
    uint32_t           hash = 2166136261u;
    for (wchar_t c : wide) {
        hash ^= static_cast<uint32_t>(c) & 0xFFFF;
        hash *= 16777619u;
    }
    return static_cast<int>(hash);
}
// 计分板上的 5 个目标，由行为包创建（Script API 的 addObjective），插件只负责写入。
struct ScoreField {
    char const* objective;
    int         value;
    bool        placement;
};

} // namespace

Plugin& Plugin::getInstance() {
    static Plugin instance;
    return instance;
}

bool Plugin::load() {
    auto& logger = getSelf().getLogger();
    logger.info(
        "Blueprint+ native v{}",
        getSelf().getManifest().version ? getSelf().getManifest().version->to_string() : "0.0.0"
    );
    // 按键必须在输入映射建立之前注册（load 早于 enable），否则不会出现在按键设置里。
    registerKeys();
    startWheelListener();
    loadExportConfig();
    return true;
}

bool Plugin::enable() {
    auto& bus    = ll::event::EventBus::getInstance();
    auto& logger = getSelf().getLogger();

    // 1) 客户端 tick：读 Lamium 的放置文件（没在世界里时也会空转，代价极低）
    mClientHookTarget = "?$_subTick@ClientLevel@@QEAAXXZ"_sym.resolve();
    if (mClientHookTarget) {
        int result = ll::memory::hook(
            mClientHookTarget,
            ll::memory::toFuncPtr(&clientTickDetour),
            reinterpret_cast<ll::memory::FuncPtr*>(&g_originalClientTick),
            ll::memory::HookPriority::Normal
        );
        mClientHooked = (result == 0) && g_originalClientTick != nullptr;
        logger.info("hook ClientLevel::$_subTick: result={} hooked={}", result, mClientHooked);
    } else {
        logger.error("cannot resolve ClientLevel::$_subTick");
    }

    // 2) 服务端 tick：本地世界的集成服务器线程，用来写计分板（线程安全）
    mServerHookTarget = "?$_subTick@ServerLevel@@QEAAXXZ"_sym.resolve();
    if (mServerHookTarget) {
        int result = ll::memory::hook(
            mServerHookTarget,
            ll::memory::toFuncPtr(&serverTickDetour),
            reinterpret_cast<ll::memory::FuncPtr*>(&g_originalServerTick),
            ll::memory::HookPriority::Normal
        );
        mServerHooked = (result == 0) && g_originalServerTick != nullptr;
        logger.info("hook ServerLevel::$_subTick: result={} hooked={}", result, mServerHooked);
    } else {
        logger.warn("cannot resolve ServerLevel::$_subTick (remote server?)");
    }

    // 3) 事件通道（当前构建为空，仅作备用）
    mServerTickListener =
        bus.emplaceListener<ll::event::world::ServerLevelTickEvent>([this](auto&) {});
    mClientTickListener =
        bus.emplaceListener<ll::event::world::ClientLevelTickEvent>([this](auto&) {});


    if (!mClientHooked) {
        logger.error("client tick hook failed; blueprint sync disabled");
        return false;
    }
    return true;
}

bool Plugin::disable() {
    // 停掉滚轮监听线程
    mWheelStop.store(true, std::memory_order_relaxed);
    if (mWheelHwnd) {
        PostMessageW(reinterpret_cast<HWND>(mWheelHwnd), WM_QUIT, 0, 0);
    }
    if (mWheelThread.joinable()) mWheelThread.join();

    auto& bus = ll::event::EventBus::getInstance();
    if (mServerTickListener) bus.removeListener(mServerTickListener);
    if (mClientTickListener) bus.removeListener(mClientTickListener);
    mServerTickListener.reset();
    mClientTickListener.reset();

    if (mClientHooked && mClientHookTarget) {
        ll::memory::unhook(mClientHookTarget, ll::memory::toFuncPtr(&clientTickDetour));
        mClientHooked = false;
    }
    if (mServerHooked && mServerHookTarget) {
        ll::memory::unhook(mServerHookTarget, ll::memory::toFuncPtr(&serverTickDetour));
        mServerHooked = false;
    }
    getSelf().getLogger().info("disabled");
    return true;
}

bool Plugin::unload() {
    getSelf().getLogger().info("unloading");
    return true;
}

void Plugin::installInputActionHooks() {
    if (mActionHooksInstalled) return;

    auto client = ll::service::getClientInstance();
    if (!client) return;
    auto minecraftInput = client->getMinecraftInput();
    if (!minecraftInput) return;
    auto* handler = minecraftInput->mInputHandler.get();
    if (!handler) return;

    auto address =
        "?registerButtonDownHandler@InputHandler@@QEAAXV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@V?$function@$$A6AXW4FocusImpact@@AEAVIClientInstance@@@Z@3@_N@Z"_sym
            .resolve();
    if (!address) {
        getSelf().getLogger().error("cannot resolve InputHandler::registerButtonDownHandler");
        return;
    }

    using RegisterFn = void (*)(
        InputHandler*,
        std::string,
        std::function<void(FocusImpact, IClientInstance&)>,
        bool
    );
    auto registerFn = reinterpret_cast<RegisterFn>(address);

    registerFn(
        handler,
        std::string("button.build_or_interact"),
        [this](FocusImpact, IClientInstance&) {
            mUseHeld.store(true, std::memory_order_relaxed);
            mRepeatTicks = 0;
            mHoldTicks   = 0;
            mPlaceSeq.fetch_add(1, std::memory_order_relaxed);
            mPlaceDirty.store(true, std::memory_order_relaxed);
        },
        false
    );

    auto upAddress =
        "?registerButtonUpHandler@InputHandler@@QEAAXV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@V?$function@$$A6AXW4FocusImpact@@AEAVIClientInstance@@@Z@3@_N@Z"_sym
            .resolve();
    if (upAddress) {
        auto registerUpFn = reinterpret_cast<RegisterFn>(upAddress);
        registerUpFn(
            handler,
            std::string("button.build_or_interact"),
            [this](FocusImpact, IClientInstance&) { mUseHeld.store(false, std::memory_order_relaxed); },
            false
        );
    } else {
        getSelf().getLogger().warn("cannot resolve InputHandler::registerButtonUpHandler");
    }
    mActionHooksInstalled = true;
    getSelf().getLogger().info("input action handlers registered (use/place/attack)");
}

void Plugin::startWheelListener() {
    if (mWheelThread.joinable()) return;
    mWheelStop.store(false, std::memory_order_relaxed);

    mWheelThread = std::thread([this] {
        WNDCLASSEXW wc{};
        wc.cbSize        = sizeof(wc);
        wc.lpfnWndProc   = DefWindowProcW;
        wc.hInstance     = GetModuleHandleW(nullptr);
        wc.lpszClassName = L"BlueprintPlusWheelWindow";
        RegisterClassExW(&wc);

        HWND hwnd = CreateWindowExW(
            0,
            L"BlueprintPlusWheelWindow",
            L"bpp-wheel",
            0,
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            nullptr,
            wc.hInstance,
            nullptr
        );
        if (!hwnd) {
            getSelf().getLogger().warn("wheel listener: CreateWindowEx failed");
            return;
        }
        mWheelHwnd = hwnd;

        RAWINPUTDEVICE rid{};
        rid.usUsagePage = 0x01; // generic desktop
        rid.usUsage     = 0x02; // mouse
        rid.dwFlags     = RIDEV_INPUTSINK;
        rid.hwndTarget  = hwnd;
        if (!RegisterRawInputDevices(&rid, 1, sizeof(rid))) {
            getSelf().getLogger().warn("wheel listener: RegisterRawInputDevices failed");
            DestroyWindow(hwnd);
            mWheelHwnd = nullptr;
            return;
        }

        getSelf().getLogger().info("wheel listener started (ctrl/shift + wheel nudges the active corner)");

        MSG msg;
        while (!mWheelStop.load(std::memory_order_relaxed) && GetMessageW(&msg, nullptr, 0, 0) > 0) {
            if (msg.message == WM_INPUT) {
                RAWINPUT raw{};
                UINT     size = sizeof(raw);
                if (GetRawInputData(
                        reinterpret_cast<HRAWINPUT>(msg.lParam),
                        RID_INPUT,
                        &raw,
                        &size,
                        sizeof(RAWINPUTHEADER)
                    )
                    != static_cast<UINT>(-1)) {
                    if (raw.header.dwType == RIM_TYPEMOUSE
                        && (raw.data.mouse.usFlags & MOUSE_MOUSEWHEEL) != 0) {
                        short delta = static_cast<short>(raw.data.mouse.usButtonData);
                        if (delta != 0) {
                            bool modifier = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0 || (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0;
                            DWORD pid = 0;
                            HWND  fg  = GetForegroundWindow();
                            if (fg) GetWindowThreadProcessId(fg, &pid);
                            if (modifier && pid == GetCurrentProcessId()) {
                                mNudgeDir.store(delta > 0 ? 1 : -1, std::memory_order_relaxed);
                                mNudgeSeq.fetch_add(1, std::memory_order_relaxed);
                                mNudgeDirty.store(true, std::memory_order_relaxed);
                            }
                        }
                    }
                }
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        DestroyWindow(hwnd);
        mWheelHwnd = nullptr;
    });
}

void Plugin::onClientTick() {
    if (!mClientHooked) return;
    if (mClientTicks == 0) getSelf().getLogger().info("first client tick via hook");
    installInputActionHooks();
    if (mUseHeld.load(std::memory_order_relaxed) && mSettings[3].load(std::memory_order_relaxed)) {
        // 抬起事件丢失时的兜底：按住超过 20 秒强制停止
        if (++mHoldTicks > 400) {
            mUseHeld.store(false, std::memory_order_relaxed);
            mHoldTicks = 0;
        } else if (mRepeatTicks++ % 5 == 0) {
            mPlaceSeq.fetch_add(1, std::memory_order_relaxed);
            mPlaceDirty.store(true, std::memory_order_relaxed);
        }
    } else {
        mRepeatTicks = 0;
    }
    if (++mClientTicks % 20 != 0) return;
    pollPlacements();
    pollStructureExports();
}

void Plugin::onServerTick() {
    if (!mServerHooked) return;
    if (++mServerTicks % 4 != 0) return;

    pollExportRequests();

    // 每 20 tick 从计分板读回设置，保证界面/按键两边一致
    if (mServerTicks % 20 == 0 && !mSettingsDirty.load(std::memory_order_relaxed)) {
        readSettingsFromScoreboard();
    }

    if (!mDirty.load(std::memory_order_relaxed) && !mSettingsDirty.load(std::memory_order_relaxed)
        && !mPlaceDirty.load(std::memory_order_relaxed)
        && !mMenuDirty.load(std::memory_order_relaxed)
        && !mNudgeDirty.load(std::memory_order_relaxed)
        && !mExportDirty.load(std::memory_order_relaxed)) {
        return;
    }
    writeScoreboard();
}

void Plugin::readSettingsFromScoreboard() {
    auto level = ll::service::getLevel();
    if (!level) return;

    auto& scoreboard = level->getScoreboard();
    auto  objectives = scoreboard.getObjectives();
    if (objectives.empty()) return;

    auto& scoreboardId = scoreboard.createScoreboardId("bpp:state");

    std::array<std::pair<char const*, int>, 4> mapping{{
        {"bppeasy", 0},
        {"bppguard", 1},
        {"bppauto", 2},
        {"bpphold", 3},
    }};

    for (auto const& item : mapping) {
        for (auto const* constObjective : objectives) {
            if (!constObjective) continue;
            if (constObjective->mName.get() != item.first) continue;

            auto info = constObjective->getPlayerScore(scoreboardId);
            if (static_cast<bool>(info.mValid)) {
                mSettings[static_cast<size_t>(item.second)] = static_cast<int>(info.mValue) != 0;
            }
            break;
        }
    }
}

void Plugin::loadExportConfig() {
    auto dir = getSelf().getConfigDir();
    std::error_code ec;
    std::filesystem::create_directories(dir, ec);

    auto file = dir / "config.json";
    if (!std::filesystem::exists(file, ec)) {
        std::ofstream out(file);
        if (out) {
            out << "{\n"
                   "  \"exportDir\": \"\"\n"
                   "}\n";
        }
    }

    std::ifstream in(file);
    if (!in) return;
    std::stringstream ss;
    ss << in.rdbuf();
    std::string text = ss.str();

    std::smatch match;
    std::regex  re("\"exportDir\"\\s*:\\s*\"([^\"]*)\"");
    if (std::regex_search(text, match, re)) {
        mExportDir = match[1].str();
    }
    getSelf().getLogger().info(
        "export config: {} (exportDir='{}')",
        file.string(),
        mExportDir.empty() ? std::string("<default: mods/Lamium/schematics>") : mExportDir.string()
    );
}

void Plugin::pollExportRequests() {
    auto level = ll::service::getLevel();
    if (!level) return;

    auto& scoreboard = level->getScoreboard();
    auto  objectives = scoreboard.getObjectives();
    if (objectives.empty()) return;
    auto& id = scoreboard.createScoreboardId("bpp:state");

    auto read = [&](char const* name) -> std::optional<int> {
        for (auto const* constObjective : objectives) {
            if (!constObjective) continue;
            if (constObjective->mName.get() != name) continue;
            auto info = constObjective->getPlayerScore(id);
            if (info.mValid) return static_cast<int>(info.mValue);
            return std::nullopt;
        }
        return std::nullopt;
    };

    auto req = read("bppreq");
    if (!req || *req == mLastExportReq) return;
    mLastExportReq = *req;

    auto ax = read("bppax"), ay = read("bppay"), az = read("bppaz");
    auto bx = read("bppbx"), by = read("bppby"), bz = read("bppbz");
    auto dimv = read("bppdim");
    if (!ax || !ay || !az || !bx || !by || !bz) {
        mExportResult.store(-1, std::memory_order_relaxed);
        mExportDirty.store(true, std::memory_order_relaxed);
        getSelf().getLogger().warn("export request missing coordinates");
        return;
    }

    int const dimIndex = dimv.value_or(0);
    auto      dimWeak = level->getDimension(DimensionType{dimIndex});
    auto      holder  = dimWeak.lock();
    if (!holder) {
        mExportResult.store(-2, std::memory_order_relaxed);
        mExportDirty.store(true, std::memory_order_relaxed);
        getSelf().getLogger().warn("export: dimension {} not available", dimIndex);
        return;
    }

    auto& region = holder->getBlockSourceFromMainChunkSource();

    bpp::core::StructureBox box{*ax, *ay, *az, *bx, *by, *bz};
    std::string        error;
    auto               inner = bpp::core::buildStructureNbt(region, box, &error);
    if (!inner) {
        mExportResult.store(-3, std::memory_order_relaxed);
        mExportDirty.store(true, std::memory_order_relaxed);
        getSelf().getLogger().warn("export: build failed: {}", error);
        return;
    }

    int const minX = std::min(*ax, *bx);
    int const minY = std::min(*ay, *by);
    int const minZ = std::min(*az, *bz);
    int const sx   = std::abs(*bx - *ax) + 1;
    int const sy   = std::abs(*by - *ay) + 1;
    int const sz   = std::abs(*bz - *az) + 1;

    auto file = bpp::core::wrapStructureFile(*inner, {sx, sy, sz}, {minX, minY, minZ});
    if (!file) {
        mExportResult.store(-4, std::memory_order_relaxed);
        mExportDirty.store(true, std::memory_order_relaxed);
        getSelf().getLogger().warn("export: compression failed");
        return;
    }

    std::filesystem::path target =
        mExportDir.empty() ? (getSelf().getModDir().parent_path() / "Lamium" / "schematics") : mExportDir;
    std::error_code ec;
    std::filesystem::create_directories(target, ec);

    auto stamp = std::chrono::system_clock::now().time_since_epoch().count();
    auto path  = target / ("bpp_" + std::to_string(stamp) + ".mcstructure");

    std::ofstream out(path, std::ios::binary);
    if (!out) {
        mExportResult.store(-5, std::memory_order_relaxed);
        mExportDirty.store(true, std::memory_order_relaxed);
        getSelf().getLogger().warn("export: cannot write {}", path.string());
        return;
    }
    out.write(file->c_str(), static_cast<std::streamsize>(file->size()));
    out.close();

    mExportResult.store(1, std::memory_order_relaxed);
    mExportDirty.store(true, std::memory_order_relaxed);
    getSelf().getLogger().info("export: {}x{}x{} -> {}", sx, sy, sz, path.string());
}

void Plugin::pollStructureExports() {
    auto worldPath = ll::getWorldPath();
    if (!worldPath) return;

    auto            structures = *worldPath / "structures";
    std::error_code ec;
    if (!std::filesystem::exists(structures, ec)) return;

    if (!mExportScanInit) {
        mLastExportScan = std::filesystem::file_time_type::clock::now();
        mExportScanInit = true;
    }

    std::filesystem::path target =
        mExportDir.empty() ? (getSelf().getModDir().parent_path() / "Lamium" / "schematics") : mExportDir;

    for (auto const& entry : std::filesystem::directory_iterator(structures, ec)) {
        if (ec) break;
        if (!entry.is_regular_file(ec) || ec) continue;
        if (entry.path().extension() != ".mcstructure") continue;

        auto stamp = std::filesystem::last_write_time(entry.path(), ec);
        if (ec) continue;
        if (stamp <= mLastExportScan) continue;

        std::filesystem::create_directories(target, ec);
        auto dest = target / entry.path().filename();
        std::filesystem::copy_file(
            entry.path(),
            dest,
            std::filesystem::copy_options::overwrite_existing,
            ec
        );
        if (ec) {
            getSelf().getLogger().warn("copy structure failed: {} ({})", dest.string(), ec.message());
        } else {
            getSelf().getLogger().info("structure exported: {}", dest.string());
        }
        mLastExportScan = stamp;
    }
}

void Plugin::pollPlacements() {
    auto worldPath = ll::getWorldPath();
    if (!worldPath) return;

    auto            file = *worldPath / "lamium" / "schematics.json";
    std::error_code ec;
    auto            stamp = std::filesystem::last_write_time(file, ec);
    if (ec) return;
    if (stamp == mLastWrite) return;
    mLastWrite = stamp;

    auto parsed = bpp::io::readPlacementsFile(file);
    if (!parsed) {
        getSelf().getLogger().warn("cannot parse {}", file.string());
        return;
    }

    auto& logger = getSelf().getLogger();
    if (parsed->placements.empty()) {
        std::lock_guard lock(mSyncMutex);
        mSync = {};
        mDirty.store(true, std::memory_order_relaxed);
        logger.info("lamium placements: none (cleared)");
        return;
    }

    size_t index = parsed->selected >= 0 && static_cast<size_t>(parsed->selected) < parsed->placements.size()
                     ? static_cast<size_t>(parsed->selected)
                     : 0;
    auto const& p = parsed->placements[index];

    {
        std::lock_guard lock(mSyncMutex);
        mSync.valid    = true;
        mSync.x        = p.x;
        mSync.y        = p.y;
        mSync.z        = p.z;
        mSync.rotation = bpp::io::rotationDegrees(p.rotation);
        mSync.mirror   = p.mirror;
        mSync.dimension = p.dimension;
        mSync.fileHash = fnv1a(fileBase(p.file));
    }
    mDirty.store(true, std::memory_order_relaxed);

    logger.info(
        "sync: {} at {} {} {} rot {} mirror {}",
        p.file,
        p.x,
        p.y,
        p.z,
        bpp::io::rotationDegrees(p.rotation),
        bpp::io::mirrorName(p.mirror)
    );
}

void Plugin::writeScoreboard() {
    auto level = ll::service::getLevel();
    if (!level) return; // 只有本地世界（集成服务器）才有服务端 Level

    SyncState state;
    {
        std::lock_guard lock(mSyncMutex);
        state = mSync;
    }

    auto& scoreboard = level->getScoreboard();

        // 设置项只由行为包写入，插件只读，避免默认值覆盖玩家在 F9 菜单里的选择
    std::array<ScoreField, 12> fields{{
        {"bppx", state.x, true},
        {"bppy", state.y, true},
        {"bppz", state.z, true},
        {"bpprot", state.rotation, true},
        {"bppmirror", state.mirror, true},
        {"bppdim", state.dimension, true},
        {"bppfile", state.fileHash, true},
        {"bppplace", mPlaceSeq.load(), false},
        {"bppmenu", mMenuSeq.load(), false},
        {"bppnudge", mNudgeSeq.load(), false},
        {"bppdir", mNudgeDir.load(), false},
        {"bppxres", mExportResult.load(), false},
    }};

    // 目标由行为包用 Script API 创建；这里按名字找到（getObjectives 是内联实现，不走 MCAPI）。
    auto objectives = scoreboard.getObjectives();
    if (objectives.empty()) return;

    auto& scoreboardId = scoreboard.createScoreboardId("bpp:state");

    int written = 0;
    for (auto const& field : fields) {
        if (field.placement && !state.valid) continue;
        for (auto const* constObjective : objectives) {
            if (!constObjective) continue;
            std::string const& name = constObjective->mName.get();
            if (name != field.objective) continue;

            auto* objective = const_cast<Objective*>(constObjective);
            ScoreboardOperationResult result{};
            scoreboard.modifyPlayerScore(
                result,
                scoreboardId,
                *objective,
                field.value,
                PlayerScoreSetFunction::Set
            );
            ++written;
            break;
        }
    }

    if (written > 0) {
        mDirty.store(false, std::memory_order_relaxed);
        mSettingsDirty.store(false, std::memory_order_relaxed);
        mPlaceDirty.store(false, std::memory_order_relaxed);
        mMenuDirty.store(false, std::memory_order_relaxed);
        mNudgeDirty.store(false, std::memory_order_relaxed);
        mExportDirty.store(false, std::memory_order_relaxed);
        if (!mWroteOnce.exchange(true)) {
            getSelf().getLogger().info(
                "scoreboard sync written: {} fields ({} {} {})",
                written,
                state.x,
                state.y,
                state.z
            );
        }
    }
}

void Plugin::registerKeys() {
    auto& registry = ll::input::KeyRegistry::getInstance();

    // 只保留一个键：F9 打开设置界面，其余开关全部在界面里改
    auto& menu = registry.getOrCreateKey("bpp_menu", {120}, true);
    menu.registerButtonDownHandler([this](FocusImpact, IClientInstance&) {
        mMenuSeq.fetch_add(1, std::memory_order_relaxed);
        mMenuDirty.store(true, std::memory_order_relaxed);
    });

    getSelf().getLogger().info("keys registered: F9=设置界面");
}

} // namespace blueprintplus

LL_REGISTER_MOD(blueprintplus::Plugin, blueprintplus::Plugin::getInstance());
