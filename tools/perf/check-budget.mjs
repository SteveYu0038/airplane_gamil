#!/usr/bin/env node
// 效能預算檢查（第二輪 C3）：建置後執行，超出 tools/perf/budget.json 任一上限即以非 0 結束。
// 檢查：部署單檔上限（Cloudflare 靜態資源 25 MiB）、首包與總 JS、首次載入資源總量（附加區域另列小計）、
//       音檔大小、各模型檔案大小、依 D14／預算 v2 分級的三角面上限、貼圖最大解析度、貼圖顯示記憶體估算。
// 使用率達 budget.warnAtPct（預設 85%）標示「注意」但不算失敗，提醒下一批資產前先評估。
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
const WARN_PCT = budget.warnAtPct ?? 85;
let warned = 0;
function check(item, actual, limit, show = fmt, { warnable = true } = {}) {
  const ok = actual <= limit;
  if (!ok) failed += 1;
  const pct = limit ? Math.round((actual / limit) * 100) : 0;
  const warn = warnable && ok && pct >= WARN_PCT;
  if (warn) warned += 1;
  rows.push({ item, actual: show(actual), limit: show(limit), ok, warn, pct });
}
function note(item, actual) {
  rows.push({ item, actual, limit: '-', ok: true, info: true, pct: 0 });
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
// world_v03 起：啟動時預載各機場周邊的地形分塊（與 src/sim/terrainData.ts 的規則相同：
// 只算非附加區域、且距世界原點 preloadAirportsWithinM 內的機場）
let tileCount = 0;
let tileBytes = 0;
const tileRadius = budget.firstLoad.worldTilesAroundAirportsM ?? 0;
const airportRange = budget.firstLoad.preloadAirportsWithinM ?? Infinity;
const layoutRel = budget.firstLoad.files.find((f) => /world_layout_v\d+\.json$/.test(f));
const layoutPath = layoutRel ? path.join(PUBLIC, layoutRel) : null;
if (tileRadius > 0 && layoutPath && fs.existsSync(layoutPath)) {
  const layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
  const t = layout.terrain.tiles;
  const avail = new Set(t.available);
  const keys = new Set();
  for (const a of layout.airports.filter((ap) => !ap.region && Math.hypot(ap.x, ap.z) <= airportRange)) {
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
  for (const k of keys) tileBytes += fs.statSync(path.join(PUBLIC, 'world', t.path, `t_${k}.bin`)).size;
  firstLoad += tileBytes;
  tileCount = keys.size;
}
check(`首次載入資源（${budget.firstLoad.files.length} 檔＋地形分塊 ${tileCount} 塊，不含 JS）`, firstLoad, budget.firstLoad.maxBytes);
// 小計：讓下一批資產知道空間花在哪裡（不另設上限）
const sumOf = (re) => budget.firstLoad.files.filter((f) => re.test(f)).reduce((a, f) => a + (fs.existsSync(path.join(PUBLIC, f)) ? fs.statSync(path.join(PUBLIC, f)).size : 0), 0);
note('　└ 模型（models/）', fmt(sumOf(/^models\//)));
note('　└ 附加區域（world/region_*，啟動時全部載入）', fmt(sumOf(/^world\/region_/)));
note(`　└ 世界版面＋總覽網格＋機場周邊分塊 ${tileCount} 塊`, fmt(sumOf(/^world\/(?!region_)/) + tileBytes));

// 3b. 音檔（背景音樂、語音）：延後載入，只檢查單檔與合計大小
if (budget.audio) {
  const dir = path.join(PUBLIC, budget.audio.dir);
  const files = fs.existsSync(dir) ? walk(dir) : [];
  if (files.length > 0) {
    const sizes = files.map((f) => ({ f: path.relative(PUBLIC, f), size: fs.statSync(f).size })).sort((a, b) => b.size - a.size);
    check(`音檔最大單檔（${sizes[0].f}）`, sizes[0].size, budget.audio.fileMaxBytes);
    check(`音檔合計（${sizes.length} 檔，延後載入）`, sizes.reduce((s, x) => s + x.size, 0), budget.audio.totalMaxBytes);
  }
}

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
  if (m.maxFileBytes) check(`${m.file} 檔案大小（${m.tier} 級）`, s.size, m.maxFileBytes);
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
const tierOf = new Map(budget.models.map((m) => [m.file, m.tier]));
for (const s of stats) {
  const maxPx = Math.max(0, ...s.images.map((i) => (i.dims ? Math.max(...i.dims) : 0)));
  const limitPx = budget.textureMaxPxByTier?.[tierOf.get(path.basename(s.file))] ?? budget.textureMaxPx;
  // 貼圖用到上限邊長是刻意的（精細度優先），不列「注意」
  if (maxPx > 0) check(`${path.basename(s.file)} 最大貼圖邊長`, maxPx, limitPx, (v) => `${v} px`, { warnable: false });
}

// 4b. LOD 規範（v2.1，R4）：_LOD1／_LOD2 節點對 LOD0 的三角面比例
if (budget.lod) {
  for (const s of stats) {
    // 套件拆成遠景檔與 _near 近景檔（split-lod.mjs）時，LOD0 在近景檔：合併比對，近景檔不單獨檢查
    if (/_near\.glb$/.test(s.file)) continue;
    const near = stats.find((q) => path.basename(q.file) === path.basename(s.file).replace(/\.glb$/, '_near.glb'));
    const nodes = [...(s.nodeTriangles ?? []), ...(near?.nodeTriangles ?? [])];
    const base = new Map();
    for (const n of nodes) {
      const m = n.name.match(/^(.*?)(?:_LOD(\d+))?$/);
      const key = m[1];
      const level = m[2] === undefined ? 0 : Number(m[2]);
      if (!base.has(key)) base.set(key, new Map());
      base.get(key).set(level, (base.get(key).get(level) ?? 0) + n.triangles);
    }
    for (const [level, limit] of [[1, budget.lod.lod1MaxRatio], [2, budget.lod.lod2MaxRatio]]) {
      let worst = null;
      for (const [key, levels] of base) {
        const lod0 = levels.get(0);
        const tris = levels.get(level);
        if (!lod0 || tris === undefined) continue;
        const ratio = tris / lod0;
        if (!worst || ratio > worst.ratio) worst = { key, ratio };
      }
      if (worst) check(`${path.basename(s.file)} LOD${level}／LOD0（${worst.key}）`, worst.ratio, limit, (v) => `${(v * 100).toFixed(1)}%`, { warnable: false });
    }
  }
}

// 5. 貼圖顯示記憶體估算（GPU 端解壓後的大小，與下載大小無關）
//    KTX2 以最壞情況 8 bpp（BC7／ASTC 4×4，UASTC 或 ETC1S 轉 BC7）計；PNG／JPEG／WebP 以 RGBA8 32 bpp 計；含 mipmap ×4/3。
const gpu = budget.gpuTexture;
if (gpu) {
  const bytesOf = (img) => {
    if (!img.dims) return 0;
    const bpp = img.mimeType === 'image/ktx2' ? 1 : 4;
    return Math.round(img.dims[0] * img.dims[1] * bpp * (4 / 3));
  };
  let total = 0;
  for (const s of stats) {
    const b = s.images.reduce((a, i) => a + bytesOf(i), 0);
    total += b;
    if (gpu.perModelMaxBytes && b > 0) check(`${path.basename(s.file)} 貼圖顯示記憶體（估算）`, b, gpu.perModelMaxBytes);
  }
  if (gpu.totalMaxBytes) check(`全部模型貼圖顯示記憶體（估算，${stats.length} 檔同時載入）`, total, gpu.totalMaxBytes);
}

// 6. 串流預算（v2.1）：同一個 10 km 分塊的延後載入資源合計
if (budget.streaming) {
  const perTile = new Map();
  let total = 0;
  for (const src of budget.streaming.sources) {
    const dir = path.join(DIST, src.dir);
    if (!fs.existsSync(dir)) continue;
    const re = new RegExp(src.pattern);
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(re);
      if (!m) continue;
      const size = fs.statSync(path.join(dir, f)).size;
      total += size;
      perTile.set(m[1], (perTile.get(m[1]) ?? 0) + size);
    }
  }
  const worst = [...perTile].reduce((a, t) => (t[1] > a[1] ? t : a), ['-', 0]);
  note(`延後載入分塊資源合計（${perTile.size} 塊，${budget.streaming.sources.map((x) => x.name).join('＋')}）`, fmt(total));
  check(`串流：單一 10 km 分塊最大（${worst[0]}）`, worst[1], budget.streaming.tileMaxBytes);
}

// 輸出
const lines = [
  '## 效能預算報告',
  '',
  '| 項目 | 實際 | 上限 | 使用率 | 結果 |',
  '| --- | --- | --- | --- | --- |',
  ...rows.map((r) =>
    r.info
      ? `| ${r.item} | ${r.actual} | - | - | 小計 |`
      : `| ${r.item} | ${r.actual} | ${r.limit} | ${r.pct}% | ${!r.ok ? '**超標**' : r.warn ? '注意' : '通過'} |`,
  ),
  '',
  failed ? `共 ${failed} 項超出預算。` : '全部項目皆在預算內。',
  warned ? `另有 ${warned} 項使用率達 ${WARN_PCT}% 以上（標示「注意」，不算失敗），下一批資產前請先評估。` : '',
];
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
process.exit(failed ? 1 : 0);
