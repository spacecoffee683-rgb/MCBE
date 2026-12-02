// 蓝图数据：RLE 解码、按 Bedrock 索引顺序取值、旋转/镜像后的调色板缓存。

import { transformStates } from './states.js';
import { worldToLocal, layerShown } from './placement.js';

/** Bedrock .mcstructure 的方块索引顺序：idx = x*(sy*sz) + y*sz + z（已用方块实体坐标实测验证）。 */
export function blockIndex(size, x, y, z) {
  return x * (size[1] * size[2]) + y * size[2] + z;
}

export function decodeRle(rle, total) {
  const out = new Int32Array(total);
  let i = 0;
  let at = 0;
  while (i < rle.length) {
    const value = rle[i];
    const count = rle[i + 1];
    i += 2;
    if (count <= 0) continue;
    const end = Math.min(total, at + count);
    out.fill(value, at, end);
    at = end;
    if (at >= total) break;
  }
  if (at < total) out.fill(-1, at);
  return out;
}

export function decodeSchematic(data) {
  const size = data.size;
  const total = size[0] * size[1] * size[2];
  const layers = (data.layers || []).map((rle) => decodeRle(rle, total));
  if (layers.length === 0) throw new Error('蓝图没有方块层');
  return {
    id: data.id,
    name: data.name,
    size,
    origin: data.origin || [0, 0, 0],
    palette: data.palette.map((e) => ({ id: e.i, states: e.s || {} })),
    layers,
    stats: data.stats || {},
    preset: data.preset || null,
  };
}

export function paletteIndexAt(sch, layer, lx, ly, lz) {
  if (lx < 0 || ly < 0 || lz < 0) return -1;
  if (lx >= sch.size[0] || ly >= sch.size[1] || lz >= sch.size[2]) return -1;
  return sch.layers[layer][blockIndex(sch.size, lx, ly, lz)];
}

/** 第 0 层是方块，第 1 层是液体（可能不存在）。 */
export function rawEntryAt(sch, lx, ly, lz, liquids = true) {
  const i0 = paletteIndexAt(sch, 0, lx, ly, lz);
  const e0 = i0 >= 0 ? sch.palette[i0] : null;
  if (!liquids || sch.layers.length < 2) return e0;
  const i1 = paletteIndexAt(sch, 1, lx, ly, lz);
  const e1 = i1 >= 0 ? sch.palette[i1] : null;
  if (e1 && (!e0 || e0.id === 'minecraft:air')) return e1;
  return e0;
}

/**
 * 为某个旋转/镜像组合生成调色板缓存。
 * @returns {{palette: {id:string, states:object}[], unknown: string[]}}
 */
export function buildPalette(sch, rotation, mirror) {
  const unknown = new Set();
  const palette = sch.palette.map((entry) => {
    const { states, unknown: u } = transformStates(entry.states, rotation, mirror);
    for (const name of u) unknown.add(name);
    return { id: entry.id, states };
  });
  return { palette, unknown: [...unknown] };
}

/** 放置上下文：蓝图 + 放置参数 + 变换后的调色板。 */
export function makeContext(sch, placement) {
  const rotation = placement.rotation || 0;
  const mirror = placement.mirror || 'none';
  const { palette, unknown } = buildPalette(sch, rotation, mirror);
  return {
    sch,
    placement: { ...placement, rotation, mirror },
    palette,
    unknown,
    liquids: placement.liquids !== false,
    layer: placement.layer || null,
  };
}

/** 直接按调色板下标取变换后的条目（避免按对象查找）。 */
export function expectedEntryAt(ctx, wx, wy, wz) {
  const p = ctx.placement;
  const local = worldToLocal(p.origin, ctx.sch.size, p.rotation, p.mirror, wx, wy, wz);
  if (!local) return null;
  const [lx, ly, lz] = local;
  if (ctx.layer && !layerShown(ctx.layer, lx, ly, lz)) return { local, entry: null, hidden: true };
  const size = ctx.sch.size;
  const base = blockIndex(size, lx, ly, lz);
  let idx = ctx.sch.layers[0][base];
  if (ctx.liquids && ctx.sch.layers.length > 1) {
    const liquid = ctx.sch.layers[1][base];
    if (liquid >= 0) {
      const li = ctx.sch.palette[liquid];
      const bi = idx >= 0 ? ctx.sch.palette[idx] : null;
      if (!bi || bi.id === 'minecraft:air') idx = liquid;
    }
  }
  return { local, entry: idx >= 0 ? ctx.palette[idx] : { id: 'minecraft:air', states: {} }, rawIndex: idx };
}

export function isAirId(id) {
  return !id || id === 'minecraft:air' || id === 'minecraft:void_air' || id === 'minecraft:cave_air';
}
