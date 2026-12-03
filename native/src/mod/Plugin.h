#pragma once

#include "ll/api/event/Listener.h"
#include "ll/api/mod/NativeMod.h"

#include <atomic>
#include <array>
#include <filesystem>
#include <vector>
#include <thread>
#include <atomic>

#include <mutex>

namespace blueprintplus {

class Plugin {
public:
    static Plugin& getInstance();

    Plugin() : mSelf(*ll::mod::NativeMod::current()) {}

    [[nodiscard]] ll::mod::NativeMod& getSelf() const { return mSelf; }

    bool load();
    bool enable();
    bool disable();
    bool unload();

    void onClientTick();
    void onServerTick();

private:
    struct SyncState {
        bool valid{false};
        int  x{0};
        int  y{0};
        int  z{0};
        int  rotation{0};
        int  mirror{0};
        int  dimension{0};
        int  fileHash{0};
    };

    ll::mod::NativeMod& mSelf;

    // 事件通道（当前客户端构建里为空，仅作备用）
    ll::event::ListenerPtr mServerTickListener;
    ll::event::ListenerPtr mClientTickListener;

    // ClientLevel::$_subTick
    bool    mClientHooked{false};
    void*   mClientHookTarget{nullptr};

    // ServerLevel::$_subTick
    bool    mServerHooked{false};
    void*   mServerHookTarget{nullptr};

    
    std::filesystem::path          mPlacementsFile;
    std::filesystem::file_time_type mLastWrite{};
    std::filesystem::file_time_type mLastExportScan{};
    bool                           mExportScanInit{false};
    std::filesystem::path          mExportDir;
    unsigned long long             mClientTicks{0};
    unsigned long long             mServerTicks{0};

    std::mutex             mSyncMutex;
    SyncState              mSync;
    std::atomic<bool>      mDirty{false};
    std::atomic<bool>      mSettingsDirty{false};
    std::atomic<int>       mPlaceSeq{0};
    std::atomic<int>       mMenuSeq{0};
    std::atomic<int>       mNudgeSeq{0};
    std::atomic<int>       mNudgeDir{1};
    std::atomic<int>       mExportResult{0};
    std::atomic<bool>      mPlaceDirty{false};
    std::atomic<bool>      mMenuDirty{false};
    std::atomic<bool>      mNudgeDirty{false};
    std::atomic<bool>      mExportDirty{false};
    int                    mLastExportReq{0};
    std::atomic<bool>      mWheelStop{false};
    std::thread            mWheelThread;
    void*                  mWheelHwnd{nullptr};
    std::atomic<bool>      mWroteOnce{false};

    // 0 Easy Place / 1 越界还原 / 2 空手自动放置 / 3 长按连续放置
    std::array<std::atomic<bool>, 4> mSettings{{true, true, true, true}};
    bool mActionHooksInstalled{false};
    std::atomic<bool> mUseHeld{false};
    unsigned long long mRepeatTicks{0};
    unsigned long long mHoldTicks{0};

    void registerKeys();
    void installInputActionHooks();
    void startWheelListener();
    void readSettingsFromScoreboard();
    void pollPlacements();
    void loadExportConfig();
    void pollStructureExports();
    void pollExportRequests();
    void writeScoreboard();
};

} // namespace blueprintplus
