#!/usr/bin/env node
/**
 * 遊戲 GLB 壓縮（P3 / A1＋Q0）
 *
 * 用法：node optimize.mjs <輸入.glb> <輸出.glb> [--quality 160] [--max-size 4096] [--uastc normal|data|all] [--data-quality N]
 *       [--fine <名稱規則>] [--half <名稱規則>]
 *
 * 處理內容：
 * 1. 幾何：meshopt 重排 → 只量化 NORMAL／TANGENT／TEXCOORD／COLOR（不量化 POSITION，
 *    因為量化位置會改寫節點 TRS，程式以節點旋轉驅動的舵面、起落架樞軸會偏移）→ EXT_meshopt_compression。
 * 2. 貼圖：每張轉為 KTX2（Basis Universal ETC1S＋mipmap），色彩貼圖（BaseColor／Emission）用 sRGB，
 *    資料貼圖（ORM、Normal）用線性；Normal 另加 -normal_map。需要 basisu 執行檔（環境變數 BASISU 或 PATH）。
 *    --uastc normal|data|all：指定類別改用 UASTC（RDO＋Zstandard 超壓縮），避免 ETC1S 在法線上的色塊與帶狀失真
 *    （資源預算 R3，A 級外觀用）；--data-quality 另設 ETC1S 資料貼圖品質（預設同 --quality）。
 *    --fine／--half：名稱符合規則（正規表示式）的貼圖改用 UASTC／縮為一半邊長。塗裝這類大塊異色斜向交界的貼圖，
 *    ETC1S 每 4×4 像素只有一組色相，交界會呈鋸齒並帶方塊狀色差；UASTC 的顯示記憶體是 ETC1S 的兩倍，要逐張評估。
 * 3. 節點名稱、extras、材質參數、動畫不變。
 *
 * 輸入必須是 Blender 匯出的未壓縮 GLB；已壓縮的檔案會被拒絕，避免重複壓縮造成品質累積損失。
 */
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization, KHRTextureBasisu } from '@gltf-transform/extensions';
import { reorder, quantize } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';

function parseArgs(argv) {
  const pos = [];
  const opt = { quality: 160, maxSize: 4096, uastc: 'none', dataQuality: 0, fine: null, half: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--quality') opt.quality = Number(argv[++i]);
    else if (a === '--max-size') opt.maxSize = Number(argv[++i]);
    else if (a === '--uastc') opt.uastc = argv[++i];
    else if (a === '--data-quality') opt.dataQuality = Number(argv[++i]);
    else if (a === '--fine') opt.fine = new RegExp(argv[++i]);
    else if (a === '--half') opt.half = new RegExp(argv[++i]);
    else pos.push(a);
  }
  if (pos.length !== 2) {
    console.error('用法：node optimize.mjs <輸入.glb> <輸出.glb> [--quality 160] [--max-size 4096] [--uastc normal|data|all] [--data-quality N]');
    process.exit(2);
  }
  if (!['none', 'normal', 'data', 'all'].includes(opt.uastc)) {
    console.error(`--uastc 只接受 normal、data、all（收到 ${opt.uastc}）`);
    process.exit(2);
  }
  return { input: pos[0], output: pos[1], ...opt };
}

/** 依材質用途判斷貼圖類別：color（sRGB）、data（線性）、normal */
function classifyTextures(doc) {
  const kinds = new Map();
  const mark = (tex, kind) => {
    if (!tex) return;
    const prev = kinds.get(tex);
    // 同一張貼圖若同時被當成色彩與資料使用，以線性處理較安全
    kinds.set(tex, prev && prev !== kind ? 'data' : kind);
  };
  for (const m of doc.getRoot().listMaterials()) {
    mark(m.getBaseColorTexture(), 'color');
    mark(m.getEmissiveTexture(), 'color');
    mark(m.getMetallicRoughnessTexture(), 'data');
    mark(m.getOcclusionTexture(), 'data');
    mark(m.getNormalTexture(), 'normal');
  }
  return kinds;
}

function basisuPath() {
  return process.env.BASISU || 'basisu';
}

async function encodeKtx2(tex, kind, opt, work) {
  const name = (tex.getName() || 'texture').replace(/[^\w-]+/g, '_');
  const png = join(work, `${name}.png`);
  const ktx = join(work, `${name}.ktx2`);
  let img = sharp(Buffer.from(tex.getImage()));
  const meta = await img.metadata();
  const largest = Math.max(meta.width ?? 0, meta.height ?? 0);
  const limit = opt.half?.test(tex.getName()) ? Math.min(opt.maxSize, largest / 2) : opt.maxSize;
  if (largest > limit) img = img.resize({ width: limit, height: limit, fit: 'inside' });
  await img.png().toFile(png);

  const uastc = opt.fine?.test(tex.getName()) || (kind !== 'color' && (opt.uastc === 'all' || opt.uastc === kind));
  const q = kind === 'color' || !opt.dataQuality ? opt.quality : opt.dataQuality;
  const args = uastc
    ? ['-ktx2', '-mipmap', '-uastc', '-uastc_level', '2', '-uastc_rdo_l', '1.0', '-output_file', ktx]
    : ['-ktx2', '-mipmap', '-q', String(q), '-output_file', ktx];
  if (kind === 'normal') args.push('-normal_map');
  else if (kind === 'data') args.push('-linear');
  args.push(png);
  execFileSync(basisuPath(), args, { stdio: ['ignore', 'ignore', 'inherit'] });

  const data = readFileSync(ktx);
  const before = tex.getImage().byteLength;
  tex.setImage(new Uint8Array(data)).setMimeType('image/ktx2');
  if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.\w+$/, '.ktx2'));
  return { name: tex.getName(), kind: uastc ? `${kind}／UASTC` : kind, size: `${meta.width}x${meta.height}`, before, after: data.byteLength };
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

  const doc = await io.read(opt.input);
  doc.setLogger(new Logger(Logger.Verbosity.ERROR));
  const used = doc.getRoot().listExtensionsUsed().map((e) => e.extensionName);
  if (used.includes('EXT_meshopt_compression') || used.includes('KHR_texture_basisu')) {
    console.error(`${basename(opt.input)} 已經壓縮過，請改用 Blender 匯出的原始 GLB。`);
    process.exit(1);
  }

  // 1. 貼圖
  const kinds = classifyTextures(doc);
  const work = mkdtempSync(join(tmpdir(), 'glb-opt-'));
  const report = [];
  try {
    for (const tex of doc.getRoot().listTextures()) {
      report.push(await encodeKtx2(tex, kinds.get(tex) ?? 'color', opt, work));
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (report.length) {
    doc.createExtension(KHRTextureBasisu).setRequired(true);
    // 原本的 WebP 貼圖已全數轉為 KTX2，移除不再使用的擴充宣告
    for (const ext of doc.getRoot().listExtensionsUsed()) {
      if (ext.extensionName === 'EXT_texture_webp') ext.dispose();
    }
  }

  // 2. 幾何
  await doc.transform(
    reorder({ encoder: MeshoptEncoder }),
    quantize({ pattern: /^(NORMAL|TANGENT|TEXCOORD|COLOR)/, quantizeNormal: 10, quantizeTexcoord: 14, quantizeColor: 8 })
  );
  // 量化後的法線／UV 為正規化 SHORT／BYTE，依規格必須宣告 KHR_mesh_quantization
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

  writeFileSync(opt.output, await io.writeBinary(doc));

  const kib = (n) => `${(n / 1024).toFixed(0)} KiB`;
  for (const r of report) console.log(`  ${r.name}（${r.kind}，${r.size}）：${kib(r.before)} → ${kib(r.after)}`);
  console.log(`${basename(opt.input)}：${kib(statSync(opt.input).size)} → ${kib(statSync(opt.output).size)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
