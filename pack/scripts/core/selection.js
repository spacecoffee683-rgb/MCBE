// 选区导出：用「蓝图选框」点两个角，直接生成 .mcstructure
//
// 生成走 @minecraft/server 的 StructureManager（createFromWorld），文件会落在
// 世界目录的 structures/ 下，复制到 Lamium 的蓝图目录即可当投影用。
//
// 注意：这里不 import StructureSaveMode —— 不同版本这个枚举的导出情况不一致，
// 直接 import 不存在的符号会让整个脚本模块加载失败。改用候选值逐个尝试。

import { ItemStack, world } from '@minecraft/server';

export const SELECTOR_ITEM = 'minecraft:wooden_axe';
export const SELECTOR_NAME = '§b蓝图选框';
export const MAX_SIDE = 64;      // 单边上限，和原版结构方块对齐
export const MAX_VOLUME = 64 * 64 * 64;

export function isSelector(stack) {
  return !!stack && stack.typeId === SELECTOR_ITEM && String(stack.nameTag || '').includes('蓝图选框');
}

export function makeSelector() {
  const stack = new ItemStack(SELECTOR_ITEM, 1);
  stack.nameTag = SELECTOR_NAME;
  try {
    stack.setLore(['§7右键：设点 A', '§7潜行右键：设点 B 并导出']);
  } catch (err) {
    // 旧版本没有 setLore，忽略
  }
  return stack;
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
  const base = String(raw || '').replace(/[^0-9A-Za-z_\-]/g, '_').slice(0, 40);
  return base || `选区_${Date.now()}`;
}

/**
 * 把选区导出成 .mcstructure。
 * @returns {{ok: boolean, id?: string, size?: object, error?: string}}
 */
export function exportRegion(dimension, a, b, name) {
  const valid = validateSelection(a, b);
  if (!valid.ok) return { ok: false, error: valid.error };

  const manager = world.structureManager;
  if (!manager || typeof manager.createFromWorld !== 'function') {
    return { ok: false, error: '当前版本没有 StructureManager，无法导出' };
  }

  const id = sanitizeName(name);
  const { min, max, size } = valid;

  // saveMode 的候选值：0=Memory / 1=Disk（旧版枚举），以及字符串写法（新版）
  const modes = [1, 'disk', 0, 'world', undefined];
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
      try {
        manager.saveToDisk?.(id);
      } catch (err) {
        // saveToDisk 可选
      }
      return { ok: true, id, size };
    } catch (err) {
      lastError = err;
    }
  }
  return { ok: false, error: '导出失败：' + lastError };
}
