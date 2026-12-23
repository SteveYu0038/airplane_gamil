// 瀏覽器輸入事件接線（第二輪 B1：由 FlightEngine 抽出）。
// 負責鍵盤、滑鼠指標、滾輪、視窗失焦與縮放事件的註冊與解除；
// 單次動作（視角、襟翼、起落架…）交給 onAction，由 FlightEngine 對應到實際功能。

import * as THREE from 'three';
import { KEYBOARD_ACTIONS, type FlightAction, type FlightInputController } from '../flightInput';
import type { CameraMode, CameraRig } from '../cameraRig';
import type { GuidanceSystem } from '../../guidance/GuidanceSystem';
import type { GameAudio } from '../../audio/GameAudio';

export interface InputBindingsDeps {
  canvas: HTMLCanvasElement;
  input: FlightInputController;
  cameraRig: CameraRig;
  guidance: GuidanceSystem;
  audio: GameAudio;
  getCameraMode: () => CameraMode;
  isMouseFlight: () => boolean;
  /** 暫停中不接受飛行按鍵（選單與面板自行處理鍵盤） */
  isPaused: () => boolean;
  onAction: (action: FlightAction) => void;
  onResize: () => void;
  onContextLost: () => void;
  /** WebGL 內容恢復（three 會在下一幀重新上傳仍保留在記憶體的幾何與貼圖，含 KTX2 壓縮貼圖） */
  onContextRestored: () => void;
}

/** 會讓瀏覽器捲動頁面的按鍵，遊戲中一律攔下 */
const PREVENT_DEFAULT_CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

export class InputBindings {
  private readonly listeners: Array<[EventTarget, string, EventListener, AddEventListenerOptions?]> = [];

  constructor(private readonly deps: InputBindingsDeps) {
    const { canvas } = deps;
    this.on(window, 'resize', () => deps.onResize());
    this.on(window, 'keydown', (e) => this.handleKeyDown(e as KeyboardEvent));
    this.on(window, 'keyup', (e) => this.handleKeyUp(e as KeyboardEvent));
    this.on(window, 'blur', () => this.clear());
    this.on(document, 'visibilitychange', () => {
      if (document.hidden) this.clear();
    });
    this.on(canvas, 'pointerdown', (e) => this.handlePointerDown(e as PointerEvent));
    this.on(window, 'pointermove', (e) => this.handlePointerMove(e as PointerEvent));
    this.on(window, 'pointerup', () => deps.cameraRig.endOrbitDrag());
    this.on(canvas, 'wheel', (e) => deps.cameraRig.zoomOrbit((e as WheelEvent).deltaY), { passive: true });
    // 駕駛艙右鍵環視時不跳出瀏覽器選單
    this.on(canvas, 'contextmenu', (e) => {
      if (deps.getCameraMode() === 'cockpit') e.preventDefault();
    });
    this.on(canvas, 'webglcontextlost', (e) => {
      e.preventDefault();
      deps.onContextLost();
    });
    this.on(canvas, 'webglcontextrestored', () => deps.onContextRestored());
  }

  /** 放開所有按鍵並結束拖曳（失焦或切換分頁時） */
  clear(): void {
    this.deps.input.clear();
    this.deps.cameraRig.endOrbitDrag();
  }

  dispose(): void {
    for (const [target, type, fn, opts] of this.listeners) target.removeEventListener(type, fn, opts);
    this.listeners.length = 0;
  }

  private on(target: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.listeners.push([target, type, fn, opts]);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const { deps } = this;
    deps.audio.unlock();
    if (deps.isPaused()) return;
    const code = e.code;

    // 指引與無線電（T 塔台、H 重複提示、選單開啟時數字鍵）
    if (deps.guidance.handleKeyDown(code, e.repeat)) {
      e.preventDefault();
      return;
    }
    if (PREVENT_DEFAULT_CODES.has(code)) e.preventDefault();

    // 單次觸發動作（C 視角、R 重置、F/V 襟翼放下/收上、G 起落架、/ 減速板、L 飛控律）
    if (!e.repeat) {
      const action = KEYBOARD_ACTIONS[code];
      if (action) {
        deps.onAction(action);
        return;
      }
    }
    deps.input.keyDown(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (this.deps.guidance.handleKeyUp(e.code)) return;
    this.deps.input.keyUp(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    const { deps } = this;
    deps.audio.unlock();
    deps.guidance.unlock();
    deps.cameraRig.beginOrbitDrag(e.clientX, e.clientY);
    // 駕駛艙環視：右鍵拖曳；未啟用滑鼠飛行時左鍵亦可
    if (e.button === 2 || (e.button === 0 && !deps.isMouseFlight())) {
      deps.cameraRig.beginCockpitLook(e.clientX, e.clientY);
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    const { deps } = this;
    if (deps.cameraRig.dragOrbit(e.clientX, e.clientY)) return;
    if (deps.cameraRig.dragCockpitLook(e.clientX, e.clientY)) return;
    if (deps.isMouseFlight() && deps.getCameraMode() !== 'orbit') {
      const rect = deps.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        deps.input.setMouse(THREE.MathUtils.clamp(nx, -1, 1), THREE.MathUtils.clamp(ny, -1, 1));
      }
    }
  }
}
