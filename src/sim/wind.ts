import * as THREE from 'three';

// 風場模型：平均風（隨高度變化）＋陣風＋亂流。純邏輯、可重現（以種子亂數產生），供物理每個固定步呼叫。
//
// - 平均風：地面 10 m 高度的風向風速，隨高度以冪次律 (h/10)^(1/7) 增加，1,000 m 以上維持不變
//   （冪次律為風工程常用近似，指數 1/7 適用開闊地形，需驗證）。
// - 平均風改變時（例如飛行中調整設定）以約 8 秒的一階延遲過渡，避免空速瞬間跳變；
//   重置飛機或測試時可用 snapMeanWind 立即套用。
// - 陣風：隨機出現的「1 − cos」形陣風，平均每 8 秒一次、持續 2～4 秒，最大值為設定的陣風增量。
// - 亂流：採 Dryden 亂流模型的一階近似（每軸一個一階馬可夫濾波器）。
//   低空（< 1,000 ft）尺度與強度依 MIL-F-8785C 低空公式形式：
//     L_w = h、L_u = L_v = h / (0.177 + 0.000823 h)^1.2（ft）
//     σ_w = 0.1 W20、σ_u = σ_v = σ_w / (0.177 + 0.000823 h)^0.4
//   W20（20 ft 高度風速）取輕度 15 kt、中度 30 kt。2,000 ft 以上 L = 1,750 ft，σ 取固定值，
//   1,000～2,000 ft 線性內插。以上數值為遊戲採用的近似，需驗證。

export type TurbulenceLevel = 'none' | 'light' | 'moderate';

export interface WeatherSettings {
  /** 風「吹來」的方向（度，0 = 北風，90 = 東風） */
  windFromDeg: number;
  /** 地面（10 m）平均風速（kt） */
  windSpeedKt: number;
  /** 陣風增量（kt，0 = 無陣風） */
  gustKt: number;
  turbulence: TurbulenceLevel;
  /** 跑道濕度（0 乾、1 全濕）；由天候系統每幀帶入，不保存到設定 */
  runwayWetness?: number;
}

export const CALM_WEATHER: Readonly<WeatherSettings> = Object.freeze({
  windFromDeg: 0,
  windSpeedKt: 0,
  gustKt: 0,
  turbulence: 'none',
});

export const TURBULENCE_LEVELS: readonly TurbulenceLevel[] = ['none', 'light', 'moderate'];

export interface WindState {
  /** 亂流濾波器狀態（機體無關的世界軸：u 沿平均風向、v 側向、w 垂直，m/s） */
  turbU: number;
  turbV: number;
  turbW: number;
  /** 亂數種子狀態（mulberry32） */
  rng: number;
  /** 目前陣風已進行時間與長度（s）、幅度（m/s）；duration 為 0 表示無陣風 */
  gustT: number;
  gustDuration: number;
  gustAmp: number;
  /** 距離下一次陣風的時間（s） */
  gustWait: number;
  /** 目前生效的 10 m 平均風（世界座標 x、z，m/s），逐步逼近設定值 */
  meanX: number;
  meanZ: number;
}

const KT = 0.514444;
const FT = 0.3048;
const W20_KT: Record<TurbulenceLevel, number> = { none: 0, light: 15, moderate: 30 };
/** 2,000 ft 以上的亂流強度 σ（m/s）【遊戲設定值，需驗證】 */
const HIGH_ALT_SIGMA: Record<TurbulenceLevel, number> = { none: 0, light: 1.5, moderate: 3 };
const HIGH_ALT_SCALE_FT = 1750;

export function createWindState(seed = 20261129): WindState {
  return { turbU: 0, turbV: 0, turbW: 0, rng: seed >>> 0, gustT: 0, gustDuration: 0, gustAmp: 0, gustWait: 5, meanX: 0, meanZ: 0 };
}

/** 平均風過渡的時間常數（s）【遊戲設定】 */
const MEAN_WIND_TAU = 8;

/** 立即把平均風設為天氣設定值（不經過渡） */
export function snapMeanWind(ws: WindState, weather: WeatherSettings): void {
  const r = THREE.MathUtils.degToRad(weather.windFromDeg);
  const speed = Math.max(0, weather.windSpeedKt) * KT;
  ws.meanX = -Math.sin(r) * speed;
  ws.meanZ = Math.cos(r) * speed;
}

/** mulberry32：回傳 [0, 1) 均勻亂數並更新狀態 */
function nextUniform(ws: WindState): number {
  ws.rng = (ws.rng + 0x6d2b79f5) >>> 0;
  let t = ws.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 標準常態亂數（Box–Muller） */
function nextGaussian(ws: WindState): number {
  const u1 = Math.max(1e-12, nextUniform(ws));
  const u2 = nextUniform(ws);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** 平均風隨高度的倍率（10 m 為 1） */
export function windProfileFactor(heightAglM: number): number {
  const h = THREE.MathUtils.clamp(heightAglM, 1, 1000);
  return Math.pow(h / 10, 1 / 7);
}

export interface TurbulenceScales {
  sigmaU: number;
  sigmaV: number;
  sigmaW: number;
  lengthU: number;
  lengthV: number;
  lengthW: number;
}

/** 依高度與等級計算亂流強度 σ（m/s）與尺度 L（m） */
export function turbulenceScales(level: TurbulenceLevel, heightAglM: number): TurbulenceScales {
  if (level === 'none') return { sigmaU: 0, sigmaV: 0, sigmaW: 0, lengthU: 1, lengthV: 1, lengthW: 1 };
  const hFt = THREE.MathUtils.clamp(heightAglM / FT, 10, 1e6);
  const low = (h: number) => {
    const k = 0.177 + 0.000823 * h;
    const sigmaW = 0.1 * W20_KT[level] * KT;
    const sigmaUV = sigmaW / Math.pow(k, 0.4);
    const lUV = (h / Math.pow(k, 1.2)) * FT;
    return { sigmaU: sigmaUV, sigmaV: sigmaUV, sigmaW, lengthU: lUV, lengthV: lUV, lengthW: h * FT };
  };
  const high = (): TurbulenceScales => {
    const s = HIGH_ALT_SIGMA[level];
    const l = HIGH_ALT_SCALE_FT * FT;
    return { sigmaU: s, sigmaV: s, sigmaW: s, lengthU: l, lengthV: l, lengthW: l };
  };
  if (hFt <= 1000) return low(hFt);
  if (hFt >= 2000) return high();
  const a = low(1000);
  const b = high();
  const t = (hFt - 1000) / 1000;
  const lerp = (x: number, y: number) => x + (y - x) * t;
  return {
    sigmaU: lerp(a.sigmaU, b.sigmaU),
    sigmaV: lerp(a.sigmaV, b.sigmaV),
    sigmaW: lerp(a.sigmaW, b.sigmaW),
    lengthU: lerp(a.lengthU, b.lengthU),
    lengthV: lerp(a.lengthV, b.lengthV),
    lengthW: lerp(a.lengthW, b.lengthW),
  };
}

/** 一階馬可夫濾波：x ← a·x + σ·√(1 − a²)·N(0,1)，a = exp(−V·dt / L)，穩態標準差為 σ */
function markov(ws: WindState, x: number, sigma: number, length: number, speed: number, dt: number): number {
  if (sigma <= 0) return 0;
  const a = Math.exp((-speed * dt) / Math.max(1, length));
  return a * x + sigma * Math.sqrt(1 - a * a) * nextGaussian(ws);
}

/** 平均風在世界座標的單位方向（空氣流向；遊戲座標 −Z = 北、+X = 東） */
export function windDirectionWorld(windFromDeg: number, out: THREE.Vector3): THREE.Vector3 {
  const r = THREE.MathUtils.degToRad(windFromDeg);
  // 北風（0°）吹向南方 = +Z
  return out.set(-Math.sin(r), 0, Math.cos(r));
}

const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();

/**
 * 推進風場一個時間步，輸出世界座標風速（m/s，空氣相對地面的速度）。
 * @param heightAglM 離地高度（m）
 * @param airspeedMs 真空速（m/s），用於把亂流的空間尺度換成時間尺度
 */
export function stepWind(
  ws: WindState,
  weather: WeatherSettings,
  heightAglM: number,
  airspeedMs: number,
  dt: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  windDirectionWorld(weather.windFromDeg, _dir);
  _side.set(-_dir.z, 0, _dir.x);
  // 平均風逐步逼近設定值
  const targetSpeed = Math.max(0, weather.windSpeedKt) * KT;
  const k = 1 - Math.exp(-dt / MEAN_WIND_TAU);
  ws.meanX += (_dir.x * targetSpeed - ws.meanX) * k;
  ws.meanZ += (_dir.z * targetSpeed - ws.meanZ) * k;
  const profile = windProfileFactor(heightAglM);

  // 陣風
  let gust = 0;
  if (weather.gustKt > 0) {
    if (ws.gustDuration > 0) {
      ws.gustT += dt;
      if (ws.gustT >= ws.gustDuration) {
        ws.gustDuration = 0;
        ws.gustWait = -Math.log(Math.max(1e-6, nextUniform(ws))) * 8;
      } else {
        gust = 0.5 * ws.gustAmp * (1 - Math.cos((2 * Math.PI * ws.gustT) / ws.gustDuration));
      }
    } else {
      ws.gustWait -= dt;
      if (ws.gustWait <= 0) {
        ws.gustT = 0;
        ws.gustDuration = 2 + 2 * nextUniform(ws);
        ws.gustAmp = weather.gustKt * KT * (0.5 + 0.5 * nextUniform(ws));
      }
    }
  } else {
    ws.gustDuration = 0;
  }

  // 亂流（以真空速換算時間尺度；低速時以 10 m/s 下限避免濾波器停滯）
  const s = turbulenceScales(weather.turbulence, heightAglM);
  const v = Math.max(10, airspeedMs);
  ws.turbU = markov(ws, ws.turbU, s.sigmaU, s.lengthU, v, dt);
  ws.turbV = markov(ws, ws.turbV, s.sigmaV, s.lengthV, v, dt);
  // 貼近地面時垂直亂流受地面限制
  const groundDamp = THREE.MathUtils.clamp(heightAglM / 30, 0, 1);
  ws.turbW = markov(ws, ws.turbW, s.sigmaW, s.lengthW, v, dt);

  return out
    .set(ws.meanX * profile, 0, ws.meanZ * profile)
    .addScaledVector(_dir, gust + ws.turbU)
    .addScaledVector(_side, ws.turbV)
    .setY(ws.turbW * groundDamp);
}

/** 讀取保存的天氣設定（欄位不合法時用預設值） */
export function parseWeather(raw: unknown): WeatherSettings {
  const src = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown, min: number, max: number, d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? THREE.MathUtils.clamp(v, min, max) : d;
  const turbulence = TURBULENCE_LEVELS.includes(src.turbulence as TurbulenceLevel)
    ? (src.turbulence as TurbulenceLevel)
    : CALM_WEATHER.turbulence;
  return {
    windFromDeg: ((num(src.windFromDeg, -360, 720, 0) % 360) + 360) % 360,
    windSpeedKt: num(src.windSpeedKt, 0, 40, 0),
    gustKt: num(src.gustKt, 0, 25, 0),
    turbulence,
  };
}
