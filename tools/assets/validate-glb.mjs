#!/usr/bin/env node
// GLB 規格驗證工具：以 Khronos 官方 glTF Validator（gltf-validator，Apache-2.0）檢查模型是否符合 glTF 2.0 規格
// 用法：node tools/assets/validate-glb.mjs [檔案或資料夾 ...]（預設 public/models）
// 判定：任一檔案有「錯誤」即以結束碼 1 失敗（CI 會擋下）；「警告／資訊」只列出數量與前幾項，不擋。
import fs from 'node:fs';
import path from 'node:path';
import validator from 'gltf-validator';

const MAX_LISTED = 5;

/**
 * 已知誤報：驗證器尚未支援 KHR_texture_basisu，會把 KTX2 貼圖的 mimeType 與影像格式報為警告。
 * 本專案自 P3 起 GLB 貼圖一律為 KTX2，這兩類警告只計數、不逐條列出。
 */
function isKnownKtx2Warning(m) {
  return (
    (m.code === 'VALUE_NOT_IN_LIST' && String(m.message).includes("'image/ktx2'")) ||
    m.code === 'IMAGE_UNRECOGNIZED_FORMAT'
  );
}

function collect(targets) {
  const files = [];
  for (const t of targets) {
    const stat = fs.statSync(t);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(t).sort()) {
        if (name.toLowerCase().endsWith('.glb')) files.push(path.join(t, name));
      }
    } else {
      files.push(t);
    }
  }
  return files;
}

const targets = process.argv.slice(2);
const files = collect(targets.length ? targets : ['public/models']);
if (files.length === 0) {
  console.error('找不到任何 .glb 檔');
  process.exit(1);
}

let failed = 0;
for (const file of files) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const report = await validator.validateBytes(bytes, {
    uri: path.basename(file),
    maxIssues: 0,
    // GLB 內嵌所有資源；若參照外部檔案視為錯誤
    externalResourceFunction: (uri) => Promise.reject(new Error(`不允許外部資源：${uri}`)),
  });
  const { numErrors, numWarnings, numInfos, messages } = report.issues;
  const status = numErrors > 0 ? '失敗' : '通過';
  const ktx2 = messages.filter((m) => m.severity === 1 && isKnownKtx2Warning(m)).length;
  console.log(
    `${status}  ${file}  錯誤 ${numErrors}／警告 ${numWarnings}（其中 KTX2 已知誤報 ${ktx2}）／資訊 ${numInfos}`,
  );
  const listed = messages.filter((m) => m.severity <= 1 && !isKnownKtx2Warning(m)).slice(0, MAX_LISTED);
  for (const m of listed) {
    console.log(`      [${m.severity === 0 ? '錯誤' : '警告'}] ${m.code} ${m.pointer ?? ''} ${m.message}`);
  }
  if (numErrors > 0) failed += 1;
}

console.log(failed ? `\n${failed} 個檔案未通過 glTF 規格驗證。` : `\n全部 ${files.length} 個檔案通過 glTF 規格驗證。`);
process.exit(failed ? 1 : 0);
