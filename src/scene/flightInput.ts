import type { FlightControlInput } from '../sim/flightPhysics';

/**
 * 電腦版輸入整合：鍵盤（漸進式軸向）、滑鼠搖桿模式、遊戲手把與飛行搖桿（W3C Gamepad API）。
 *
 * - 鍵盤按鍵只有開與關，直接當成滿舵會讓擬真飛控收到階梯指令；因此改為「按住時以固定速率
 *   推向滿量、放開時較快回中」，等同模擬拇指推桿的過程。
 * - 遊戲手把採 Gamepad API 的 standard mapping；非 standard mapping 的裝置視為飛行搖桿，
 *   使用常見的軸向配置（0 = 滾轉、1 = 俯仰、2 = 油門、5 或 3 = 方向舵扭轉）。實際軸向因廠牌而異，
 *   之後可在設定介面提供重新對應。
 * - 類比軸套用死區與指數曲線，讓中心附近較細膩。
 */

export interface AxisCurveSettings {
  /** 死區（0..1） */
  deadzone: number;
  /** 指數曲線比例（0 = 線性，1 = 純三次方） */
  expo: number;
}

export interface FlightInputSettings {
  stick: AxisCurveSettings;
  rudder: AxisCurveSettings;
  /** 反轉俯仰軸 */
  invertPitch: boolean;
  /** 鍵盤軸向推進速率（每秒，滿量 = 1） */
  keyboardRampRate: number;
  /** 鍵盤放開後回中速率（每秒） */
  keyboardReturnRate: number;
}

export const DEFAULT_INPUT_SETTINGS: FlightInputSettings = {
  stick: { deadzone: 0.08, expo: 0.35 },
  rudder: { deadzone: 0.1, expo: 0.3 },
  invertPitch: false,
  keyboardRampRate: 2.2,
  keyboardReturnRate: 4.5,
};

/** 套用死區（重新縮放到 0..1）與指數曲線 */
export function applyAxisCurve(value: number, curve: AxisCurveSettings): number {
  const mag = Math.abs(value);
  if (mag <= curve.deadzone) return 0;
  const scaled = Math.min(1, (mag - curve.deadzone) / (1 - curve.deadzone));
  const shaped = (1 - curve.expo) * scaled + curve.expo * scaled * scaled * scaled;
  return Math.sign(value) * shaped;
}

/** 將鍵盤目標值（−1、0、+1）以固定速率逼近 */
export function rampAxis(current: number, target: number, dt: number, rampRate: number, returnRate: number): number {
  const rate = target === 0 || Math.sign(target) !== Math.sign(current) ? returnRate : rampRate;
  const maxStep = rate * dt;
  if (target > current) return Math.min(target, current + maxStep);
  return Math.max(target, current - maxStep);
}

/** 單次觸發的動作（由按鍵或手把按鈕產生） */
export type FlightAction =
  | 'cycleCamera'
  | 'reset'
  | 'flapsDown'
  | 'flapsUp'
  | 'toggleGear'
  | 'toggleSpeedbrake'
  | 'toggleControlLaw'
  | 'cycleAutobrake'
  | 'togglePilotMode'
  | 'toggleAutoland'
  | 'toggleFlightAssist'
  | 'cycleHudMode'
  | 'timeWarpUp'
  | 'timeWarpDown';

export type InputDevice = 'keyboard' | 'mouse' | 'gamepad' | 'joystick';

export interface GamepadSnapshot {
  id: string;
  mapping: string;
  axes: readonly number[];
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
}

const STANDARD_BUTTON = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
} as const;

/** 標準手把 LT 壓過此值視為要求反推力 */
const REVERSE_TRIGGER_THRESHOLD = 0.6;

export class FlightInputController {
  public settings: FlightInputSettings = { ...DEFAULT_INPUT_SETTINGS };
  /** 最近一次有動作的輸入裝置（供 HUD 顯示） */
  public activeDevice: InputDevice = 'keyboard';
  /** 偵測到的手把或搖桿名稱 */
  public connectedGamepadId: string | null = null;

  private readonly keys = new Set<string>();
  private kbPitch = 0;
  private kbRoll = 0;
  private kbYaw = 0;
  private mouseX = 0;
  private mouseY = 0;
  private mouseEnabled = false;
  private speedbrake = 0;
  private speedbrakeTarget = 0;
  private prevButtons: boolean[] = [];
  private joystickThrottleBaseline: number | null = null;
  private joystickThrottleEngaged = false;

  public keyDown(code: string): void {
    this.keys.add(code);
    this.activeDevice = 'keyboard';
  }

  public keyUp(code: string): void {
    this.keys.delete(code);
  }

  public clear(): void {
    this.keys.clear();
    this.kbPitch = 0;
    this.kbRoll = 0;
    this.kbYaw = 0;
    this.mouseX = 0;
    this.mouseY = 0;
  }

  public setMouseEnabled(enabled: boolean): void {
    this.mouseEnabled = enabled;
    if (!enabled) {
      this.mouseX = 0;
      this.mouseY = 0;
    }
  }

  /** 滑鼠位置（−1..1，相對畫面中心；y 向下為正 = 拉桿） */
  public setMouse(nx: number, ny: number): void {
    if (!this.mouseEnabled) return;
    this.mouseX = applyAxisCurve(nx, this.settings.stick);
    this.mouseY = applyAxisCurve(ny, this.settings.stick);
    this.activeDevice = 'mouse';
  }

  public toggleSpeedbrake(): void {
    this.speedbrakeTarget = this.speedbrakeTarget > 0 ? 0 : 1;
  }

  /**
   * 讀取所有裝置並合成控制輸入。`gamepads` 由呼叫端傳入 navigator.getGamepads() 的結果，
   * 方便在測試環境中注入。回傳值同時包含本幀觸發的單次動作。
   */
  public sample(dt: number, gamepads: ReadonlyArray<GamepadSnapshot | null>): { input: FlightControlInput; actions: FlightAction[] } {
    const s = this.settings;
    const actions: FlightAction[] = [];

    // ---- 鍵盤 ----
    const keyAxis = (pos: string[], neg: string[]) =>
      (pos.some((k) => this.keys.has(k)) ? 1 : 0) - (neg.some((k) => this.keys.has(k)) ? 1 : 0);
    // 方向鍵下 = 拉桿（抬頭），符合飛行模擬慣例
    this.kbPitch = rampAxis(this.kbPitch, keyAxis(['ArrowDown', 'Numpad2'], ['ArrowUp', 'Numpad8']), dt, s.keyboardRampRate, s.keyboardReturnRate);
    this.kbRoll = rampAxis(this.kbRoll, keyAxis(['ArrowRight', 'Numpad6'], ['ArrowLeft', 'Numpad4']), dt, s.keyboardRampRate, s.keyboardReturnRate);
    this.kbYaw = rampAxis(this.kbYaw, keyAxis(['KeyD', 'KeyX'], ['KeyA', 'KeyZ']), dt, s.keyboardRampRate, s.keyboardReturnRate);
    let throttleDelta = keyAxis(['KeyW', 'PageUp'], ['KeyS', 'PageDown']);
    let brake = this.keys.has('KeyB') || this.keys.has('Period');
    let reverse = this.keys.has('KeyQ');

    let pitch = this.kbPitch;
    let roll = this.kbRoll;
    let yaw = this.kbYaw;

    // ---- 滑鼠搖桿模式（鍵盤無輸入時才生效） ----
    if (this.mouseEnabled) {
      if (Math.abs(pitch) < 0.01) pitch = this.mouseY;
      if (Math.abs(roll) < 0.01) roll = this.mouseX;
    }

    // ---- 遊戲手把／飛行搖桿 ----
    let throttleSet: number | undefined;
    const pad = gamepads.find((g): g is GamepadSnapshot => !!g && g.axes.length >= 2) ?? null;
    if ((pad ? pad.id : null) !== this.connectedGamepadId) {
      this.joystickThrottleBaseline = null;
      this.joystickThrottleEngaged = false;
    }
    this.connectedGamepadId = pad ? pad.id : null;
    if (pad) {
      const axis = (i: number) => (i < pad.axes.length ? pad.axes[i] : 0);
      const btn = (i: number) => (i < pad.buttons.length ? pad.buttons[i] : { pressed: false, value: 0 });
      const isStandard = pad.mapping === 'standard';

      const padRoll = applyAxisCurve(axis(0), s.stick);
      // 搖桿往後（軸值為正）= 拉桿
      const padPitch = applyAxisCurve(axis(1), s.stick) * (s.invertPitch ? -1 : 1);
      let padYaw = 0;
      if (isStandard) {
        padYaw = applyAxisCurve(axis(2), s.rudder);
        if (btn(STANDARD_BUTTON.LB).pressed) padYaw -= 1;
        if (btn(STANDARD_BUTTON.RB).pressed) padYaw += 1;
        const padThrottle = btn(STANDARD_BUTTON.RT).value - btn(STANDARD_BUTTON.LT).value;
        if (Math.abs(padThrottle) > 0.05) throttleDelta = padThrottle;
        if (btn(STANDARD_BUTTON.A).pressed) brake = true;
        if (btn(STANDARD_BUTTON.LT).value > REVERSE_TRIGGER_THRESHOLD) reverse = true;
      } else {
        // 飛行搖桿：扭轉軸通常在 5，其次 3；油門軸通常在 2（推到底為 −1）
        const twistIndex = pad.axes.length > 5 ? 5 : 3;
        padYaw = applyAxisCurve(axis(twistIndex), s.rudder);
        if (pad.axes.length > 2) {
          // 僅在油門軸實際被移動後才接管，避免沒有油門軸的裝置把油門鎖在中間
          const raw = axis(2);
          if (this.joystickThrottleBaseline === null) this.joystickThrottleBaseline = raw;
          if (!this.joystickThrottleEngaged && Math.abs(raw - this.joystickThrottleBaseline) > 0.05) {
            this.joystickThrottleEngaged = true;
          }
          if (this.joystickThrottleEngaged) throttleSet = (1 - raw) / 2;
        }
        if (btn(0).pressed) brake = true;
      }

      const padActive = Math.abs(padRoll) + Math.abs(padPitch) + Math.abs(padYaw) > 0.02 || throttleSet !== undefined;
      if (padActive) this.activeDevice = isStandard ? 'gamepad' : 'joystick';
      if (Math.abs(padPitch) > Math.abs(pitch)) pitch = padPitch;
      if (Math.abs(padRoll) > Math.abs(roll)) roll = padRoll;
      if (Math.abs(padYaw) > Math.abs(yaw)) yaw = padYaw;

      // 按鈕邊緣觸發
      const pressedNow = pad.buttons.map((b) => b.pressed);
      const edge = (i: number) => !!pressedNow[i] && !this.prevButtons[i];
      if (isStandard) {
        if (edge(STANDARD_BUTTON.B)) this.toggleSpeedbrake();
        if (edge(STANDARD_BUTTON.X)) actions.push('toggleGear');
        if (edge(STANDARD_BUTTON.Y) || edge(STANDARD_BUTTON.DPAD_DOWN)) actions.push('flapsDown');
        if (edge(STANDARD_BUTTON.DPAD_UP)) actions.push('flapsUp');
        if (edge(STANDARD_BUTTON.BACK)) actions.push('cycleCamera');
        if (edge(STANDARD_BUTTON.DPAD_LEFT)) actions.push('cycleAutobrake');
      } else {
        if (edge(1)) actions.push('toggleGear');
        if (edge(2)) actions.push('flapsDown');
        if (edge(3)) actions.push('flapsUp');
        if (edge(4)) this.toggleSpeedbrake();
      }
      this.prevButtons = pressedNow;
    } else {
      this.prevButtons = [];
    }

    // 減速板：以約 1 秒展開或收回
    const sbStep = dt;
    this.speedbrake = this.speedbrakeTarget > this.speedbrake
      ? Math.min(this.speedbrakeTarget, this.speedbrake + sbStep)
      : Math.max(this.speedbrakeTarget, this.speedbrake - sbStep);

    const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
    return {
      input: {
        throttleDelta: clamp1(throttleDelta),
        throttleSet,
        pitch: clamp1(pitch),
        roll: clamp1(roll),
        yaw: clamp1(yaw),
        brake,
        reverse,
        speedbrake: this.speedbrake,
      },
      actions,
    };
  }
}

/** 鍵盤單次動作對應（KeyboardEvent.code） */
export const KEYBOARD_ACTIONS: Record<string, FlightAction> = {
  KeyC: 'cycleCamera',
  KeyR: 'reset',
  KeyF: 'flapsDown',
  KeyV: 'flapsUp',
  KeyG: 'toggleGear',
  Slash: 'toggleSpeedbrake',
  KeyL: 'toggleControlLaw',
  KeyK: 'cycleAutobrake',
  KeyP: 'togglePilotMode',
  KeyO: 'toggleAutoland',
  KeyI: 'toggleFlightAssist',
  KeyY: 'cycleHudMode',
  Equal: 'timeWarpUp',
  Minus: 'timeWarpDown',
};
