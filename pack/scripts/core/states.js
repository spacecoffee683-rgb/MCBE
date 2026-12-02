// 方块状态的方向变换（旋转 90° / 镜像）。
// 只处理能确定语义的状态；不确定的会被记为 unknown，由调用方决定是否拒绝。

const CARD = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
const CARD_FROM = new Map([
  ['0,-1', 'north'], ['1,0', 'east'], ['0,1', 'south'], ['-1,0', 'west'],
]);

// Bedrock facing_direction: 0 下、1 上、2 北、3 南、4 西、5 东
const FACING6_TO_CARD = { 2: 'north', 3: 'south', 4: 'west', 5: 'east' };
const CARD_TO_FACING6 = { north: 2, south: 3, west: 4, east: 5 };

// Bedrock 楼梯 weirdo_direction: 0 东、1 西、2 南、3 北
const WEIRDO_TO_CARD = { 0: 'east', 1: 'west', 2: 'south', 3: 'north' };
const CARD_TO_WEIRDO = { east: 0, west: 1, south: 2, north: 3 };

const DIRECTED = /direction|facing|axis|corner|connection|rail|rotation|attachment|diagonal|hanging/i;

export function rotateVec2(x, z, steps) {
  let px = x;
  let pz = z;
  for (let i = 0; i < steps; i++) {
    const nx = -pz;
    const nz = px;
    px = nx;
    pz = nz;
  }
  return [px, pz];
}

export function mirrorVec2(x, z, mirror) {
  if (mirror === 'x') return [-x, z];
  if (mirror === 'z') return [x, -z];
  return [x, z];
}

function moveCard(card, steps, mirror) {
  const v = CARD[card];
  if (!v) return card;
  const [mx, mz] = mirrorVec2(v[0], v[1], mirror);
  const [rx, rz] = rotateVec2(mx, mz, steps);
  return CARD_FROM.get(`${rx},${rz}`) || card;
}

function canonicalCorner(a, b) {
  const ns = ['north', 'south'];
  const ew = ['east', 'west'];
  if (ew.includes(a) && ns.includes(b)) return `${b}_${a}`;
  return `${a}_${b}`;
}

function moveCorner(value, steps, mirror) {
  const parts = String(value).split('_').filter(Boolean);
  if (parts.length !== 2) return value;
  const a = moveCard(parts[0], steps, mirror);
  const b = moveCard(parts[1], steps, mirror);
  return canonicalCorner(a, b);
}

/**
 * @returns {{states: object, unknown: string[]}}
 */
export function transformStates(states, rotation, mirror) {
  const steps = (Math.round((Number(rotation) || 0) / 90) % 4 + 4) % 4;
  const m = mirror === 'x' || mirror === 'z' ? mirror : 'none';
  const out = {};
  const unknown = [];
  if (steps === 0 && m === 'none') return { states: { ...states }, unknown };

  for (const [name, rawValue] of Object.entries(states || {})) {
    const base = name.replace(/^minecraft:/, '');
    const value = rawValue;

    const wallConn = /^wall_connection_type_(north|east|south|west)$/.exec(base);
    if (wallConn) {
      const dir = moveCard(wallConn[1], steps, m);
      out[`wall_connection_type_${dir}`] = value;
      continue;
    }

    switch (base) {
      case 'facing_direction': {
        const n = Number(value);
        const card = FACING6_TO_CARD[n];
        out[name] = card ? CARD_TO_FACING6[moveCard(card, steps, m)] : value;
        break;
      }
      case 'cardinal_direction':
      case 'minecraft:cardinal_direction': {
        out[name] = moveCard(String(value), steps, m);
        break;
      }
      case 'weirdo_direction': {
        const card = WEIRDO_TO_CARD[Number(value)];
        out[name] = card ? CARD_TO_WEIRDO[moveCard(card, steps, m)] : value;
        break;
      }
      case 'corner': {
        out[name] = moveCorner(value, steps, m);
        break;
      }
      case 'torch_facing_direction': {
        const v = String(value);
        out[name] = v === 'top' || v === 'bottom' ? value : moveCard(v, steps, m);
        break;
      }
      case 'pillar_axis':
      case 'portal_axis': {
        const v = String(value);
        if (v === 'x' || v === 'z') {
          out[name] = steps % 2 === 1 ? (v === 'x' ? 'z' : 'x') : v;
        } else {
          out[name] = v;
        }
        break;
      }
      case 'upside_down_bit':
      case 'open_bit':
      case 'powered_bit':
      case 'lit':
      case 'toggle_bit':
      case 'button_pressed_bit':
      case 'in_wall_bit':
      case 'disarmed_bit':
      case 'hanging':
      case 'attachment':
      case 'age':
      case 'growth':
      case 'moisturized_amount':
      case 'liquid_depth':
      case 'update_bit':
      case 'persistent_bit':
      case 'stripped_bit':
      case 'explode_bit':
        out[name] = value;
        break;
      default: {
        out[name] = value;
        if (DIRECTED.test(base)) unknown.push(name);
        break;
      }
    }
  }
  return { states: out, unknown };
}

/** 检查一组调色板在旋转/镜像下是否会丢失方向语义。 */
export function findUnknownStates(palette, rotation, mirror) {
  const steps = (Math.round((Number(rotation) || 0) / 90) % 4 + 4) % 4;
  if (steps === 0 && (mirror !== 'x' && mirror !== 'z')) return [];
  const found = new Set();
  for (const entry of palette) {
    const { unknown } = transformStates(entry.states || entry.s || {}, rotation, mirror);
    for (const u of unknown) found.add(u);
  }
  return [...found];
}
