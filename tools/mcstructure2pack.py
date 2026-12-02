#!/usr/bin/env python3
"""把 .mcstructure（含 Lamium 的压缩变体）转成行为包内使用的紧凑 JSON。

用法:
  python mcstructure2pack.py --src "<目录>" --out "<pack>/data/schematics"
         [--lamium "<world>/lamium/schematics.json"]
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import struct
import sys
import zlib


class Reader:
    def __init__(self, data: bytes):
        self.b = data
        self.i = 0

    def u1(self):
        v = self.b[self.i]
        self.i += 1
        return v

    def i4(self):
        v = struct.unpack_from('<i', self.b, self.i)[0]
        self.i += 4
        return v

    def u2(self):
        v = struct.unpack_from('<H', self.b, self.i)[0]
        self.i += 2
        return v

    def raw_str(self):
        n = self.u2()
        v = self.b[self.i:self.i + n]
        self.i += n
        return v


def read_payload(r: Reader, tag: int):
    if tag in (1, 2, 3, 4, 5, 6):
        fmt = {1: '<b', 2: '<h', 3: '<i', 4: '<q', 5: '<f', 6: '<d'}[tag]
        size = struct.calcsize(fmt)
        v = struct.unpack_from(fmt, r.b, r.i)[0]
        r.i += size
        return v
    if tag == 7:
        n = r.i4()
        raw = r.b[r.i:r.i + n]
        r.i += n
        return raw
    if tag == 8:
        return r.raw_str()
    if tag == 9:
        et = r.u1()
        n = r.i4()
        return [read_payload(r, et) for _ in range(n)]
    if tag == 10:
        out = collections.OrderedDict()
        while True:
            t = r.u1()
            if t == 0:
                break
            name = r.raw_str()
            out[name] = read_payload(r, t)
        return out
    if tag == 11:
        n = r.i4()
        return [r.i4() for _ in range(n)]
    if tag == 12:
        n = r.i4()
        return [struct.unpack_from('<q', r.b, r.i + 8 * k)[0] for k in range(n)]
    raise ValueError(f'unknown NBT tag {tag} at {r.i}')


def parse_nbt(data: bytes, offset: int = 0):
    r = Reader(data)
    r.i = offset
    tag = r.u1()
    r.raw_str()
    return read_payload(r, tag), r.i


def decompress(payload: bytes, method: int):
    if method == 0:
        return payload
    wbits = {1: 15, 2: -15, 3: 31}.get(method, 15)
    return zlib.decompress(payload, wbits)


def to_ints(value):
    if isinstance(value, (bytes, bytearray)):
        return [struct.unpack_from('<i', value, 4 * k)[0] for k in range(len(value) // 4)]
    return list(value)


def rle_encode(values):
    """[值, 次数, 值, 次数, ...]"""
    out = []
    prev = None
    count = 0
    for v in values:
        if v == prev:
            count += 1
        else:
            if prev is not None:
                out.append(prev)
                out.append(count)
            prev = v
            count = 1
    if prev is not None:
        out.append(prev)
        out.append(count)
    return out


SLUG_TABLE = {
    '溺尸塔': 'drowned_tower',
    '村庄': 'village',
    '刷怪塔': 'mob_farm',
    '农场': 'farm',
    '房子': 'house',
    '城堡': 'castle',
    '矿道': 'mine',
}


def ascii_slug(text: str, fallback: str) -> str:
    for k, v in SLUG_TABLE.items():
        if k in text:
            return v
    safe = ''.join(ch if (ch.isalnum() and ch.isascii()) or ch in '-_' else '_' for ch in text)
    safe = safe.strip('_').lower()
    return safe or fallback


def convert(path: str, name=None):
    raw = open(path, 'rb').read()
    root, _ = parse_nbt(raw)
    if b'structure' not in root:
        raise ValueError('不是结构文件：缺少 structure 键')
    size = to_ints(root[b'size'])
    origin = to_ints(root.get(b'structure_world_origin', b'\0' * 12))
    method = int(root[b'compression']) if b'compression' in root else 0
    inner = decompress(root[b'structure'], method)
    body, _ = parse_nbt(inner)
    pal = body[b'palette'][b'default']
    entries = []
    for bp in pal[b'block_palette']:
        block_id = bp[b'name'].decode('utf-8')
        states = {}
        for k, v in bp.get(b'states', {}).items():
            states[k.decode('utf-8')] = v.decode('utf-8') if isinstance(v, (bytes, bytearray)) else v
        entries.append({'i': block_id, 's': states})

    layers = [rle_encode(to_ints(layer)) for layer in body[b'block_indices']]

    counter = collections.Counter()
    for layer in body[b'block_indices']:
        for v in to_ints(layer):
            if v >= 0:
                counter[entries[v]['i']] += 1
    total = sum(counter.values())
    solid = total - counter.get('minecraft:air', 0)
    kinds = {k: v for k, v in counter.items() if k != 'minecraft:air'}

    return {
        'id': '',
        'name': name or os.path.splitext(os.path.basename(path))[0],
        'source': os.path.basename(path),
        'size': size,
        'origin': origin,
        'palette': entries,
        'layers': layers,
        'stats': {'cells': total, 'blocks': solid, 'kinds': len(kinds)},
        'entities': len(body.get(b'entities', [])),
    }


def emit_js(js_out: str, json_dir: str, index: list):
    """Bedrock 脚本读不到文件，所以数据必须以 JS 模块形式打包。"""
    os.makedirs(js_out, exist_ok=True)
    lines = ['// 由 tools/mcstructure2pack.py 生成，请勿手改', '']
    imports = []
    items = []
    for i, meta in enumerate(index):
        sid = meta['id']
        data = json.load(open(os.path.join(json_dir, sid + '.json'), encoding='utf-8'))
        payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
        var = 's%d' % i
        with open(os.path.join(js_out, sid + '.js'), 'w', encoding='utf-8') as fh:
            fh.write('// 由 tools/mcstructure2pack.py 生成，请勿手改\n')
            fh.write('export const SCHEMATIC = %s;\n' % payload)
        imports.append('import { SCHEMATIC as %s } from "./%s.js";' % (var, sid))
        meta_js = json.dumps({k: meta[k] for k in ('id', 'name', 'size', 'stats', 'origin') if k in meta},
                             ensure_ascii=False, separators=(',', ':'))
        preset = meta.get('preset')
        preset_js = json.dumps(preset, ensure_ascii=False, separators=(',', ':')) if preset else 'null'
        items.append('  { ...%s, preset: %s, data: %s },' % (meta_js, preset_js, var))
    lines += imports + ['', 'export const SCHEMATICS = ['] + items + ['];', '']
    with open(os.path.join(js_out, 'registry.js'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines))
    print('JS 数据模块: %s（%d 个）' % (js_out, len(index)))


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--js-out', help='同时生成脚本用的 JS 数据模块（pack/scripts/data）')
    ap.add_argument('--lamium')
    ap.add_argument('--id', action='append', default=[])
    args = ap.parse_args(argv)

    id_map = {}
    for spec in args.id:
        fn, _, sid = spec.partition('=')
        id_map[fn] = sid

    presets = {}
    if args.lamium and os.path.exists(args.lamium):
        data = json.load(open(args.lamium, encoding='utf-8'))
        for p in data.get('placements', []):
            presets[p.get('file', '')] = {
                'origin': [p.get('x', 0), p.get('y', 0), p.get('z', 0)],
                'rotation': (p.get('rotation', 0) * 90) % 360,
                'mirror': {0: 'none', 1: 'x', 2: 'z'}.get(p.get('mirror', 0), 'none'),
                'dimension': p.get('dimension', 0),
            }

    os.makedirs(args.out, exist_ok=True)
    index = []
    files = sorted(f for f in os.listdir(args.src) if f.lower().endswith('.mcstructure'))
    for i, fn in enumerate(files):
        base = os.path.splitext(fn)[0]
        sid = id_map.get(fn) or ascii_slug(base, 'schematic_%d' % i)
        preset = presets.get(fn)
        data = convert(os.path.join(args.src, fn), name=base)
        data['id'] = sid
        if preset:
            data['preset'] = {'origin': preset['origin'], 'rotation': preset['rotation'],
                              'mirror': preset['mirror'], 'dimension': preset['dimension']}
        out_path = os.path.join(args.out, sid + '.json')
        with open(out_path, 'w', encoding='utf-8') as fh:
            json.dump(data, fh, ensure_ascii=False, separators=(',', ':'))
        kb = os.path.getsize(out_path) / 1024
        index.append({'id': sid, 'name': data['name'], 'file': sid + '.json',
                      'size': data['size'], 'stats': data['stats'],
                      'origin': data['origin'], 'preset': data.get('preset')})
        print('%-24s -> %-14s %-14s blocks=%6d kinds=%3d json=%7.1fKB layers=%d'
              % (fn, sid, str(data['size']), data['stats']['blocks'],
                 data['stats']['kinds'], kb, len(data['layers'])))

    with open(os.path.join(args.out, 'index.json'), 'w', encoding='utf-8') as fh:
        json.dump({'schematics': index}, fh, ensure_ascii=False, indent=1)
    print('\nindex.json: %d 个蓝图' % len(index))

    if args.js_out:
        emit_js(args.js_out, args.out, index)


if __name__ == '__main__':
    main(sys.argv[1:])
