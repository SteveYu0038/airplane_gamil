/**
 * 物理天空模型（V1）：Preetham 等（1999）〈A Practical Analytic Model for Daylight〉的解析近似，
 * 實作方式與常數取自 three.js 範例 `examples/jsm/objects/Sky.js`（MIT 授權）。
 *
 * 同一套公式有兩份：
 * - GLSL（`SKY_GLSL`）：天穹著色器每個像素計算天空輻射亮度；
 * - TypeScript（`skyRadiance`）：在 CPU 端取地平線附近的天空顏色，作為霧（空氣透視）與太陽光暈的顏色，
 *   讓遠景與天空在地平線無縫相接。
 *
 * 兩者輸出單位相同（場景線性亮度，已乘 `SKY_GAIN`），再由渲染器的 ACES 色調映射轉為螢幕顏色。
 */
import * as THREE from 'three';

export interface SkyParams {
  /** 大氣混濁度（2 = 非常晴朗；台灣潮濕多霾約 4–6） */
  turbidity: number;
  /** 瑞利散射倍率（越大天空越藍、地平線越白） */
  rayleigh: number;
  /** 米氏散射係數（太陽周圍光暈強度） */
  mieCoefficient: number;
  /** 米氏散射前向性（0..1，越大光暈越集中在太陽附近） */
  mieDirectionalG: number;
}

/** 晴天：潮濕亞熱帶的白天天空（數值為視覺調校值，需實機確認） */
export const DAY_SKY: Readonly<SkyParams> = Object.freeze({
  turbidity: 4.5,
  rayleigh: 1.6,
  mieCoefficient: 0.005,
  mieDirectionalG: 0.8,
});

/** 黃昏：低太陽角、較混濁的大氣，地平線偏橘紅 */
export const DUSK_SKY: Readonly<SkyParams> = Object.freeze({
  turbidity: 7,
  rayleigh: 2.2,
  mieCoefficient: 0.006,
  mieDirectionalG: 0.82,
});

/**
 * 天空亮度增益：three.js 範例以曝光 0.5 呈現 Sky.js，本專案渲染器曝光為 1.12，
 * 因此乘 0.5 / 1.12 讓天空亮度與範例相當（視覺調校值）。
 */
export const SKY_GAIN = 0.5 / 1.12;

/**
 * 天空亮度壓縮上限：Preetham 模型在地平線附近（光程很長）與低太陽角時亮度可達天頂的 10 倍以上，
 * 直接輸出會使地平線與霧色過曝成白色。以亮度 L 做柔性壓縮 c / (1 + L / Lmax)（保留色相），
 * 天頂（L ≈ 0.2）幾乎不變，地平線壓到約 0.6–0.8（視覺調校值）。
 */
export const SKY_LMAX = 0.9;

// ---------------------------------------------------------------------------
// 常數（與 Sky.js 相同）
// ---------------------------------------------------------------------------
const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5] as const;
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14] as const;
const CUTOFF_ANGLE = 1.6110731556870734;
const STEEPNESS = 1.5;
const EE = 1000;
const RAYLEIGH_ZENITH_LENGTH = 8.4e3;
const MIE_ZENITH_LENGTH = 1.25e3;
const THREE_OVER_SIXTEENPI = 0.05968310365946075;
const ONE_OVER_FOURPI = 0.07957747154594767;

/** 依太陽方向與天空參數預先計算的係數（GLSL 端以 uniform 傳入，避免每像素重算） */
export interface SkyCoefficients {
  betaR: THREE.Vector3;
  betaM: THREE.Vector3;
  /** 太陽輻照強度（太陽低於地平線約 2° 時降為 0） */
  sunE: number;
}

/** 太陽輻照強度（地平線以下逐漸消失，Preetham 的地球陰影近似） */
export function sunIntensity(sunY: number): number {
  const zenithAngleCos = THREE.MathUtils.clamp(sunY, -1, 1);
  return EE * Math.max(0, 1 - Math.exp(-(CUTOFF_ANGLE - Math.acos(zenithAngleCos)) / STEEPNESS));
}

export function computeSkyCoefficients(sunDir: THREE.Vector3, p: SkyParams, out?: SkyCoefficients): SkyCoefficients {
  const o = out ?? { betaR: new THREE.Vector3(), betaM: new THREE.Vector3(), sunE: 0 };
  // Sky.js 的 sunfade 對單位向量恆約為 1，瑞利係數即為 rayleigh
  o.betaR.set(TOTAL_RAYLEIGH[0], TOTAL_RAYLEIGH[1], TOTAL_RAYLEIGH[2]).multiplyScalar(p.rayleigh);
  const c = 0.2 * p.turbidity * 10e-18;
  o.betaM.set(MIE_CONST[0], MIE_CONST[1], MIE_CONST[2]).multiplyScalar(0.434 * c * p.mieCoefficient);
  o.sunE = sunIntensity(sunDir.y);
  return o;
}

function hgPhase(cosTheta: number, g: number): number {
  const g2 = g * g;
  return ONE_OVER_FOURPI * ((1 - g2) / Math.pow(1 - 2 * g * cosTheta + g2, 1.5));
}

const _fex = new THREE.Vector3();
/**
 * 天空輻射亮度（不含太陽圓盤），與 GLSL `skyRadiance` 相同。
 * @param dir 觀看方向（單位向量）
 * @returns 場景線性亮度（已乘 SKY_GAIN）
 */
export function skyRadiance(
  dir: THREE.Vector3,
  sunDir: THREE.Vector3,
  k: SkyCoefficients,
  g: number,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const zenithAngle = Math.acos(Math.max(0, dir.y));
  const inverse =
    1 / (Math.cos(zenithAngle) + 0.15 * Math.pow(93.885 - (zenithAngle * 180) / Math.PI, -1.253));
  const sR = RAYLEIGH_ZENITH_LENGTH * inverse;
  const sM = MIE_ZENITH_LENGTH * inverse;
  _fex.set(
    Math.exp(-(k.betaR.x * sR + k.betaM.x * sM)),
    Math.exp(-(k.betaR.y * sR + k.betaM.y * sM)),
    Math.exp(-(k.betaR.z * sR + k.betaM.z * sM))
  );
  const cosTheta = dir.dot(sunDir);
  const rPhase = THREE_OVER_SIXTEENPI * (1 + Math.pow(cosTheta * 0.5 + 0.5, 2));
  const mPhase = hgPhase(cosTheta, g);
  const horizonMix = THREE.MathUtils.clamp(Math.pow(1 - sunDir.y, 5), 0, 1);
  const comp = (br: number, bm: number, fex: number, tint: number) => {
    const ratio = (br * rPhase + bm * mPhase) / (br + bm);
    let lin = Math.pow(k.sunE * ratio * (1 - fex), 1.5);
    lin *= 1 + (Math.pow(k.sunE * ratio * fex, 0.5) - 1) * horizonMix;
    return ((lin + 0.1 * fex) * 0.04 + tint) * SKY_GAIN;
  };
  out.set(
    comp(k.betaR.x, k.betaM.x, _fex.x, 0),
    comp(k.betaR.y, k.betaM.y, _fex.y, 0.0003),
    comp(k.betaR.z, k.betaM.z, _fex.z, 0.00075)
  );
  const L = out.x * 0.2126 + out.y * 0.7152 + out.z * 0.0722;
  return out.multiplyScalar(1 / (1 + L / SKY_LMAX));
}

/** 地平線取樣仰角（約 4°）：霧色代表遠景與天空交界處的顏色 */
const HORIZON_SAMPLE_Y = Math.sin(THREE.MathUtils.degToRad(4));
const _dir = new THREE.Vector3();
const _acc = new THREE.Vector3();
const _tmp = new THREE.Vector3();

/**
 * 地平線霧色與太陽方向光暈：
 * - fog：8 個方位的地平線天空平均亮度（遠景空氣透視的顏色）；
 * - glow：太陽方位的地平線亮度超出平均的部分（順光看向太陽時霧帶偏暖、偏亮）。
 */
export function horizonColors(
  sunDir: THREE.Vector3,
  k: SkyCoefficients,
  g: number,
  fog: THREE.Color,
  glow: THREE.Color
): void {
  const ch = Math.sqrt(1 - HORIZON_SAMPLE_Y * HORIZON_SAMPLE_Y);
  _acc.set(0, 0, 0);
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    _dir.set(Math.cos(a) * ch, HORIZON_SAMPLE_Y, Math.sin(a) * ch);
    _acc.add(skyRadiance(_dir, sunDir, k, g, _tmp));
  }
  _acc.multiplyScalar(1 / n);
  fog.setRGB(_acc.x, _acc.y, _acc.z);
  const sh = Math.hypot(sunDir.x, sunDir.z) || 1;
  _dir.set((sunDir.x / sh) * ch, HORIZON_SAMPLE_Y, (sunDir.z / sh) * ch);
  skyRadiance(_dir, sunDir, k, g, _tmp);
  glow.setRGB(Math.max(0, _tmp.x - _acc.x), Math.max(0, _tmp.y - _acc.y), Math.max(0, _tmp.z - _acc.z));
}

/** GLSL 版本（需搭配 uniform：uBetaR、uBetaM、uSunE、uMieG、uSkyGain、uSkyLmax） */
export const SKY_GLSL = /* glsl */ `
  uniform vec3 uBetaR;
  uniform vec3 uBetaM;
  uniform float uSunE;
  uniform float uMieG;
  uniform float uSkyGain;
  uniform float uSkyLmax;

  const float SKY_PI = 3.141592653589793;
  const float SKY_RAYLEIGH_ZENITH_LENGTH = 8.4E3;
  const float SKY_MIE_ZENITH_LENGTH = 1.25E3;

  vec3 skyRadiance( vec3 dir, vec3 sunDir, out vec3 fex ) {
    float zenithAngle = acos( max( 0.0, dir.y ) );
    float inverse = 1.0 / ( cos( zenithAngle ) + 0.15 * pow( 93.885 - ( ( zenithAngle * 180.0 ) / SKY_PI ), -1.253 ) );
    float sR = SKY_RAYLEIGH_ZENITH_LENGTH * inverse;
    float sM = SKY_MIE_ZENITH_LENGTH * inverse;
    fex = exp( -( uBetaR * sR + uBetaM * sM ) );
    float cosTheta = dot( dir, sunDir );
    float rPhase = 0.05968310365946075 * ( 1.0 + pow( cosTheta * 0.5 + 0.5, 2.0 ) );
    float g2 = uMieG * uMieG;
    float mPhase = 0.07957747154594767 * ( ( 1.0 - g2 ) / pow( 1.0 - 2.0 * uMieG * cosTheta + g2, 1.5 ) );
    vec3 ratio = ( uBetaR * rPhase + uBetaM * mPhase ) / ( uBetaR + uBetaM );
    vec3 lin = pow( uSunE * ratio * ( 1.0 - fex ), vec3( 1.5 ) );
    lin *= mix( vec3( 1.0 ), pow( uSunE * ratio * fex, vec3( 0.5 ) ), clamp( pow( 1.0 - sunDir.y, 5.0 ), 0.0, 1.0 ) );
    vec3 c = ( ( lin + 0.1 * fex ) * 0.04 + vec3( 0.0, 0.0003, 0.00075 ) ) * uSkyGain;
    float L = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    return c / ( 1.0 + L / uSkyLmax );
  }
`;
