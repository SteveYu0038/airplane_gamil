#!/usr/bin/env node
// 效能預算檢查（第二輪 C3）：建置後執行，超出 tools/perf/budget.json 任一上限即以非 0 結束。
// 檢查：部署單檔上限（Cloudflare 靜態資源 25 MiB）、首包與總 JS、首次載入資源總量、
//       各模型依 D14 分級的三角面上限、貼圖最大解析度。
// 用法：npm run build && npm run perf:budget
// 在 GitHub Actions 中會把報告寫入 GITHUB_STEP_SUMMARY。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const budget = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/perf/budget.json'), 'utf8'));
const DIST = path.join(ROOT, 'dist');
const PUBLIC = path.join(ROOT, 'public');

const rows = [];
let failed = 0;
const fmt = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(2)} MiB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`);
const num = (n) => n.toLocaleString('en-US');
function check(item, actual, limit, show = fmt) {
  const ok = actual <= limit;
  if (!ok) failed += 1;
  rows.push({ item, actual: show(actual), limit: show(limit), ok, pct: limit ? Math.round((actual / limit) * 100) : 0 });
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

if (!fs.existsSync(DIST)) {
  console.error('找不到 dist/，請先執行 npm run build');
  process.exit(2);
}

// 1. 部署單檔上限
const distFiles = walk(DIST);
const biggest = distFiles.reduce((a, f) => (fs.statSync(f).size > (a ? fs.statSync(a).size : -1) ? f : a), null);
check(`部署最大單檔（${path.relative(DIST, biggest)}）`, fs.statSync(biggest).size, budget.deployFileMaxBytes);

// 2. JS：入口檔（index.html 引用的 module script）與全部 JS
const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const entryRel = (html.match(/<script[^>]+type="module"[^>]+src="\/?([^"]+)"/) ?? [])[1];
const jsFiles = distFiles.filter((f) => f.endsWith('.js'));
if (entryRel) {
  const entry = path.join(DIST, entryRel);
  const size = fs.statSync(entry).size;
  check(`首包 JS（${entryRel}，gzip ${fmt(zlib.gzipSync(fs.readFileSync(entry)).length)}）`, size, budget.js.entryMaxBytes);
} else {
  failed += 1;
  rows.push({ item: '首包 JS', actual: '找不到入口', limit: '-', ok: false, pct: 0 });
}
// 啟動必載程式：入口＋入口立即動態載入的主程式分包與 KTX2 轉碼器（P3 / A2 分包後）
const bootPatterns = (budget.js.bootChunks ?? []).map((p) => new RegExp(p));
const bootFiles = distFiles.filter((f) => {
  const rel = path.relative(DIST, f).split(path.sep).join('/');
  return rel === entryRel || bootPatterns.some((re) => re.test(rel));
});
if (budget.js.bootMaxBytes) {
  const bootBytes = bootFiles.reduce((s, f) => s + fs.statSync(f).size, 0);
  const bootGzip = bootFiles.reduce((s, f) => s + zlib.gzipSync(fs.readFileSync(f)).length, 0);
  check(`啟動必載程式（${bootFiles.length} 檔，gzip ${fmt(bootGzip)}）`, bootBytes, budget.js.bootMaxBytes);
}
check(`全部 JS（${jsFiles.length} 檔）`, jsFiles.reduce((s, f) => s + fs.statSync(f).size, 0), budget.js.totalMaxBytes);

// 3. 首次載入資源總量
let firstLoad = 0;
for (const rel of budget.firstLoad.files) {
  const p = path.join(PUBLIC, rel);
  if (fs.existsSync(p)) firstLoad += fs.statSync(p).size;
  else {
    failed += 1;
    rows.push({ item: `首次載入資源 ${rel}`, actual: '檔案不存在', limit: '-', ok: false, pct: 0 });
  }
}
// world_v03：啟動時預載各機場周邊的地形分塊（與 src/sim/terrainData.ts 的規則相同）
let tileCount = 0;
const tileRadius = budget.firstLoad.worldTilesAroundAirportsM ?? 0;
const layoutPath = path.join(PUBLIC, 'world/world_layout_v03.json');
if (tileRadius > 0 && fs.existsSync(layoutPath)) {
  const layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
  const t = layout.terrain.tiles;
  const avail = new Set(t.available);
  const keys = new Set();
  for (const a of layout.airports.filter((ap) => !ap.region)) {
    for (let iz = 0; iz < t.tile_rows; iz++) {
      for (let ix = 0; ix < t.tile_cols; ix++) {
        const x0 = t.origin_x + ix * t.tile_size_m;
        const z0 = t.origin_z + iz * t.tile_size_m;
        const cx = Math.max(x0, Math.min(a.x, x0 + t.tile_size_m));
        const cz = Math.max(z0, Math.min(a.z, z0 + t.tile_size_m));
        if (Math.hypot(cx - a.x, cz - a.z) <= tileRadius && avail.has(`${ix}_${iz}`)) keys.add(`${ix}_${iz}`);
      }
    }
  }
  for (const k of keys) firstLoad += fs.statSync(path.join(PUBLIC, 'world', t.path, `t_${k}.bin`)).size;
  tileCount = keys.size;
}
check(`首次載入資源（${budget.firstLoad.files.length} 檔＋地形分塊 ${tileCount} 塊，不含 JS）`, firstLoad, budget.firstLoad.maxBytes);

// 4. 模型三角面與貼圖
const stats = JSON.parse(
  execFileSync(process.execPath, ['tools/assets/glb-stats.mjs', '--json', 'public/models'], { encoding: 'utf8', maxBuffer: 64 << 20 }),
);
const byName = new Map(stats.map((s) => [path.basename(s.file), s]));
for (const m of budget.models) {
  const s = byName.get(m.file);
  if (!s) {
    failed += 1;
    rows.push({ item: `${m.file}`, actual: '檔案不存在', limit: '-', ok: false, pct: 0 });
    continue;
  }
  const nodes = s.nodeTriangles ?? [];
  if (m.groups) {
    for (const g of m.groups) {
      const inc = g.match ? new RegExp(g.match) : null;
      const exc = g.exclude ? new RegExp(g.exclude) : null;
      const tris = nodes.filter((n) => (!inc || inc.test(n.name)) && (!exc || !exc.test(n.name))).reduce((a, n) => a + n.triangles, 0);
      check(`${m.file} ${g.name}（${m.tier} 級）三角面`, tris, g.maxTriangles, num);
    }
  }
  if (m.groupBy) {
    const re = new RegExp(m.groupBy);
    const groups = new Map();
    for (const n of nodes) {
      const key = (n.name.match(re) ?? [])[1] ?? m.groupByFallback;
      groups.set(key, (groups.get(key) ?? 0) + n.triangles);
    }
    for (const [key, tris] of [...groups].sort()) check(`${m.file} ${key}（${m.tier} 級）三角面`, tris, m.maxTrianglesPerGroup, num);
  }
  if (m.maxTrianglesPerNode) {
    const worst = nodes.reduce((a, n) => (n.triangles > a.triangles ? n : a), { name: '-', triangles: 0 });
    check(`${m.file} 最大單一物件 ${worst.name}（${m.tier} 級）三角面`, worst.triangles, m.maxTrianglesPerNode, num);
  }
}
for (const s of stats) {
  const maxPx = Math.max(0, ...s.images.map((i) => (i.dims ? Math.max(...i.dims) : 0)));
  if (maxPx > 0) check(`${path.basename(s.file)} 最大貼圖邊長`, maxPx, budget.textureMaxPx, (v) => `${v} px`);
}

// 輸出
const lines = [
  '## 效能預算報告',
  '',
  '| 項目 | 實際 | 上限 | 使用率 | 結果 |',
  '| --- | --- | --- | --- | --- |',
  ...rows.map((r) => `| ${r.item} | ${r.actual} | ${r.limit} | ${r.pct}% | ${r.ok ? '通過' : '**超標**'} |`),
  '',
  failed ? `共 ${failed} 項超出預算。` : '全部項目皆在預算內。',
];
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
process.exit(failed ? 1 : 0);
