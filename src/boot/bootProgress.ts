/**
 * 啟動載入進度（P3 / A3）
 *
 * 不依賴 React 與 Three.js，放在首包：index.html 內建的載入畫面（#boot）一開始就顯示，
 * 由本模組依各階段完成情況更新進度條與說明文字。遊戲程式、地形資料、模型各自回報。
 * 載入畫面設 pointer-events: none，不會擋住操作；完成後淡出並移除。
 */

export type BootStage = 'code' | 'world' | 'models';

/** 各階段權重（依實際下載量粗估：程式約 1.4 MiB、地形約 3 MiB、模型約 7 MiB） */
const WEIGHTS: Record<BootStage, number> = { code: 0.15, world: 0.25, models: 0.6 };
const LABELS: Record<BootStage, string> = {
  code: '載入遊戲程式',
  world: '載入台灣地形資料',
  models: '載入客機與機場模型',
};

const progress: Record<BootStage, number> = { code: 0, world: 0, models: 0 };
let finished = false;
let lastLabel = LABELS.code;

function el(id: string): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(id);
}

/** 目前整體進度（0–1） */
export function bootFraction(): number {
  return (Object.keys(WEIGHTS) as BootStage[]).reduce((sum, k) => sum + WEIGHTS[k] * progress[k], 0);
}

function render(): void {
  const pct = Math.round(bootFraction() * 100);
  const bar = el('boot-bar');
  if (bar) bar.style.width = `${pct}%`;
  const text = el('boot-text');
  if (text) text.textContent = `${lastLabel}… ${pct}%`;
  if (typeof document !== 'undefined') document.body.dataset.boot = finished ? 'done' : String(pct);
}

/** 回報某階段進度（0–1），只會前進不會倒退 */
export function reportBoot(stage: BootStage, fraction: number): void {
  if (finished) return;
  const f = Math.min(1, Math.max(0, fraction));
  if (f <= progress[stage]) return;
  progress[stage] = f;
  const pending = (Object.keys(WEIGHTS) as BootStage[]).find((k) => progress[k] < 1);
  lastLabel = pending ? LABELS[pending] : '準備起飛';
  render();
}

/** 全部完成：淡出並移除載入畫面 */
export function finishBoot(): void {
  if (finished) return;
  (Object.keys(progress) as BootStage[]).forEach((k) => (progress[k] = 1));
  lastLabel = '準備起飛';
  finished = true;
  render();
  const root = el('boot');
  if (!root) return;
  root.classList.add('boot-done');
  setTimeout(() => root.remove(), 600);
}

/** 顯示錯誤訊息（例如程式下載失敗），保留畫面讓使用者重新整理 */
export function failBoot(message: string): void {
  const text = el('boot-text');
  if (text) text.textContent = message;
  const root = el('boot');
  if (root) root.classList.add('boot-error');
}

/** 是否為動態載入分包失敗（各瀏覽器訊息不同）；遊戲本身的錯誤不應觸發重新下載 */
export function isChunkLoadError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /dynamically imported module|importing a module script failed|preload CSS|valid JavaScript MIME type/i.test(message);
}

/** 測試用：重設狀態 */
export function resetBootForTesting(): void {
  (Object.keys(progress) as BootStage[]).forEach((k) => (progress[k] = 0));
  finished = false;
  lastLabel = LABELS.code;
}
