import { QUALITY_PROFILES, resolvePixelRatio, type QualityPreset } from './engine/qualityProfiles';
import * as THREE from 'three';
import { setNaturalShade } from './engine/farShadow';
import { installAerialFog, setAerialFog } from './atmosphere/aerialFog';
import { installSkyLight } from './atmosphere/skyLight';
import { CloudField, type CloudFrame, type CloudSettings, type CloudStats } from './clouds/cloudField';
import { installCloudShadow } from './clouds/cloudShadow';
import { nightUniforms } from './night/nightLights';

/** 雲反照色向時段調色盤 cloudColor 靠攏的比例【視覺調校值】 */
const CLOUD_ALBEDO_MIX: Record<TimeOfDay, number> = { day: 1, dusk: 0.35, night: 0.75 };
import { sunGlint, sunState } from './atmosphere/sunState';
import {
  DAY_SKY,
  DUSK_SKY,
  SKY_GAIN,
  SKY_LMAX,
  SKY_GLSL,
  computeSkyCoefficients,
  horizonColors,
  type SkyParams,
} from './atmosphere/skyModel';

// 空氣透視霧、天空光比例與雲影須在任何材質第一次編譯前安裝（改寫 three.js 的著色器片段）
installAerialFog();
installSkyLight();
installCloudShadow();

export type TimeOfDay = 'day' | 'dusk' | 'night';
/** 世界與機體燈光模式：夜間與低能見度時使用 dusk（燈光全亮） */
export type LightingMode = 'day' | 'dusk';

/**
 * 天候對天空、霧、光照與積雲的影響（由 FlightEngine 依天候系統每幀計算後帶入）。
 * 全部為 0 時即原本的晴空外觀。
 */
export interface WeatherLook {
  /** 天空遮蔽程度（0..1）：天空與霧色變灰、陽光減弱 */
  overcast: number;
  /** 相機處能見度（m） */
  visibilityM: number;
  /** 在雲中的程度（0..1） */
  inCloud: number;
  /** 閃電閃光亮度（0..1） */
  flash: number;
  /** 低空積雲與高層雲雲量（0..1） */
  cumulusCover: number;
  highCover: number;
  /** 積雲變灰程度（降雨、雷雨） */
  cloudGrey: number;
  /** V2：積雲雲底（海拔 m）與積雨雲程度（0..1，雷雨） */
  cumulusBaseM: number;
  towering: number;
  /** 相機在層雲之上時的層雲雲量與雲頂高度（雲海上的雲堆）；在雲下或沒有層雲時 deckCover＝0 */
  deckCover: number;
  deckTopM: number;
}

export const CLEAR_WEATHER_LOOK: Readonly<WeatherLook> = Object.freeze({
  overcast: 0,
  visibilityM: 60000,
  inCloud: 0,
  flash: 0,
  cumulusCover: 0.15,
  highCover: 0.3,
  cloudGrey: 0,
  cumulusBaseM: 1400,
  towering: 0,
  deckCover: 0,
  deckTopM: 0,
});

/** 天空排在所有不透明物件之後：被地形、建築或座艙遮住的部分不必計算大氣散射 */
export const SKY_RENDER_ORDER = 1000;

/** 視距設定（公尺）：FlightEngine 的相機遠平面讀取此值 */
export const VIEW_CONFIG = {
  far: 90000,
} as const;

export interface EnvironmentRig {
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  setTimeOfDay: (mode: TimeOfDay) => void;
  /** 套用天候外觀（每幀呼叫亦可，成本為數個顏色運算） */
  setWeatherLook: (look: WeatherLook) => void;
  setShadowQuality: (quality: QualityPreset, isSoftwareGl: boolean) => void;
  update: (dt: number, focusPos: THREE.Vector3) => void;
  /** V2 雲：畫質設定、雲層高度的風（m/s，指向風吹去的方向）、統計 */
  setCloudSettings: (s: CloudSettings) => void;
  setCloudWind: (x: number, z: number) => void;
  getCloudStats: () => CloudStats;
  /** WebGL 內容恢復後重建環境反射貼圖（PMREM 為 GPU 繪製，遺失後無法自動重新上傳） */
  rebuildEnvironmentMap: () => void;
  dispose: () => void;
}

const DAY_PALETTE = {
  zenith: new THREE.Color(0x1655a4),
  midSky: new THREE.Color(0x4b95de),
  horizon: new THREE.Color(0xaed7f2),
  fog: new THREE.Color(0xa6d2ee),
  sunColor: new THREE.Color(0xfff1d0),
  sunDisc: new THREE.Color(0xfffbeb),
  // 第五輪：日光為主、天空漫射光為輔（見 atmosphere/skyLight.ts）；數值為視覺調校值
  sunIntensity: 5.0,
  sunDir: new THREE.Vector3(0.62, 0.52, -0.58).normalize(),
  hemiSky: new THREE.Color(0x7cb8f0),
  hemiGround: new THREE.Color(0x2d3e2e),
  hemiIntensity: 0.24,
  /** 雲的日光與天空光強度【視覺調校值】：雲反照率高，直接用場景日光會過曝並觸發泛光 */
  cloudSun: 1.43,
  cloudSky: 0.62,
  cloudColor: new THREE.Color(0xf8fafc),
  /**
   * 晴空基礎霧（FogExp2）。V1 起遠景主要由高度霾（hazeDensity）負責，此值只保留遠距淡出；
   * 兩者合計在海平面水平約 25 km 達 50%（與 V1 前相同），高空則更清澈。
   */
  fogDensity: 0.000016,
  /** 高度霾：海平面密度（1/m）與尺度高度（m）；數值為視覺調校值 */
  hazeDensity: 0.000022,
  hazeScaleHeight: 1600,
  /** 物理天空參數；null 表示使用下方漸層色（夜間） */
  sky: DAY_SKY as SkyParams | null,
  /** 環境反射強度：以天空產生的環境貼圖照明，夜間須大幅調低，否則地面與機身仍像白天 */
  envIntensity: 1,
  envNeutral: 0.35,
};

const DUSK_PALETTE = {
  zenith: new THREE.Color(0x131d47),
  midSky: new THREE.Color(0x6d28d9).lerp(new THREE.Color(0xc2410c), 0.62),
  horizon: new THREE.Color(0xf97316),
  fog: new THREE.Color(0xc86438),
  sunColor: new THREE.Color(0xffa964),
  sunDisc: new THREE.Color(0xffedd5),
  sunIntensity: 3.6,
  sunDir: new THREE.Vector3(-0.66, 0.16, -0.73).normalize(),
  hemiSky: new THREE.Color(0xd2b48a),
  hemiGround: new THREE.Color(0x2b2720),
  hemiIntensity: 0.42,
  cloudSun: 1.27,
  cloudSky: 0.56,
  cloudColor: new THREE.Color(0xfecba1),
  fogDensity: 0.000024,
  hazeDensity: 0.000026,
  hazeScaleHeight: 1400,
  sky: DUSK_SKY as SkyParams | null,
  envIntensity: 1.4,
  envNeutral: 0.65,
};

// 夜間：月光為微弱冷色主光，地平線保留城市光害的暖灰色（數值為視覺調校值）
const NIGHT_PALETTE = {
  zenith: new THREE.Color(0x02050d),
  midSky: new THREE.Color(0x07112a),
  horizon: new THREE.Color(0x1d2436),
  fog: new THREE.Color(0x111827),
  sunColor: new THREE.Color(0x9fb6e0),
  sunDisc: new THREE.Color(0xc9d6f0),
  sunIntensity: 0.28,
  sunDir: new THREE.Vector3(0.35, 0.62, 0.45).normalize(),
  hemiSky: new THREE.Color(0x30416a),
  hemiGround: new THREE.Color(0x0b0d14),
  hemiIntensity: 0.34,
  cloudSun: 0.154,
  cloudSky: 0.34,
  cloudColor: new THREE.Color(0x4a5368),
  fogDensity: 0.000028,
  hazeDensity: 0.000024,
  hazeScaleHeight: 1400,
  sky: null as SkyParams | null,
  envIntensity: 0.15,
  envNeutral: 0.35,
};

type Palette = typeof DAY_PALETTE;
const PALETTES: Record<TimeOfDay, Palette> = { day: DAY_PALETTE, dusk: DUSK_PALETTE, night: NIGHT_PALETTE };
/** Koschmieder 定律（2% 對比門檻）換算 FogExp2 霧密度：ρ = √3.912 / V */
const KOSCHMIEDER = Math.sqrt(3.912);
/** 穿過積雲時的能見度（m）【遊戲設定】：濃積雲內常不到 100 m，略為放寬讓座艙外仍看得到機翼 */
const CUMULUS_VIS_M = 130;
/** 雲的天空光增益【視覺調校值】 */
const CLOUD_SKY_GAIN = 1.1;
const _camPos = new THREE.Vector3();
/** 太陽陰影的正交範圍（半寬，公尺）與固定深度偏移（相對於深度範圍 830 m） */
const SHADOW_BOUND_M = 195;
const SHADOW_BIAS = 0.0005;
const SHADOW_NEAR_M = 20;
const SHADOW_FAR_M = 850;
/**
 * 沿法線的陰影偏移（公尺）：太陽愈低，一個陰影像素內的地面深度差愈大（× cot 仰角），固定偏移在黃昏會出現斜紋。
 * 取涵蓋 1.5 個陰影像素所需的量，上限 0.3 m（再大會讓影子與物體分離）。
 */
export function sunShadowNormalBias(mapSize: number, sinElevation: number): number {
  const texel = (2 * SHADOW_BOUND_M) / mapSize;
  const cos = Math.sqrt(Math.max(0, 1 - sinElevation * sinElevation));
  const need = 1.5 * texel * cos - SHADOW_BIAS * (SHADOW_FAR_M - SHADOW_NEAR_M) * sinElevation;
  return Math.min(0.3, Math.max(0.04, need));
}
/**
 * 建立物理天空（Preetham）、以天空產生的環境反射、追蹤陰影的太陽光、半球補光、
 * 空氣透視霧（FogExp2＋高度霾）與兩層漂移雲。
 */
export function createEnvironmentRig(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean
): EnvironmentRig {
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. 物理天空（Preetham 解析模型）天穹：白天、黃昏依太陽仰角計算散射；夜間以漸層色加星空與月亮
  const skyUniforms = {
    uBetaR: { value: new THREE.Vector3() },
    uBetaM: { value: new THREE.Vector3() },
    uSunE: { value: 0 },
    uMieG: { value: DAY_SKY.mieDirectionalG },
    uSkyGain: { value: SKY_GAIN },
    uSkyLmax: { value: SKY_LMAX },
    uSunDir: { value: DAY_PALETTE.sunDir.clone() },
    /** 太陽（夜間為月亮）圓盤方向與亮度 */
    uDiscDir: { value: DAY_PALETTE.sunDir.clone() },
    uDiscColor: { value: new THREE.Color() },
    /** 地平線霧色與太陽方向光暈（與空氣透視霧相同，讓遠景與天空無縫相接） */
    uFogColor: { value: DAY_PALETTE.fog.clone() },
    uFogGlow: { value: new THREE.Color() },
    /** 夜間漸層（0 = 物理天空，1 = 夜空漸層） */
    uNight: { value: 0 },
    uNightZenith: { value: new THREE.Color() },
    uNightMid: { value: new THREE.Color() },
    uNightHorizon: { value: new THREE.Color() },
    /** 環境貼圖用地面顏色（地平線以下） */
    uGround: { value: new THREE.Color() },
    /** 天空被雲層遮蔽程度 */
    uOvercast: { value: 0 },
    /** 低能見度時天空與霧色融合程度 */
    uHaze: { value: 0 },
    /** 星空亮度（夜間） */
    uStars: { value: 0 },
    /** 閃電閃光 */
    uFlash: { value: 0 },
    /** 1 = 產生環境貼圖（不畫太陽圓盤與星星，地平線以下畫地面） */
    uEnvPass: { value: 0 },
    /** 環境貼圖去飽和比例：黃昏的天頂藍與低角度橘光相加會使灰色鋪面偏紫，比例較高 */
    uEnvNeutral: { value: DAY_PALETTE.envNeutral },
  };

  const skyVertex = /* glsl */ `
    varying vec3 vWorldDir;
    void main() {
      vWorldDir = normalize( position );
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      // 深度固定在最遠處：天空在所有不透明物件之後才畫，只補沒有被遮住的像素
      #ifdef USE_REVERSED_DEPTH_BUFFER
        gl_Position.z = 0.0;
      #else
        gl_Position.z = gl_Position.w;
      #endif
    }
  `;
  const skyFragment = /* glsl */ `
    uniform vec3 uSunDir;
    uniform vec3 uDiscDir;
    uniform vec3 uDiscColor;
    uniform vec3 uFogColor;
    uniform vec3 uFogGlow;
    uniform float uNight;
    uniform vec3 uNightZenith;
    uniform vec3 uNightMid;
    uniform vec3 uNightHorizon;
    uniform vec3 uGround;
    uniform float uOvercast;
    uniform float uHaze;
    uniform float uStars;
    uniform float uFlash;
    uniform float uEnvPass;
    uniform float uEnvNeutral;
    varying vec3 vWorldDir;
    ${SKY_GLSL}

    float hash13( vec3 p ) {
      p = fract( p * 0.1031 );
      p += dot( p, p.zyx + 31.32 );
      return fract( ( p.x + p.y ) * p.z );
    }

    void main() {
      vec3 dir = normalize( vWorldDir );
      float h = clamp( dir.y, 0.0, 1.0 );
      vec3 skyDir = normalize( vec3( dir.x, max( dir.y, 0.0 ), dir.z ) );

      vec3 fex = vec3( 1.0 );
      vec3 col = vec3( 0.0 );
      if ( uNight < 0.999 ) col = skyRadiance( skyDir, uSunDir, fex );
      vec3 night = mix( uNightHorizon, uNightMid, smoothstep( 0.0, 0.28, h ) );
      night = mix( night, uNightZenith, smoothstep( 0.24, 0.85, h ) );
      col = mix( col, night, uNight );

      // 地平線附近融入霧色（遠景空氣透視的顏色），向陽側帶光暈
      vec3 horizonCol = uFogColor + uFogGlow * pow( max( dot( skyDir, uSunDir ), 0.0 ), 8.0 );
      col = mix( col, horizonCol, 1.0 - smoothstep( 0.0, 0.1, dir.y ) );

      if ( uEnvPass < 0.5 ) {
        // 太陽（或月亮）圓盤：視直徑約 1°（真實約 0.53°，放大以利辨識），穿過大氣後衰減
        float cd = dot( dir, normalize( uDiscDir ) );
        float disc = smoothstep( 0.99984, 0.99993, cd );
        col += uDiscColor * disc * mix( fex, vec3( 1.0 ), uNight ) * ( 1.0 - uOvercast );
        // 星空（以方向格點雜湊產生，夜間且無雲時可見）
        if ( uStars > 0.001 && h > 0.02 ) {
          vec3 cell = floor( dir * 420.0 );
          float star = step( 0.9965, hash13( cell ) );
          float twinkle = 0.6 + 0.4 * hash13( cell + 7.0 );
          col += vec3( 0.55, 0.6, 0.7 ) * star * twinkle * uStars * smoothstep( 0.02, 0.25, h );
        }
      } else if ( dir.y < 0.0 ) {
        // 環境貼圖的下半球：地面反光
        col = mix( horizonCol, uGround, smoothstep( 0.0, 0.3, -dir.y ) );
      }
      // 環境貼圖略降飽和度：天空散射光照在地面與機身的漫反射在人眼中偏中性（避免整體偏青；視覺調校值）
      if ( uEnvPass > 0.5 ) col = mix( col, vec3( dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) ), uEnvNeutral );

      // 陰天：整片天空轉為霧色（雲底灰），低能見度時地平線附近融入霧色
      col = mix( col, uFogColor, uOvercast );
      float hazeK = uHaze * ( 1.0 - smoothstep( 0.0, 0.6, h ) * ( 1.0 - uOvercast ) );
      col = mix( col, uFogColor, hazeK );
      col += vec3( 0.75, 0.8, 1.0 ) * uFlash;

      gl_FragColor = vec4( col, 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #ifdef TONE_MAPPING
        // 直接繪製（低畫質）時，場景的霧在色調映射之後才混入；天空的霧色也比照，否則濃霧、雲中時地平線會出現接縫
        gl_FragColor.rgb = mix( gl_FragColor.rgb, sRGBTransferOETF( vec4( uFogColor + vec3( 0.75, 0.8, 1.0 ) * uFlash, 1.0 ) ).rgb, 1.0 - ( 1.0 - uOvercast ) * ( 1.0 - hazeK ) );
      #endif
    }
  `;

  const skyGeo = new THREE.SphereGeometry(VIEW_CONFIG.far * 0.9, 48, 24);
  const skyMat = new THREE.ShaderMaterial({
    name: 'PhysicalSky',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  // 不透明物件依 renderOrder 先後繪製：地形等 0、建築 0.5、植被 1、天空最後（透明物件另行排序，不受影響）
  skyMesh.renderOrder = SKY_RENDER_ORDER;
  // 天穹以「繪製當下的相機」為中心（含座艙、追蹤、環繞等視角），避免相機離開球心時看到天穹邊緣
  skyMesh.onBeforeRender = (_r, _s, cam) => {
    skyMesh.matrixWorld.setPosition(cam.getWorldPosition(_camPos));
  };
  scene.add(skyMesh);
  disposables.push(skyGeo, skyMat);

  // 2. 環境反射：以同一個天空著色器繪製的小型天空場景產生 PMREM（取代 V1 前的 RoomEnvironment 室內攝影棚）
  const envScene = new THREE.Scene();
  const envSkyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { ...skyUniforms, uEnvPass: { value: 1 } },
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
  });
  const envSkyGeo = new THREE.SphereGeometry(50, 32, 16);
  envScene.add(new THREE.Mesh(envSkyGeo, envSkyMat));
  disposables.push(envSkyMat, envSkyGeo);
  const makeEnvTex = () => {
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const tex = pmremGenerator.fromScene(envScene, 0).texture;
    pmremGenerator.dispose();
    return tex;
  };
  let envTex: THREE.Texture | null = null;
  /** 環境貼圖需要重建（時段或天候明顯改變）；為控制成本，最多每秒重建一次 */
  let envKey = '';
  let envDirty = true;
  let envAge = Infinity;
  const rebuildEnv = () => {
    const old = envTex;
    envTex = makeEnvTex();
    scene.environment = envTex;
    old?.dispose();
    envDirty = false;
    envAge = 0;
  };

  // 3. Horizon-Matched Exponential Fog
  const fog = new THREE.FogExp2(DAY_PALETTE.fog.getHex(), DAY_PALETTE.fogDensity);
  scene.fog = fog;
  scene.background = DAY_PALETTE.fog.clone();

  // 4. Warm Directional Key Light + Cool Sky/Ground Hemisphere Fill
  const sunLight = new THREE.DirectionalLight(DAY_PALETTE.sunColor, DAY_PALETTE.sunIntensity);
  sunLight.castShadow = !isSoftwareGl;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = SHADOW_NEAR_M;
  sunLight.shadow.camera.far = SHADOW_FAR_M;
  sunLight.shadow.camera.left = -SHADOW_BOUND_M;
  sunLight.shadow.camera.right = SHADOW_BOUND_M;
  sunLight.shadow.camera.top = SHADOW_BOUND_M;
  sunLight.shadow.camera.bottom = -SHADOW_BOUND_M;
  sunLight.shadow.bias = -SHADOW_BIAS;
  const updateShadowBias = () => {
    sunLight.shadow.normalBias = sunShadowNormalBias(sunLight.shadow.mapSize.x, palette.sunDir.y);
  };

  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(
    DAY_PALETTE.hemiSky,
    DAY_PALETTE.hemiGround,
    DAY_PALETTE.hemiIntensity
  );
  scene.add(hemiLight);

  // 5. V2 積雲（雲團公告板）與卷雲：跟隨相機、依天候雲量產生，涵蓋整個世界（取代舊版只在北台灣的低多邊形雲團）
  const clouds = new CloudField(scene);
  disposables.push(clouds);
  const _cloudFrame: CloudFrame = {
    camera: new THREE.Vector3(),
    dt: 0,
    cumulusCover: 0,
    highCover: 0,
    baseM: 1400,
    towering: 0,
    grey: 0,
    flash: 0,
    deckCover: 0,
    deckTopM: 0,
    sunDir: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(),
    skyColor: new THREE.Color(),
    groundColor: new THREE.Color(),
    albedo: new THREE.Color(1, 1, 1),
  };

  let currentSunDir = DAY_PALETTE.sunDir.clone();
  let palette: Palette = DAY_PALETTE;
  let timeOfDay: TimeOfDay = 'day';
  const look: WeatherLook = { ...CLEAR_WEATHER_LOOK };
  /** 相機在積雲中的程度（0..1，已平滑） */
  let cumulusIn = 0;
  const _grey = new THREE.Color();
  const _cloudFog = new THREE.Color();
  const _tmpColor = new THREE.Color();
  const _fogState = { hazeDensity: 0, scaleHeight: 1500, sunDir: new THREE.Vector3(), glow: new THREE.Color(), glowStrength: 0 };

  /** 依目前時段調色盤與天候外觀，計算天空、霧、光照與積雲的實際參數 */
  const skyCoef = computeSkyCoefficients(DAY_PALETTE.sunDir, DAY_SKY);
  /** 晴空的地平線霧色與光暈（依時段的太陽仰角由物理天空計算；夜間沿用調色盤） */
  const baseFog = new THREE.Color();
  const baseGlow = new THREE.Color();
  /** 切換時段：重算天空散射係數與地平線霧色（每個時段太陽方向固定，不需每幀計算） */
  const applySky = () => {
    const p = palette;
    skyUniforms.uSunDir.value.copy(p.sunDir);
    skyUniforms.uDiscDir.value.copy(p.sunDir);
    if (p.sky) {
      computeSkyCoefficients(p.sunDir, p.sky, skyCoef);
      skyUniforms.uBetaR.value.copy(skyCoef.betaR);
      skyUniforms.uBetaM.value.copy(skyCoef.betaM);
      skyUniforms.uSunE.value = skyCoef.sunE;
      skyUniforms.uMieG.value = p.sky.mieDirectionalG;
      skyUniforms.uNight.value = 0;
      horizonColors(p.sunDir, skyCoef, p.sky.mieDirectionalG, baseFog, baseGlow);
      // 太陽圓盤：HDR 亮度，經色調映射後為白色帶暖邊
      skyUniforms.uDiscColor.value.copy(p.sunDisc).multiplyScalar(24);
    } else {
      skyUniforms.uSunE.value = 0;
      skyUniforms.uNight.value = 1;
      baseFog.copy(p.fog);
      baseGlow.setRGB(0, 0, 0);
      // 夜空漸層：調色盤數值原為直接輸出的螢幕色，現經色調映射，故先轉回線性
      skyUniforms.uNightZenith.value.copy(p.zenith).convertSRGBToLinear();
      skyUniforms.uNightMid.value.copy(p.midSky).convertSRGBToLinear();
      skyUniforms.uNightHorizon.value.copy(p.horizon).convertSRGBToLinear();
      skyUniforms.uDiscColor.value.copy(p.sunDisc).multiplyScalar(0.9);
    }
    // 環境貼圖的地面：草地與城市的平均反照率（約 0.12～0.16）乘上天空亮度與日照（牆面背光側因此有地面反光）
    skyUniforms.uGround.value
      .copy(p.hemiGround)
      .multiplyScalar(0.6)
      .add(_tmpColor.copy(baseFog).multiplyScalar(0.12))
      .add(_tmpColor.copy(p.sunColor).multiplyScalar((0.16 / Math.PI) * p.sunIntensity * Math.max(0, p.sunDir.y)));
  };

  /** 在雲中的程度：層雲（天候）與積雲（穿雲）取較大者 */
  const inCloudK = () => Math.max(THREE.MathUtils.clamp(look.inCloud, 0, 1), cumulusIn);
  /** 能見度：穿過積雲時降到 CUMULUS_VIS_M（對數內插） */
  const visibility = () => (cumulusIn > 0 ? Math.max(1, look.visibilityM) * Math.pow(Math.min(1, CUMULUS_VIS_M / Math.max(1, look.visibilityM)), cumulusIn) : look.visibilityM);

  /** 直射日光穿過雲層後的比例 */
  const sunTransmission = () => (1 - 0.945 * THREE.MathUtils.clamp(look.overcast, 0, 1)) * (1 - 0.6 * inCloudK());

  /** 依目前時段調色盤與天候外觀，計算天空、霧、光照與積雲的實際參數 */
  const applyLook = () => {
    const p = palette;
    const oc = THREE.MathUtils.clamp(look.overcast, 0, 1);

    // 霧色：陰天時轉為同亮度的灰色（略暗），雲中轉為雲色
    const lum = baseFog.r * 0.2126 + baseFog.g * 0.7152 + baseFog.b * 0.0722;
    _grey.setRGB(lum, lum * 1.01, lum * 1.04).multiplyScalar(0.82);
    fog.color.copy(baseFog).lerp(_grey, oc);
    _cloudFog.copy(p.cloudColor).multiplyScalar(timeOfDay === 'day' ? 0.86 : 0.7);
    fog.color.lerp(_cloudFog, inCloudK());
    fog.density = Math.max(p.fogDensity, KOSCHMIEDER / Math.max(1, visibility()));
    if (scene.background instanceof THREE.Color) scene.background.copy(fog.color);
    skyUniforms.uFogColor.value.copy(fog.color);
    // 陰天、雲中、低能見度時光暈減弱（散射光失去方向性）
    const glowK = (1 - oc) * (1 - inCloudK());
    skyUniforms.uFogGlow.value.copy(baseGlow).multiplyScalar(glowK);
    _fogState.hazeDensity = p.hazeDensity;
    _fogState.scaleHeight = p.hazeScaleHeight;
    _fogState.sunDir.copy(p.sunDir);
    _fogState.glow.copy(baseGlow);
    _fogState.glowStrength = glowK;
    setAerialFog(_fogState);
    skyUniforms.uOvercast.value = Math.max(oc * 0.92, inCloudK());
    // 能見度 20 km 以下開始讓天空融入霧色，1 km 以下幾乎全為霧色
    skyUniforms.uHaze.value = 1 - THREE.MathUtils.smoothstep(visibility(), 1000, 20000);
    skyUniforms.uStars.value = timeOfDay === 'night' ? 1 - oc : 0;
    skyUniforms.uFlash.value = look.flash * 0.55;

    sunLight.color.copy(p.sunColor);
    sunLight.intensity = p.sunIntensity * sunTransmission();
    hemiLight.color.copy(p.hemiSky).lerp(_grey.copy(fog.color).multiplyScalar(1.25), oc);
    hemiLight.groundColor.copy(p.hemiGround);
    // 陰天：直射光被雲層散射，天空漫射光占比提高（數值為視覺調校值）
    hemiLight.intensity = p.hemiIntensity * (1 + 0.7 * oc) + look.flash * 2.2;
    scene.environmentIntensity = p.envIntensity * (1 + 0.05 * oc) + look.flash * 0.8;
    // 環境貼圖跟著時段與天候明顯變化時重建（量化以免每幀重建；穿過積雲只有幾秒，不重建）
    const key = `${timeOfDay}|${Math.round(oc * 10)}|${Math.round(look.inCloud * 4)}|${Math.round((1 - THREE.MathUtils.smoothstep(look.visibilityM, 1000, 20000)) * 5)}`;
    if (key !== envKey) {
      envKey = key;
      envDirty = true;
    }

    setNaturalShade(timeOfDay === 'dusk' ? 1 : 0, oc);
    currentSunDir = p.sunDir;
    skyUniforms.uEnvNeutral.value = p.envNeutral;
    updateShadowBias();
  };

  const setTimeOfDay = (mode: TimeOfDay) => {
    timeOfDay = mode;
    palette = PALETTES[mode];
    applySky();
    applyLook();
  };

  const setWeatherLook = (next: WeatherLook) => {
    Object.assign(look, next);
    applyLook();
  };

  const setShadowQuality = (quality: QualityPreset, swGl: boolean) => {
    renderer.setPixelRatio(resolvePixelRatio(quality, window.devicePixelRatio, swGl));
    if (swGl) {
      sunLight.castShadow = false;
      return;
    }
    const p = QUALITY_PROFILES[quality];
    sunLight.castShadow = p.shadows;
    renderer.shadowMap.enabled = p.shadows;
    const releaseShadowMap = () => {
      sunLight.shadow.map?.dispose();
      sunLight.shadow.map = null;
    };
    if (!p.shadows) {
      // 關閉陰影時釋放陰影貼圖（極致 4096² 約 64 MiB 顯示記憶體），再開啟時依尺寸重建
      releaseShadowMap();
    } else if (sunLight.shadow.mapSize.x !== p.shadowMapSize) {
      // 改解析度須釋放舊陰影貼圖，下一幀依新尺寸重建
      sunLight.shadow.mapSize.set(p.shadowMapSize, p.shadowMapSize);
      releaseShadowMap();
      updateShadowBias();
      renderer.shadowMap.needsUpdate = true;
    }
  };

  const update = (dt: number, focusPos: THREE.Vector3) => {
    // 天穹位置於繪製時跟隨相機（onBeforeRender）；環境貼圖依需要重建，最多每秒一次
    envAge += dt;
    if (envDirty && envAge >= 1) rebuildEnv();

    // Track directional shadow frustum smoothly around the aircraft
    sunLight.target.position.copy(focusPos);
    sunLight.position.copy(focusPos).addScaledVector(currentSunDir, 260);

    // V2 雲：光照取自目前的日光與天空光（已含天候減光）
    const cf = _cloudFrame;
    cf.camera.copy(focusPos);
    cf.dt = dt;
    cf.cumulusCover = THREE.MathUtils.clamp(look.cumulusCover, 0, 1);
    cf.highCover = THREE.MathUtils.clamp(look.highCover, 0, 1);
    cf.baseM = look.cumulusBaseM;
    cf.towering = THREE.MathUtils.clamp(look.towering, 0, 1);
    cf.grey = THREE.MathUtils.clamp(look.cloudGrey, 0, 1);
    cf.flash = look.flash;
    cf.deckCover = look.deckCover;
    cf.deckTopM = look.deckTopM;
    cf.sunDir.copy(currentSunDir);
    sunGlint.value = THREE.MathUtils.smoothstep(sunTransmission(), 0.12, 0.75);
    sunState.value.set(currentSunDir.x, currentSunDir.y, currentSunDir.z, sunTransmission() * (timeOfDay === 'night' ? 0.12 : 1));
    // 雲頂接近純白：高處的日光較地面少受大氣染色
    cf.sunColor.copy(sunLight.color).lerp(_tmpColor.setRGB(1, 1, 1), timeOfDay === 'day' ? 0.55 : timeOfDay === 'dusk' ? 0.12 : 0).multiplyScalar(palette.cloudSun * sunTransmission());
    const cloudSky = palette.cloudSky * (1 - 0.3 * THREE.MathUtils.clamp(look.overcast, 0, 1)) + look.flash * 2.2;
    // 雲的背光面主要受天頂方向的藍天照明：天空光色去飽和後偏冷（黃昏時陰影面才會偏藍紫，而不是整朵橘色）
    {
      const sky = cf.skyColor.copy(hemiLight.color);
      const lum = sky.r * 0.2126 + sky.g * 0.7152 + sky.b * 0.0722;
      const dusk = timeOfDay === 'dusk';
      sky.lerp(dusk ? _tmpColor.setRGB(lum * 0.62, lum * 0.74, lum * 1.12) : _tmpColor.setRGB(lum * 0.8, lum * 0.95, lum * 1.25), dusk ? 0.94 : 0.6).multiplyScalar(cloudSky * CLOUD_SKY_GAIN);
    }
    cf.groundColor.copy(hemiLight.groundColor).multiplyScalar(cloudSky);
    // 雲的反照色套用時段調色盤：黃昏只取部分暖色（日光本身已偏橘，全套會整朵發橘），夜間取偏暗的藍灰
    cf.albedo.setRGB(1, 1, 1).lerp(palette.cloudColor, CLOUD_ALBEDO_MIX[timeOfDay]);
    // V9 夜間：雲底由地面城市燈光的暖色反照（光害）微微提亮；強度為遊戲設定，非實測值
    {
      const night = nightUniforms.uNight.value;
      if (night > 0) cf.groundColor.lerp(_tmpColor.setRGB(0.15, 0.095, 0.06), 0.85 * night);
    }
    clouds.update(cf);
    // 穿過積雲：以白霧表現（約 0.35 秒過渡），離開後恢復
    const target = clouds.immersion;
    const prev = cumulusIn;
    cumulusIn += (target - cumulusIn) * (1 - Math.exp(-dt / 0.35));
    if (cumulusIn < 0.004 && target === 0) cumulusIn = 0;
    if (cumulusIn !== prev) applyLook();
  };

  // 初始狀態：白天晴空，立即產生一次環境貼圖（第一幀即有正確反射）
  applySky();
  applyLook();
  rebuildEnv();

  return {
    sunLight,
    hemiLight,
    setTimeOfDay,
    setWeatherLook,
    setShadowQuality,
    update,
    setCloudSettings: (cs: CloudSettings) => clouds.apply(cs),
    setCloudWind: (x: number, z: number) => clouds.setWind(x, z),
    getCloudStats: () => clouds.getStats(),
    rebuildEnvironmentMap: rebuildEnv,
    dispose: () => {
      envTex?.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
