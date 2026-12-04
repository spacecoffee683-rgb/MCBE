# Blueprint+ v0.2.0

右键即放、选区导出、原生写 `.mcstructure` —— 这一版把「选区 → 导出蓝图」整条链路打通了，且**不需要开作弊**。

## 下载

| 文件 | 说明 |
|---|---|
| `BlueprintPlusNative-v0.2.0.zip` | 原生插件，解压后把 `BlueprintPlusNative` 文件夹放进 `<实例>\mods\` |
| `BlueprintPlus-v0.2.0.mcpack` | 行为包，双击导入（或复制内容到 `com.mojang\behavior_packs\BlueprintPlus\`） |

校验和：

```
ab932f322b8a70da1448e9e748bba5b4e6eecec48f81f11610e913ed985c0963  BlueprintPlus-v0.2.0.mcpack
0f9ef36ca17d7076e91ea90873d9651c1cfde973742eeeb6d094e279923080bb  BlueprintPlusNative-v0.2.0.zip
```

## 前置

- **LeviLamina Client 26.60.x**（针对 26.60.9 编译）
- **Lamium 0.7.0+**（蓝图虚影；插件从它的 `schematics.json` 同步坐标）
- Minecraft Bedrock **1.26.60.05**（Windows x64）

## 新增（相对 v0.1.0）

- **选区模式**：木剑左键设点 A（不会破坏方块）、右键设点 B，弹出坐标预览
- **坐标微调**：`N` 切换 X/Y/Z 轴，`[` `]` 每次移动一格，实时报坐标
- **粒子白框**：沿选区 12 条棱画白色线框，可开关
- **原生导出**：插件自己写 `.mcstructure`（NBT + zlib），不依赖游戏 API、不需要作弊
- **可配置导出目录**：`mods\BlueprintPlusNative\config\config.json` 的 `exportDir`，默认 `mods\Lamium\schematics`
- **创造模式无限材料**：不扣物品、不做返还
- **越界还原退款**：清掉蓝图外的方块时把物品还给你（生存模式）

## 默认键位

| 键 | 功能 |
|---|---|
| F9 | 设置菜单（所有开关都在里面） |
| 左键 / 右键（木剑，需开选区模式） | 设点 A / 设点 B |
| N | 切换微调轴 |
| `[` / `]` | 微调当前角点 |
| 右键（非选区模式） | 按蓝图放置 / 长按连续放置 |

F6/F7/F4/F10 这类分散按键已移除，全部收进 F9 菜单；`bpp_menu` 等按键仍可在游戏「设置 → 按键」里改绑。

## 已知限制

- 导出的 `.mcstructure` **不包含方块 state**：楼梯、原木、朝向类方块会以默认状态保存；
- 原生插件只在**本地世界**生效，加入他人服务器无效；
- 行为包可随房主世界联机生效，朋友无需安装，但也看不到虚影；
- 世界若注册的是旧版本号，需要把 `world_behavior_packs.json` 里的 `[0,1,0]` 改为 `[0,2,0]`。

## 从 v0.1.0 升级

1. 替换 `mods\BlueprintPlusNative\` 下的 DLL 和 `manifest.json`；
2. 用新的 `.mcpack` 覆盖导入行为包；
3. 若世界提示行为包版本不匹配，把该世界 `world_behavior_packs.json` 的版本改为 `[0,2,0]`（本仓库 `tools/install.ps1` 会自动处理）。
