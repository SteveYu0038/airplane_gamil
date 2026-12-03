import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {loadWorldData} from './sim/terrainData';

// 先載入北台灣地形資料（失敗時自動退回程序地形），再建立遊戲場景
loadWorldData().finally(() => {
  createRoot(document.getElementById('root')!).render(<App />);
});
