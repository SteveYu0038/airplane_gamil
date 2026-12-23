#!/usr/bin/env node
/**
 * 把 code-to-3d-loop 產出的 LOD0／LOD1／LOD2 三個 GLB 合成一個遊戲用 GLB（再交給 optimize.mjs 壓縮）
 *
 * 用法：
 *   node pack-lods.mjs <設定.json> <輸出.glb>
 *
 * 設定（JSON）：
 *   {
 *     "lods": ["x_LOD0.glb", "x_LOD1.glb", "x_LOD2.glb"],   // 相對於設定檔的路徑
 *     "material": "M_PORT_Crane",                            // 合併後的材質名稱（全部零件共用一張圖集）
 *     "dataSize": 2048,                                      // 法線與 ORM 貼圖縮小後的邊長；底色維持原尺寸
 *     "items": {                                             // 每個節點的處理方式
 *       "ferry": { "scale": 1, "as": "SEA_Ferry" },          // scale：製作時的放大倍率（輸出會除回實際尺寸）；as：輸出名稱
 *       "cntr0": { "scale": 1.5, "single": 0.5 },            // single：只輸出一級，並去掉小於此面積（m²）的三角面
 *       "bollard": { "lods": [0, 1] }                        // lods：只輸出指定層級（小件遠處直接不畫）
 *     },
 *     "pivot": ["trolley", "spreader"]                       // 保留樞軸位置的可動件；其餘節點原點歸零
 *   }
 *
 * - 三個 LOD 由同一份 UV 減面而來，只保留 LOD0 的貼圖，LOD1／LOD2 共用。
 * - 模型製作時正面朝 glTF +Z；遊戲慣例船艏與起重機外伸臂朝 −Z，這裡統一繞 Y 軸轉 180°。
 * - 輸出節點名稱為 <零件>_LOD0／_LOD1／_LOD2。逐件檢查 docs/perf-budget.md 的 LOD 規範（LOD1 ≤50%、LOD2 ≤15%），
 *   超出的零件以 meshoptimizer 再減面到上限。
 */
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const [configPath, output] = process.argv.slice(2);
if (!configPath || !output) {
  console.error('用法：node pack-lods.mjs <設定.json> <輸出.glb>');
  process.exit(2);
}
const cfg = JSON.parse(readFileSync(configPath, 'utf8'));
const dir = dirname(configPath);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const pivots = new Set(cfg.pivot ?? []);

/** 讀出一個 LOD 檔的全部網格：頂點換回實際尺寸，並繞 Y 軸轉 180° */
async function readLod(file) {
  const doc = await io.read(resolve(dir, file));
  const out = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const name = node.getName();
    const item = cfg.items[name];
    if (!item) throw new Error(`${file}：設定檔沒有節點 ${name}`);
    const k = 1 / (item.scale ?? 1);
    const prims = mesh.listPrimitives();
    if (prims.length !== 1) throw new Error(`${file}：${name} 有 ${prims.length} 種材質，應全部併入圖集`);
    const p = prims[0];
    const flip = (acc, s) => {
      const src = acc.getArray();
      const a = new Float32Array(src.length);
      for (let i = 0; i < src.length; i += 3) a.set([-src[i] * s, src[i + 1] * s, -src[i + 2] * s], i);
      return a;
    };
    const t = node.getWorldTranslation();
    out.push({
      key: name,
      name: item.as ?? name,
      position: flip(p.getAttribute('POSITION'), k),
      normal: flip(p.getAttribute('NORMAL'), 1),
      uv: new Float32Array(p.getAttribute('TEXCOORD_0').getArray()),
      index: new Uint32Array(p.getIndices().getArray()),
      translation: pivots.has(name) ? [-t[0] * k, t[1] * k, -t[2] * k] : [0, 0, 0],
    });
  }
  return { doc, out };
}

/** LOD 規範的面數比例上限（略低於 budget.json，保留四捨五入空間） */
const RATIO = [1, 0.495, 0.148];

/** 去掉面積小於 minArea 的三角面（貨櫃門桿等，貼圖上已有） */
function dropSmall(g, minArea) {
  const keep = [];
  const v = (i) => [g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2]];
  for (let i = 0; i < g.index.length; i += 3) {
    const [a, b, c] = [v(g.index[i]), v(g.index[i + 1]), v(g.index[i + 2])];
    const e = b.map((x, k) => x - a[k]);
    const f = c.map((x, k) => x - a[k]);
    const area = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
    if (area >= minArea) keep.push(g.index[i], g.index[i + 1], g.index[i + 2]);
  }
  return compact(g, new Uint32Array(keep));
}

/** 移除沒有被索引引用的頂點 */
function compact(g, index) {
  const map = new Map();
  for (const i of index) if (!map.has(i)) map.set(i, map.size);
  const pick = (src, size) => {
    const out = new Float32Array(map.size * size);
    for (const [from, to] of map) for (let c = 0; c < size; c++) out[to * size + c] = src[from * size + c];
    return out;
  };
  return { ...g, position: pick(g.position, 3), normal: pick(g.normal, 3), uv: pick(g.uv, 2), index: index.map((i) => map.get(i)) };
}

await MeshoptSimplifier.ready;
const levels = [];
for (const f of cfg.lods) levels.push(await readLod(f));
const full = new Map(levels[0].out.map((g) => [g.key, g.index.length]));
levels.forEach((level, lod) => {
  level.out = level.out
    .filter((g) => (cfg.items[g.key].single ? lod === 0 : (cfg.items[g.key].lods ?? [0, 1, 2]).includes(lod)))
    .map((g) => {
      const { single } = cfg.items[g.key];
      if (single) return dropSmall(g, single);
      const limit = Math.floor(((full.get(g.key) ?? 0) / 3) * RATIO[lod]) * 3;
      if (lod === 0 || g.index.length <= limit) return g;
      const [index, error] = MeshoptSimplifier.simplify(g.index, g.position, 3, limit, 0.05, ['Permissive']);
      if (index.length > limit) console.warn(`  注意：${g.name}_LOD${lod} 減面後仍為 ${index.length / 3} 面，高於上限 ${limit / 3}`);
      else console.log(`  ${g.name}_LOD${lod}：${g.index.length / 3} → ${index.length / 3} 面（誤差 ${(error * 100).toFixed(2)}%）`);
      return compact(g, index);
    });
});

// 以 LOD0 檔為底：清空節點與網格，只留一個材質與貼圖
const doc = levels[0].doc;
const root = doc.getRoot();
for (const n of root.listNodes()) n.dispose();
for (const m of root.listMeshes()) m.dispose();
const material = root.listMaterials().find((m) => m.getBaseColorTexture());
if (!material) throw new Error('LOD0 沒有圖集材質');
material.setName(cfg.material);
const buffer = root.listBuffers()[0];
const scene = root.listScenes()[0];
const parent = doc.createNode(cfg.root ?? cfg.material);
scene.addChild(parent);
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
levels.forEach(({ out }, lod) => {
  for (const g of out) {
    const name = cfg.items[g.key].single ? g.name : `${g.name}_LOD${lod}`;
    const n = g.position.length / 3;
    const prim = doc
      .createPrimitive()
      .setMaterial(material)
      .setAttribute('POSITION', accessor('VEC3', g.position))
      .setAttribute('NORMAL', accessor('VEC3', g.normal))
      .setAttribute('TEXCOORD_0', accessor('VEC2', g.uv))
      .setIndices(accessor('SCALAR', n < 65535 ? new Uint16Array(g.index) : g.index));
    parent.addChild(doc.createNode(name).setTranslation(g.translation).setMesh(doc.createMesh(name).addPrimitive(prim)));
    console.log(`  ${name}：${g.index.length / 3} 面`);
  }
});

// 貼圖命名並把資料貼圖縮小
const name = (tex, suffix) => tex && tex.setName(`T_${cfg.material.replace(/^M_/, '')}_${suffix}`);
name(material.getBaseColorTexture(), 'BaseColor');
name(material.getNormalTexture(), 'Normal');
name(material.getMetallicRoughnessTexture(), 'ORM');
for (const tex of [material.getNormalTexture(), material.getMetallicRoughnessTexture()]) {
  if (!tex || !cfg.dataSize) continue;
  const png = await sharp(Buffer.from(tex.getImage())).resize({ width: cfg.dataSize, height: cfg.dataSize, kernel: 'mitchell' }).png().toBuffer();
  tex.setImage(new Uint8Array(png)).setMimeType('image/png');
}
await doc.transform(prune({ propertyTypes: [PropertyType.MESH, PropertyType.PRIMITIVE, PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.MATERIAL, PropertyType.BUFFER] }));
for (const ext of root.listExtensionsUsed()) if (ext.extensionName !== 'EXT_texture_webp') ext.dispose();
await io.write(output, doc);
console.log(`${output}：${root.listMeshes().length} 個網格、${root.listTextures().length} 張貼圖`);
