import { QUALITY_PROFILES, resolvePixelRatio, type QualityPreset } from './engine/qualityProfiles';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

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
}

export const CLEAR_WEATHER_LOOK: Readonly<WeatherLook> = Object.freeze({
  overcast: 0,
  visibilityM: 60000,
  inCloud: 0,
  flash: 0,
  cumulusCover: 0.15,
  highCover: 0.3,
  cloudGrey: 0,
});

/** 視距設定（北台灣 48 × 78 km 世界）：FlightEngine 的相機遠平面與對數深度緩衝讀取此值 */
export const VIEW_CONFIG = {
  far: 90000,
  logarithmicDepth: true,
} as const;

export interface EnvironmentRig {
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  setTimeOfDay: (mode: TimeOfDay) => void;
  /** 套用天候外觀（每幀呼叫亦可，成本為數個顏色運算） */
  setWeatherLook: (look: WeatherLook) => void;
  setShadowQuality: (quality: QualityPreset, isSoftwareGl: boolean) => void;
  update: (dt: number, focusPos: THREE.Vector3) => void;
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
  sunIntensity: 2.15,
  sunDir: new THREE.Vector3(0.62, 0.52, -0.58).normalize(),
  hemiSky: new THREE.Color(0x7cb8f0),
  hemiGround: new THREE.Color(0x2d3e2e),
  hemiIntensity: 0.62,
  cloudColor: new THREE.Color(0xf8fafc),
  // 北台灣大世界：霧在約 25 km 達 50%（原 5.7 km）
  fogDensity: 0.000033,
  /** 環境反射（RoomEnvironment）強度：代表天空散射光，夜間須大幅調低，否則地面與機身仍像白天 */
  envIntensity: 1,
};

const DUSK_PALETTE = {
  zenith: new THREE.Color(0x131d47),
  midSky: new THREE.Color(0x6d28d9).lerp(new THREE.Color(0xc2410c), 0.62),
  horizon: new THREE.Color(0xf97316),
  fog: new THREE.Color(0xc86438),
  sunColor: new THREE.Color(0xff9248),
  sunDisc: new THREE.Color(0xffedd5),
  sunIntensity: 1.95,
  sunDir: new THREE.Vector3(-0.66, 0.16, -0.73).normalize(),
  hemiSky: new THREE.Color(0xf59e62),
  hemiGround: new THREE.Color(0x1e1830),
  hemiIntensity: 0.56,
  cloudColor: new THREE.Color(0xfecba1),
  fogDensity: 0.000048,
  envIntensity: 0.7,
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
  cloudColor: new THREE.Color(0x4a5368),
  fogDensity: 0.00005,
  envIntensity: 0.08,
};

type Palette = typeof DAY_PALETTE;
const PALETTES: Record<TimeOfDay, Palette> = { day: DAY_PALETTE, dusk: DUSK_PALETTE, night: NIGHT_PALETTE };
/** Koschmieder 定律（2% 對比門檻）換算 FogExp2 霧密度：ρ = √3.912 / V */
const KOSCHMIEDER = Math.sqrt(3.912);
/**
 * Sets up the procedural Sky Dome, RoomEnvironment PBR reflections, directional Sun with
 * tracking shadow frustum, cool HemisphereLight fill, FogExp2, and multi-layer drifting clouds.
 */
export function createEnvironmentRig(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean
): EnvironmentRig {
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Studio PBR Environment Reflections via RoomEnvironment (zero external HDR 404s)
  const makeEnvTex = () => {
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const tex = pmremGenerator.fromScene(room, 0.04).texture;
    pmremGenerator.dispose();
    room.dispose();
    return tex;
  };
  let envTex = makeEnvTex();
  scene.environment = envTex;

  // 2. Procedural Atmospheric Sky Dome Shader
  const skyUniforms = {
    uZenith: { value: DAY_PALETTE.zenith.clone() },
    uMidSky: { value: DAY_PALETTE.midSky.clone() },
    uHorizon: { value: DAY_PALETTE.horizon.clone() },
    uSunDir: { value: DAY_PALETTE.sunDir.clone() },
    uSunDisc: { value: DAY_PALETTE.sunDisc.clone() },
    uFogColor: { value: DAY_PALETTE.fog.clone() },
    /** 天空被雲層遮蔽程度 */
    uOvercast: { value: 0 },
    /** 低能見度時天空與霧色融合程度 */
    uHaze: { value: 0 },
    /** 星空亮度（夜間） */
    uStars: { value: 0 },
    /** 閃電閃光 */
    uFlash: { value: 0 },
  };

  const skyGeo = new THREE.SphereGeometry(VIEW_CONFIG.far * 0.9, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      uniform vec3 uSunDisc;
      uniform vec3 uFogColor;
      uniform float uOvercast;
      uniform float uHaze;
      uniform float uStars;
      uniform float uFlash;
      varying vec3 vWorldDir;

      float hash13(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.zyx + 31.32);
        return fract((p.x + p.y) * p.z);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenith, smoothstep(0.24, 0.85, h));

        // Soft solar halo + crisp sun disc
        float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
        col += uSunDisc * pow(sunAmt, 14.0) * 0.28;
        col += uSunDisc * smoothstep(0.9975, 0.9993, sunAmt) * 0.95;

        // 星空（以方向格點雜湊產生，夜間且無雲時可見）
        if (uStars > 0.001 && h > 0.02) {
          vec3 cell = floor(dir * 420.0);
          float star = step(0.9965, hash13(cell));
          float twinkle = 0.6 + 0.4 * hash13(cell + 7.0);
          col += vec3(0.85, 0.9, 1.0) * star * twinkle * uStars * smoothstep(0.02, 0.25, h);
        }

        // Below horizon smoothly matches haze
        if (dir.y < 0.0) {
          col = mix(uHorizon, uHorizon * 0.72, clamp(-dir.y * 4.0, 0.0, 1.0));
        }

        // 霧色須經與場景物件相同的色調映射與色彩空間轉換，天空才會與霧化的地景無縫相接
        vec3 fogOut = uFogColor;
        #ifdef TONE_MAPPING
          fogOut = toneMapping(fogOut);
        #endif
        fogOut = linearToOutputTexel(vec4(fogOut, 1.0)).rgb;
        // 陰天：整片天空轉為霧色（雲底灰），低能見度時地平線附近融入霧色
        col = mix(col, fogOut, uOvercast);
        col = mix(col, fogOut, uHaze * (1.0 - smoothstep(0.0, 0.6, h) * (1.0 - uOvercast)));
        col += vec3(0.75, 0.8, 1.0) * uFlash;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);
  disposables.push(skyGeo, skyMat);

  // 3. Horizon-Matched Exponential Fog
  const fog = new THREE.FogExp2(DAY_PALETTE.fog.getHex(), DAY_PALETTE.fogDensity);
  scene.fog = fog;
  scene.background = DAY_PALETTE.fog.clone();

  // 4. Warm Directional Key Light + Cool Sky/Ground Hemisphere Fill
  const sunLight = new THREE.DirectionalLight(DAY_PALETTE.sunColor, DAY_PALETTE.sunIntensity);
  sunLight.castShadow = !isSoftwareGl;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 850;
  const shadowBound = 195;
  sunLight.shadow.camera.left = -shadowBound;
  sunLight.shadow.camera.right = shadowBound;
  sunLight.shadow.camera.top = shadowBound;
  sunLight.shadow.camera.bottom = -shadowBound;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.04;

  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(
    DAY_PALETTE.hemiSky,
    DAY_PALETTE.hemiGround,
    DAY_PALETTE.hemiIntensity
  );
  scene.add(hemiLight);

  // 5. Multi-Layer Dynamic Drifting Low-Poly Cloud Clusters (InstancedMesh)
  const cloudPuffGeo = new THREE.IcosahedronGeometry(1, 1);
  const cloudMat = new THREE.MeshStandardMaterial({
    color: DAY_PALETTE.cloudColor,
    roughness: 0.94,
    metalness: 0.0,
    transparent: true,
    opacity: 0.9,
  });
  disposables.push(cloudPuffGeo, cloudMat);

  interface CloudCluster {
    x: number;
    y: number;
    z: number;
    speed: number;
    puffs: Array<{ ox: number; oy: number; oz: number; sx: number; sy: number; sz: number }>;
  }

  const clusters: CloudCluster[] = [];
  let cSeed = 8831;
  const rand = () => {
    cSeed = (cSeed * 48271) % 2147483647;
    return (cSeed - 1) / 2147483646;
  };

  // 兩層雲：積雲雲底約 1,500 m、高層雲約 4,000 m，分布在整個北台灣世界上空
  const totalClusters = 260;
  let totalPuffs = 0;
  for (let i = 0; i < totalClusters; i++) {
    const isHighLayer = i >= 170;
    const puffCount = isHighLayer ? 3 : 4 + Math.floor(rand() * 3);
    const puffs: CloudCluster['puffs'] = [];
    for (let p = 0; p < puffCount; p++) {
      const spread = isHighLayer ? 900 : 420;
      const baseScale = isHighLayer ? 520 + rand() * 380 : 200 + rand() * 180;
      puffs.push({
        ox: (rand() - 0.5) * spread * 1.8,
        oy: (rand() - 0.5) * (isHighLayer ? 60 : 140),
        oz: (rand() - 0.5) * spread * 1.3,
        sx: baseScale * (1.2 + rand() * 0.6),
        sy: baseScale * (0.42 + rand() * 0.22),
        sz: baseScale * (0.95 + rand() * 0.45),
      });
    }
    totalPuffs += puffCount;
    clusters.push({
      x: -11800 + rand() * 48000,
      y: isHighLayer ? 3900 + rand() * 400 : 1450 + rand() * 250,
      z: -12000 + rand() * 78400,
      speed: isHighLayer ? 9 + rand() * 5 : 5 + rand() * 4,
      puffs,
    });
  }

  const cloudInst = new THREE.InstancedMesh(cloudPuffGeo, cloudMat, totalPuffs);
  cloudInst.frustumCulled = false;
  scene.add(cloudInst);

  const dummy = new THREE.Object3D();
  // 雲量：依叢集順序（位置為隨機分布）只顯示前段比例，其餘縮為 0；邊界叢集逐步放大避免突然出現
  const LOW_CLUSTERS = 170;
  const HIGH_CLUSTERS = totalClusters - LOW_CLUSTERS;
  let lowCover = CLEAR_WEATHER_LOOK.cumulusCover;
  let highCover = CLEAR_WEATHER_LOOK.highCover;
  const clusterScale = (c: number) => {
    const isHigh = c >= LOW_CLUSTERS;
    const visible = isHigh ? highCover * HIGH_CLUSTERS : lowCover * LOW_CLUSTERS;
    const k = isHigh ? c - LOW_CLUSTERS : c;
    return Math.min(1, Math.max(0, visible - k));
  };
  const syncClouds = () => {
    let idx = 0;
    for (let c = 0; c < clusters.length; c++) {
      const cl = clusters[c];
      const cs = clusterScale(c);
      for (let p = 0; p < cl.puffs.length; p++) {
        const pf = cl.puffs[p];
        dummy.position.set(cl.x + pf.ox, cl.y + pf.oy, cl.z + pf.oz);
        dummy.scale.set(pf.sx * cs, pf.sy * cs, pf.sz * cs);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        cloudInst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    cloudInst.instanceMatrix.needsUpdate = true;
  };
  syncClouds();

  let currentSunDir = DAY_PALETTE.sunDir.clone();
  let palette: Palette = DAY_PALETTE;
  let timeOfDay: TimeOfDay = 'day';
  const look: WeatherLook = { ...CLEAR_WEATHER_LOOK };
  const _grey = new THREE.Color();
  const _cloudFog = new THREE.Color();

  /** 依目前時段調色盤與天候外觀，計算天空、霧、光照與積雲的實際參數 */
  const applyLook = () => {
    const p = palette;
    const oc = THREE.MathUtils.clamp(look.overcast, 0, 1);
    skyUniforms.uZenith.value.copy(p.zenith);
    skyUniforms.uMidSky.value.copy(p.midSky);
    skyUniforms.uHorizon.value.copy(p.horizon);
    skyUniforms.uSunDir.value.copy(p.sunDir);
    skyUniforms.uSunDisc.value.copy(p.sunDisc).multiplyScalar(1 - oc);

    // 霧色：陰天時轉為同亮度的灰色（略暗），雲中轉為雲色
    const lum = p.fog.r * 0.2126 + p.fog.g * 0.7152 + p.fog.b * 0.0722;
    _grey.setRGB(lum, lum * 1.01, lum * 1.04).multiplyScalar(0.82);
    fog.color.copy(p.fog).lerp(_grey, oc);
    _cloudFog.copy(p.cloudColor).multiplyScalar(timeOfDay === 'day' ? 0.86 : 0.7);
    fog.color.lerp(_cloudFog, THREE.MathUtils.clamp(look.inCloud, 0, 1));
    fog.density = Math.max(p.fogDensity, KOSCHMIEDER / Math.max(1, look.visibilityM));
    if (scene.background instanceof THREE.Color) scene.background.copy(fog.color);
    skyUniforms.uFogColor.value.copy(fog.color);
    skyUniforms.uOvercast.value = Math.max(oc * 0.92, look.inCloud);
    // 能見度 20 km 以下開始讓天空融入霧色，1 km 以下幾乎全為霧色
    skyUniforms.uHaze.value = 1 - THREE.MathUtils.smoothstep(look.visibilityM, 1000, 20000);
    skyUniforms.uStars.value = timeOfDay === 'night' ? 1 - oc : 0;
    skyUniforms.uFlash.value = look.flash * 0.55;

    sunLight.color.copy(p.sunColor);
    sunLight.intensity = p.sunIntensity * (1 - 0.9 * oc) * (1 - 0.6 * look.inCloud);
    hemiLight.color.copy(p.hemiSky).lerp(_grey.copy(fog.color).multiplyScalar(1.25), oc);
    hemiLight.groundColor.copy(p.hemiGround);
    hemiLight.intensity = p.hemiIntensity * (1 - 0.3 * oc) + look.flash * 2.2;
    // 陰天：天空散射光較弱且無方向性（數值為視覺調校值）
    scene.environmentIntensity = p.envIntensity * (1 - 0.5 * oc) + look.flash * 0.8;

    cloudMat.color.copy(p.cloudColor).multiplyScalar(1 - 0.55 * THREE.MathUtils.clamp(look.cloudGrey, 0, 1));
    cloudMat.emissive.setScalar(look.flash * 0.6);
    lowCover = THREE.MathUtils.clamp(look.cumulusCover, 0, 1);
    highCover = THREE.MathUtils.clamp(look.highCover, 0, 1);
    currentSunDir = p.sunDir;
  };

  const setTimeOfDay = (mode: TimeOfDay) => {
    timeOfDay = mode;
    palette = PALETTES[mode];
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
      renderer.shadowMap.needsUpdate = true;
    }
  };

  const update = (dt: number, focusPos: THREE.Vector3) => {
    // Keep sky dome centered on aircraft/camera so horizon stays infinitely crisp
    skyMesh.position.copy(focusPos);

    // Track directional shadow frustum smoothly around the aircraft
    sunLight.target.position.copy(focusPos);
    sunLight.position.copy(focusPos).addScaledVector(currentSunDir, 260);

    // Drift cloud clusters gently eastward with seamless wrap-around
    for (let i = 0; i < clusters.length; i++) {
      clusters[i].x += clusters[i].speed * dt;
      if (clusters[i].x > 36200) {
        clusters[i].x = -11800;
      }
    }
    syncClouds();
  };

  return {
    sunLight,
    hemiLight,
    setTimeOfDay,
    setWeatherLook,
    setShadowQuality,
    update,
    rebuildEnvironmentMap: () => {
      const old = envTex;
      envTex = makeEnvTex();
      scene.environment = envTex;
      old.dispose();
    },
    dispose: () => {
      envTex.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
