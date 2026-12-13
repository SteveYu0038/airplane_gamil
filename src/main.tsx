import { createRoot } from 'react-dom/client';
import './index.css';
import { loadWorldData } from './sim/terrainData';
import { failBoot, reportBoot } from './boot/bootProgress';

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
  })
  .catch((err) => {
    console.error(err);
    failBoot('遊戲程式載入失敗，請重新整理頁面');
  });
