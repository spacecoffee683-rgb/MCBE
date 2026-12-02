# Blueprint+ 原生插件（LeviLamina 26.60.9）设计草案

目标：在**第三方服务器**上也能用，并且解决「Alt+滚轮挪了 Lamium 虚影、行为包原点不跟随」的问题。

## 为什么不是一步到位做 Easy Place

真正的 Java 式 Easy Place 要拦截/改写**使用物品事务**（目标面、点击位置、热键槽、朝向），
属于客户端协议层改动，风险高、调试成本大。先把「同步」做掉，收益最大、风险最小。

## 三期计划

### 一期：同步桥（本次要做）

```
Lamium（客户端）                    Bridge 插件（客户端 native）             行为包（服务端脚本）
 放置数据 schematics.json  ──读──▶  解析 origin/rotation/mirror/layer  ──写──▶ 计分板 bpp.*
                                                                              │
                                                                              ▼
                                                              每 tick 读计分板 → 更新 state.origin
```

- 插件每 20 tick 读一次 `<world>/lamium/schematics.json`（以及 `servers.json` 里当前服务器键），
  把 `selected` 放置的 `x/y/z/rotation/mirror` 写到计分板（伪造玩家名 `bpp.state`，objective `bpp`）。
- 行为包 `installScoreSync()` 每 tick 读分数字符串（`x,y,z|rot|mirror`），变化就更新 `state`，并提示。
- 结果：你在游戏里怎么挪虚影，行为包的核对/纠错就跟着走，不用再手动 `!bp here`。

**需要的最小 API**：读文件、拿当前世界目录、每 tick 回调、写计分板（或 `/scoreboard` 命令）。
不碰渲染、不碰输入、不碰数据包。

### 二期：Easy Place Lite

- 监听鼠标右键 / 手持物品变化：判定准星目标格，若与蓝图不符：
  - 同族不同变体（如台阶上下、楼梯朝向）→ 自动切换快捷栏里正确的那个物品；
  - 不做协议改写，不做自动旋转（留给三期）。
- HUD：准星旁一行「应放：xxx / 手持：yyy」。

### 三期：协议级 Easy Place（可选，风险自负）

- 拦截 `ItemUseInventoryTransaction`，改写 `face`/`clickPos`/`hotbarSlot` 与玩家朝向，
  让服务端按蓝图状态落方块。需要版本级偏移，升级即失效；部分服务器会判定异常。

## 工程结构（计划）

```
blueprint-native/
  CMakeLists.txt
  manifest.json                 # 插件清单（type: native, platform: client）
  src/
    mod/Entry.cpp               # ll_mod_load / LL_REGISTER_MOD
    mod/SyncBridge.cpp          # 一期：读 JSON → 写计分板
    io/LamiumPlacements.cpp     # schematics.json / servers.json 解析（最小 JSON）
    core/                       # 与行为包同源的纯算法（无 SDK 依赖，可单测）
      Schematic.cpp  Placement.cpp  States.cpp  Verify.cpp
  tests/core_tests.cpp
```

## 构建（需要在装有 VS 的机器上）

1. VS 2022 Build Tools + “使用 C++ 的桌面开发”（含 Windows SDK）。
2. 拉取与运行时完全一致的 LeviLamina 源码（v26.60.9）作为头文件来源：
   `git clone --depth 1 --branch v26.60.9 https://github.com/LiteLDev/LeviLamina`
3. 用 `dumpbin /exports LeviLamina.dll` + `lib /def:` 生成 `LeviLamina.lib`（或直接用官方 xmake 包）。
4. `cmake -B build -A x64 && cmake --build build --config Release`
5. 产物 `BlueprintPlusNative.dll` + `manifest.json` 放进 `mods/BlueprintPlusNative/`。

## 风险

- 运行时版本 26.60.9 与源码 tag 必须一致，小版本升级可能改 ABI。
- 计分板桥是「服务端可见的副作用」：退出世界后分数还在，行为包要能识别陈旧值（带时间戳/世界指纹）。
- 服务器上行为包装不了，所以一期只对「本地世界 + 自建服务器」有意义；
  三期才是真正的第三方服务器方案，且涉及公平性/封号风险。
