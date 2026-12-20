// 繪製器建立與軟體繪製的幀排程（第二輪 B1：由 FlightEngine 抽出）。

import * as THREE from 'three';
import { registerTextureRenderer } from '../loaders/gltf';
import { VIEW_CONFIG } from '../environmentRig';

/** 偵測是否為軟體 WebGL（SwiftShader 等，無 GPU 的 CI 或虛擬機） */
export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * 建立 WebGL 繪製器並放進容器（軟體繪製時關閉抗鋸齒與陰影、像素比固定 1）。
 * antialias：畫布本身的多重取樣；後處理合成器自帶 MSAA／SMAA 時應關閉，否則畫布多一份
 * 4× 繪製緩衝且每幀解析一次卻沒有用途（S5 Mac 實測後調整）。
 */
export function createRenderer(container: HTMLElement, isSoftwareGl: boolean, antialias = !isSoftwareGl): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    antialias: antialias && !isSoftwareGl,
    powerPreference: 'high-performance',
    // 北台灣大世界：對數深度緩衝避免 90 km 視距下遠處地形閃爍
    logarithmicDepthBuffer: VIEW_CONFIG.logarithmicDepth,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;
  renderer.setSize(width, height);
  const el = renderer.domElement;
  el.style.display = 'block';
  el.style.width = '100%';
  el.style.height = '100%';
  el.dataset.testid = 'flight-canvas';
  container.appendChild(el);
  registerTextureRenderer(renderer);
  return renderer;
}

/**
 * 幀排程：硬體繪製用 requestAnimationFrame；軟體繪製改為等 GPU 指令完成（fenceSync）
 * 後再延遲 80 ms 排下一幀，避免軟體繪製堆積造成瀏覽器無回應。
 */
export class FrameScheduler {
  private handle = 0;
  private disposed = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly isSoftwareGl: boolean,
  ) {}

  next(cb: () => void): void {
    if (this.disposed) return;
    if (!this.isSoftwareGl) {
      this.handle = requestAnimationFrame(cb);
      return;
    }
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.handle = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        this.handle = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.handle = window.setTimeout(cb, 80);
      }
    };
    this.handle = window.setTimeout(poll, 5);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.handle);
    clearTimeout(this.handle);
  }
}
