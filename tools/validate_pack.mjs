// 打包前自检：manifest 结构、数据模块可加载、RLE 长度与调色板下标合法。
// 运行: node tools/validate_pack.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const packDir = path.resolve(here, '..', 'pack');

const problems = [];
const ok = (msg) => console.log('ok   ' + msg);
const bad = (msg) => { problems.push(msg); console.error('FAIL ' + msg); };

const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'manifest.json'), 'utf8'));
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!uuidRe.test(manifest.header?.uuid || '')) bad('header.uuid 格式不对'); else ok('header.uuid');
if (!Array.isArray(manifest.header?.version) || manifest.header.version.length !== 3) bad('header.version'); else ok('header.version');
if (!Array.isArray(manifest.header?.min_engine_version)) bad('min_engine_version'); else ok('min_engine_version');

const scriptMod = (manifest.modules || []).find((m) => m.type === 'script');
if (!scriptMod) bad('缺少 script 模块'); else ok('script 模块');
if (scriptMod) {
  if (!uuidRe.test(scriptMod.uuid || '')) bad('script.uuid'); else ok('script.uuid');
  const entry = path.join(packDir, scriptMod.entry || '');
  if (!fs.existsSync(entry)) bad('script.entry 不存在: ' + scriptMod.entry); else ok('script.entry 存在');
}
const dep = (manifest.dependencies || []).find((d) => d.module_name === '@minecraft/server');
if (!dep) bad('缺少 @minecraft/server 依赖'); else ok('依赖 @minecraft/server ' + dep.version);

const { pathToFileURL } = await import('node:url');
const { SCHEMATICS } = await import(pathToFileURL(path.join(packDir, 'scripts/data/registry.js')).href);
if (!SCHEMATICS.length) bad('registry 为空');
for (const meta of SCHEMATICS) {
  const d = meta.data;
  const [sx, sy, sz] = d.size;
  const total = sx * sy * sz;
  let layerBad = 0;
  for (const rle of d.layers) {
    let n = 0;
    for (let i = 0; i < rle.length; i += 2) n += rle[i + 1];
    if (n !== total) layerBad++;
  }
  const maxIdx = Math.max(...d.layers.flatMap((rle) => rle.filter((_, i) => i % 2 === 0)));
  const idxOk = maxIdx < d.palette.length;
  if (layerBad) bad(`${meta.id}: ${layerBad} 层的 RLE 总数 != ${total}`);
  if (!idxOk) bad(`${meta.id}: 调色板下标越界 (${maxIdx} >= ${d.palette.length})`);
  if (d.palette.some((e) => !e.i)) bad(`${meta.id}: 有调色板项没有 id`);
  ok(`${meta.id}: ${d.size.join('x')} palette=${d.palette.length} layers=${d.layers.length} blocks=${d.stats?.blocks}`);
}

// 图标
const icon = path.join(packDir, 'pack_icon.png');
if (fs.existsSync(icon)) ok('pack_icon.png ' + fs.statSync(icon).size + 'B'); else bad('缺少 pack_icon.png');

console.log(problems.length ? `\n${problems.length} 个问题` : '\n全部通过');
process.exitCode = problems.length ? 1 : 0;
