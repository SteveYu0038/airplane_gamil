/**
 * 把 Three.js 預設載入管理器的進度轉給啟動載入畫面（P3 / A3）。
 * 所有 GLTFLoader 都使用 DefaultLoadingManager，因此客機、機場、城市、地標模型都會計入。
 */
import * as THREE from 'three';
import { finishBoot, reportBoot } from './bootProgress';

/** 沒有任何模型開始下載時（例如程序模型備援）多久後直接結束載入畫面 */
const IDLE_FINISH_MS = 3000;
/** 安全上限：網路很慢時不讓載入畫面一直停留 */
const MAX_BOOT_MS = 60000;

export function trackModelLoading(): () => void {
  const manager = THREE.DefaultLoadingManager;
  let started = false;
  const prev = { onStart: manager.onStart, onProgress: manager.onProgress, onLoad: manager.onLoad };

  manager.onStart = () => {
    started = true;
  };
  manager.onProgress = (_url, loaded, total) => {
    started = true;
    if (total > 0) reportBoot('models', loaded / total);
  };
  manager.onLoad = () => finishBoot();

  const idle = setTimeout(() => {
    if (!started) finishBoot();
  }, IDLE_FINISH_MS);
  const cap = setTimeout(finishBoot, MAX_BOOT_MS);

  return () => {
    clearTimeout(idle);
    clearTimeout(cap);
    manager.onStart = prev.onStart;
    manager.onProgress = prev.onProgress;
    manager.onLoad = prev.onLoad;
  };
}
