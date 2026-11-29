// 瀏覽器煙霧測試：啟動建置後的遊戲，確認可載入、畫布有畫面、無執行期錯誤，且推油門後飛機會加速。
// 用法：先執行 `npm run build`，再執行 `npm run test:smoke`。
// 截圖輸出到 test-results/smoke.png，CI 會上傳為成品供檢視。
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const PORT = Number(process.env.SMOKE_PORT ?? 4173);
const BASE_URL = `http://127.0.0.1:${PORT}/`;
/** 等待預覽伺服器啟動的上限（ms） */
const SERVER_TIMEOUT_MS = 30_000;
/** 推油門後觀察加速的時間（s） */
const ACCEL_WINDOW_S = 15;
/** 判定「有在加速」的最低空速（kt） */
const MIN_AIRSPEED_KT = 5;

const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.error(`✗ ${msg}`);
};
const pass = (msg) => console.log(`✓ ${msg}`);

async function waitForServer() {
  const deadline = Date.now() + SERVER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(BASE_URL);
      if (res.ok) return;
    } catch {
      // 伺服器尚未就緒
    }
    await sleep(300);
  }
  throw new Error(`預覽伺服器在 ${SERVER_TIMEOUT_MS / 1000} 秒內未啟動`);
}

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
  { stdio: ['ignore', 'inherit', 'inherit'] },
);

let browser;
try {
  await waitForServer();
  pass(`預覽伺服器已啟動：${BASE_URL}`);

  browser = await chromium.launch({
    // 無 GPU 環境以軟體 WebGL 繪製
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(`頁面例外：${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(`主控台錯誤：${msg.text()}`);
  });
  page.on('requestfailed', (req) => pageErrors.push(`請求失敗：${req.url()}（${req.failure()?.errorText}）`));

  await page.goto(BASE_URL, { waitUntil: 'load' });

  // 1. 畫布存在且有尺寸
  const canvas = page.locator('canvas').first();
  await canvas.waitFor({ state: 'attached', timeout: 20_000 });
  const box = await canvas.boundingBox();
  if (box && box.width > 100 && box.height > 100) pass(`3D 畫布已建立（${Math.round(box.width)}×${Math.round(box.height)}）`);
  else fail('找不到有效尺寸的 3D 畫布');

  // 2. 遙測資料開始更新
  await page.waitForFunction(() => document.body.dataset.airspeed !== undefined, null, { timeout: 20_000 });
  pass('飛行遙測已開始更新');

  // 3. 推油門後空速上升
  await page.locator('canvas').first().click({ position: { x: 640, y: 360 } }).catch(() => {});
  await page.keyboard.down('KeyW');
  await sleep(3_000);
  await page.keyboard.up('KeyW');
  const throttle = Number(await page.evaluate(() => document.body.dataset.throttle ?? '0'));
  if (throttle > 50) pass(`油門已推到 ${throttle}%`);
  else fail(`按住 W 3 秒後油門只有 ${throttle}%`);

  await sleep(ACCEL_WINDOW_S * 1000);
  const airspeed = Number(await page.evaluate(() => document.body.dataset.airspeed ?? '0'));
  if (airspeed >= MIN_AIRSPEED_KT) pass(`${ACCEL_WINDOW_S} 秒後空速 ${airspeed} kt`);
  else fail(`${ACCEL_WINDOW_S} 秒後空速只有 ${airspeed} kt，飛機沒有加速`);

  mkdirSync('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/smoke.png' });
  pass('已輸出截圖 test-results/smoke.png');

  // 4. 全程無執行期錯誤
  if (pageErrors.length === 0) pass('全程無頁面例外、主控台錯誤或失敗請求');
  else pageErrors.forEach((e) => fail(e));
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
} finally {
  await browser?.close();
  server.kill();
}

if (failures.length > 0) {
  console.error(`\n煙霧測試失敗：${failures.length} 項`);
  process.exit(1);
}
console.log('\n煙霧測試全部通過');
