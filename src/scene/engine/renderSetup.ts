// 繪製器建立與軟體繪製的幀排程（第二輪 B1：由 FlightEngine 抽出）。

import * as THREE from 'three';
import { registerTextureRenderer } from '../loaders/gltf';

export interface WebGLSupport {
  /** 軟體 WebGL（SwiftShader 等，無 GPU 的 CI 或虛擬機） */
  software: boolean;
  /** 可用反向深度（EXT_clip_control） */
  clipControl: boolean;
}

/** 深度緩衝的存法：log＝對數深度（每個像素在片段著色器寫入深度）、reversed＝反向浮點深度 */
export type DepthMode = 'log' | 'reversed';

/** 偵測繪製環境 */
export function detectWebGL(): WebGLSupport {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { software: true, clipControl: false };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    const clipControl = gl.getExtension('EXT_clip_control') !== null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { software: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu), clipControl };
  } catch {
    return { software: true, clipControl: false };
  }
}

/**
 * 選擇深度緩衝的存法。90 km 視距需要遠處也有足夠的深度精度，兩種做法：
 * - 對數深度：每個材質在片段著色器寫入 gl_FragDepth。顯示晶片因此無法在著色前剔除被遮住的像素，
 *   重疊的地形、建築與樹葉全部都要完整著色。
 * - 反向浮點深度：近處為 1、遠處為 0，搭配 32 位元浮點緩衝，精度更均勻，而且可以先剔除再著色。
 * 軟體繪製直接畫到畫布（24 位元整數深度），反向深度沒有精度優勢，維持對數深度。
 * 網址參數 ?depth=log 或 ?depth=reversed 可指定，供實機對照。
 */
export function chooseDepthMode(gl: WebGLSupport, search: string): DepthMode {
  const want = new URLSearchParams(search).get('depth');
  if (!gl.clipControl || want === 'log') return 'log';
  return want === 'reversed' || !gl.software ? 'reversed' : 'log';
}

const SHADOW_RANGE = 'bool frustumTest = inFrustum && shadowCoord.z <= 1.0;';

/**
 * 陰影圖範圍判斷補上下限。three.js 0.187 只檢查 z <= 1；反向深度時最遠處是 0，超出陰影相機遠端的
 * 地面 z 為負值，會被當成全在陰影中：飛機離地約 600 公尺以上時，正下方會出現一塊 780 公尺見方的暗塊。
 * 一般深度下 z < 0 是比陰影相機更靠近光源的位置，本來就不在陰影中，結果不變。
 */
export function installShadowRange(): void {
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const src = chunks.shadowmap_pars_fragment;
  if (src.includes('shadowCoord.z >= 0.0')) return;
  if (!src.includes(SHADOW_RANGE)) {
    console.warn('[renderSetup] three.js 的陰影片段已變更，範圍下限未套用');
    return;
  }
  chunks.shadowmap_pars_fragment = src.replaceAll(SHADOW_RANGE, SHADOW_RANGE.replace(';', ' && shadowCoord.z >= 0.0;'));
}

/**
 * 建立 WebGL 繪製器並放進容器（軟體繪製時關閉抗鋸齒與陰影、像素比固定 1）。
 * antialias：畫布本身的多重取樣；後處理合成器自帶 MSAA／SMAA 時應關閉，否則畫布多一份
 * 4× 繪製緩衝且每幀解析一次卻沒有用途（S5 Mac 實測後調整）。
 */
export function createRenderer(container: HTMLElement, isSoftwareGl: boolean, antialias = !isSoftwareGl, depth: DepthMode = 'log'): THREE.WebGLRenderer {
  installShadowRange();
  const renderer = new THREE.WebGLRenderer({
    antialias: antialias && !isSoftwareGl,
    powerPreference: 'high-performance',
    // 大世界：避免 90 km 視距下遠處地形閃爍（見 chooseDepthMode）
    logarithmicDepthBuffer: depth === 'log',
    reversedDepthBuffer: depth === 'reversed',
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
