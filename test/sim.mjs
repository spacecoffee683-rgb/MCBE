// 离线模拟测试：用内存世界验证解码、坐标变换、分类与修复闭环。
// 运行: node test/sim.mjs
import assert from 'node:assert/strict';

import { SCHEMATIC as TOWER } from '../pack/scripts/data/drowned_tower.js';
import { SCHEMATIC as VILLAGE } from '../pack/scripts/data/village.js';
import { decodeSchematic, blockIndex, expectedEntryAt, makeContext, isAirId } from '../pack/scripts/core/schematic.js';
import { classify, buildIgnoreStates, KIND, isSuspicious, matchRatio } from '../pack/scripts/core/verify.js';
import {
  localToWorld, worldToLocal, worldSize, layerShown, localToWorldOffset,
} from '../pack/scripts/core/placement.js';
import { transformStates } from '../pack/scripts/core/states.js';

let checks = 0;
function ok(name, cond, extra = '') {
  checks++;
  if (!cond) {
    console.error(`FAIL ${name} ${extra}`);
    process.exitCode = 1;
  } else {
    console.log(`ok   ${name}`);
  }
}

// ---------------------------------------------------------------- 1. 解码
const tower = decodeSchematic(TOWER);
ok('溺尸塔尺寸', JSON.stringify(tower.size) === '[64,20,64]', JSON.stringify(tower.size));
ok('溺尸塔层数', tower.layers.length === 2, String(tower.layers.length));
ok('溺尸塔总格数', tower.layers[0].length === 64 * 20 * 64);
ok('索引顺序(实测值)', blockIndex(tower.size, 44, 2, 0) === 56448, String(blockIndex(tower.size, 44, 2, 0)));
ok('索引0是结构方块', tower.palette[tower.layers[0][0]].id === 'minecraft:structure_block');

const village = decodeSchematic(VILLAGE);
ok('村庄 720 格', village.layers[0].length === 720);
ok('村庄索引8是结构方块', village.palette[village.layers[0][8]].id === 'minecraft:structure_block',
  village.palette[village.layers[0][8]].id);

// ---------------------------------------------------------------- 2. 坐标往返
{
  const size = [5, 3, 7];
  let bad = 0;
  for (const rot of [0, 90, 180, 270]) {
    for (const mirror of ['none', 'x', 'z']) {
      for (const [lx, ly, lz] of [[0, 0, 0], [4, 0, 0], [0, 0, 6], [4, 2, 6], [2, 1, 3]]) {
        const w = localToWorld([0, 0, 0], size, rot, mirror, lx, ly, lz);
        const back = worldToLocal([0, 0, 0], size, rot, mirror, w[0], w[1], w[2]);
        if (!back || back[0] !== lx || back[1] !== ly || back[2] !== lz) {
          bad++;
          if (bad < 4) console.error('  往返失败', { rot, mirror, lx, ly, lz, w, back });
        }
      }
    }
  }
  ok('世界坐标往返一致(12 组合)', bad === 0, `bad=${bad}`);
}

ok('旋转 90 后的包围盒', JSON.stringify(worldSize([5, 3, 7], 90)) === '[7,3,5]');
ok('旋转 180 后的包围盒', JSON.stringify(worldSize([5, 3, 7], 180)) === '[5,3,7]');

{
  // 顺时针 90°：北(-Z) 应变成东(+X)
  const off = localToWorldOffset([4, 1, 4], 90, 'none', 0, 0, 0);
  ok('原点旋转到东北角', JSON.stringify(off) === '[3,0,0]', JSON.stringify(off));
}

// ---------------------------------------------------------------- 3. 状态变换
{
  const base = { weirdo_direction: 3, upside_down_bit: 0 }; // 北
  const once = transformStates(base, 90, 'none').states;
  ok('楼梯 北->东', once.weirdo_direction === 0, JSON.stringify(once));
  const twice = transformStates(once, 90, 'none').states;
  ok('楼梯 东->南', twice.weirdo_direction === 2, JSON.stringify(twice));
  const four = transformStates(
    transformStates(transformStates(transformStates(base, 90, 'none').states, 90, 'none').states, 90, 'none').states,
    90, 'none',
  ).states;
  ok('旋转四次回到原状', four.weirdo_direction === 3, JSON.stringify(four));

  const mirrored = transformStates({ facing_direction: 5, corner: 'north_east' }, 0, 'x').states;
  ok('镜像 东->西', mirrored.facing_direction === 4, JSON.stringify(mirrored));
  ok('镜像 角 东北->西北', mirrored.corner === 'north_west', mirrored.corner);

  const axis = transformStates({ pillar_axis: 'x' }, 90, 'none').states;
  ok('轴向 x->z', axis.pillar_axis === 'z');
  const axisBack = transformStates({ pillar_axis: 'x' }, 180, 'none').states;
  ok('轴向 180 不变', axisBack.pillar_axis === 'x');

  const unknown = transformStates({ direction: 2 }, 90, 'none');
  ok('未知方向状态会被标记', unknown.unknown.includes('direction'), JSON.stringify(unknown));
}

// ---------------------------------------------------------------- 4. 内存世界
const world = new Map();
const key = (x, y, z) => `${x},${y},${z}`;
const getBlock = (x, y, z) => world.get(key(x, y, z)) || { id: 'minecraft:air', states: {} };
const setBlock = (x, y, z, b) => world.set(key(x, y, z), b);

function buildFromSchematic(sch, placement) {
  const ctx = makeContext(sch, placement);
  const size = worldSize(sch.size, placement.rotation);
  for (let x = 0; x < size[0]; x++) {
    for (let y = 0; y < size[1]; y++) {
      for (let z = 0; z < size[2]; z++) {
        const wx = placement.origin[0] + x;
        const wy = placement.origin[1] + y;
        const wz = placement.origin[2] + z;
        const hit = expectedEntryAt(ctx, wx, wy, wz);
        const entry = hit && hit.entry ? hit.entry : { id: 'minecraft:air', states: {} };
        setBlock(wx, wy, wz, { id: entry.id, states: { ...entry.states } });
      }
    }
  }
  return ctx;
}

function scan(ctx, placement) {
  const ignore = buildIgnoreStates({});
  const stats = { correct: 0, missing: 0, wrongBlock: 0, wrongState: 0, extra: 0, hidden: 0, skipped: 0, scanned: 0 };
  const errors = [];
  const size = worldSize(ctx.sch.size, placement.rotation);
  for (let x = 0; x < size[0]; x++) {
    for (let y = 0; y < size[1]; y++) {
      for (let z = 0; z < size[2]; z++) {
        const wx = placement.origin[0] + x;
        const wy = placement.origin[1] + y;
        const wz = placement.origin[2] + z;
        const hit = expectedEntryAt(ctx, wx, wy, wz);
        if (!hit) continue;
        if (hit.hidden) { stats.hidden++; continue; }
        const actual = getBlock(wx, wy, wz);
        const res = classify(hit.entry, actual, ignore);
        stats[res.kind]++;
        stats.scanned++;
        if (res.kind !== KIND.correct && res.kind !== KIND.skipped) {
          errors.push({ x: wx, y: wy, z: wz, kind: res.kind, expected: hit.entry, actual });
        }
      }
    }
  }
  return { stats, errors };
}

// ---------------------------------------------------------------- 5. 整栋已建成 -> 零错误
const placement = { origin: [0, 64, 0], rotation: 0, mirror: 'none', layer: null, liquids: true };
world.clear();
const ctx = buildFromSchematic(tower, placement);
{
  const { stats } = scan(ctx, placement);
  ok('已建成时缺失=0', stats.missing === 0, String(stats.missing));
  ok('已建成时错方块=0', stats.wrongBlock === 0, String(stats.wrongBlock));
  ok('已建成时错状态=0', stats.wrongState === 0, String(stats.wrongState));
  ok('已建成时多余=0', stats.extra === 0, String(stats.extra));
  ok('正确格数≈非空气方块', stats.correct >= 3500, String(stats.correct));
  console.log('   统计:', stats);
}

// ---------------------------------------------------------------- 6. 扰动 -> 分类准确
{
  // 找 3 个非空气格挖掉
  const solids = [];
  for (const [k, v] of world) {
    if (!isAirId(v.id) && v.id !== 'minecraft:structure_block' && solids.length < 3) solids.push(k);
  }
  for (const k of solids) {
    const [x, y, z] = k.split(',').map(Number);
    setBlock(x, y, z, { id: 'minecraft:air', states: {} });
  }
  // 改一个有方向状态的方块的朝向（塔里没有楼梯，用按钮/活板门这类）
  let stairKey = null;
  let stairState = null;
  for (const [k, v] of world) {
    const st = Object.keys(v.states || {}).find((n) => /direction|facing|corner|axis/.test(n));
    if (st && v.id !== 'minecraft:air' && v.id !== 'minecraft:structure_block') {
      stairKey = k;
      stairState = st;
      break;
    }
  }
  if (stairKey) {
    const [x, y, z] = stairKey.split(',').map(Number);
    const b = getBlock(x, y, z);
    const states = { ...b.states };
    const cur = states[stairState];
    states[stairState] = typeof cur === 'number' ? (cur + 1) % 6 : (cur === 'north' ? 'south' : 'north');
    setBlock(x, y, z, { id: b.id, states });
    console.log(`   扰动方块 ${b.id} 的 ${stairState}: ${cur} -> ${states[stairState]}`);
  }
  // 在一个空气格里塞石头
  let airKey = null;
  for (const [k, v] of world) {
    if (v.id === 'minecraft:air') {
      const [x, y, z] = k.split(',').map(Number);
      const hit = expectedEntryAt(ctx, x, y, z);
      if (hit && hit.entry && hit.entry.id === 'minecraft:air') { airKey = k; break; }
    }
  }
  if (airKey) {
    const [x, y, z] = airKey.split(',').map(Number);
    setBlock(x, y, z, { id: 'minecraft:stone', states: {} });
  }

  const { stats, errors } = scan(ctx, placement);
  ok('挖掉 3 格 -> 缺失 3', stats.missing === 3, String(stats.missing));
  ok('改朝向 -> 至少有 1 个状态错', stats.wrongState >= 1, String(stats.wrongState));
  ok('塞石头 -> 多余 1', stats.extra === 1, String(stats.extra));

  // 修复：把所有错误格写回蓝图期望
  const ignore = buildIgnoreStates({});
  for (const e of errors) {
    const target = e.expected && !isAirId(e.expected.id) ? e.expected : { id: 'minecraft:air', states: {} };
    setBlock(e.x, e.y, e.z, { id: target.id, states: { ...(target.states || {}) } });
  }
  const after = scan(ctx, placement);
  ok('修复后缺失=0', after.stats.missing === 0, String(after.stats.missing));
  ok('修复后错方块=0', after.stats.wrongBlock === 0);
  ok('修复后错状态=0', after.stats.wrongState === 0);
  ok('修复后多余=0', after.stats.extra === 0);
}

// ---------------------------------------------------------------- 7. 层视图
{
  const layer = { axis: 'y', cut: 5, keep: 'low', mode: 'only' };
  ok('仅第5层: y=5 显示', layerShown(layer, 0, 5, 0) === true);
  ok('仅第5层: y=4 隐藏', layerShown(layer, 0, 4, 0) === false);
  const upto = { axis: 'y', cut: 5, keep: 'low', mode: 'upTo' };
  ok('到此层: y=3 显示', layerShown(upto, 0, 3, 0) === true);
  ok('到此层: y=6 隐藏', layerShown(upto, 0, 6, 0) === false);
  const high = { axis: 'y', cut: 5, keep: 'high', mode: 'upTo' };
  ok('高侧: y=6 显示', layerShown(high, 0, 6, 0) === true);
  ok('高侧: y=3 隐藏', layerShown(high, 0, 3, 0) === false);
}

// ---------------------------------------------------------------- 8. 旋转 90° 放置：位置与状态同时变换
{
  world.clear();
  const p90 = { origin: [200, 64, 200], rotation: 90, mirror: 'none', layer: null, liquids: true };
  const ctx90 = buildFromSchematic(tower, p90);
  const { stats } = scan(ctx90, p90);
  ok('旋转 90° 自建自检零缺失', stats.missing === 0 && stats.wrongBlock === 0 && stats.wrongState === 0,
    JSON.stringify(stats));
  ok('旋转后包围盒正确', JSON.stringify(worldSize(tower.size, 90)) === '[64,20,64]');
}

// ---------------------------------------------------------------- 9. 村庄小结构
{
  world.clear();
  const pv = { origin: [10, 64, 10], rotation: 0, mirror: 'none', layer: null, liquids: true };
  const cv = buildFromSchematic(village, pv);
  const { stats } = scan(cv, pv);
  ok('村庄自建自检零缺失', stats.missing === 0 && stats.wrongBlock === 0 && stats.wrongState === 0,
    JSON.stringify(stats));
}

// ---------------------------------------------------------------- 10. -1 视为空气
{
  const synthetic = decodeSchematic({
    id: 'syn', name: 'syn', size: [2, 1, 2],
    palette: [{ i: 'minecraft:stone', s: {} }],
    layers: [[-1, 4]],
  });
  const ctx2 = makeContext(synthetic, { origin: [0, 0, 0], rotation: 0, mirror: 'none', liquids: false });
  const hit = expectedEntryAt(ctx2, 1, 0, 1);
  ok('-1 解成空气', hit && hit.entry && hit.entry.id === 'minecraft:air', JSON.stringify(hit && hit.entry));
  const res = classify(hit.entry, { id: 'minecraft:stone', states: {} }, buildIgnoreStates({}));
  ok('空气格上有方块 -> 多余', res.kind === KIND.extra, res.kind);
}

// ---------------------------------------------------------------- 11. 原点没对齐的保护
{
  ok('正常进度不触发保护', !isSuspicious({ scanned: 1000, correct: 900 }));
  ok('几乎全错触发保护', isSuspicious({ scanned: 1000, correct: 10 }));
  ok('样本太小不触发', !isSuspicious({ scanned: 100, correct: 0 }));
  ok('比例计算', Math.abs(matchRatio({ scanned: 200, correct: 50 }) - 0.25) < 1e-9);
}

console.log(`\n${checks} 项检查完成${process.exitCode ? '，有失败' : '，全部通过'}`);
