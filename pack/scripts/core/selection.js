// 选区导出：用「蓝图选框」点两个角，直接生成 .mcstructure
//
// 生成走 @minecraft/server 的 StructureManager（createFromWorld），文件会落在
// 世界目录的 structures/ 下，复制到 Lamium 的蓝图目录即可当投影用。
//
// 注意：这里不 import StructureSaveMode —— 不同版本这个枚举的导出情况不一致，
// 直接 import 不存在的符号会让整个脚本模块加载失败。改用候选值逐个尝试。

import { ItemStack, world } from '@minecraft/server';

export const SELECTOR_ITEM = 'minecraft:wooden_sword';
export const SELECTOR_NAME = '§b蓝图选框';
// 任意木剑都算选框工具，不再依赖自定义名字
export const MAX_SIDE = 64;      // 单边上限，和原版结构方块对齐
export const MAX_VOLUME = 64 * 64 * 64;

export function isSelector(stack) {
  return !!stack && stack.typeId === SELECTOR_ITEM;
}

export function makeSelector() {
  return new ItemStack(SELECTOR_ITEM, 1);
}

export function normalizeSelection(a, b) {
  const min = {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    z: Math.min(a.z, b.z),
  };
  const max = {
    x: Math.max(a.x, b.x),
    y: Math.max(a.y, b.y),
    z: Math.max(a.z, b.z),
  };
  const size = { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 };
  const volume = size.x * size.y * size.z;
  return { min, max, size, volume };
}

export function validateSelection(a, b) {
  if (!a || !b) return { ok: false, error: '选区还没选完（需要 A、B 两个角）' };
  const { min, max, size, volume } = normalizeSelection(a, b);
  if (size.x > MAX_SIDE || size.y > MAX_SIDE || size.z > MAX_SIDE) {
    return { ok: false, error: `单边超过 ${MAX_SIDE} 格：${size.x}×${size.y}×${size.z}` };
  }
  if (volume > MAX_VOLUME) {
    return { ok: false, error: `体积超过 ${MAX_VOLUME} 格：${volume}` };
  }
  return { ok: true, min, max, size, volume };
}

export function sanitizeName(raw) {
  // createFromWorld 要求标识符带命名空间，例如 bpp:my_selection
  const cleaned = String(raw || '').replace(/[^0-9A-Za-z_\-:]/g, '_').replace(/^:+/, '').slice(0, 50);
  if (!cleaned) return `bpp:s_${Date.now()}`;
  return cleaned.includes(':') ? cleaned : `bpp:${cleaned}`;
}

/**
 * 把选区导出成 .mcstructure。
 * @returns {{ok: boolean, id?: string, size?: object, error?: string}}
 */
export function exportRegion(dimension, a, b, name) {
  const valid = validateSelection(a, b);
  if (!valid.ok) return { ok: false, error: valid.error };

  const manager = world.structureManager;
  console.log('[蓝图助手] structureManager=' + typeof manager + ' createFromWorld=' + (manager ? typeof manager.createFromWorld : 'n/a'));
  if (!manager || typeof manager.createFromWorld !== 'function') {
    return { ok: false, error: '当前版本没有 StructureManager，无法导出' };
  }

  const id = sanitizeName(name);
  const { min, max, size } = valid;

  // 优先用 /structure save：它一定会把文件写到世界 structures/ 目录。
  // createFromWorld 的 World 模式在部分版本只存进世界数据库，不产生文件。
  try {
    const cmd =
      `structure save ${id} ${min.x} ${min.y} ${min.z} ${max.x} ${max.y} ${max.z} disk`;
    const result = dimension.runCommand(cmd);
    console.log('[蓝图助手] structure save 命令结果: ' + JSON.stringify(result) + ' / ' + cmd);
    if (result && result.successCount > 0) {
      return { ok: true, id, size };
    }
  } catch (err) {
    console.warn('[蓝图助手] structure save 命令失败: ' + err);
  }

  // StructureSaveMode 是字符串枚举：'World' 才会落盘到 world/structures
  const modes = ['World', 'Memory', 0, 1, undefined];
  let lastError = null;

  for (const saveMode of modes) {
    try {
      if (saveMode === undefined) {
        manager.createFromWorld(id, dimension, min, max);
      } else {
        manager.createFromWorld(id, dimension, min, max, {
          saveMode,
          includeBlocks: true,
          includeEntities: true,
        });
      }
      console.log('[蓝图助手] createFromWorld ok id=' + id + ' saveMode=' + String(saveMode));
      return { ok: true, id, size };
    } catch (err) {
      lastError = err;
      console.warn('[蓝图助手] createFromWorld 失败(' + id + ', saveMode=' + String(saveMode) + '): ' + err);
    }
  }
  return { ok: false, error: '导出失败：' + lastError };
}
