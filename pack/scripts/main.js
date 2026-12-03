// 蓝图助手 Blueprint+ —— 挂在 Lamium 蓝图数据上的本地世界核对 / 纠错 / 轻松放置
//
// 设计取舍：
//  * Bedrock 脚本没有文件读写，所以 .mcstructure 在打包前被转成 JS 数据模块（tools/mcstructure2pack.py）。
//  * 所有方块操作都走 @minecraft/server 的 getBlock / setPermutation，属于服务端行为，
//    只在本机世界或自己开的服务器有效；第三方服务器请用原生插件的路线。
//  * 指令走聊天（!bp ...）与 /scriptevent bpp:...，不依赖作弊开关。

import { world, system, BlockPermutation, ItemStack, CustomCommandParamType } from '@minecraft/server';
import { ActionFormData, ModalFormData } from '@minecraft/server-ui';

import { SCHEMATICS } from './data/registry.js';
import { decodeSchematic, expectedEntryAt, makeContext, isAirId } from './core/schematic.js';
import { classify, buildIgnoreStates, KIND, isSuspicious, matchRatio } from './core/verify.js';
import {
  worldSize, normalizeRotation, normalizeMirror, normalizeLayer, layerLabel, FULL_LAYER,
} from './core/placement.js';
import { findUnknownStates } from './core/states.js';
import { isSelector, makeSelector, exportRegion, validateSelection, normalizeSelection } from './core/selection.js';

const PROP = 'bpp:state';
const VERSION = '0.3.0';

// 原生插件（BlueprintPlusNative）把 Lamium 的放置写进这些计分板目标，
// 行为包读出来即可跟随客户端虚影移动（Alt+滚轮挪完不用再手动对齐）。
const SYNC_OBJECTIVES = ['bppx', 'bppy', 'bppz', 'bpprot', 'bppmirror', 'bppdim', 'bppfile'];
const SYNC_SETTINGS = [
  { objective: 'bppeasy', option: 'easyPlace', label: 'Easy Place' },
  { objective: 'bppguard', option: 'guard', label: '越界还原' },
  { objective: 'bppauto', option: 'autoPlace', label: '空手自动放置' },
  { objective: 'bpphold', option: 'holdRepeat', label: '长按连续放置' },
];
const SYNC_PLAYER = 'bpp:state';
let lastSyncKey = '';
let lastSettingsKey = '';

// ---------------------------------------------------------------- 状态

const DEFAULT_OPTIONS = {
  liquids: true,
  removeExtra: false,
  easyPlace: true,
  easyType: false,
  ignoreSignal: false,
  ignoreGrowth: false,
  protectContainers: true,
  // Easy Place 相关
  autoPlace: true,   // 空手右键按蓝图自动放置
  guard: true,       // 蓝图期望空气的位置被放上方块时还原
  holdRepeat: true,  // 长按右键连续放置
  consume: true,     // 自动放置消耗背包材料
  showBox: true,     // 显示选区白框
  selectionMode: false, // 选区模式：开启后手持木剑左键设 A、右键设 B
};

const PROTECTED = new Set([
  'minecraft:chest', 'minecraft:trapped_chest', 'minecraft:barrel', 'minecraft:shulker_box',
  'minecraft:undyed_shulker_box', 'minecraft:hopper', 'minecraft:furnace', 'minecraft:blast_furnace',
  'minecraft:smoker', 'minecraft:brewing_stand', 'minecraft:dispenser', 'minecraft:dropper',
  'minecraft:bedrock', 'minecraft:barrier', 'minecraft:command_block', 'minecraft:structure_block',
  'minecraft:structure_void', 'minecraft:jigsaw', 'minecraft:spawner',
]);

function defaultState() {
  return {
    version: VERSION,
    schematicId: null,
    origin: null,
    rotation: 0,
    mirror: 'none',
    layer: { ...FULL_LAYER },
    dimensionId: null,
    options: { ...DEFAULT_OPTIONS },
    stats: null,
    selection: { a: null, b: null, active: 'a', axis: 0 },
    lastStructure: null,
  };
}

let state = defaultState();
let schemaCache = new Map();
let ctxCache = { key: '', ctx: null };
let job = null;
let lastErrors = [];

function loadState() {
  try {
    const raw = world.getDynamicProperty(PROP);
    if (typeof raw === 'string' && raw.length > 2) {
      const parsed = JSON.parse(raw);
      state = { ...defaultState(), ...parsed };
      state.options = { ...DEFAULT_OPTIONS, ...(parsed.options || {}) };
      state.layer = normalizeLayer(parsed.layer);
    }
  } catch (err) {
    console.warn('[蓝图助手] 读取存档状态失败: ' + err);
  }
}

function saveState() {
  try {
    world.setDynamicProperty(PROP, JSON.stringify(state));
  } catch (err) {
    console.warn('[蓝图助手] 保存状态失败: ' + err);
  }
}

function getSchematic(id) {
  const meta = SCHEMATICS.find((s) => s.id === id);
  if (!meta) return null;
  if (!schemaCache.has(id)) schemaCache.set(id, decodeSchematic(meta.data));
  return { meta, sch: schemaCache.get(id) };
}

function placementOf(player) {
  if (!state.schematicId || !state.origin) return null;
  return {
    origin: state.origin,
    rotation: normalizeRotation(state.rotation),
    mirror: normalizeMirror(state.mirror),
    layer: state.layer,
    liquids: state.options.liquids,
    dimensionId: state.dimensionId,
  };
}

function getContext() {
  const found = getSchematic(state.schematicId);
  const placement = placementOf(null);
  if (!found || !placement) return null;
  const key = [state.schematicId, state.origin.join(','), placement.rotation, placement.mirror,
    JSON.stringify(state.layer), state.options.liquids].join('|');
  if (ctxCache.key !== key) {
    ctxCache = { key, ctx: makeContext(found.sch, placement) };
  }
  return ctxCache.ctx;
}

// ---------------------------------------------------------------- 方块读写

function readBlock(dim, x, y, z) {
  const block = dim.getBlock({ x, y, z });
  if (!block) return null;
  try {
    return { id: block.typeId, states: block.permutation.getAllStates() };
  } catch (err) {
    return { id: block.typeId, states: {} };
  }
}

function resolvePermutation(entry) {
  try {
    return BlockPermutation.resolve(entry.id, entry.states || {});
  } catch (err) {
    try {
      return BlockPermutation.resolve(entry.id);
    } catch (err2) {
      return undefined;
    }
  }
}

function writeBlock(dim, x, y, z, entry) {
  const block = dim.getBlock({ x, y, z });
  if (!block) return false;
  if (isAirId(entry.id)) {
    try {
      block.setType('minecraft:air');
      return true;
    } catch (err) {
      return false;
    }
  }
  const perm = resolvePermutation(entry);
  if (!perm) return false;
  try {
    block.setPermutation(perm);
    return true;
  } catch (err) {
    return false;
  }
}

// ---------------------------------------------------------------- 扫描任务

function boxFor(player, radius) {
  const ctx = getContext();
  if (!ctx) return null;
  const size = worldSize(ctx.sch.size, ctx.placement.rotation);
  const o = ctx.placement.origin;
  const p = player.location;
  const r = Math.max(4, Math.min(96, radius | 0));
  const min = [Math.max(o[0], Math.floor(p.x) - r), Math.max(o[1], Math.floor(p.y) - r),
    Math.max(o[2], Math.floor(p.z) - r)];
  const max = [Math.min(o[0] + size[0] - 1, Math.floor(p.x) + r),
    Math.min(o[1] + size[1] - 1, Math.floor(p.y) + r),
    Math.min(o[2] + size[2] - 1, Math.floor(p.z) + r)];
  if (min[0] > max[0] || min[1] > max[1] || min[2] > max[2]) return null;
  return { min, max, volume: (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1) };
}

function startJob(kind, player, radius, force) {
  const ctx = getContext();
  if (!ctx) {
    player.sendMessage('§c还没有加载蓝图：先 !bp load <编号>');
    return;
  }
  if (ctx.placement.dimensionId && player.dimension.id !== ctx.placement.dimensionId) {
    player.sendMessage(`§c蓝图在 ${ctx.placement.dimensionId}，你现在在 ${player.dimension.id}`);
    return;
  }
  const box = boxFor(player, radius);
  if (!box) {
    player.sendMessage('§e这个范围里没有蓝图（离放置点太远，或半径太小）');
    return;
  }
  const unknown = findUnknownStates(ctx.sch.palette.map((e) => ({ states: e.states })),
    ctx.placement.rotation, ctx.placement.mirror);
  if (unknown.length && (ctx.placement.rotation || ctx.placement.mirror !== 'none')) {
    player.sendMessage(`§e注意：有 ${unknown.length} 种状态无法安全旋转（${unknown.slice(0, 4).join(', ')}），`
      + '相关方块可能被判为状态错。建议把旋转/镜像设回 0。');
  }
  job = {
    kind,
    player,
    dim: player.dimension,
    box,
    phase: 'scan',
    cursor: [...box.min],
    stats: { correct: 0, missing: 0, wrongBlock: 0, wrongState: 0, extra: 0, hidden: 0, skipped: 0, scanned: 0 },
    ignore: buildIgnoreStates(state.options),
    edits: [],
    errors: [],
    force: !!force,
    tick: 0,
    startedAt: Date.now(),
  };
  player.sendMessage(`§b开始${kind === 'check' ? '核对' : kind === 'build' ? '自动放置' : '修复'}§r：`
    + `范围 ${box.volume} 格`);
}

function stopJob(player, silent) {
  if (!job) return false;
  const j = job;
  job = null;
  if (!silent && player) player.sendMessage('§e已停止当前任务');
  return true;
}

function stepJob() {
  if (!job) return;
  const j = job;
  const ctx = getContext();
  if (!ctx) { job = null; return; }
  j.tick++;

  // 阶段 1：扫描
  if (j.phase === 'scan') {
    const budget = 2048;
    let done = 0;
    while (done < budget) {
      const [x, y, z] = j.cursor;
      const hit = expectedEntryAt(ctx, x, y, z);
      if (hit && !hit.hidden) {
        const actual = readBlock(j.dim, x, y, z);
        if (!actual) {
          j.stats.skipped++;
        } else {
          const res = classify(hit.entry, actual, j.ignore);
          j.stats[res.kind] = (j.stats[res.kind] || 0) + 1;
          j.stats.scanned++;
          if (res.kind !== KIND.correct && res.kind !== KIND.skipped && res.kind !== KIND.hidden) {
            if (j.errors.length < 512) {
              j.errors.push({ x, y, z, kind: res.kind, expected: hit.entry?.id || 'minecraft:air', actual: actual.id });
            }
            const shouldFix = j.kind !== 'check'
              && !(res.kind === KIND.extra && !state.options.removeExtra)
              && (j.kind !== 'build' || res.kind === KIND.missing);
            if (shouldFix) {
              const target = hit.entry && !isAirId(hit.entry.id)
                ? { id: hit.entry.id, states: hit.entry.states }
                : { id: 'minecraft:air', states: {} };
              const protectedBlock = state.options.protectContainers
                && (PROTECTED.has(target.id) || PROTECTED.has(actual.id));
              if (!protectedBlock) j.edits.push({ x, y, z, target, kind: res.kind });
            }
          }
        }
      } else if (hit && hit.hidden) {
        j.stats.hidden++;
      }
      done++;
      // 推进游标
      j.cursor[2]++;
      if (j.cursor[2] > j.box.max[2]) {
        j.cursor[2] = j.box.min[2];
        j.cursor[1]++;
        if (j.cursor[1] > j.box.max[1]) {
          j.cursor[1] = j.box.min[1];
          j.cursor[0]++;
          if (j.cursor[0] > j.box.max[0]) {
            j.phase = 'write';
            break;
          }
        }
      }
    }
    if (j.phase === 'scan') return;
    lastErrors = j.errors;
    reportScan(j);
    if (j.kind === 'check') {
      if (isSuspicious(j.stats)) {
        j.player.sendMessage('§e提示：几乎没有格子对得上，原点或旋转可能没对齐。'
          + '用 !bp here 对准蓝图角落，或 !bp nudge 微调后再看。');
      }
      finishJob(j);
      return;
    }
    if (!j.force && isSuspicious(j.stats)) {
      const pct = Math.round(matchRatio(j.stats) * 100);
      j.player.sendMessage([
        `§c已中止写入：只有 ${pct}% 的格子对得上，原点/旋转多半不对。`,
        '§7如果在游戏里用 Alt+滚轮挪过 Lamium 的虚影，这个包不会跟着动：',
        '§7  1) 站到蓝图角落，准星对准那个方块，输入 §f!bp here',
        '§7  2) 或手持蓝图标尺右键方块锚定、潜行右键按面挪 1 格',
        '§7  3) 也可以 §f!bp nudge x y z§7 按你挪动的格数平移',
        `§7确认原点无误后：§f!bp ${j.kind} force`,
      ].join('\n'));
      job = null;
      return;
    }
    if (j.edits.length === 0) {
      finishJob(j, '§a没有需要改动的方块');
      return;
    }
    j.player.sendMessage(`§b需要修改 ${j.edits.length} 格，开始写入…`);
    return;
  }

  // 阶段 2：写入
  const perTick = j.kind === 'build' ? 12 : 24;
  let n = 0;
  while (n < perTick && j.edits.length) {
    const e = j.edits.shift();
    if (writeBlock(j.dim, e.x, e.y, e.z, e.target)) n++;
  }
  if (j.edits.length === 0) {
    finishJob(j, `§a已修改 ${n} 格`);
  } else if (j.tick % 20 === 0) {
    j.player.onScreenDisplay?.setActionBar?.(`§b修复中… 剩余 ${j.edits.length}`);
  }
}

function reportScan(j) {
  const s = j.stats;
  const wrong = (s.wrongBlock || 0) + (s.wrongState || 0) + (s.missing || 0);
  const msg = [
    `§b核对结果§r：正确 §a${s.correct || 0}§r / 缺失 §c${s.missing || 0}§r / `
      + `错方块 §c${s.wrongBlock || 0}§r / 错状态 §e${s.wrongState || 0}§r / 多余 §6${s.extra || 0}§r`,
    `扫描 ${s.scanned} 格，跳过 ${s.skipped}（未加载区块或结构方块），隐藏层 ${s.hidden}`,
  ];
  j.player.sendMessage(msg.join('\n'));
  state.stats = s;
  saveState();
  if (wrong === 0 && (s.extra || 0) === 0) j.player.sendMessage('§a没有发现错误');
}

function finishJob(j, extra) {
  if (extra) j.player.sendMessage(extra);
  job = null;
}

// ---------------------------------------------------------------- 轻松放置（放置即纠错）

function correctOne(player, pos) {
  const ctx = getContext();
  if (!ctx) return;
  if (ctx.placement.dimensionId && player.dimension.id !== ctx.placement.dimensionId) return;
  const hit = expectedEntryAt(ctx, pos.x, pos.y, pos.z);
  if (!hit || hit.hidden || !hit.entry) return;
  const actual = readBlock(player.dimension, pos.x, pos.y, pos.z);
  if (!actual) return;
  const ignore = buildIgnoreStates(state.options);
  const res = classify(hit.entry, actual, ignore);
  if (res.kind === KIND.correct || res.kind === KIND.skipped || res.kind === KIND.hidden) return;

  // 只做“同种方块的状态纠正”和“多余方块清除”；
  // 换种类/补缺失涉及材料，交给 /bpp:fix，避免凭空生成方块。
  let target = null;
  if (res.kind === KIND.wrongState) target = hit.entry;
  else if (res.kind === KIND.extra && state.options.removeExtra) target = { id: 'minecraft:air', states: {} };
  if (!target) return;
  if (state.options.protectContainers && (PROTECTED.has(target.id) || PROTECTED.has(actual.id))) return;

  const replacedId = isAirId(actual.id) ? null : actual.id;
  if (writeBlock(player.dimension, pos.x, pos.y, pos.z, target)) {
    // 替换掉的是玩家放的另一种方块时，把它还回去
    if (replacedId && replacedId !== target.id && !isCreative(player)) refundItem(player, replacedId);
    player.onScreenDisplay?.setActionBar?.(`§b蓝图已纠正：${target.id}`);
  }
}

const FACE_OFFSET = {
  Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1],
  East: [1, 0, 0], West: [-1, 0, 0],
};

function isWand(stack) {
  return !!stack && stack.typeId === 'minecraft:stick' && String(stack.nameTag || '').includes('蓝图标尺');
}

/** 蓝图标尺：右键锚定原点，潜行右键沿点击面平移 1 格。 */
function handleWand(player, block, face) {
  const off = FACE_OFFSET[face] || [0, 0, 0];
  const loc = block.location;
  if (!state.origin) state.origin = [0, 0, 0];
  if (player.isSneaking) {
    state.origin = [
      state.origin[0] + off[0],
      state.origin[1] + off[1],
      state.origin[2] + off[2],
    ];
    player.sendMessage(`§a原点微调至 ${fmtPos(state.origin)}`);
  } else {
    state.origin = [Math.floor(loc.x), Math.floor(loc.y), Math.floor(loc.z)];
    player.sendMessage(`§a原点锚定到 ${fmtPos(state.origin)}`);
  }
  state.dimensionId = player.dimension.id;
  saveState();
}

// ---------------------------------------------------------------- 选区导出

/** 选区模式下如果没木剑就发一把 */
function ensureSword(player) {
  try {
    const container = inventoryOf(player);
    if (!container) return;
    for (let i = 0; i < container.size; i++) {
      const stack = container.getItem(i);
      if (stack && stack.typeId === 'minecraft:wooden_sword') return;
    }
    container.addItem(makeSelector());
    player.sendMessage('§a已发一把木剑：左键设点 A，右键设点 B');
  } catch (err) {
    // 拿不到物品栏就静默
  }
}

function giveSelectorItem(player) {
  const container = inventoryOf(player);
  if (!container) {
    player.sendMessage('§c拿不到物品栏');
    return;
  }
  try {
    container.addItem(makeSelector());
    player.sendMessage('§a已给你木剑：左键设点 A，右键设点 B 并弹出预览');
  } catch (err) {
    player.sendMessage('§c物品栏满了');
  }
}

function exportSelection(player, name) {
  const sel = state.selection || { a: null, b: null };
  const valid = validateSelection(sel.a, sel.b);
  if (!valid.ok) {
    player.sendMessage('§e' + valid.error);
    return;
  }

  // 交给原生插件写文件：脚本这版引擎只把结构存进世界数据库，不产生 .mcstructure
  const seq = Math.floor(Date.now() % 1000000000);
  const dimIndex = state.dimensionId === 'nether' ? 1 : state.dimensionId === 'the_end' ? 2 : 0;
  setScoreValue('bppax', sel.a.x);
  setScoreValue('bppay', sel.a.y);
  setScoreValue('bppaz', sel.a.z);
  setScoreValue('bppbx', sel.b.x);
  setScoreValue('bppby', sel.b.y);
  setScoreValue('bppbz', sel.b.z);
  setScoreValue('bppdim', dimIndex);
  setScoreValue('bppxres', 0);
  setScoreValue('bppreq', seq);

  state.lastStructure = name || `bpp_${seq}`;
  state.lastExportReq = seq;
  state.lastExportRes = 0;
  saveState();

  let readBack = 'n/a';
  try {
    readBack = world.scoreboard.getObjective('bppreq')?.getScore(SYNC_PLAYER);
  } catch (err) {
    readBack = 'err:' + err;
  }
  player.sendMessage(`§a已提交导出：${valid.size.x}×${valid.size.y}×${valid.size.z}（${valid.volume} 格）`);
  player.sendMessage(`§7调试：bppreq=${seq} 读回=${readBack}`);
  player.sendMessage('§7插件会在 1 秒内写出 .mcstructure 到 mods/Lamium/schematics');
}

/** 命名表单：确认后再真正写文件 */
function openSelectionNameForm(player) {
  const sel = state.selection || { a: null, b: null };
  const valid = validateSelection(sel.a, sel.b);
  if (!valid.ok) {
    player.sendMessage('§e' + valid.error);
    return;
  }
  const suggested = `bpp_${Date.now()}`;
  const form = new ModalFormData()
    .title('保存选区')
    .label(`尺寸：${valid.size.x}×${valid.size.y}×${valid.size.z}（${valid.volume} 格）\nA ${fmtPos(sel.a)}   B ${fmtPos(sel.b)}`)
    .textField('名称', '字母 / 数字 / 下划线', { defaultValue: suggested })
    .submitButton('导出 .mcstructure');

  form.show(player).then((res) => {
    if (res.canceled) return;
    const rawName = Array.isArray(res.formValues) ? res.formValues : [];
    const name = rawName.map((v) => String(v ?? '').trim()).filter((s) => s.length > 0).pop() || suggested;
    exportSelection(player, name);
  }).catch((err) => {
    console.warn('[蓝图助手] 命名表单失败: ' + err);
  });
}

/** 选区预览 / 微调：显示并允许修改 A、B 的六个坐标 */
function openSelectionEditor(player) {
  if (!state.selection) state.selection = { a: null, b: null };
  const a = state.selection.a || { x: 0, y: 64, z: 0 };
  const b = state.selection.b || { x: 0, y: 64, z: 0 };
  const valid = validateSelection(state.selection.a, state.selection.b);
  const summary = valid.ok
    ? `当前尺寸：${valid.size.x}×${valid.size.y}×${valid.size.z}（${valid.volume} 格）`
    : `⚠ ${valid.error}`;

  const form = new ModalFormData()
    .title('选区预览 / 微调')
    .label(summary)
    .textField('A 点 X', '整数', { defaultValue: String(a.x) })
    .textField('A 点 Y', '整数', { defaultValue: String(a.y) })
    .textField('A 点 Z', '整数', { defaultValue: String(a.z) })
    .textField('B 点 X', '整数', { defaultValue: String(b.x) })
    .textField('B 点 Y', '整数', { defaultValue: String(b.y) })
    .textField('B 点 Z', '整数', { defaultValue: String(b.z) })
    .submitButton('下一步：命名');

  form.show(player).then((res) => {
    if (res.canceled) return;
    // label() 在部分版本会占一个 formValues 槽位（undefined），
    // 所以按「能转成数字的项」收集，而不是按固定下标。
    const raw = Array.isArray(res.formValues) ? res.formValues : [];
    const nums = raw
      .map((v) => (v && typeof v === 'object' ? (v.value ?? v.text) : v))
      .map((v) => String(v ?? '').trim())
      .filter((s) => s.length > 0)
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n));
    console.log('[蓝图助手] 选区表单值: ' + JSON.stringify(res.formValues));
    if (nums.length !== 6) {
      player.sendMessage('§c坐标必须是 6 个数字（收到 ' + nums.length + ' 个）');
      system.run(() => openSelectionEditor(player));
      return;
    }
    const na = { x: Math.trunc(nums[0]), y: Math.trunc(nums[1]), z: Math.trunc(nums[2]) };
    const nb = { x: Math.trunc(nums[3]), y: Math.trunc(nums[4]), z: Math.trunc(nums[5]) };
    const check = validateSelection(na, nb);
    if (!check.ok) {
      player.sendMessage('§e' + check.error);
      system.run(() => openSelectionEditor(player));
      return;
    }
    state.selection = { a: na, b: nb };
    state.dimensionId = player.dimension.id;
    saveState();
    system.run(() => openSelectionNameForm(player));
  }).catch((err) => {
    console.warn('[蓝图助手] 选区表单失败: ' + err);
  });
}

function heldItem(player) {
  try {
    const container = inventoryOf(player);
    if (!container) return undefined;
    return container.getItem(player.selectedSlotIndex);
  } catch (err) {
    return undefined;
  }
}

function setPointA(player, block) {
  if (!state.selection) state.selection = { a: null, b: null };
  state.selection.active = 'a';
  const loc = block.location;
  state.selection.a = { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) };
  state.dimensionId = player.dimension.id;
  saveState();
  player.sendMessage(`§a点 A：${fmtPos(state.selection.a)}（N 切轴，[ ] 微调）`);
}

function setPointB(player, block) {
  if (!state.selection) state.selection = { a: null, b: null };
  state.selection.active = 'b';
  const loc = block.location;
  state.selection.b = { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) };
  state.dimensionId = player.dimension.id;
  saveState();
  const valid = validateSelection(state.selection.a, state.selection.b);
  if (!valid.ok) {
    player.sendMessage('§e点 B：' + valid.error);
    openSelectionEditor(player);
    return;
  }
  player.sendMessage(`§a点 B：${fmtPos(state.selection.b)}  选区 ${valid.size.x}×${valid.size.y}×${valid.size.z}（${valid.volume} 格）`);
  openSelectionEditor(player);
}

let lastSelectAt = 0;

// 左键：设置 A 点。取消这次破坏，避免真的挖掉方块。
function installSelectionTool() {
  try {
    world.beforeEvents.playerBreakBlock.subscribe((ev) => {
      if (!state.options.selectionMode) return;
      if (!isSelector(heldItem(ev.player))) return;
      ev.cancel = true;
      const block = ev.block;
      system.run(() => {
        try {
          setPointA(ev.player, block);
        } catch (err) {
          console.warn('[蓝图助手] 设点 A 失败: ' + err);
        }
      });
    });
    console.log('[蓝图助手] 选区左键已挂接');
  } catch (err) {
    console.warn('[蓝图助手] 无法挂接 playerBreakBlock: ' + err);
  }
}


function installEasyPlace() {
  try {
    // 手持方块右键时，原版会先放下方块；如果视线里有蓝图虚影，就把这次放置"重定向"到虚影格：
// 还原刚放的方块并返还物品，再在虚影处放正确的方块。效果等同于"右键即按蓝图放置"。
world.afterEvents.playerPlaceBlock.subscribe((ev) => {
  try {
    if (!state.options.easyPlace || !state.options.autoPlace) return;
    const player = ev.player;
    const block = ev.block;
    if (!player || !block) return;
    if (state.options.guard === false) { /* 仍允许重定向 */ }

    const ghost = findGhostTarget(player);
    if (!ghost) return;

    const loc = block.location;
    if (ghost.x === Math.floor(loc.x) && ghost.y === Math.floor(loc.y) && ghost.z === Math.floor(loc.z)) {
      // 位置本来就对，只补状态
      writeBlock(player.dimension, ghost.x, ghost.y, ghost.z, ghost.entry);
      return;
    }

    const placedId = block.typeId;
    system.run(() => {
      // 撤销这一次原版放置
      if (writeBlock(player.dimension, loc.x, loc.y, loc.z, { id: 'minecraft:air', states: {} })) {
        if (!isCreative(player)) refundItem(player, placedId);
      }
      tryEasyPlace(player, { x: ghost.x, y: ghost.y, z: ghost.z });
    });
  } catch (err) {
    console.log('[蓝图助手] redirect 失败: ' + err);
  }
});

world.afterEvents.playerInteractWithBlock.subscribe((ev) => {
  if (state.options.easyPlace) {
    console.log(`[蓝图助手] interact: ${ev.block?.typeId} face=${ev.blockFace} item=${ev.itemStack?.typeId ?? 'none'}`);
  }
      if (isWand(ev.itemStack)) {
        system.run(() => {
          try {
            handleWand(ev.player, ev.block, ev.blockFace);
          } catch (err) {
            console.warn('[蓝图助手] 标尺失败: ' + err);
          }
        });
        return;
      }
      if (!state.options.easyPlace) return;
      const off = FACE_OFFSET[ev.blockFace] || FACE_OFFSET[String(ev.blockFace)];
      if (!off) return;
      const loc = ev.block.location;
      const target = { x: loc.x + off[0], y: loc.y + off[1], z: loc.z + off[2] };
      const emptyHand = !ev.itemStack || ev.itemStack.typeId === 'minecraft:air';

      // 放置发生在交互之后，下一 tick 再读方块
      system.run(() => {
        try {
          if (emptyHand && state.options.autoPlace) {
            tryEasyPlace(ev.player, target);
            return;
          }
          if (state.options.guard) guardPlacement(ev.player, target);
          correctOne(ev.player, target);
        } catch (err) {
          console.warn('[蓝图助手] Easy Place 失败: ' + err);
        }
      });
    });
  } catch (err) {
    console.warn('[蓝图助手] 无法挂接放置事件: ' + err);
  }
}

// ---------------------------------------------------------------- 指令

const HELP = [
  '§b蓝图助手 §7v' + VERSION + '§r —— !bp <子命令>',
  '§f!bp list§7 列出可用蓝图',
  '§f!bp load <编号>§7 载入蓝图（原点用蓝图保存时的位置）',
  '§f!bp here§7 把原点设到准星所指方块；!bp pos x y z 直接指定',
  '§f!bp nudge dx dy dz§7 按格平移原点（Alt+滚轮挪过 Lamium 虚影后用这个对齐）',
  '§f!bp wand§7 发蓝图标尺：右键方块锚定原点，潜行右键按面挪 1 格',
  '§f!bp rot <0|90|180|270>§7 / §f!bp mirror <none|x|z>§7 旋转、镜像',
  '§f!bp layer [all|only|upto] [x|y|z] [n]§7 切片，只看某一层或到某层为止',
  '§f!bp check [半径]§7 只核对，不改方块',
  '§f!bp fix [半径] [force]§7 把错方块/错状态/缺失改回蓝图',
  '§f!bp build [半径] [force]§7 只补缺失的方块（自动放置）',
  '§f!bp easy on|off§7 放置即纠错；§f!bp type on|off§7 连方块种类一起换',
  '§f!bp extra on|off§7 是否把多余方块算作错误并清掉',
  '§f!bp water on|off§7 是否核对水；§f!bp signal on|off§7 是否忽略红石信号',
  '§f!bp tp§7 传送到最近的错误；§f!bp stop§7 停止任务；§f!bp status§7 当前状态',
].join('\n');

function fmtPos(p) {
  return p ? `${p[0]} ${p[1]} ${p[2]}` : '未设置';
}

function handle(player, text) {
  const parts = text.trim().split(/\s+/);
  parts.shift(); // !bp
  const cmd = (parts.shift() || 'help').toLowerCase();
  const arg = parts.map((s) => s.toLowerCase());

  switch (cmd) {
    case 'help':
    case '?':
      player.sendMessage(HELP);
      return;

    case 'menu': {
      openMenu(player);
      return;
    }

    case 'list': {
      const lines = SCHEMATICS.map((s) => `§e${s.id}§r ${s.name}  ${s.size.join('×')}  `
        + `${s.stats.blocks} 方块`);
      player.sendMessage(['§b可用蓝图：', ...lines].join('\n'));
      return;
    }

    case 'load': {
      const id = parts[0];
      const found = id ? getSchematic(id) : null;
      if (!found) {
        player.sendMessage('§c没有这个蓝图。用 !bp list 看编号');
        return;
      }
      state.schematicId = id;
      state.rotation = found.meta.preset?.rotation ?? 0;
      state.mirror = found.meta.preset?.mirror ?? 'none';
      const origin = found.meta.preset?.origin
        || [Math.floor(player.location.x), Math.floor(player.location.y), Math.floor(player.location.z)];
      state.origin = origin;
      state.dimensionId = player.dimension.id;
      state.layer = { ...FULL_LAYER };
      state.stats = null;
      saveState();
      player.sendMessage(`§a已载入 §r${found.meta.name}§r（${found.sch.size.join('×')}），`
        + `原点 ${fmtPos(origin)}，旋转 ${state.rotation}°，镜像 ${state.mirror}\n`
        + '§7用 !bp here 把原点挪到准星处，!bp check 开始核对');
      return;
    }

    case 'here': {
      const hit = player.getBlockFromViewDirection?.({ maxDistance: 32 });
      const loc = hit?.block?.location || player.location;
      state.origin = [Math.floor(loc.x), Math.floor(loc.y), Math.floor(loc.z)];
      state.dimensionId = player.dimension.id;
      saveState();
      player.sendMessage(`§a原点设为 ${fmtPos(state.origin)}`);
      return;
    }

    case 'pos': {
      const nums = parts.slice(0, 3).map(Number);
      if (nums.length !== 3 || nums.some((n) => !Number.isFinite(n))) {
        player.sendMessage('§c用法：!bp pos x y z');
        return;
      }
      state.origin = nums.map((n) => Math.floor(n));
      state.dimensionId = player.dimension.id;
      saveState();
      player.sendMessage(`§a原点设为 ${fmtPos(state.origin)}`);
      return;
    }

    case 'rot': {
      const v = parts[0];
      let next;
      if (v === '+' || v === 'next') next = (normalizeRotation(state.rotation) + 90) % 360;
      else next = normalizeRotation(Number(v));
      state.rotation = next;
      saveState();
      player.sendMessage(`§a旋转 ${next}°`);
      return;
    }

    case 'mirror': {
      state.mirror = normalizeMirror(parts[0]);
      saveState();
      player.sendMessage(`§a镜像 ${state.mirror}`);
      return;
    }

    case 'layer': {
      if (!parts.length || arg[0] === 'off' || arg[0] === 'all') {
        state.layer = { ...FULL_LAYER };
        saveState();
        player.sendMessage('§a层视图：全部');
        return;
      }
      const mode = { only: 'only', one: 'only', upto: 'upTo', up: 'upTo' }[arg[0]] || 'upTo';
      let axis = 'y';
      let cut = 0;
      for (const p of arg.slice(1)) {
        if (p === 'x' || p === 'y' || p === 'z') axis = p;
        else if (Number.isFinite(Number(p))) cut = Number(p);
      }
      const keep = arg.includes('high') ? 'high' : 'low';
      state.layer = normalizeLayer({ axis, cut, keep, mode });
      saveState();
      const size = getSchematic(state.schematicId)?.sch.size || [16, 16, 16];
      player.sendMessage(`§a层视图：${layerLabel(state.layer, size)}`);
      return;
    }

    case 'check':
    case 'fix':
    case 'build': {
      const radius = Number(parts[0]) || 32;
      const force = arg.includes('force');
      stopJob(player, true);
      startJob(cmd, player, radius, force);
      return;
    }

    case 'nudge': {
      const nums = parts.slice(0, 3).map(Number);
      if (nums.length !== 3 || nums.some((n) => !Number.isFinite(n))) {
        player.sendMessage('§c用法：!bp nudge dx dy dz（例如 !bp nudge 0 1 -2）');
        return;
      }
      if (!state.origin) {
        player.sendMessage('§c还没有原点，先 !bp load 或 !bp here');
        return;
      }
      state.origin = state.origin.map((v, i) => v + Math.round(nums[i]));
      saveState();
      player.sendMessage(`§a原点平移至 ${fmtPos(state.origin)}（Δ ${nums.map((n) => Math.round(n)).join(' ')}）`);
      return;
    }

    case 'wand': {
      const inv = player.getComponent('minecraft:inventory');
      const container = inv && inv.container;
      if (!container) {
        player.sendMessage('§c拿不到物品栏');
        return;
      }
      const stack = new ItemStack('minecraft:stick', 1);
      stack.nameTag = '§b蓝图标尺';
      stack.setLore([
        '§7右键方块：把原点设到这个方块',
        '§7潜行+右键：沿点击的面挪 1 格',
      ]);
      try {
        container.addItem(stack);
        player.sendMessage('§a已给蓝图标尺：右键方块锚定原点，潜行右键按面微调');
      } catch (err) {
        player.sendMessage('§c物品栏满了，先清一格再试');
      }
      return;
    }

    case 'stop':
      if (!stopJob(player)) player.sendMessage('§7没有进行中的任务');
      return;

    case 'place': {
      const ghost = findGhostTarget(player);
      if (!ghost) {
        player.sendMessage('§e准星方向上没有找到蓝图虚影（对着虚影方块看）');
        return;
      }
      player.sendMessage(`§7[place] 目标 ${ghost.x} ${ghost.y} ${ghost.z} → ${ghost.entry.id}`);
      tryEasyPlace(player, { x: ghost.x, y: ghost.y, z: ghost.z });
      return;
    }

    case 'easy':
      state.options.easyPlace = arg[0] !== 'off';
      saveState();
      player.sendMessage(`§a放置即纠错：${state.options.easyPlace ? '开' : '关'}`);
      return;

    case 'type':
      state.options.easyType = arg[0] !== 'off';
      saveState();
      player.sendMessage(`§a连方块种类一起换：${state.options.easyType ? '开' : '关'}`);
      return;

    case 'extra':
      state.options.removeExtra = arg[0] !== 'off';
      saveState();
      player.sendMessage(`§a处理多余方块：${state.options.removeExtra ? '开' : '关'}`);
      return;

    case 'water':
    case 'liquids':
      state.options.liquids = arg[0] !== 'off';
      saveState();
      player.sendMessage(`§a核对水：${state.options.liquids ? '开' : '关'}`);
      return;

    case 'signal':
      state.options.ignoreSignal = arg[0] === 'on';
      saveState();
      player.sendMessage(`§a忽略红石信号：${state.options.ignoreSignal ? '开' : '关'}`);
      return;

    case 'tp': {
      if (!lastErrors.length) {
        player.sendMessage('§7还没有错误记录，先 !bp check');
        return;
      }
      const p = player.location;
      let best = null;
      let bestD = Infinity;
      for (const e of lastErrors) {
        const d = (e.x - p.x) ** 2 + (e.y - p.y) ** 2 + (e.z - p.z) ** 2;
        if (d < bestD) { bestD = d; best = e; }
      }
      if (!best) return;
      player.teleport({ x: best.x + 0.5, y: best.y, z: best.z + 0.5 });
      player.sendMessage(`§a已传送到错误处 ${best.x} ${best.y} ${best.z}`);
      return;
    }

    case 'status': {
      const found = state.schematicId ? getSchematic(state.schematicId) : null;
      player.sendMessage([
        '§b蓝图助手状态',
        `蓝图：${found ? `${found.meta.name} (${found.meta.id})` : '未载入'}`,
        `原点：${fmtPos(state.origin)}  维度：${state.dimensionId || '-'}`,
        `旋转：${state.rotation}°  镜像：${state.mirror}`,
        `层：${found ? layerLabel(state.layer, found.sch.size) : '-'}`,
        `放置即纠错：${state.options.easyPlace ? '开' : '关'}  改种类：${state.options.easyType ? '开' : '关'}`,
        `处理多余：${state.options.removeExtra ? '开' : '关'}  核对水：${state.options.liquids ? '开' : '关'}`,
        job ? `任务进行中：${job.kind}，已扫描 ${job.stats.scanned}` : '任务：空闲',
        '§7注意：这个原点只在行为包里有效。用 Alt+滚轮挪过 Lamium 虚影后，',
        '§7需要 !bp here / 蓝图标尺 / !bp nudge 重新对齐，否则可能改错位置。',
      ].join('\n'));
      return;
    }

    default:
      player.sendMessage('§c未知子命令，!bp help 看用法');
  }
}

// ---------------------------------------------------------------- Easy Place

// 方块 -> 物品的例外映射（多数方块 id 与物品 id 相同）
const ITEM_EXCEPTIONS = {
  'minecraft:redstone_wire': 'minecraft:redstone',
  'minecraft:water': 'minecraft:water_bucket',
  'minecraft:flowing_water': 'minecraft:water_bucket',
  'minecraft:lava': 'minecraft:lava_bucket',
  'minecraft:flowing_lava': 'minecraft:lava_bucket',
  'minecraft:lit_redstone_torch': 'minecraft:redstone_torch',
  'minecraft:unlit_redstone_torch': 'minecraft:redstone_torch',
  'minecraft:lit_redstone_lamp': 'minecraft:redstone_lamp',
  'minecraft:reeds': 'minecraft:sugar_cane',
  'minecraft:carrots': 'minecraft:carrot',
  'minecraft:potatoes': 'minecraft:potato',
  'minecraft:beetroots': 'minecraft:beetroot_seeds',
  'minecraft:wheat': 'minecraft:wheat_seeds',
  'minecraft:farmland': 'minecraft:dirt',
  'minecraft:grass_path': 'minecraft:dirt',
  'minecraft:fire': 'minecraft:flint_and_steel',
  'minecraft:soul_fire': 'minecraft:flint_and_steel',
  'minecraft:piston_arm_collision': 'minecraft:piston',
  'minecraft:sticky_piston_arm_collision': 'minecraft:sticky_piston',
};

function itemForBlock(blockId) {
  return ITEM_EXCEPTIONS[blockId] || blockId;
}

function inventoryOf(player) {
  try {
    return player.getComponent('minecraft:inventory')?.container;
  } catch (err) {
    return undefined;
  }
}

function countItem(player, itemId) {
  const container = inventoryOf(player);
  if (!container) return 0;
  let total = 0;
  for (let i = 0; i < container.size; i++) {
    const stack = container.getItem(i);
    if (stack && stack.typeId === itemId) total += stack.amount;
  }
  return total;
}

function consumeItem(player, itemId) {
  const container = inventoryOf(player);
  if (!container) return false;
  for (let i = 0; i < container.size; i++) {
    const stack = container.getItem(i);
    if (!stack || stack.typeId !== itemId) continue;
    if (stack.amount > 1) {
      stack.amount -= 1;
      container.setItem(i, stack);
    } else {
      container.setItem(i, undefined);
    }
    return true;
  }
  return false;
}

/** 创造模式视为无限材料：不扣物品、也不需要返还。 */
function isCreative(player) {
  try {
    const mode = player.getGameMode?.();
    if (mode === undefined || mode === null) return false;
    const text = String(mode).toLowerCase();
    return text.includes('creative') || mode === 1;
  } catch (err) {
    return false;
  }
}

/** 把方块物品还给玩家：优先放回背包，满了就掉在脚下。 */
function refundItem(player, blockId) {
  const itemId = itemForBlock(blockId);
  try {
    const stack = new ItemStack(itemId, 1);
    const container = inventoryOf(player);
    if (container) {
      let room = false;
      for (let i = 0; i < container.size; i++) {
        const slot = container.getItem(i);
        if (!slot) { room = true; break; }
        if (slot.typeId === itemId && slot.amount < slot.maxAmount) { room = true; break; }
      }
      if (room) {
        container.addItem(stack);
        return;
      }
    }
    const loc = player.location;
    player.dimension.spawnItem(stack, { x: loc.x, y: loc.y + 0.5, z: loc.z });
  } catch (err) {
    console.warn('[蓝图助手] 返还物品失败: ' + err);
  }
}

function hint(player, text) {
  try {
    player.onScreenDisplay?.setActionBar?.(text);
  } catch (err) {
    /* 忽略 */
  }
}

/** 空手右键：在蓝图期望的位置直接放上正确方块（并消耗材料）。 */
/** 沿视线做体素步进，找到“蓝图要求放方块、但世界里还是空气/错方块”的第一个格子。 */
function findGhostTarget(player, maxDistance = 12) {
  const ctx = getContext();
  if (!ctx) return null;

  const eye = player.getHeadLocation();
  const raw = player.getViewDirection();
  const len = Math.hypot(raw.x, raw.y, raw.z) || 1;
  const dir = { x: raw.x / len, y: raw.y / len, z: raw.z / len };

  let x = Math.floor(eye.x);
  let y = Math.floor(eye.y);
  let z = Math.floor(eye.z);

  const stepX = dir.x > 0 ? 1 : dir.x < 0 ? -1 : 0;
  const stepY = dir.y > 0 ? 1 : dir.y < 0 ? -1 : 0;
  const stepZ = dir.z > 0 ? 1 : dir.z < 0 ? -1 : 0;

  const tDeltaX = stepX ? Math.abs(1 / dir.x) : Infinity;
  const tDeltaY = stepY ? Math.abs(1 / dir.y) : Infinity;
  const tDeltaZ = stepZ ? Math.abs(1 / dir.z) : Infinity;

  let tMaxX = stepX > 0 ? (x + 1 - eye.x) / dir.x : stepX < 0 ? (x - eye.x) / dir.x : Infinity;
  let tMaxY = stepY > 0 ? (y + 1 - eye.y) / dir.y : stepY < 0 ? (y - eye.y) / dir.y : Infinity;
  let tMaxZ = stepZ > 0 ? (z + 1 - eye.z) / dir.z : stepZ < 0 ? (z - eye.z) / dir.z : Infinity;

  for (let i = 0; i < 256; i++) {
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      tMaxX += tDeltaX;
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      tMaxY += tDeltaY;
    } else {
      z += stepZ;
      tMaxZ += tDeltaZ;
    }

    const reached = Math.min(tMaxX, tMaxY, tMaxZ) - 0; // 进入当前格的距离
    if (reached > maxDistance) break;

    const hit = expectedEntryAt(ctx, x, y, z);
    if (!hit || hit.hidden || !hit.entry) continue;
    if (isAirId(hit.entry.id)) continue; // 蓝图这里是空气

    const actual = readBlock(player.dimension, x, y, z);
    if (!actual) continue;
    if (actual.id !== hit.entry.id) return { x, y, z, entry: hit.entry };
  }
  return null;
}

function tryEasyPlace(player, pos) {
  const ctx = getContext();
  if (!ctx) return;
  const hit = expectedEntryAt(ctx, pos.x, pos.y, pos.z);
  if (!hit || hit.hidden || !hit.entry) return;
  if (isAirId(hit.entry.id)) return; // 期望空气：不自动放

  const actual = readBlock(player.dimension, pos.x, pos.y, pos.z);
  if (!actual) return;
  if (actual.id === hit.entry.id) {
    // 种类对了，只是状态不对 -> 直接纠正（静默）
    writeBlock(player.dimension, pos.x, pos.y, pos.z, hit.entry);
    return;
  }

  const itemId = itemForBlock(hit.entry.id);
  const infinite = isCreative(player);
  if (!infinite && state.options.consume && countItem(player, itemId) <= 0) return;
  if (!writeBlock(player.dimension, pos.x, pos.y, pos.z, hit.entry)) return;
  if (!isAirId(actual.id) && actual.id !== hit.entry.id && !infinite) refundItem(player, actual.id);
  if (!infinite && state.options.consume) consumeItem(player, itemId);
}

/** 蓝图期望空气的位置被放上方块时还原（防止铺到蓝图之外）。 */
function guardPlacement(player, pos) {
  const ctx = getContext();
  if (!ctx) return;
  const hit = expectedEntryAt(ctx, pos.x, pos.y, pos.z);
  if (!hit || hit.hidden) return; // 范围外/未显示的层不管
  if (hit.entry && !isAirId(hit.entry.id)) return; // 蓝图这里本来就要方块

  const actual = readBlock(player.dimension, pos.x, pos.y, pos.z);
  if (!actual || isAirId(actual.id)) return;
  if (state.options.protectContainers && PROTECTED.has(actual.id)) return;
  const removedId = actual.id;
  if (!writeBlock(player.dimension, pos.x, pos.y, pos.z, { id: 'minecraft:air', states: {} })) return;
  // 原版已经消耗了玩家的方块，还原时必须还回去，否则等于凭空吞方块
  if (!isCreative(player)) refundItem(player, removedId);
}

// ---------------------------------------------------------------- 设置界面

function toggleText(value) {
  return value ? '开' : '关';
}

function openMenu(player) {
  const meta = state.schematicId ? SCHEMATICS.find((s) => s.id === state.schematicId) : null;
  const form = new ActionFormData()
    .title('§b蓝图助手')
    .body([
      `蓝图：${meta ? meta.name : '未载入'}`,
      `原点：${state.origin ? state.origin.join(' ') : '未设置'}`,
      `旋转：${state.rotation}°  镜像：${state.mirror}`,
      '',
      '§7Easy Place：空手右键蓝图虚影处，自动放上正确方块',
      '§7越界还原：蓝图里是空气的位置被放上方块时自动清掉',
      '',
      `选区：A ${state.selection?.a ? fmtPos(state.selection.a) : '未设'}  B ${state.selection?.b ? fmtPos(state.selection.b) : '未设'}  当前微调：${state.selection?.active === 'b' ? 'B' : 'A'}`,
      state.lastStructure ? `上次导出：${state.lastStructure}` : '§7用「蓝图选框」右键点 A、潜行右键点 B 即可导出 .mcstructure',
    ].join('\n'))
    .button(`Easy Place：${toggleText(state.options.easyPlace)}`)
    .button(`自动放置（空手）：${toggleText(state.options.autoPlace)}`)
    .button(`越界还原：${toggleText(state.options.guard)}`)
    .button(`消耗材料：${toggleText(state.options.consume)}`)
    .button(`长按连续放置：${toggleText(state.options.holdRepeat !== false)}`)
    .button(`显示选区白框：${toggleText(state.options.showBox !== false)}`)
    .button(`选区模式：${toggleText(state.options.selectionMode === true)}`)
    .button('§e给我一把木剑（选框工具）')
    .button('§e选区预览 / 微调并导出')
    .button('§7清除选区')
    .button('关闭');

  form.show(player).then((response) => {
    if (response.canceled) return;
    switch (response.selection) {
      case 0:
        state.options.easyPlace = !state.options.easyPlace;
        writeSettingScore('bppeasy', state.options.easyPlace);
        break;
      case 1:
        state.options.autoPlace = !state.options.autoPlace;
        writeSettingScore('bppauto', state.options.autoPlace);
        break;
      case 2:
        state.options.guard = !state.options.guard;
        writeSettingScore('bppguard', state.options.guard);
        break;
      case 3:
        state.options.consume = !state.options.consume;
        break;
      case 4:
        state.options.holdRepeat = state.options.holdRepeat === false;
        writeSettingScore('bpphold', state.options.holdRepeat);
        break;
      case 5:
        state.options.showBox = state.options.showBox === false;
        break;
      case 6:
        state.options.selectionMode = state.options.selectionMode !== true;
        if (state.options.selectionMode) ensureSword(player);
        break;
      case 7:
        giveSelectorItem(player);
        return;
      case 8:
        system.run(() => openSelectionEditor(player));
        return;
      case 9:
        state.selection = { a: null, b: null };
        state.lastStructure = null;
        saveState();
        player.sendMessage('§7选区已清除');
        break;
      default:
        return;
    }
    saveState();
    openMenu(player);
  }).catch((err) => {
    console.warn('[蓝图助手] 表单失败: ' + err);
  });
}

// ---------------------------------------------------------------- 原生插件同步桥

function ensureSyncObjectives() {
  const ids = SYNC_OBJECTIVES.concat(SYNC_SETTINGS.map((s) => s.objective)).concat(['bppplace', 'bppmenu', 'bppnudge', 'bppdir', 'bppaxis', 'bppreq', 'bppax', 'bppay', 'bppaz', 'bppbx', 'bppby', 'bppbz', 'bppxres']);
  for (const id of ids) {
    try {
      if (!world.scoreboard.getObjective(id)) world.scoreboard.addObjective(id, id);
    } catch (err) {
      // 目标已存在或不支持时忽略
    }
  }
}

function setScoreValue(objectiveId, value) {
  try {
    world.scoreboard.getObjective(objectiveId)?.setScore?.(SYNC_PLAYER, value | 0);
  } catch (err) {
    // setScore 不可用时忽略
  }
}

function writeSettingScore(objectiveId, value) {
  try {
    world.scoreboard.getObjective(objectiveId)?.setScore?.(SYNC_PLAYER, value ? 1 : 0);
  } catch (err) {
    // setScore 不可用时只改本地
  }
}

function readSettingScores() {
  const out = {};
  for (const item of SYNC_SETTINGS) {
    const objective = world.scoreboard.getObjective(item.objective);
    if (!objective) return null;
    let value;
    try {
      value = objective.getScore(SYNC_PLAYER);
    } catch (err) {
      value = undefined;
    }
    if (typeof value !== 'number') return null;
    out[item.option] = value !== 0;
  }
  return out;
}

function readSyncScores() {
  const out = {};
  for (const id of SYNC_OBJECTIVES) {
    const objective = world.scoreboard.getObjective(id);
    if (!objective) return null;
    let value;
    try {
      value = objective.getScore(SYNC_PLAYER);
    } catch (err) {
      value = undefined;
    }
    if (typeof value !== 'number') return null;
    out[id] = value;
  }
  return out;
}

function fnv1a(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash | 0;
}

let lastPlaceSeq = null;

function readPlaceSeq() {
  const objective = world.scoreboard.getObjective('bppplace');
  if (!objective) return null;
  try {
    const value = objective.getScore(SYNC_PLAYER);
    return typeof value === 'number' ? value : null;
  } catch (err) {
    return null;
  }
}

// 原生插件的 F10：按一次放一块（准星指着的虚影）
function placeTick() {
  const seq = readPlaceSeq();
  if (seq === null) return;
  if (lastPlaceSeq === null) {
    lastPlaceSeq = seq;
    return;
  }
  if (seq === lastPlaceSeq) return;
  lastPlaceSeq = seq;

  for (const player of world.getAllPlayers()) {
    // 手持木剑：右键 = 设置 B 点并打开预览（不放置）
    if (state.options.selectionMode && isSelector(heldItem(player))) {
      const now = Date.now();
      if (now - (lastSelectAt || 0) < 1200) continue; // 长按不重复弹窗
      lastSelectAt = now;
      const hit = player.getBlockFromViewDirection?.({ maxDistance: 16 });
      if (!hit || !hit.block) {
        player.sendMessage('§e准星没有指向方块，无法设点 B');
        continue;
      }
      setPointB(player, hit.block);
      continue;
    }

    if (!state.options.easyPlace) continue;
    const ghost = findGhostTarget(player);
    if (!ghost) continue;
    tryEasyPlace(player, { x: ghost.x, y: ghost.y, z: ghost.z });
  }
}

// 用粒子沿 12 条棱画出选区白框（像结构方块的边框）
function drawSelectionBox() {
  if (state.options.showBox === false) return;
  const sel = state.selection;
  if (!sel || !sel.a || !sel.b) return;
  const valid = validateSelection(sel.a, sel.b);
  if (!valid.ok) return;

  let dimension = world.getAllPlayers()[0]?.dimension;
  try {
    if (state.dimensionId) dimension = world.getDimension(state.dimensionId);
  } catch (err) {
    // 维度不可用时用玩家所在维度
  }
  if (!dimension) return;

  const { min, max } = valid;
  const points = [];
  const push = (x, y, z) => points.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });

  for (let x = min.x; x <= max.x; x++) {
    push(x, min.y, min.z); push(x, min.y, max.z);
    push(x, max.y, min.z); push(x, max.y, max.z);
  }
  for (let y = min.y; y <= max.y; y++) {
    push(min.x, y, min.z); push(max.x, y, min.z);
    push(min.x, y, max.z); push(max.x, y, max.z);
  }
  for (let z = min.z; z <= max.z; z++) {
    push(min.x, min.y, z); push(max.x, min.y, z);
    push(min.x, max.y, z); push(max.x, max.y, z);
  }

  for (const p of points) {
    try {
      dimension.spawnParticle('minecraft:endrod', p);
    } catch (err) {
      return; // 粒子不可用就整体放弃，不刷屏报错
    }
  }
}

let lastExportRes = null;

// 读取原生插件的导出结果（1=成功，负数=失败代码）
function exportResultTick() {
  const objective = world.scoreboard.getObjective('bppxres');
  if (!objective) return;
  let value;
  try {
    value = objective.getScore(SYNC_PLAYER);
  } catch (err) {
    return;
  }
  if (typeof value !== 'number') return;
  if (lastExportRes === null) {
    lastExportRes = value;
    return;
  }
  if (value === lastExportRes) return;
  lastExportRes = value;

  for (const player of world.getAllPlayers()) {
    if (value === 1) {
      player.sendMessage('§a导出成功：文件已写入 Lamium 蓝图目录');
    } else if (value < 0) {
      player.sendMessage(`§c导出失败（代码 ${value}），详情看 content log`);
    }
  }
}

let lastNudgeSeq = null;

function readNudge() {
  const objective = world.scoreboard.getObjective('bppnudge');
  if (!objective) return null;
  try {
    const seq = objective.getScore(SYNC_PLAYER);
    if (typeof seq !== 'number') return null;
    let dir = 1;
    const dirObjective = world.scoreboard.getObjective('bppdir');
    if (dirObjective) {
      const d = dirObjective.getScore(SYNC_PLAYER);
      if (typeof d === 'number' && d !== 0) dir = d > 0 ? 1 : -1;
    }
    return { seq, dir };
  } catch (err) {
    return null;
  }
}

// Alt + 滚轮：沿视线主轴微调当前选中的角点（A 或 B）
function nudgeTick() {
  const info = readNudge();
  if (!info) return;
  if (lastNudgeSeq === null) {
    lastNudgeSeq = info.seq;
    return;
  }
  if (info.seq === lastNudgeSeq) return;
  lastNudgeSeq = info.seq;

  const sel = state.selection;
  if (!sel || !sel.a || !sel.b) return;
  const which = sel.active === 'b' ? 'b' : 'a';
  const point = sel[which];
  if (!point) return;

  const player = world.getAllPlayers()[0];
  if (!player) return;

  const axisIndex = Number.isInteger(sel.axis) ? ((sel.axis % 3) + 3) % 3 : 0;
  const axis = ['x', 'y', 'z'][axisIndex];
  point[axis] += info.dir;
  saveState();
  player.sendMessage(`§b微调 ${which.toUpperCase()}：${fmtPos(point)}（轴 ${axis.toUpperCase()}，N 切换轴，[ ] 移动）`);
}

let lastAxisSeq = null;

// N 键：切换微调轴（X → Y → Z）
function axisTick() {
  const objective = world.scoreboard.getObjective('bppaxis');
  if (!objective) return;
  let seq;
  try {
    seq = objective.getScore(SYNC_PLAYER);
  } catch (err) {
    return;
  }
  if (typeof seq !== 'number') return;
  if (lastAxisSeq === null) {
    lastAxisSeq = seq;
    return;
  }
  if (seq === lastAxisSeq) return;
  lastAxisSeq = seq;

  if (!state.selection) state.selection = { a: null, b: null, active: 'a', axis: 0 };
  state.selection.axis = ((Number(state.selection.axis) || 0) + 1) % 3;
  saveState();
  const name = ['X', 'Y', 'Z'][state.selection.axis];
  for (const p of world.getAllPlayers()) p.sendMessage(`§b微调轴：${name}（[ ] 移动）`);
}

let lastMenuSeq = null;

function readMenuSeq() {
  const objective = world.scoreboard.getObjective('bppmenu');
  if (!objective) return null;
  try {
    const value = objective.getScore(SYNC_PLAYER);
    return typeof value === 'number' ? value : null;
  } catch (err) {
    return null;
  }
}

// 原生插件的 F9：打开设置界面（不需要开命令）
function menuTick() {
  const seq = readMenuSeq();
  if (seq === null) return;
  if (lastMenuSeq === null) {
    lastMenuSeq = seq;
    return;
  }
  if (seq === lastMenuSeq) return;
  lastMenuSeq = seq;
  for (const player of world.getAllPlayers()) {
    try {
      openMenu(player);
    } catch (err) {
      console.warn('[蓝图助手] 打开设置失败: ' + err);
    }
  }
}

function syncTick() {
  // 设置（由原生插件的 F6/F7/F4 或 /bpp:menu 写入）
  const settings = readSettingScores();
  if (settings) {
    const key = SYNC_SETTINGS.map((s) => (settings[s.option] ? 1 : 0)).join(',');
    if (key !== lastSettingsKey) {
      lastSettingsKey = key;
      for (const item of SYNC_SETTINGS) {
        if (state.options[item.option] !== settings[item.option]) {
          state.options[item.option] = settings[item.option];
          for (const p of world.getAllPlayers()) p.sendMessage(`§b${item.label}：${settings[item.option] ? '开' : '关'}`);
        }
      }
      saveState();
    }
  }

  const scores = readSyncScores();
  if (!scores) return;

  // 用文件指纹自动载入对应的蓝图（Lamium 放置的文件名做 FNV 哈希）
  if (typeof scores.bppfile === 'number') {
    const wanted = scores.bppfile | 0;
    if (wanted !== 0) {
      const target = SCHEMATICS.find((s) => fnv1a(s.name) === wanted);
      if (target && state.schematicId !== target.id) {
        state.schematicId = target.id;
        saveState();
        for (const p of world.getAllPlayers()) p.sendMessage(`§b自动载入蓝图：§r${target.name}`);
      }
    }
  }
  const key = SYNC_OBJECTIVES.map((id) => scores[id]).join(',');
  if (key === lastSyncKey) return;
  lastSyncKey = key;

  state.origin = [scores.bppx, scores.bppy, scores.bppz];
  state.rotation = ((Math.round(scores.bpprot / 90) * 90) % 360 + 360) % 360;
  state.mirror = scores.bppmirror === 1 ? 'x' : scores.bppmirror === 2 ? 'z' : 'none';
  state.dimensionId = scores.bppdim === 1
    ? 'minecraft:nether'
    : scores.bppdim === 2
      ? 'minecraft:the_end'
      : 'minecraft:overworld';
  saveState();

  for (const p of world.getAllPlayers()) {
    p.sendMessage(`§b蓝图已同步：§r${state.origin.join(' ')}  旋转 ${state.rotation}°  镜像 ${state.mirror}`);
  }
}

// 2.x 删掉了 chatSend；改用自定义命令（/bpp:check 32 之类）。
// 聊天通道保留给仍支持 chatSend 的版本。
function installCommands() {
  const startup = system.beforeEvents?.startup;
  if (!startup || typeof startup.subscribe !== 'function') {
    console.warn('[蓝图助手] 没有 startup 事件，无法注册自定义命令');
    return;
  }

  const definitions = [
    { name: 'bpp:menu', desc: '打开蓝图助手设置界面' },
    { name: 'bpp:check', desc: '核对蓝图（半径）', radius: true },
    { name: 'bpp:fix', desc: '修正错方块/状态（半径）', radius: true },
    { name: 'bpp:build', desc: '补齐缺失方块（半径）', radius: true },
    { name: 'bpp:load', desc: '载入蓝图（编号）', text: true },
    { name: 'bpp:status', desc: '显示当前状态' },
    { name: 'bpp:here', desc: '把原点设到准星所指方块' },
    { name: 'bpp:stop', desc: '停止当前任务' },
    { name: 'bpp:place', desc: '在准星所指位置按蓝图放置' },
  ];

  startup.subscribe((init) => {
    const registry = init.customCommandRegistry;
    if (!registry || typeof registry.registerCommand !== 'function') {
      console.warn('[蓝图助手] startup 里没有 customCommandRegistry');
      return;
    }
    for (const def of definitions) {
      try {
        const options = { name: def.name, description: def.desc, permissionLevel: 0 };
        if (def.radius) {
          options.mandatoryParameters = [{ name: 'radius', type: CustomCommandParamType.Integer }];
        } else if (def.text) {
          options.mandatoryParameters = [{ name: 'value', type: CustomCommandParamType.String }];
        }
        registry.registerCommand(options, (origin, ...args) => {
          const player = origin?.sourceEntity;
          if (!player || player.typeId !== 'minecraft:player') {
            console.warn(`[蓝图助手] /${def.name} 的来源不是玩家: ${origin?.sourceType}`);
            return;
          }
          const text = `!bp ${def.name.slice(4)} ${args.filter((a) => a !== undefined).join(' ')}`.trim();
          system.run(() => {
            try {
              handle(player, text);
            } catch (err) {
              player.sendMessage('§c出错：' + err);
            }
          });
        });
        console.log(`[蓝图助手] 已注册 /${def.name}`);
      } catch (err) {
        console.warn(`[蓝图助手] 注册 /${def.name} 失败: ${err}`);
      }
    }
  });
}

// ---------------------------------------------------------------- 入口

function installChat() {
  const chatSignal = world.beforeEvents?.chatSend ?? system.beforeEvents?.chatSend;
  if (!chatSignal || typeof chatSignal.subscribe !== 'function') {
    console.warn('[蓝图助手] chatSend 事件不可用（2.x 可能改用自定义命令）');
    return;
  }
  try {
    chatSignal.subscribe((ev) => {
      const text = String(ev.message || '');
      if (!/^!(bp|蓝图)(\s|$)/i.test(text)) return;
      const sender = ev.sender;
      if (!sender || !sender.typeId) return;
      ev.cancel = true;
      system.run(() => {
        try {
          handle(sender, text);
        } catch (err) {
          sender.sendMessage('§c出错：' + err);
          console.warn('[蓝图助手] ' + (err && err.stack ? err.stack : err));
        }
      });
    });
  } catch (err) {
    console.warn('[蓝图助手] 无法挂接聊天事件: ' + err);
  }
}

function installScriptEvent() {
  const signal = system.afterEvents?.scriptEventReceive ?? world.afterEvents?.scriptEventReceive;
  if (!signal || typeof signal.subscribe !== 'function') {
    console.warn('[蓝图助手] scriptEventReceive 事件不可用');
    return;
  }
  try {
    signal.subscribe((ev) => {
      if (!ev.id.startsWith('bpp:')) return;
      const cmd = ev.id.slice(4);
      const player = ev.sourceEntity?.typeId === 'minecraft:player' ? ev.sourceEntity : null;
      if (!player) return;
      system.run(() => handle(player, `!bp ${cmd} ${ev.message || ''}`.trim()));
    });
  } catch (err) {
    console.warn('[蓝图助手] 无法挂接 scriptevent: ' + err);
  }
}

// startup 事件只在早期触发，订阅要放在顶层（早期执行只禁止访问 world，不禁事件订阅）。
try {
  installCommands();
} catch (err) {
  console.warn('[蓝图助手] installCommands 失败: ' + err);
}

// 2.x 的脚本在“早期执行”阶段不能碰 world（动态属性、计分板、方块都会抛
// "cannot be used in early execution"），所以统一推迟到第一个 tick 之后再初始化。
system.run(() => {
  try {
    console.log('[蓝图助手] events: world.before=' + Object.keys(world.beforeEvents || {}).join(','));
    console.log('[蓝图助手] events: world.after=' + Object.keys(world.afterEvents || {}).join(','));
    console.log('[蓝图助手] events: system.before=' + Object.keys(system.beforeEvents || {}).join(','));
    console.log('[蓝图助手] events: system.after=' + Object.keys(system.afterEvents || {}).join(','));

    loadState();
    installChat();
    installScriptEvent();
    installEasyPlace();
    installSelectionTool();
    system.runInterval(stepJob, 1);
    ensureSyncObjectives();
    system.runInterval(syncTick, 10);
    system.runInterval(placeTick, 2);
    system.runInterval(menuTick, 2);
    system.runInterval(nudgeTick, 2);
    system.runInterval(exportResultTick, 4);
    system.runInterval(axisTick, 2);
    system.runInterval(drawSelectionBox, 5);

    console.log(`[蓝图助手] v${VERSION} 已加载，蓝图 ${SCHEMATICS.length} 个；输入 !bp help`);
  } catch (err) {
    console.warn('[蓝图助手] 初始化失败: ' + err + '\n' + (err && err.stack ? err.stack : ''));
  }
});