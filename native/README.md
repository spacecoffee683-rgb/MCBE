# BlueprintPlusNative（客户端原生插件 · 试验版）

LeviLamina 26.60.9 / Minecraft 1.26.60 客户端插件。**已在游戏里验证**：实时读取 Lamium 的放置，写进计分板，行为包跟随虚影移动。

## 现在做到了什么

- `ll_mod_load` 正常注册；补上 `ll_memory_operator_overrided`（加载器强制要求，否则拒绝加载）。
- 绕过事件系统：`ClientLevel::$_subTick` / `ServerLevel::$_subTick` 用 `Symbol` 解析 + `ll::memory::hook` 直接挂钩
  （这个客户端构建的事件总线是空的，`hasEvent` 全 false，客户端/服务端 tick 事件都挂不上）。
- 客户端 tick 每 20 tick 检查 `<world>/lamium/schematics.json`，变化后交给服务端 tick 写计分板
  `bppx/bppy/bppz/bpprot/bppmirror/bppdim`；行为包每 10 tick 读一次并更新原点。
- 实测：Alt+滚轮把虚影从 `194 22 72` 挪到 `194 22 71`，聊天框立即同步。

```
[BlueprintPlusNative] hook ClientLevel::$_subTick: result=0 hooked=true
[BlueprintPlusNative] hook ServerLevel::$_subTick: result=0 hooked=true
[BlueprintPlusNative] sync: 溺尸塔.mcstructure at 194 22 72 rot 0 mirror none
[BlueprintPlusNative] scoreboard sync written: 6 fields (194 22 72)
```

## 已知版本差异（1.26.60 / @minecraft/server 2.11）

- `world.beforeEvents.chatSend` 已移除 → 行为包的 `!bp` 指令改成自定义命令 `/bpp:check` 等。
- 顶层“早期执行”不能访问 `world`（动态属性、计分板、方块都会抛 `cannot be used in early execution`）→ 初始化必须推迟到第一个 tick。

## 为什么不是官方的 xmake 包

`levilamina` 的 xmake 包会**从源码构建整个加载器**（几十分钟，且客户端目标依赖游戏侧数据）。这里改成：

1. 头文件：`git clone --branch v26.60.9 https://github.com/LiteLDev/LeviLamina`（`src/` + `src-client/`）。
2. 导入库：`dumpbin /exports LeviLamina.dll` → `.def` → `lib /def:`，得到 1041 个导出符号的 `LeviLamina.lib`。
3. 第三方头文件：`tools/fetch-deps.ps1`（fmt / entt / expected-lite / gsl / glm / magic_enum / ctre / type_safe / pfr / libhat / leveldb / rapidjson / stb / concurrentqueue / nlohmann / parallel-hashmap）。
4. 编译：`tools/build.ps1`（cl /std:c++20 /MD /DFMT_HEADER_ONLY）。

## 构建

```powershell
.\tools\fetch-deps.ps1
.\tools\make-import-lib.ps1
.\tools\build.ps1
```

产物：`build\BlueprintPlusNative.dll`，连同 `manifest.json` 放进 `<实例>\mods\BlueprintPlusNative\`。

## 下一步

1. **同步桥**：用 `ll::service::getLevel()`（本地世界返回集成服务器的 Level）把原点写进计分板，行为包每 tick 读取，Alt+滚轮挪虚影后不再需要手动对齐。
2. **Easy Place Lite**：右键时自动切到蓝图要求的物品；HUD 显示「应放 / 手持」。
3. **协议级放置**（可选，风险自负）：改写使用物品事务的目标面/朝向。

## 卸载

删掉 `<实例>\mods\BlueprintPlusNative` 目录即可，不写任何注册表。
