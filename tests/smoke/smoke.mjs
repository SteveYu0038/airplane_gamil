// 瀏覽器煙霧測試：啟動建置後的遊戲，確認可載入、畫布有畫面、無執行期錯誤，且推油門後飛機會加速；
// 另涵蓋首次遊玩、主選單、暫停、起飛前設定、全景地圖、自動駕駛、機型切換（A350）、起飛情境與全部任務（資料驅動）。
// 軟體繪製（無 GPU）時幀率很低，各項檢查以「等到條件成立或逾時」判定，不依賴固定秒數。
// 用法：先執行 `npm run build`，再執行 `npm run test:smoke`。
// 預設執行全部項目；本機可用 SMOKE_PART=game 與 SMOKE_PART=bench（搭配不同的 SMOKE_PORT）分兩個程序同時跑，縮短等待。 CI 也是分兩段平行執行。
// 截圖輸出到 test-results/smoke.png，CI 會上傳為成品供檢視。
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const PORT = Number(process.env.SMOKE_PORT ?? 4173);
const BASE_URL = `http://127.0.0.1:${PORT}/`;
/** 等待預覽伺服器啟動的上限（ms） */
const SERVER_TIMEOUT_MS = 30_000;
/** 油門推到此百分比即視為成功 */
const THROTTLE_TARGET_PCT = 90;
/**
 * 按住 W 的最長時間（ms）。每幀最多推進 0.25 秒模擬時間，油門到 90% 至少要 7 幀；
 * CI 較慢的機器單幀 5.5～6.6 秒，需 39～46 秒。達到目標就立即往下走。
 */
const THROTTLE_TIMEOUT_MS = 90_000;
/** 等待加速的最長時間（ms） */
const ACCEL_TIMEOUT_MS = 60_000;
/** 判定「有在加速」的最低空速（kt） */
const MIN_AIRSPEED_KT = 10;

/**
 * 等待介面反應（面板開關、設定保存、視角切換）的上限（ms）。
 * CI 以軟體繪製，實測單幀 3.3～7.0 秒（依執行機器而異），按鍵與點擊要等一到兩幀才反映到畫面，
 * 因此上限必須大於數幀的時間；條件成立就立即往下走，不會拖慢正常執行。
 */
const UI_TIMEOUT_MS = 20_000;

/**
 * 等待無線電通話的上限（ms）。
 * 塔台要等本機請求播完（約 4 秒通話時間）才回答，而每幀最多推進 5 秒，因此按下按鍵後要到第 2～3 幀才出現字幕；
 * CI 單幀可達 7 秒，加上可能正在播放其他航機的通話，以 6 幀估算。
 */
const RADIO_TIMEOUT_MS = 6 * 7_000;

/** 執行範圍：all＝全部、game＝遊戲流程、bench＝後處理與效能基準（各自獨立的頁面） */
const PART = process.env.SMOKE_PART ?? 'all';
if (!['all', 'game', 'bench'].includes(PART)) throw new Error(`SMOKE_PART 只能是 all、game 或 bench，目前為 ${PART}`);

const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.error(`✗ ${msg}`);
};
const pass = (msg) => console.log(`✓ ${msg}`);

/** 關閉瀏覽器與預覽伺服器，依結果結束程式 */
async function finish() {
  await browser?.close();
  server.kill();
  if (failures.length > 0) {
    console.error(`\n煙霧測試失敗：${failures.length} 項`);
    process.exit(1);
  }
  console.log('\n煙霧測試全部通過');
  process.exit(0);
}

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
    // 無 GPU 環境以軟體 WebGL 繪製；無音效卡環境以虛擬輸出播放聲音
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  if (PART === 'bench') {
    await checkBenchmark();
    await checkAblation();
    await finish();
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(`頁面例外：${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(`主控台錯誤：${msg.text()}`);
  });
  page.on('requestfailed', (req) => pageErrors.push(`請求失敗：${req.url()}（${req.failure()?.errorText}）`));
  // Q4 衛星地表色彩：記錄成功載入的影像（總覽、分塊）
  const satLoaded = new Set();
  page.on('response', (res) => {
    const m = res.url().match(/\/world\/sat\/v\d+\/([^/?]+\.webp)/);
    if (m && res.ok()) satLoaded.add(m[1]);
  });

  // 機長廣播字幕出現的時機不固定，全程記錄（重新整理後仍保留），最後再檢查，不必額外等待
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const line = document.querySelector('[data-testid="guidance-subtitles"] [data-channel="cabin"]');
      if (line) sessionStorage.setItem('smokeCabinLine', line.textContent ?? '');
    }).observe(document, { subtree: true, childList: true });
  });
  await page.goto(BASE_URL, { waitUntil: 'load' });

  // 0. 載入畫面：一開始就顯示，模型載入完成後淡出並移除
  const bootVisibleAtStart = await page.evaluate(() => Boolean(document.getElementById('boot')) || document.body.dataset.boot === 'done');
  await page
    .waitForFunction(() => document.body.dataset.boot === 'done' && !document.getElementById('boot'), null, { timeout: 90_000, polling: 250 })
    .then(() => {
      if (bootVisibleAtStart) pass('載入畫面顯示進度並在模型載入後移除');
      else fail('開頁時沒有看到載入畫面');
    })
    .catch(async () => fail(`載入畫面沒有結束（進度 ${await page.evaluate(() => document.body.dataset.boot)}）`));

  // 1. 畫布存在且有尺寸
  const canvas = page.locator('canvas').first();
  await canvas.waitFor({ state: 'attached', timeout: 20_000 });
  const box = await canvas.boundingBox();
  if (box && box.width > 100 && box.height > 100) pass(`3D 畫布已建立（${Math.round(box.width)}×${Math.round(box.height)}）`);
  else fail('找不到有效尺寸的 3D 畫布');

  // 1b. 首次遊玩：先選難度，可進教學或主選單；主選單四個入口與起飛前設定的開始按鈕不需捲動即可看到。
  //     這段期間遊戲暫停，從載入完成到開始飛行只需 3 次點擊。
  /** 元素完整落在視窗內 */
  const inViewport = async (selector) => {
    const b = await page.locator(selector).boundingBox();
    const v = page.viewportSize();
    return Boolean(b && v && b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width && b.y + b.height <= v.height);
  };
  const waitShell = (want) =>
    page
      .waitForFunction((w) => document.body.dataset.shell === w, want, { timeout: 60_000, polling: 200 })
      .then(() => true)
      .catch(() => false);
  /** 重新整理後由主選單的第一個按鈕回到飛行 */
  const enterFlight = async () => {
    await page.locator('[data-testid="menu-continue"]').click({ timeout: 90_000 });
    if (!(await waitShell('flight'))) throw new Error('按下主選單的第一個按鈕後沒有進入飛行');
  };
  {
    const welcome = await waitShell('welcome');
    const pausedAtStart = await page.evaluate(() => document.body.dataset.paused === 'true');
    await page.locator('[data-welcome-difficulty="standard"]').click();
    await page.locator('[data-testid="welcome-skip"]').click();
    const menu = await waitShell('menu');
    const entries = [];
    for (const id of ['menu-continue', 'menu-tutorial', 'menu-missions', 'menu-free-flight']) {
      if (await inViewport(`[data-testid="${id}"]`)) entries.push(id);
    }
    await page.locator('[data-testid="menu-free-flight"]').click();
    await page.locator('[data-testid="launch-setup-panel"]').waitFor({ timeout: UI_TIMEOUT_MS });
    const startVisible = await inViewport('[data-testid="launch-start-btn"]');
    await page.keyboard.press('Escape');
    await waitShell('menu');
    await enterFlight();
    if (welcome && pausedAtStart && menu && entries.length === 4 && startVisible) {
      pass('首次遊玩與主選單：選難度後進入主選單，四個入口與起飛前設定的開始按鈕皆在 1280×720 視窗內');
    } else {
      fail(`開場異常：首次遊玩 ${welcome}、開場暫停 ${pausedAtStart}、主選單 ${menu}、可見入口 ${entries.join('、')}、開始按鈕可見 ${startVisible}`);
    }
  }

  // 2. 遙測資料開始更新
  await page.waitForFunction(() => document.body.dataset.airspeed !== undefined, null, { timeout: 20_000 });
  pass('飛行遙測已開始更新');

  // 3. 推油門後空速上升（軟體繪製幀率依機器負載差異很大，改以「等到條件成立或逾時」判定）
  await page.locator('canvas').first().click({ position: { x: 640, y: 360 } }).catch(() => {});
  await page.keyboard.down('KeyW');
  const throttleOk = await page
    .waitForFunction((target) => Number(document.body.dataset.throttle ?? '0') >= target, THROTTLE_TARGET_PCT, {
      timeout: THROTTLE_TIMEOUT_MS,
      polling: 200,
    })
    .then(() => true)
    .catch(() => false);
  await page.keyboard.up('KeyW');
  const throttle = Number(await page.evaluate(() => document.body.dataset.throttle ?? '0'));
  if (throttleOk) pass(`按住 W 後油門推到 ${throttle}%`);
  else fail(`按住 W ${THROTTLE_TIMEOUT_MS / 1000} 秒後油門只有 ${throttle}%`);

  // 3b. 使用者按鍵後音訊系統啟動（瀏覽器規定須由使用者操作啟動聲音）
  const audioOk = await page
    .waitForFunction(() => document.body.dataset.audio === 'running', null, { timeout: 15_000, polling: 200 })
    .then(() => true)
    .catch(() => false);
  const audioStatus = await page.evaluate(() => document.body.dataset.audio);
  if (audioOk) pass('音訊系統已啟動（running）');
  else fail(`音訊系統未啟動，狀態為 ${audioStatus}`);

  const accelOk = await page
    .waitForFunction((min) => Number(document.body.dataset.airspeed ?? '0') >= min, MIN_AIRSPEED_KT, {
      timeout: ACCEL_TIMEOUT_MS,
      polling: 250,
    })
    .then(() => true)
    .catch(() => false);
  const airspeed = Number(await page.evaluate(() => document.body.dataset.airspeed ?? '0'));
  if (accelOk) pass(`飛機開始加速，空速 ${airspeed} kt`);
  else fail(`${ACCEL_TIMEOUT_MS / 1000} 秒內空速只有 ${airspeed} kt，飛機沒有加速`);

  // 3c. 暫停：Esc 開啟暫停選單後空速與高度不變；回主選單再繼續，仍是同一趟飛行
  {
    const read = () => page.evaluate(() => `${document.body.dataset.airspeed}/${document.body.dataset.altitude}`);
    await page.keyboard.press('Escape');
    const opened = await waitShell('flight:pause');
    const menuShown = (await page.locator('[data-testid="pause-menu"]').count()) === 1;
    // 等暫停後的下一次遙測更新再取基準值
    await sleep(1_500);
    const before = await read();
    await sleep(4_000);
    const after = await read();
    await page.locator('[data-testid="pause-main-menu"]').click();
    const toMenu = await waitShell('menu');
    const atMenu = await read();
    await enterFlight();
    const resumed = await page
      .waitForFunction((prev) => `${document.body.dataset.airspeed}/${document.body.dataset.altitude}` !== prev, before, { timeout: UI_TIMEOUT_MS, polling: 200 })
      .then(() => true)
      .catch(() => false);
    if (opened && menuShown && before === after && toMenu && atMenu === before && resumed) {
      pass(`暫停：Esc 開啟暫停選單，空速與高度維持 ${before}；回主選單後可繼續同一趟飛行`);
    } else {
      fail(`暫停異常：開啟 ${opened}、選單 ${menuShown}、暫停前後 ${before} → ${after}、主選單 ${toMenu}（${atMenu}）、繼續後更新 ${resumed}`);
    }
  }

  mkdirSync('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/smoke.png' });
  pass('已輸出截圖 test-results/smoke.png');

  // 4. 效能面板（F3）與效能統計
  await page.keyboard.press('F3');
  await page.locator('[data-testid="perf-overlay"]').waitFor({ timeout: UI_TIMEOUT_MS });
  await page.waitForFunction(() => document.body.dataset.perf !== undefined, null, { timeout: UI_TIMEOUT_MS });
  await sleep(1_000);
  const perf = JSON.parse(await page.evaluate(() => document.body.dataset.perf ?? '{}'));
  if (perf.samples > 0 && perf.drawCalls > 0) {
    pass(
      `效能面板：${perf.fps.toFixed(1)} fps、P95 ${perf.frameMsP95.toFixed(1)} ms、物理 ${perf.physicsMsAvg.toFixed(3)} ms／幀、` +
        `繪製呼叫 ${perf.drawCalls}、三角面 ${perf.triangles}（${perf.softwareGl ? '軟體繪製，僅供參考' : '硬體加速'}）`,
    );
  } else fail('效能面板沒有統計資料');
  await page.keyboard.press('F3');

  // 4b. 背景音樂：啟用聲音後下載並播放第一首曲目（即時合成只在曲目載入失敗時使用）
  const musicOk = await page
    .waitForFunction(() => document.body.dataset.music === 'departure', null, { timeout: 60_000, polling: 250 })
    .then(() => true)
    .catch(() => false);
  if (musicOk) pass('背景音樂：「啟程」已載入並播放');
  else fail(`背景音樂未播放曲目，狀態為「${await page.evaluate(() => document.body.dataset.music ?? '')}」`);

  // 5. 切換三種視角皆可繪製
  for (const expected of ['cockpit', 'orbit', 'chase']) {
    await page.keyboard.press('KeyC');
    await page.waitForFunction((m) => document.body.dataset.camera === m, expected, { timeout: UI_TIMEOUT_MS });
    await sleep(500);
  }
  pass('三種視角（駕駛艙、繞機、追蹤）切換正常');

  // 6. 設定保存：切到駕駛艙視角後重新整理，應維持駕駛艙視角
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => document.body.dataset.camera === 'cockpit', null, { timeout: UI_TIMEOUT_MS });
  await page.reload({ waitUntil: 'load' });
  await enterFlight();
  await page.waitForFunction(() => document.body.dataset.airspeed !== undefined, null, { timeout: 20_000 });
  const cameraAfterReload = await page.evaluate(() => document.body.dataset.camera);
  if (cameraAfterReload === 'cockpit') pass('重新整理後保留上次的視角設定');
  else fail(`重新整理後視角為 ${cameraAfterReload}，設定沒有保存`);

  // 7. 音量設定：調整引擎音量後重新整理應保留；素材致謝頁可開關
  await page.getByRole('button', { name: '環境與畫質設定' }).click();
  const engineSlider = page.locator('input[data-bus="engine"]');
  await engineSlider.waitFor({ timeout: UI_TIMEOUT_MS });
  await engineSlider.fill('40');
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('airplane-gamil.settings') ?? '{}')?.settings?.volumes?.engine === 0.4,
    null,
    { timeout: UI_TIMEOUT_MS },
  );
  await page.getByRole('button', { name: '素材致謝' }).click();
  await page.locator('[data-testid="credits-panel"]').waitFor({ timeout: UI_TIMEOUT_MS });
  // OpenStreetMap（ODbL）、Copernicus DEM 與 ESA WorldCover（Q4 地表色彩，CC BY 4.0）署名必須出現在致謝頁
  await page.locator('[data-testid="credits-panel"]').getByText('© OpenStreetMap contributors').waitFor({ timeout: UI_TIMEOUT_MS });
  await page.locator('[data-testid="credits-panel"]').getByText('produced using Copernicus WorldDEM-90', { exact: false }).waitFor({ timeout: UI_TIMEOUT_MS });
  // ESA WorldCover 有兩筆：合成影像（地表色彩）與地表分類，各自都要有署名
  const esa = page.locator('[data-testid="credits-panel"]').getByText('Contains modified Copernicus Sentinel data (2021)', { exact: false });
  for (let i = 0; i < 2; i++) await esa.nth(i).waitFor({ timeout: UI_TIMEOUT_MS });
  // 第三方授權聲明：致謝頁要有連結，且建置產物中的 THIRD_PARTY_NOTICES.txt 必須存在並收錄 three
  const noticesHref = await page.locator('[data-testid="third-party-notices-link"]').getAttribute('href', { timeout: UI_TIMEOUT_MS });
  const noticesRes = await page.request.get(new URL(noticesHref ?? '', page.url()).toString());
  const noticesText = noticesRes.ok() ? await noticesRes.text() : '';
  if (!noticesText.includes('THIRD_PARTY_NOTICES') || !/^three@/m.test(noticesText) || !noticesText.includes('MuseScore_General')) {
    throw new Error(`第三方授權聲明檔缺漏或內容不完整（HTTP ${noticesRes.status()}）`);
  }
  await page.keyboard.press('Escape');
  await page.locator('[data-testid="credits-panel"]').waitFor({ state: 'detached', timeout: UI_TIMEOUT_MS });
  await page.reload({ waitUntil: 'load' });
  await enterFlight();
  await page.waitForFunction(() => document.body.dataset.airspeed !== undefined, null, { timeout: 20_000 });
  await page.getByRole('button', { name: '環境與畫質設定' }).click();
  const engineVolume = await page.locator('input[data-bus="engine"]').inputValue();
  if (engineVolume === '40') pass('音量滑桿可調整並在重新整理後保留；素材致謝頁可開啟與關閉，第三方授權聲明可下載');
  else fail(`重新整理後引擎音量為 ${engineVolume}，音量設定沒有保存`);

  // 7b. V2 積雲：預設晴天（積雲雲量 15%）時應產生雲團（之後的步驟會切到雷雨，積雲埋進層雲）
  {
    const puffs = await page
      .waitForFunction(() => Number(document.body.dataset.cloudpuffs ?? 0) > 0, null, { timeout: 30_000, polling: 500 })
      .then(() => page.evaluate(() => Number(document.body.dataset.cloudpuffs)))
      .catch(() => 0);
    if (puffs > 0) pass(`積雲：雲團 ${puffs} 個`);
    else fail('積雲異常：晴天沒有產生雲團');
  }

  // 8. 天氣：設定 090° / 15 kt 正側風並保存到設定，關閉設定後 HUD 顯示風向風速；K 鍵切換自動煞車
  await page.locator('input[data-weather="windFromDeg"]').fill('90');
  await page.locator('input[data-weather="windSpeedKt"]').fill('15');
  await page.locator('[data-turbulence="light"]').click();
  await page.waitForFunction(
    () => {
      const w = JSON.parse(localStorage.getItem('airplane-gamil.settings') ?? '{}')?.settings?.weather;
      return w?.windFromDeg === 90 && w?.windSpeedKt === 15 && w?.turbulence === 'light';
    },
    null,
    { timeout: UI_TIMEOUT_MS },
  );
  await page.locator('[data-testid="camera-shake-toggle"]').click();
  const shakeSaved = await page
    .waitForFunction(() => JSON.parse(localStorage.getItem('airplane-gamil.settings') ?? '{}')?.settings?.cameraShake === false, null, {
      timeout: UI_TIMEOUT_MS,
    })
    .then(() => true)
    .catch(() => false);
  if (shakeSaved) pass('鏡頭震動開關可切換並保存');
  else fail('鏡頭震動開關沒有保存');
  await page.getByRole('button', { name: '環境與畫質設定' }).click();
  // 設定開啟時飛行暫停，關閉後 HUD 才更新風向風速
  const windShown = await page
    .waitForFunction(() => /風 \d{3}\/\d+/.test(document.querySelector('[data-testid="hud-wind"]')?.textContent ?? ''), null, {
      timeout: 15_000,
      polling: 250,
    })
    .then(() => true)
    .catch(() => false);
  const windText = await page.locator('[data-testid="hud-wind"]').textContent();
  await page.keyboard.press('KeyK');
  const autobrakeOk = await page
    .waitForFunction(() => (document.querySelector('[data-testid="hud-autobrake"]')?.textContent ?? '').includes('LO'), null, {
      timeout: UI_TIMEOUT_MS,
    })
    .then(() => true)
    .catch(() => false);
  if (windShown && autobrakeOk) pass(`天氣設定保存且 HUD 顯示「${windText?.trim()}」；K 鍵切換自動煞車為 LO`);
  else fail(`天氣或自動煞車顯示異常：HUD「${windText}」、自動煞車 ${autobrakeOk ? '正常' : '未切換'}`);

  // 8b. 飛行指引與塔台無線電：下一步提示出現；T 開選單、1 請求起飛後出現塔台字幕
  const nextStepShown = await page
    .waitForSelector('[data-testid="guidance-next-step"]', { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  await page.keyboard.press('KeyT');
  const menuShown = await page
    .waitForSelector('[data-testid="radio-menu"]', { timeout: UI_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  await page.keyboard.press('Digit1');
  const towerShown = await page
    .waitForSelector('[data-testid="guidance-subtitles"] [data-channel="tower"]', { timeout: RADIO_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const towerText = towerShown
    ? await page.locator('[data-testid="guidance-subtitles"] [data-channel="tower"]').first().textContent()
    : null;
  // 塔台許可後出現複誦選項；按 1 由本機複誦
  const readbackShown = await page
    .waitForSelector('[data-testid="radio-readback"]', { timeout: RADIO_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  await page.keyboard.press('Digit1');
  const readbackDone = await page
    .waitForSelector('[data-testid="radio-readback"]', { state: 'detached', timeout: RADIO_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  if (nextStepShown && menuShown && towerShown && readbackShown && readbackDone) {
    pass(`指引提示、塔台無線電與複誦選項正常：「${towerText?.trim()}」`);
  } else {
    fail(`指引或塔台異常：下一步 ${nextStepShown}、選單 ${menuShown}、塔台字幕 ${towerShown}、複誦選項 ${readbackShown}／收起 ${readbackDone}`);
  }
  // 8b. 天候：切換為雷雨與夜間後保存設定、左上角小標顯示型態，雨絲與層雲正常繪製
  await page.getByRole('button', { name: '環境與畫質設定' }).click();
  await page.locator('[data-weather-mode="thunderstorm"]').click();
  await page.locator('[data-timeofday="night"]').click();
  const weatherSaved = await page
    .waitForFunction(
      () => {
        const s = JSON.parse(localStorage.getItem('airplane-gamil.settings') ?? '{}')?.settings;
        return s?.weatherMode === 'thunderstorm' && s?.timeOfDay === 'night';
      },
      null,
      { timeout: UI_TIMEOUT_MS },
    )
    .then(() => true)
    .catch(() => false);
  const badgeOk = await page
    .waitForFunction(() => document.querySelector('[data-testid="weather-badge"]')?.getAttribute('data-weather-preset') === 'thunderstorm', null, {
      timeout: UI_TIMEOUT_MS,
      polling: 250,
    })
    .then(() => true)
    .catch(() => false);
  await page.getByRole('button', { name: '環境與畫質設定' }).click();
  await sleep(2_000);
  await page.screenshot({ path: 'test-results/smoke-thunderstorm-night.png' });
  if (weatherSaved && badgeOk) {
    const badge = (await page.locator('[data-testid="weather-badge"]').textContent())?.trim();
    pass(`天候切換為雷雨＋夜間並保存，小標顯示「${badge}」；截圖 test-results/smoke-thunderstorm-night.png`);
  } else fail(`天候設定異常：保存 ${weatherSaved ? '正常' : '失敗'}、小標 ${badgeOk ? '正常' : '未顯示雷雨'}`);

  // 10. 全景地圖與小地圖：M 開啟、Esc 關閉；小地圖常駐
  const miniMapOk = await page.locator('[data-testid="minimap"]').count().then((n) => n > 0);
  await page.keyboard.press('KeyM');
  const worldMapOpen = await page
    // 首次開啟要延後載入地圖，軟體繪製下約 3 秒；主機忙碌時 5 秒不夠
    .waitForSelector('[data-testid="world-map"]', { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  await page.keyboard.press('Escape');
  const worldMapClosed = await page
    .locator('[data-testid="world-map"]')
    .waitFor({ state: 'detached', timeout: UI_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  if (miniMapOk && worldMapOpen && worldMapClosed) pass('全景地圖（M）可開啟與關閉，小地圖正常顯示');
  else fail(`地圖異常：小地圖 ${miniMapOk}、全景開啟 ${worldMapOpen}、全景關閉 ${worldMapClosed}`);

  // 11. 自動駕駛：切換為自動再切回手動
  await page.locator('[data-testid="pilot-mode-autopilot"]').click();
  const apOn = await page
    .waitForFunction(() => document.body.dataset.pilotMode === 'autopilot', null, { timeout: UI_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  await page.locator('[data-testid="pilot-mode-manual"]').click();
  const apOff = await page
    .waitForFunction(() => document.body.dataset.pilotMode === 'manual', null, { timeout: UI_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  if (apOn && apOff) pass('自動駕駛可啟用並切回手動');
  else fail(`自動駕駛切換異常：啟用 ${apOn}、切回手動 ${apOff}`);

  // 12. 機型切換：起飛前設定（U）選 A350-1000 並開始，模型載入後再切回 A320neo；並驗證三種起飛情境可套用。
  //     設定畫面的選擇在按「開始飛行」時才套用。
  const openSetup = async () => {
    if ((await page.locator('[data-testid="launch-setup-panel"]').count()) === 0) await page.keyboard.press('KeyU');
    await page.locator('[data-testid="launch-setup-panel"]').waitFor({ timeout: UI_TIMEOUT_MS });
  };
  const launch = async () => {
    await page.locator('[data-testid="launch-start-btn"]').click();
    if (!(await waitShell('flight'))) throw new Error('按下「開始飛行」後沒有進入飛行');
  };
  const switchAircraft = async (id) => {
    await openSetup();
    await page.locator(`[data-aircraft-option="${id}"]`).click();
    await launch();
    return page
      .waitForFunction((want) => document.body.dataset.aircraft === want, id, { timeout: 60_000, polling: 250 })
      .then(() => true)
      .catch(() => false);
  };
  const a350Ok = await switchAircraft('a350_1000');
  if (a350Ok) {
    await sleep(1_500);
    await page.screenshot({ path: 'test-results/smoke-a350.png' });
  }
  const scenariosOk = [];
  for (const scenario of ['approach', 'cruise', 'runway']) {
    await openSetup();
    await page.locator(`[data-scenario="${scenario}"]`).click();
    await launch();
    // 情境套用後的高度：跑道停在地面、五邊與巡航在空中（以遙測的 onground 判定）
    const wantAir = scenario !== 'runway';
    const ok = await page
      .waitForFunction((air) => document.body.dataset.onground === String(!air), wantAir, { timeout: 15_000, polling: 250 })
      .then(() => true)
      .catch(() => false);
    scenariosOk.push(`${scenario}:${ok ? '正常' : '失敗'}`);
  }
  // 12b. 出發機場選擇（D15）：資料驅動，逐一選每座機場與反向跑道端，確認飛機停在該跑道（地面）
  const departuresOk = [];
  await openSetup();
  const depIds = await page.$$eval('[data-departure-option]', (els) => els.map((el) => el.getAttribute('data-departure-option')));
  for (const id of depIds) {
    for (const endIdx of [0, 1]) {
      await openSetup();
      await page.locator(`[data-departure-option="${id}"]`).click();
      await page.locator(`[data-runway-end="${endIdx}"]`).click();
      const rw = (await page.locator(`[data-runway-end="${endIdx}"]`).getAttribute('data-runway')) ?? '';
      await launch();
      const ok = await page
        .waitForFunction(
          (want) => document.body.dataset.departure === want && document.body.dataset.onground === 'true',
          `${id}-${rw}`,
          { timeout: 20_000, polling: 250 },
        )
        .then(() => true)
        .catch(() => false);
      departuresOk.push(`${id}-${rw}:${ok ? '正常' : '失敗'}`);
    }
  }
  await openSetup();
  await page.locator('[data-departure-option="main"]').click();
  await page.locator('[data-runway-end="0"]').click();
  await launch();
  const depFail = departuresOk.length === 0 || departuresOk.some((s) => s.endsWith('失敗'));
  if (!depFail) pass(`出發機場選擇正常：${departuresOk.join('、')}`);
  else fail(`出發機場選擇異常：${departuresOk.join('、') || '找不到機場按鈕'}`);

  const a320Ok = await switchAircraft('a320neo');
  const scenarioFail = scenariosOk.some((s) => s.endsWith('失敗'));
  if (a350Ok && a320Ok && !scenarioFail) pass(`機型切換 A350-1000 ↔ A320neo 正常；起飛情境 ${scenariosOk.join('、')}；截圖 test-results/smoke-a350.png`);
  else fail(`機型或情境異常：A350 ${a350Ok}、A320neo ${a320Ok}、情境 ${scenariosOk.join('、')}`);

  // 13. 任務：資料驅動，逐一開始任務選單中的每個任務，確認進入進行中並能放棄
  //     日後新增機場或任務時自動納入檢查，不需修改此段。
  await page.keyboard.press('KeyJ');
  await page.locator('[data-testid="mission-menu"]').waitFor({ timeout: UI_TIMEOUT_MS });
  const missionIds = await page.$$eval('[data-testid^="mission-item-"]', (els) =>
    els.map((el) => el.getAttribute('data-testid').replace('mission-item-', '')),
  );
  await page.keyboard.press('KeyJ');
  const missionFailures = [];
  for (const id of missionIds) {
    if ((await page.locator('[data-testid="mission-menu"]').count()) === 0) await page.keyboard.press('KeyJ');
    await page.locator(`[data-testid="mission-item-${id}"]`).click();
    await page.locator('[data-testid="mission-start"]').click();
    const active = await page
      .waitForFunction((want) => document.body.dataset.mission === `${want}:active`, id, { timeout: 20_000, polling: 250 })
      .then(() => true)
      .catch(() => false);
    const tracker = active ? (await page.locator('[data-testid="mission-tracker"]').count()) > 0 : false;
    if (!active || !tracker) missionFailures.push(`${id}（進行中 ${active}、追蹤面板 ${tracker}）`);
    if (active) {
      await sleep(800);
      await page.getByRole('button', { name: '放棄任務' }).click();
      await page
        .waitForFunction(() => !String(document.body.dataset.mission ?? '').endsWith(':active'), null, { timeout: UI_TIMEOUT_MS })
        .catch(() => missionFailures.push(`${id}（無法放棄）`));
    }
  }
  if (missionIds.length > 0 && missionFailures.length === 0) pass(`任務 ${missionIds.length} 項皆可開始並放棄：${missionIds.join('、')}`);
  else fail(`任務異常（共 ${missionIds.length} 項）：${missionFailures.join('；') || '選單中沒有任務'}`);

  // 13a. AR 飛行指引 HUD（H1）：畫布存在，Y 鍵循環 精簡→完整→關閉→精簡
  const hudCanvas = (await page.locator('canvas[data-testid="hud-canvas"]').count()) === 1;
  const hudSeq = [await page.evaluate(() => document.body.dataset.hudMode)];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('KeyY');
    await sleep(300);
    hudSeq.push(await page.evaluate(() => document.body.dataset.hudMode));
  }
  if (hudCanvas && hudSeq.join(',') === 'compact,full,off,compact') pass(`AR 飛行指引：畫布已建立，Y 鍵切換 ${hudSeq.join('→')}`);
  else fail(`AR 飛行指引異常：畫布 ${hudCanvas}、模式序列 ${hudSeq.join('→')}`);

  // 13b. HUD 投影鏡（H3）：駕駛艙視角裁切在投影鏡範圍，其他視角為全畫面
  {
    const startCam = await page.evaluate(() => document.body.dataset.camera);
    const states = [];
    for (let i = 0; i < 3; i++) {
      const cam = await page.evaluate(() => document.body.dataset.camera);
      // 軟體繪製幀率很低：等 HUD 在新視角至少更新一幀（依預期狀態等待，逾時則記錄實際值）
      const want = cam === 'cockpit' ? 'combiner' : 'full';
      await page.waitForFunction((w) => document.body.dataset.hudClip === w, want, { timeout: UI_TIMEOUT_MS, polling: 200 }).catch(() => {});
      states.push(`${cam}:${await page.evaluate(() => document.body.dataset.hudClip)}`);
      await page.keyboard.press('KeyC');
      await page.waitForFunction((c) => document.body.dataset.camera !== c, cam, { timeout: UI_TIMEOUT_MS }).catch(() => {});
    }
    while ((await page.evaluate(() => document.body.dataset.camera)) !== startCam) {
      await page.keyboard.press('KeyC');
      await sleep(200);
    }
    const ok = states.includes('cockpit:combiner') && states.filter((x) => !x.startsWith('cockpit')).every((x) => x.endsWith(':full'));
    if (ok) pass(`HUD 投影鏡裁切：${states.join('、')}`);
    else fail(`HUD 投影鏡裁切異常：${states.join('、')}`);
  }

  // 13c. 時間加速（W5）：地面與低空（巡航情境離地不足 3,000 呎）按 = 皆不加速，並記錄限制原因。
  //      倍率切換與 4× 物理見 src/sim/timeWarp.test.ts；高空 4× 實測見 docs/time-warp.md。
  const warpTry = async (scenario) => {
    await openSetup();
    await page.locator(`[data-scenario="${scenario}"]`).click();
    await launch();
    const air = scenario !== 'runway';
    await page.waitForFunction((a) => document.body.dataset.onground === String(!a), air, { timeout: 15_000, polling: 250 });
    await page.evaluate(() => delete document.body.dataset.timeWarpBlock);
    await page.keyboard.press('Equal');
    await sleep(600);
    return page.evaluate(() => `${document.body.dataset.timeWarp ?? '1'}:${document.body.dataset.timeWarpBlock ?? '無'}`);
  };
  const warpGround = await warpTry('runway');
  const warpLow = await warpTry('cruise');
  const warpBadge = await page.locator('[data-testid="time-warp-badge"]').count();
  if (warpGround === '1:ground' && warpLow === '1:lowAltitude' && warpBadge === 0) {
    pass('時間加速：地面與離地 3,000 呎以下按 = 皆維持 1× 並提示原因');
  } else {
    fail(`時間加速異常：地面 ${warpGround}、低空 ${warpLow}、倍率標示 ${warpBadge}`);
  }

  // 13b. WebGL 內容遺失與恢復（D2）：以 WEBGL_lose_context 模擬，確認提示出現、恢復後自動消失且畫面重新繪製
  const hasLoseExt = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    const gl = c?.getContext('webgl2') ?? c?.getContext('webgl');
    const ext = gl?.getExtension('WEBGL_lose_context');
    if (!ext) return false;
    window.__loseCtx = ext;
    ext.loseContext();
    return true;
  });
  if (!hasLoseExt) {
    pass('WebGL 內容恢復：此瀏覽器不支援 WEBGL_lose_context，略過');
  } else {
    const lostShown = await page
      .waitForSelector('[data-testid="webgl-lost"]', { timeout: UI_TIMEOUT_MS })
      .then(() => true)
      .catch(() => false);
    await sleep(500);
    await page.evaluate(() => window.__loseCtx.restoreContext());
    // 軟體繪製要重新編譯著色器並上傳貼圖，實測 3～17 秒（遊戲本身的重建只占約 0.2 秒），因此等待 30 秒
    const restored = await page
      .waitForFunction(() => document.body.dataset.webgl === 'restored' && !document.querySelector('[data-testid="webgl-lost"]'), null, {
        timeout: 30_000,
      })
      .then(() => true)
      .catch(() => false);
    await sleep(3_000);
    const shot = await page.screenshot({ path: 'test-results/smoke-webgl-restored.png' });
    const drawn = shot.length > 60_000; // 全黑或空白畫面的 PNG 很小
    if (lostShown && restored && drawn) pass(`WebGL 內容遺失後自動恢復並重新繪製（截圖 ${Math.round(shot.length / 1024)} KiB）`);
    else fail(`WebGL 恢復異常：提示 ${lostShown}、恢復 ${restored}、重新繪製 ${drawn}（${shot.length} bytes）`);
  }

  // 13d. Q4 衛星地表色彩：總覽影像與出發機場附近的分塊影像已載入
  const satTiles = [...satLoaded].filter((f) => f.startsWith('t_')).length;
  if (satLoaded.has('overview.webp') && satTiles > 0) pass(`衛星地表色彩：總覽影像與 ${satTiles} 張分塊影像已載入`);
  else fail(`衛星地表色彩未載入：${[...satLoaded].join('、') || '無'}`);

  // 13e. 新手教學與難度（E）：任務選單教學 1～4 排最前；難度預設一次切換 HUD 與飛行輔助，套用後可還原
  {
    await page.keyboard.press('KeyJ');
    await page.locator('[data-testid="mission-menu"]').waitFor({ timeout: UI_TIMEOUT_MS });
    const steps = await page.$$eval('[data-tutorial-step]', (els) => els.map((el) => el.getAttribute('data-tutorial-step')));
    const firstItem = await page.$eval('[data-testid^="mission-item-"]', (el) => el.getAttribute('data-testid'));
    await page.keyboard.press('KeyJ');

    let opened = false;
    if (!(await page.locator('[data-testid="difficulty-settings"]').isVisible().catch(() => false))) {
      await page.getByRole('button', { name: '環境與畫質設定' }).click();
      opened = true;
    }
    const diffSeq = [];
    for (const level of ['beginner', 'realistic', 'standard']) {
      await page.locator(`[data-difficulty-option="${level}"]`).click();
      await page
        .waitForFunction((w) => document.querySelector('[data-testid="difficulty-settings"]')?.getAttribute('data-difficulty') === w, level, { timeout: UI_TIMEOUT_MS, polling: 200 })
        .catch(() => {});
      const shown = await page.getAttribute('[data-testid="difficulty-settings"]', 'data-difficulty');
      diffSeq.push(`${shown}:${await page.evaluate(() => document.body.dataset.hudMode)}`);
    }
    // 聲音選單（強化內建語音）：有中文聲音時顯示選單與試聽，無聲音時顯示安裝說明
    const voiceSelect = (await page.locator('[data-testid="voice-select"]').count()) === 1;
    const voiceRows = await page.locator('[data-voice-select]').count();
    diffSeq.push(`聲音選單 ${voiceSelect ? (voiceRows > 0 ? `${voiceRows} 列` : '無中文聲音說明') : '缺少'}`);
    if (opened) await page.getByRole('button', { name: '環境與畫質設定' }).click();
    const tutorialOk = steps.join(',') === '1,2,3,4' && firstItem === 'mission-item-takeoff-climb';
    const diffOk = diffSeq.slice(0, 3).join(',') === 'beginner:full,realistic:off,standard:compact' && voiceSelect;
    if (tutorialOk && diffOk) pass(`新手教學：選單教學 ${steps.join('→')} 排最前；難度 ${diffSeq.join('、')}`);
    else fail(`新手教學或難度異常：教學 ${steps.join(',')}（首項 ${firstItem}）、難度 ${diffSeq.join('、')}`);
  }

  // 13f. V7 後處理：軟體繪製預設關閉；網址加 ?postfx=1 強制開啟，確認合成器（N8AO、泛光、色調映射）可編譯並有畫面。
  // 同時以 ?depth=reversed 開啟實機使用的反向深度（軟體繪製預設為對數深度），兩種深度的著色器都會編譯到
  {
    const fxPage = await browser.newPage({ viewport: { width: 960, height: 540 } });
    const fxErrors = [];
    fxPage.on('pageerror', (err) => fxErrors.push(err.message));
    fxPage.on('console', (msg) => {
      if (msg.type() === 'error') fxErrors.push(msg.text());
    });
    const offState = await page.evaluate(() => document.body.dataset.postfx);
    // autostart 一開始就建立場景，占住主執行緒；load 事件常排在建立場景之後才觸發（單獨執行量到約 5 秒，
    // 兩段測試並行時曾超過 30 秒）。頁面是否就緒由下一步的 90 秒等待判斷，這裡只需等到網頁本體載入。
    await fxPage.goto(`${BASE_URL}?postfx=1&depth=reversed&autostart=1`, { waitUntil: 'domcontentloaded' });
    const fxOn = await fxPage
      .waitForFunction(() => document.body.dataset.postfx === 'on' && document.body.dataset.airspeed !== undefined, null, { timeout: 90_000, polling: 250 })
      .then(() => true)
      .catch(() => false);
    await fxPage.waitForTimeout(4000);
    // 軟體繪製加上後處理時一幀可能要數秒，CI 主機忙碌時會超過預設的 30 秒
    const shot = await fxPage.screenshot({ timeout: 90_000 });
    const fxDepth = await fxPage.evaluate(() => document.body.dataset.depth);
    await fxPage.close();
    if (offState === 'off' && fxOn && fxDepth === 'reversed' && shot.length > 40_000 && fxErrors.length === 0) {
      pass(`後處理：軟體繪製預設關閉；強制開啟後合成器以反向深度正常繪製（截圖 ${Math.round(shot.length / 1024)} KiB）`);
    } else {
      fail(`後處理異常：預設 ${offState}、強制開啟 ${fxOn}、深度 ${fxDepth}、截圖 ${shot.length} B、錯誤 ${fxErrors.slice(0, 2).join(' | ')}`);
    }
  }

  // 13g. V4 植被：軟體繪製下以縮小範圍啟用，主機場周邊應產生樹木實例
  {
    const vegState = await page.evaluate(() => document.body.dataset.vegetation);
    const trees = await page
      .waitForFunction(() => Number(document.body.dataset.vegtrees ?? 0) > 0, null, { timeout: 30_000, polling: 500 })
      .then(() => page.evaluate(() => Number(document.body.dataset.vegtrees)))
      .catch(() => 0);
    if (vegState === 'on' && trees > 0) pass(`植被：已啟用，樹木實例 ${trees} 個`);
    else fail(`植被異常：狀態 ${vegState}、樹木實例 ${trees}`);
  }

  // 13h. V6 海岸場：主機場臨海，近場水深貼圖應在數秒內建好
  {
    const ok = await page
      .waitForFunction(() => document.body.dataset.coastfield === 'ready', null, { timeout: 30_000, polling: 500 })
      .then(() => true)
      .catch(() => false);
    if (ok) pass('海岸場：近場水深與離岸距離貼圖已建立');
    else fail(`海岸場未建立：${await page.evaluate(() => document.body.dataset.coastfield)}`);
  }

  // 13i. V5 道路：主機場周邊（桃園）應載入道路分塊並建立網格
  {
    const roadState = await page.evaluate(() => document.body.dataset.roads);
    const meshes = await page
      .waitForFunction(() => Number(document.body.dataset.roadmeshes ?? 0) > 0, null, { timeout: 60_000, polling: 500 })
      .then(() => page.evaluate(() => Number(document.body.dataset.roadmeshes)))
      .catch(() => 0);
    if (roadState === 'on' && meshes > 0) pass(`道路：已啟用，網格 ${meshes} 個`);
    else fail(`道路異常：狀態 ${roadState}、網格 ${meshes}`);
    // 橋梁排在路面之後分幀建立；CI 單幀可達 7 秒，以 12 幀估算
    const bridgeStart = Date.now();
    const bridges = await page
      .waitForFunction(() => Number(document.body.dataset.bridges ?? 0) > 0, null, { timeout: 12 * 7_000, polling: 500 })
      .then(() => page.evaluate(() => Number(document.body.dataset.bridges)))
      .catch(() => 0);
    if (bridges > 0) pass(`橋梁與高架：已建立 ${bridges} 格（等待 ${Math.round((Date.now() - bridgeStart) / 1000)} 秒）`);
    else fail('橋梁與高架未建立');
  }

  // 13i-1. 市郊房屋：主機場（桃園）周邊沿道路產生
  {
    const count = await page
      .waitForFunction(() => Number(document.body.dataset.suburbs ?? 0) > 0, null, { timeout: 60_000, polling: 500 })
      .then(() => page.evaluate(() => Number(document.body.dataset.suburbs)))
      .catch(() => 0);
    if (count > 0) pass(`市郊房屋：產生 ${count} 棟`);
    else fail('市郊房屋未產生');
  }

  // 13i-2. 各地特色建築：主機場距淡江大橋約 10 km，遠景檔應下載並顯示
  {
    const count = await page
      .waitForFunction(() => Number(document.body.dataset.landmarks ?? 0) > 0, null, { timeout: 60_000, polling: 500 })
      .then(() => page.evaluate(() => Number(document.body.dataset.landmarks)))
      .catch(() => 0);
    if (count > 0) pass(`各地特色建築：顯示 ${count} 處`);
    else fail('各地特色建築未載入');
  }

  // 13l. 停放客機與地勤設備：主機場在近景範圍內，兩個模型檔應在背景下載完成並組成
  {
    const ok = await page
      .waitForFunction(() => document.body.dataset.apronfleet === 'ready', null, { timeout: 60_000, polling: 500 })
      .then(() => true)
      .catch(() => false);
    if (ok) pass('停放客機與地勤設備：近景與中景模型已載入');
    else fail('停放客機與地勤設備未載入');
  }

  // 13j. S1 一鍵效能基準：?bench=fast 跑完 3 場景 × 4 畫質，產生 12 段結果與表格，結束後還原設定
  async function checkBenchmark() {
    const benchPage = await browser.newPage({ viewport: { width: 960, height: 540 } });
    const benchErrors = [];
    benchPage.on('pageerror', (err) => benchErrors.push(err.message));
    benchPage.on('console', (msg) => {
      if (msg.type() === 'error') benchErrors.push(msg.text());
    });
    await benchPage.goto(`${BASE_URL}?bench=fast`, { waitUntil: 'domcontentloaded' });
    const state = await benchPage
      .waitForFunction(() => ['done', 'error', 'cancelled'].includes(document.body.dataset.bench ?? ''), null, { timeout: 300_000, polling: 1000 })
      .then(() => benchPage.evaluate(() => document.body.dataset.bench))
      .catch(() => 'timeout');
    const summary = await benchPage.evaluate(() => {
      const r = window.__benchReport;
      return {
        segments: r?.results.length ?? 0,
        scenes: [...new Set((r?.results ?? []).map((x) => x.scene))].length,
        framesOk: (r?.results ?? []).every((x) => x.frame.frames > 0 && x.drawCalls.max > 0),
        rows: document.querySelectorAll('[data-testid=bench-table] tbody tr').length,
      };
    });
    await benchPage.close();
    if (state === 'done' && summary.segments === 12 && summary.scenes === 3 && summary.framesOk && summary.rows === 12 && benchErrors.length === 0) {
      pass('效能基準：3 場景 × 4 畫質共 12 段完成，表格與結果資料完整');
    } else {
      fail(`效能基準異常：狀態 ${state}、${JSON.stringify(summary)}、錯誤 ${benchErrors.slice(0, 2).join(' | ')}`);
    }
  }

  // 13k. S5 拆解量測：?bench=ablate-fast&postfx=1 在台北進場「高」畫質逐項關閉（postfx=1 讓軟體繪製也套用覆寫），共 14 段
  async function checkAblation() {
    const abPage = await browser.newPage({ viewport: { width: 960, height: 540 } });
    const abErrors = [];
    abPage.on('pageerror', (err) => abErrors.push(err.message));
    abPage.on('console', (msg) => {
      if (msg.type() === 'error') abErrors.push(msg.text());
    });
    await abPage.goto(`${BASE_URL}?bench=ablate-fast&postfx=1`, { waitUntil: 'domcontentloaded' });
    const state = await abPage
      .waitForFunction(() => ['done', 'error', 'cancelled'].includes(document.body.dataset.bench ?? ''), null, { timeout: 300_000, polling: 1000 })
      .then(() => abPage.evaluate(() => document.body.dataset.bench))
      .catch(() => 'timeout');
    const summary = await abPage.evaluate(() => {
      const r = window.__benchReport;
      const res = r?.results ?? [];
      const byId = Object.fromEntries(res.map((x) => [x.variant, x]));
      return {
        mode: r?.env.mode,
        segments: res.length,
        variants: new Set(res.map((x) => x.variant)).size,
        // 覆寫確實生效：關後處理的繪製目標記憶體較小（軟體繪製像素比固定 1，解析度變體無法在 CI 驗證）
        postfxOff: (byId['no-postfx']?.gpuMemory.renderTargets ?? 1e12) < (byId['base']?.gpuMemory.renderTargets ?? 0),
        rows: document.querySelectorAll('[data-testid=bench-table] tbody tr').length,
        postfxAfter: document.body.dataset.postfx,
      };
    });
    await abPage.close();
    if (state === 'done' && summary.mode === 'ablate' && summary.segments === 14 && summary.variants === 14 && summary.postfxOff && summary.rows === 14 && abErrors.length === 0) {
      pass('拆解量測：14 個變體完成，後處理覆寫生效');
    } else {
      fail(`拆解量測異常：狀態 ${state}、${JSON.stringify(summary)}、錯誤 ${abErrors.slice(0, 2).join(' | ')}`);
    }
  }

  // 13z. 換版瞬間的保護：入口程式第一次拿到網頁內容（部署尚未到位）時，會重新下載並重新整理，不會停在 0%
  {
    const swapPage = await browser.newPage({ viewport: { width: 320, height: 180 } });
    let served = 0;
    await swapPage.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
      served += 1;
      if (served === 1) await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' });
      else await route.continue();
    });
    await swapPage.goto(BASE_URL, { waitUntil: 'commit' });
    const recovered = await swapPage
      .waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 60_000, polling: 250 })
      .then(() => true)
      .catch(() => false);
    const bootText = await swapPage.evaluate(() => document.getElementById('boot-text')?.textContent ?? '').catch(() => '');
    await swapPage.close();
    if (recovered) pass('程式檔第一次下載錯誤時自動復原');
    else fail(`程式檔下載錯誤後沒有復原：請求 ${served} 次、畫面「${bootText}」`);
  }

  // 13z-1. 機長機上廣播：停在跑道頭期間應播出歡迎詞或起飛前廣播
  {
    const line = await page.evaluate(() => sessionStorage.getItem('smokeCabinLine'));
    if (line) pass(`機長機上廣播：已播出「${line.trim()}」`);
    else fail('機長機上廣播沒有出現字幕');
  }

  if (PART === 'all') {
    await checkBenchmark();
    await checkAblation();
  }

  // 14. 全程無執行期錯誤
  if (pageErrors.length === 0) pass('全程無頁面例外、主控台錯誤或失敗請求');
  else pageErrors.forEach((e) => fail(e));
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
await finish();
