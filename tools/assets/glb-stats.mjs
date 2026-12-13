#!/usr/bin/env node
// GLB 資產統計工具（無外部相依）
// 用法：node tools/assets/glb-stats.mjs [檔案或資料夾 ...]（預設 public/models）
// 輸出：檔案大小、三角面數（含實例化重複計算）、頂點數、網格／材質／貼圖數量、貼圖解析度、節點數。
// 用途：更新 docs/asset-inventory.md 的「面數／檔案大小」欄位，以及 PR 內附的資產數據。
import fs from 'node:fs';
import path from 'node:path';

const MODE_TRIANGLES = 4;
const MODE_TRIANGLE_STRIP = 5;
const MODE_TRIANGLE_FAN = 6;

/** 讀取 GLB 的 JSON 區塊與 BIN 區塊 */
function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file} 不是有效的 GLB 檔`);
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buf.length) {
    const len = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    const chunk = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) bin = chunk;
    offset += 8 + len;
  }
  return { size: buf.length, json, bin };
}

/** 由影像檔頭讀取寬高（支援 PNG、JPEG、WebP、KTX2） */
function imageSize(b) {
  if (!b || b.length < 30) return null;
  if (b.readUInt32BE(0) === 0xab4b5458 && b.readUInt32BE(4) === 0x203230bb) return [b.readUInt32LE(20), b.readUInt32LE(24)];
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const fourcc = b.toString('ascii', 12, 16);
    if (fourcc === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (fourcc === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (fourcc === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      }
      i += 2 + len;
    }
  }
  return null;
}

/** 單一 primitive 的三角面數 */
function primitiveTriangles(gltf, prim) {
  const mode = prim.mode ?? MODE_TRIANGLES;
  const count = prim.indices !== undefined
    ? gltf.accessors[prim.indices].count
    : gltf.accessors[prim.attributes.POSITION].count;
  if (mode === MODE_TRIANGLES) return Math.floor(count / 3);
  if (mode === MODE_TRIANGLE_STRIP || mode === MODE_TRIANGLE_FAN) return Math.max(0, count - 2);
  return 0; // 點、線不計
}

function statsFor(file) {
  const { size, json: g, bin } = readGlb(file);
  const meshTris = (g.meshes ?? []).map((m) => m.primitives.reduce((s, p) => s + primitiveTriangles(g, p), 0));
  const meshVerts = (g.meshes ?? []).map((m) => m.primitives.reduce((s, p) => s + g.accessors[p.attributes.POSITION].count, 0));
  let triangles = 0;
  let vertices = 0;
  let meshNodes = 0;
  /** 每個網格節點的三角面數（含實例化重複），供效能預算檢查依節點名稱分組 */
  const nodeTriangles = [];
  for (const n of g.nodes ?? []) {
    if (n.mesh === undefined) continue;
    const inst = n.extensions?.EXT_mesh_gpu_instancing;
    const copies = inst ? g.accessors[inst.attributes.TRANSLATION ?? Object.values(inst.attributes)[0]].count : 1;
    nodeTriangles.push({ name: n.name ?? '', triangles: meshTris[n.mesh] * copies });
    triangles += meshTris[n.mesh] * copies;
    vertices += meshVerts[n.mesh] * copies;
    meshNodes += 1;
  }
  const images = (g.images ?? []).map((img, i) => {
    let bytes = 0;
    let dims = null;
    if (img.bufferView !== undefined && bin) {
      const bv = g.bufferViews[img.bufferView];
      const data = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      bytes = bv.byteLength;
      dims = imageSize(data);
    }
    return { name: img.name ?? `image_${i}`, mimeType: img.mimeType ?? '', bytes, dims };
  });
  const extrasNodes = (g.nodes ?? []).filter((n) => n.extras && Object.keys(n.extras).length).length;
  return {
    file,
    size,
    triangles,
    vertices,
    nodes: (g.nodes ?? []).length,
    meshNodes,
    meshes: (g.meshes ?? []).length,
    materials: (g.materials ?? []).length,
    images,
    extrasNodes,
    generator: g.asset?.generator ?? '',
    extensions: g.extensionsUsed ?? [],
    nodeTriangles,
  };
}

function fmtBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}

function collect(targets) {
  const files = [];
  for (const t of targets) {
    if (!fs.existsSync(t)) { console.error(`找不到：${t}`); continue; }
    if (fs.statSync(t).isDirectory()) {
      for (const f of fs.readdirSync(t).sort()) if (f.toLowerCase().endsWith('.glb')) files.push(path.join(t, f));
    } else files.push(t);
  }
  return files;
}

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const targets = args.filter((a) => a !== '--json');
const files = collect(targets.length ? targets : ['public/models']);
const results = files.map(statsFor);

if (asJson) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const r of results) {
    console.log(`\n■ ${r.file}`);
    console.log(`  檔案大小：${fmtBytes(r.size)}（${r.size.toLocaleString('en-US')} bytes）`);
    console.log(`  三角面數：${r.triangles.toLocaleString('en-US')}　頂點數：${r.vertices.toLocaleString('en-US')}`);
    console.log(`  節點：${r.nodes}（含網格 ${r.meshNodes}、具 extras ${r.extrasNodes}）　網格：${r.meshes}　材質：${r.materials}`);
    for (const img of r.images) {
      const d = img.dims ? `${img.dims[0]}×${img.dims[1]}` : '尺寸未知';
      console.log(`  貼圖：${img.name}（${img.mimeType}，${d}，${fmtBytes(img.bytes)}）`);
    }
    if (r.extensions.length) console.log(`  glTF 擴充：${r.extensions.join(', ')}`);
    console.log(`  產生器：${r.generator}`);
  }
}
