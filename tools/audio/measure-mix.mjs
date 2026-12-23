// 混音響度量測：離線算出各飛行狀態的遊戲聲音，以 FFmpeg 的 EBU R128 濾波器量測整體響度（LUFS）。
// 用法：bun run audio:measure（需要 FFmpeg；不列入 CI）。目標值與最近一次結果見 docs/audio.md。
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const DEFAULTS = { master: 0.8, engine: 0.8, environment: 0.7, warning: 0.8, ui: 0.6, music: 0.25, radio: 0.8 };
/** 只留下指定音軌，其餘靜音 */
const only = (bus) => Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, k === bus || k === 'master' ? v : 0]));
const base = {
  volumes: DEFAULTS, n1: 0, knots: 0, onGround: true, aglFeet: 0, cockpit: false, stall: false, overspeed: false, speech: false, paused: false, seconds: 8,
};
const takeoff = { n1: 1, knots: 120 };
const cruise = { n1: 0.55, knots: 250, onGround: false, aglFeet: 9000 };

const SCENARIOS = {
  '引擎・慢車・外部': { volumes: only('engine') },
  '引擎・起飛推力・外部': { ...takeoff, volumes: only('engine') },
  '引擎・起飛推力・座艙': { ...takeoff, cockpit: true, volumes: only('engine') },
  '風切・250 節・外部': { ...cruise, volumes: only('environment') },
  '風切・250 節・座艙': { ...cruise, cockpit: true, volumes: only('environment') },
  '失速警告': { ...cruise, stall: true, volumes: only('warning') },
  '超速警告': { ...cruise, overspeed: true, volumes: only('warning') },
  '背景音樂・雲海之上': { volumes: only('music'), seconds: 24 },
  '全部・起飛・外部': { ...takeoff },
  '全部・巡航・外部': { ...cruise },
  '全部・巡航・座艙': { ...cruise, cockpit: true },
  '全部・巡航・外部・人聲中': { ...cruise, speech: true },
  '全部・巡航・外部・暫停': { ...cruise, paused: true },
};

/** 整體響度（LUFS）；略過前 2 秒淡入 */
function loudness(pcm) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', '-af', 'atrim=start=2,ebur128', '-f', 'null', '-']);
    let log = '';
    p.stderr.on('data', (d) => (log += d));
    p.on('error', () => reject(new Error('找不到 FFmpeg，請先安裝')));
    p.on('close', () => resolve(Number(/I:\s+(-?[\d.]+) LUFS/.exec(log.slice(log.lastIndexOf('Summary:')))?.[1] ?? Number.NaN)));
    p.stdin.on('error', () => {});
    p.stdin.end(pcm);
  });
}

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('./measure-entry.ts', import.meta.url))],
  bundle: true, write: false, format: 'iife', logLevel: 'warning',
});
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const music = readFileSync(new URL('../../public/audio/music/cruise.mp3', import.meta.url)).toString('base64');
  await page.evaluate((x) => window.setMusic(x), music);
  const rows = await Promise.all(
    Object.entries(SCENARIOS).map(async ([name, s]) => {
      const pcm = await page.evaluate((x) => window.renderMix(x), { ...base, ...s });
      return [name, await loudness(Buffer.from(pcm, 'base64'))];
    }),
  );
  for (const [name, lufs] of rows) console.log(`${lufs.toFixed(1).padStart(6)} LUFS  ${name}`);
} finally {
  await browser.close();
}
