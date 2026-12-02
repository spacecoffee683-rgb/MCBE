// 放置几何：局部坐标 <-> 世界坐标、旋转/镜像、层视图。
// 纯逻辑，不依赖 @minecraft/server，方便在 Node 里跑测试。

export function normalizeRotation(rotation) {
  const r = Math.round((Number(rotation) || 0) / 90) * 90;
  return ((r % 360) + 360) % 360;
}

export function rotationSteps(rotation) {
  return normalizeRotation(rotation) / 90;
}

export function normalizeMirror(mirror) {
  const m = String(mirror || 'none').toLowerCase();
  return m === 'x' || m === 'z' ? m : 'none';
}

/** 旋转后整个放置在世界里的包围盒尺寸（x/z 会在 90/270 时互换）。 */
export function worldSize(size, rotation) {
  const odd = rotationSteps(rotation) % 2 === 1;
  return odd ? [size[2], size[1], size[0]] : [size[0], size[1], size[2]];
}

/**
 * 结构局部坐标 -> 相对原点的世界偏移。
 * 约定：先按镜像翻转，再顺时针旋转 rotation 度（俯视，+X 东、+Z 南）。
 */
export function localToWorldOffset(size, rotation, mirror, lx, ly, lz) {
  const [sx, , sz] = size;
  const m = normalizeMirror(mirror);
  let px = m === 'x' ? sx - 1 - lx : lx;
  let pz = m === 'z' ? sz - 1 - lz : lz;
  let dims = [sx, sz];
  const steps = rotationSteps(rotation) % 4;
  for (let i = 0; i < steps; i++) {
    const nx = dims[1] - 1 - pz;
    const nz = px;
    px = nx;
    pz = nz;
    dims = [dims[1], dims[0]];
  }
  return [px, ly, pz];
}

/**
 * 世界坐标 -> 结构局部坐标；不在放置范围内时返回 null。
 */
export function worldToLocal(origin, size, rotation, mirror, wx, wy, wz) {
  const [sx, sy, sz] = size;
  let px = wx - origin[0];
  let pz = wz - origin[2];
  const ly = wy - origin[1];
  if (ly < 0 || ly >= sy) return null;

  let dims = worldSize(size, rotation).slice(0, 3);
  // 先转回未旋转坐标系
  const steps = rotationSteps(rotation) % 4;
  let dx = dims[0];
  let dz = dims[2];
  for (let i = 0; i < steps; i++) {
    const nx = pz;
    const nz = dx - 1 - px;
    px = nx;
    pz = nz;
    const t = dx;
    dx = dz;
    dz = t;
  }
  const m = normalizeMirror(mirror);
  if (m === 'x') px = sx - 1 - px;
  if (m === 'z') pz = sz - 1 - pz;
  if (px < 0 || px >= sx || pz < 0 || pz >= sz) return null;
  return [px, ly, pz];
}

export function localToWorld(origin, size, rotation, mirror, lx, ly, lz) {
  const off = localToWorldOffset(size, rotation, mirror, lx, ly, lz);
  return [origin[0] + off[0], origin[1] + off[1], origin[2] + off[2]];
}

/** 默认层视图：整栋都显示。 */
export const FULL_LAYER = Object.freeze({ axis: 'y', cut: 0, keep: 'low', mode: 'all' });

export function normalizeLayer(layer) {
  const l = { ...FULL_LAYER, ...(layer || {}) };
  l.axis = ['x', 'y', 'z'].includes(l.axis) ? l.axis : 'y';
  l.keep = l.keep === 'high' ? 'high' : 'low';
  l.mode = ['all', 'only', 'upTo'].includes(l.mode) ? l.mode : 'all';
  l.cut = Math.round(Number(l.cut) || 0);
  return l;
}

export function layerShown(layer, lx, ly, lz) {
  const l = normalizeLayer(layer);
  if (l.mode === 'all') return true;
  const v = l.axis === 'x' ? lx : l.axis === 'z' ? lz : ly;
  if (l.mode === 'only') return v === l.cut;
  return l.keep === 'low' ? v <= l.cut : v >= l.cut;
}

export function layerLabel(layer, size) {
  const l = normalizeLayer(layer);
  if (l.mode === 'all') return '全部';
  const max = (l.axis === 'x' ? size[0] : l.axis === 'z' ? size[2] : size[1]) - 1;
  const cut = Math.max(0, Math.min(max, l.cut));
  const mode = l.mode === 'only' ? '仅此层' : l.keep === 'low' ? '到此层为止(低侧)' : '到此层为止(高侧)';
  return `${l.axis.toUpperCase()}=${cut} ${mode}`;
}
