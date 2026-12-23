import { createRoot } from 'react-dom/client';
import './index.css';
import { loadWorldData } from './sim/terrainData';
import { failBoot, isChunkLoadError, reportBoot } from './boot/bootProgress';

declare global {
  interface Window {
    /** 重新下載程式檔並重新整理頁面（定義於 index.html）；超過重試次數時回傳 false */
    __recoverAssets?: (failedUrl?: string) => boolean;
  }
}

/** 進入遊戲後多久在背景取回延後載入的面板（ms），避開模型與地形的下載尖峰 */
const LAZY_PANEL_PRELOAD_MS = 20_000;

// 首包只含 React、載入畫面與地形資料讀取；遊戲主程式（含 Three.js）以動態載入分包，
// 兩者同時下載，完成後再建立遊戲場景（地形載入失敗時自動退回程序地形）。
const appModule = import('./App.tsx').then((mod) => {
  reportBoot('code', 1);
  return mod;
});
const world = loadWorldData().finally(() => reportBoot('world', 1));

Promise.all([appModule, world.catch(() => undefined)])
  .then(([{ default: App }]) => {
    createRoot(document.getElementById('root')!).render(<App />);
    // 地圖與致謝面板是開啟時才下載的分包；飛行途中若剛好換版，舊檔已不存在而無法開啟，因此先在背景取回
    setTimeout(() => {
      void import('./components/map/WorldMapPanel').catch(() => undefined);
      void import('./components/CreditsPanel').catch(() => undefined);
    }, LAZY_PANEL_PRELOAD_MS);
  })
  .catch((err) => {
    console.error(err);
    // 分包下載失敗時先自動復原（index.html），超過重試次數才請使用者處理
    if (isChunkLoadError(err) && window.__recoverAssets?.()) return;
    failBoot('遊戲程式載入失敗，請重新整理頁面');
  });
