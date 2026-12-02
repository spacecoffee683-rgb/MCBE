# Blueprint+ v0.1.0

基岩版蓝图助手：把 **Lamium 的蓝图投影**变成能直接施工的工具。

## 下载

| 文件 | 说明 |
|---|---|
| `BlueprintPlusNative-v0.1.0.zip` | 原生插件，解压后把 `BlueprintPlusNative` 文件夹放进 `<实例>\mods\` |
| `BlueprintPlus-v0.1.0.mcpack` | 行为包，双击导入（或复制 `pack` 内容到 `com.mojang\behavior_packs\BlueprintPlus\`） |

校验和：

```
3e885a50bc4d30bcbd35969ed6932a5f2d96867c6074441e931473ad25a20423  BlueprintPlus-v0.1.0.mcpack
a588575d5a6e22ae3e5068f09b9efadebc4a68ae6c442832f1d7ff139ee8b429  BlueprintPlusNative-v0.1.0.zip
```

## 前置

- **LeviLamina Client 26.60.x**（针对 26.60.9 编译）
- **Lamium 0.7.0+**（负责蓝图虚影与 `schematics.json`）
- Minecraft Bedrock **1.26.60.05**（Windows x64）

## 功能

- 右键即放：准星指着虚影，右键补上蓝图方块并扣材料
- 长按连续放置（250ms/块，可在 F9 菜单关闭）
- 状态纠错：朝向/含水等状态不对时顺手修正
- 越界还原：蓝图要求空气处被放上方块时收回并返还物品
- 创造模式无限材料：自动识别，不扣不返
- 无需命令：F9 设置界面 + F6/F7/F4/F10 按键，关作弊也能用
- 自动识别蓝图：Lamium 放置文件名的 FNV-1a 指纹匹配

## 默认键位

| 键 | 功能 |
|---|---|
| F9 | 设置界面 |
| F6 | Easy Place |
| F7 | 越界还原 |
| F4 | 空手自动放置 |
| F10 | 备用放置 |
| 右键 | 放置 / 长按连续放置 |

## 已知限制

- 原生插件只对**本地世界**生效；加入他人服务器时不工作。
- 行为包可随房主世界联机生效，朋友无需安装，但也看不到虚影。
- 长按 20 秒兜底自动停止，避免切窗口丢失抬键事件。
