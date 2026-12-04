# 蓝图助手 · Blueprint+

把 **Lamium 的蓝图投影**变成"能直接施工"的工具：准星对着虚影右键，方块就按蓝图补上；放错的位置自动纠正；蓝图之外的地方放不进去。

面向 Minecraft 基岩版 **1.26.60** + **LeviLamina**（Windows x64 客户端）。

---

## 前置依赖

两个都装好之后，蓝图助手才有意义：

| 前置 | 作用 | 版本要求 | 获取 |
|---|---|---|---|
| **LeviLamina**（客户端） | 基岩版模组加载器，蓝图助手是它的一个客户端插件 | 26.60.x（本项目针对 **26.60.9** 编译） | [LiteLDev/LeviLamina](https://github.com/LiteLDev/LeviLamina) |
| **Lamium** | 蓝图投影模组，负责把 `.mcstructure` 显示成虚影，并写 `schematics.json` | **0.7.0+**（支持 MCBE 1.26.60.05、LeviLamina Client 26.60.4+） | [amatouhake/Lamium](https://github.com/amatouhake/Lamium) · [LeviMC 页面](https://levimc.org/mods/github.com/amatouhake/Lamium/) |

**版本矩阵（已知可用组合）**

| 组件 | 版本 |
|---|---|
| Minecraft Bedrock | 1.26.60.05（Windows x64） |
| LeviLamina Client | 26.60.9 |
| Lamium | 0.7.0 |
| 蓝图助手 | 0.2.0 |

> 没有 Lamium 时，行为包仍可独立工作（内置示例蓝图，可用 `/bpp:load` 载入），但没有「在游戏里挪投影、虚影跟着动」的体验。
> 没有 LeviLamina 时，原生插件无法加载，右键放置与同步都用不了——只剩行为包的命令与检查功能。

## 功能

| 功能 | 说明 |
|---|---|
| **右键即放** | 准星指着蓝图虚影，右键直接补上蓝图要求的方块（自动扣材料） |
| **长按连续放置** | 按住右键每 250ms 补一块，沿准星扫过的虚影连续铺；松开即停，可在 F9 菜单关闭 |
| **状态纠错** | 方块种类对了但朝向/含水等状态不对时，顺手纠正 |
| **越界还原** | 蓝图里是空气的位置被放上方块时自动收回，并**返还物品**（不会吞方块） |
| **创造模式无限材料** | 创造模式下不扣材料、不检查背包，自动识别 |
| **无命令可用** | 全部核心功能不依赖 `/` 命令，关闭作弊的世界也能用 |
| **F9 设置界面** | 不经过命令系统直接弹出设置表单 |
| **可改键** | 所有按键都会出现在游戏"设置 → 按键"里，可自由改绑 |
| **选区导出** | 手持木剑：左键设点 A、右键设点 B → 预览/微调坐标 → 命名 → 导出 `.mcstructure`（单边 ≤64 格） |
| **自动识别蓝图** | 用 Lamium 放置文件名的 FNV 指纹自动匹配并载入对应蓝图 |

### 默认键位

| 键 | 功能 |
|---|---|
| **F9** | 打开设置界面（所有开关都在里面） |
| 右键（单击/长按） | 放置 / 连续放置 |

---

## 架构

```
┌───────────────────────────┐        ┌──────────────────────────┐
│  Lamium（蓝图投影）        │        │  行为包 BlueprintPlus     │
│  <世界>/lamium/            │        │  (Script API @minecraft/  │
│      schematics.json      │        │   server 2.x)             │
└────────────┬──────────────┘        └────────────▲─────────────┘
             │ 读取放置文件                        │ 读计分板 / 放方块
             ▼                                    │
┌───────────────────────────┐   计分板（bpp*）    │
│  原生插件 BlueprintPlusNative │ ────────────────┘
│  (LeviLamina, C++20)      │  坐标/旋转/镜像/蓝图指纹/开关/放置请求
│  hook ClientLevel/ServerLevel tick
└───────────────────────────┘
```

两端通过世界计分板通信，字符串用 FNV-1a 指纹传递：

| 计分板目标 | 含义 |
|---|---|
| `bppx` `bppy` `bppz` | 放置原点 |
| `bpprot` `bppmirror` | 旋转 0–3 / 镜像 0–2 |
| `bppdim` | 维度 |
| `bppfile` | 蓝图文文件名 FNV-1a 指纹 |
| `bppeasy` `bppguard` `bppauto` `bpphold` | 四个开关 |
| `bppplace` | 放置请求序号（右键/长按递增） |
| `bppmenu` | 打开设置界面的请求序号 |

---

## 安装

### 1. 原生插件

把 `native/build/BlueprintPlusNative.dll` 和 `native/manifest.json` 放到：

```
<LeviLauncher 实例目录>\mods\BlueprintPlusNative\
```

需要 **LeviLamina 26.60.9** 客户端环境。

### 2. 行为包

把 `pack/` 整个目录复制到以下任一位置：

```
%LOCALAPPDATA%\Packages\Microsoft.MinecraftUWP_8wekyb3d8bbwe\LocalState\games\com.mojang\behavior_packs\BlueprintPlus\
```

或 LeviLauncher 实例内的：

```
<实例>\Minecraft Bedrock\Users\<用户ID>\games\com.mojang\behavior_packs\BlueprintPlus\
<实例>\Minecraft Bedrock\Users\Shared\games\com.mojang\behavior_packs\BlueprintPlus\
```

装好后在世界的"行为包"里启用它（需要允许脚本 API，无需实验性玩法）。

### 3. 选区导出（可选）

手持**任意木剑**，在 F9 菜单里打开「选区模式」：

- **左键**点方块 = 点 A（不会真的挖掉方块）
- **右键**点方块 = 点 B，弹出预览表单
- 表单里可以改六个坐标、Alt 已被 Lamium 占用，所以微调用 **Ctrl/Shift + 滚轮**
- 确认后填名称，生成 `.mcstructure` 到世界的 `structures/` 目录

原生插件会把新生成的 `.mcstructure` **自动复制到导出目录**。修改导出目录：

```
<实例>\mods\BlueprintPlusNative\config\config.json
```

```json
{
  "exportDir": "D:/你的/Lamium蓝图目录"
}
```

- `exportDir` 留空 = 默认复制到 `<实例>\mods\Lamium\schematics\`（Lamium 读取蓝图的地方）
- 路径可以用 `/`，支持中文；目录不存在会自动创建
- 实际生效路径会打在日志里：`export config: ... (exportDir='...')`

### 4. 使用

1. 用 Lamium 在游戏里放置蓝图（选择 `.mcstructure`、设置原点）；
2. 进入世界，插件会自动读取 `lamium/schematics.json` 并同步；
3. 准星对着虚影，右键——方块按蓝图补上。

---

## 构建原生插件

环境：Windows x64、MSVC 2022、PowerShell 7。

```powershell
# 1. 取 LeviLamina 源码（做头文件）
git clone --branch v26.60.9 --depth 1 https://github.com/LiteLDev/LeviLamina.git native/third_party/LeviLamina

# 2. 拉第三方头文件依赖（fmt/entt/gsl/...）
pwsh native/tools/fetch-deps.ps1

# 3. 从 LeviLamina.dll 导出表生成导入库
pwsh native/tools/make-import-lib.ps1

# 4. 编译
pwsh native/tools/build.ps1
# 产物：native/build/BlueprintPlusNative.dll
```

> 首次编译的关键点：`/DFMT_HEADER_ONLY`、`/DBPP_EMPTY_MCAPI`（把 `_HeaderOutputPredefine.h` 里的 MCAPI 置空，避免游戏 inline 符号的导入定义冲突）。

跑核心逻辑测试：

```powershell
native/tests/build-and-run.ps1   # 或按 README 里的 cl 命令手动编译
```

行为包侧离线测试：

```powershell
node test/sim.mjs
```

---

## 兼容性与限制

- **只在本地世界生效**：原生插件依赖本地集成服务器；加入别人的服务器时不生效。
- **行为包可联机**：房主装好后，朋友进房主的世界能看到方块被补上；朋友自己不需要装，但也无法触发自己的虚影。
- **成就**：插件本身不影响成就；行为包一般也不影响（未使用实验性玩法）。但**一旦在世界里开作弊，成就永久关闭**，与本模组无关。
- **版本绑定**：头文件与符号来自 LeviLamina 26.60.9 / 游戏 1.26.60，版本不符可能加载失败。
- 长按连续放置内置 20 秒兜底，避免切窗口丢失抬键事件后一直放置。

---

## 目录结构

```
native/          原生插件（C++20，LeviLamina）
  src/core/      蓝图数据、状态比对、几何变换（可单测）
  src/io/        .mcstructure 与 Lamium schematics.json 解析
  src/mod/       LeviLamina 插件入口、hook、按键、计分板同步
pack/            行为包（Script API）
  scripts/core/  与原生侧同构的纯逻辑（放置/比对/几何）
  scripts/data/  内置蓝图数据
  data/          导出的蓝图 JSON
tools/           mcstructure 转换脚本、打包脚本、校验脚本
test/            行为包离线模拟测试
docs/            文档与截图
```

---

## License

MIT，见 [LICENSE](LICENSE)。

---

## English

Blueprint+ turns Lamium's Bedrock blueprint ghosts into a buildable overlay: right-click a ghost to place the exact block, hold to place continuously, auto-correct wrong states, and revert anything placed outside the blueprint (with item refund). Runs as a LeviLamina client mod plus a Script API behavior pack, both required only on the host of a local world. Commands are optional — keys and the F9 menu cover everything.