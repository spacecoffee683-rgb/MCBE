// 核对：把「蓝图期望的方块」和「世界里的方块」分类。

import { isAirId } from './schematic.js';

export const KIND = {
  correct: 'correct',
  missing: 'missing',
  wrongBlock: 'wrongBlock',
  wrongState: 'wrongState',
  extra: 'extra',
  hidden: 'hidden',
  skipped: 'skipped',
};

/** 这些方块只存在于结构文件里，不参与核对。 */
export const SKIP_IDS = new Set([
  'minecraft:structure_block',
  'minecraft:structure_void',
  'minecraft:jigsaw',
  'minecraft:light_block',
  'minecraft:barrier',
]);

/** 默认不比对的“技术性”状态。 */
export const DEFAULT_IGNORE_STATES = [
  'update_bit',
  'persistent_bit',
];

export function buildIgnoreStates(options = {}) {
  const set = new Set(DEFAULT_IGNORE_STATES);
  if (options.ignoreSignal) {
    ['redstone_signal', 'powered', 'powered_bit', 'button_pressed_bit', 'toggle_bit', 'open_bit']
      .forEach((s) => set.add(s));
  }
  if (options.ignoreGrowth) {
    ['age', 'growth', 'moisturized_amount', 'segment_amount', 'height', 'hanging']
      .forEach((s) => set.add(s));
  }
  if (options.liquids === false) {
    ['liquid_depth'].forEach((s) => set.add(s));
  }
  for (const s of options.ignoreStates || []) set.add(s);
  return set;
}

const BASE = (name) => String(name).replace(/^minecraft:/, '');

export function normalizeStateValue(v) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    if (v === 'true') return 1;
    if (v === 'false') return 0;
    const n = Number(v);
    return Number.isNaN(n) ? v.toLowerCase() : n;
  }
  return v;
}

function lookupState(actualStates, name) {
  if (Object.prototype.hasOwnProperty.call(actualStates, name)) return { found: true, value: actualStates[name] };
  const base = BASE(name);
  for (const [k, v] of Object.entries(actualStates)) {
    if (BASE(k) === base) return { found: true, value: v };
  }
  return { found: false, value: undefined };
}

/** 返回不一致的状态名列表。 */
export function diffStates(expectedStates, actualStates, ignore) {
  const diffs = [];
  for (const [name, expValue] of Object.entries(expectedStates || {})) {
    if (ignore && ignore.has(BASE(name))) continue;
    const { found, value } = lookupState(actualStates || {}, name);
    if (!found) {
      diffs.push(name);
      continue;
    }
    if (normalizeStateValue(expValue) !== normalizeStateValue(value)) diffs.push(name);
  }
  return diffs;
}

/**
 * @param {{id:string, states:object}|null} expected 蓝图期望（null = 不在蓝图内）
 * @param {{id:string, states:object}} actual 世界实际
 * @returns {{kind:string, diffs?:string[]}}
 */
export function classify(expected, actual, ignore) {
  const actualAir = isAirId(actual.id);
  if (!expected) return { kind: KIND.hidden };
  if (SKIP_IDS.has(expected.id)) return { kind: KIND.skipped };

  const expectedAir = isAirId(expected.id);
  if (expectedAir && actualAir) return { kind: KIND.correct };
  if (expectedAir && !actualAir) return { kind: KIND.extra };
  if (!expectedAir && actualAir) return { kind: KIND.missing };
  if (expected.id !== actual.id) return { kind: KIND.wrongBlock };

  const diffs = diffStates(expected.states, actual.states, ignore);
  return diffs.length ? { kind: KIND.wrongState, diffs } : { kind: KIND.correct };
}

export function emptyStats() {
  return { correct: 0, missing: 0, wrongBlock: 0, wrongState: 0, extra: 0, hidden: 0, skipped: 0, scanned: 0 };
}

export function addTo(stats, kind) {
  if (stats[kind] === undefined) stats[kind] = 0;
  stats[kind] += 1;
  stats.scanned += 1;
}

/** 已建比例（只算真正比过的格子）。 */
export function matchRatio(stats) {
  if (!stats || !stats.scanned) return 1;
  return (stats.correct || 0) / stats.scanned;
}

/**
 * 原点/旋转没对上的典型特征：扫了一大片却几乎没一个对。
 * 命中时应当拒绝批量改方块，先让玩家重新锚定。
 */
export function isSuspicious(stats, minScanned = 400) {
  if (!stats || stats.scanned < minScanned) return false;
  return matchRatio(stats) < 0.3;
}

