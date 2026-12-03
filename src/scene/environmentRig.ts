import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type TimeOfDay = 'day' | 'dusk';

/** 視距設定（北台灣 48 × 78 km 世界）：FlightEngine 的相機遠平面與對數深度緩衝讀取此值 */
export const VIEW_CONFIG = {
  far: 90000,
  logarithmicDepth: true,
} as const;

export interface EnvironmentRig {
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  setTimeOfDay: (mode: TimeOfDay) => void;
  setShadowQuality: (quality: 'high' | 'medium' | 'low', isSoftwareGl: boolean) => void;
  update: (dt: number, focusPos: THREE.Vector3) => void;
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
};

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
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmremGenerator.dispose();
  disposables.push(envTex);

  // 2. Procedural Atmospheric Sky Dome Shader
  const skyUniforms = {
    uZenith: { value: DAY_PALETTE.zenith.clone() },
    uMidSky: { value: DAY_PALETTE.midSky.clone() },
    uHorizon: { value: DAY_PALETTE.horizon.clone() },
    uSunDir: { value: DAY_PALETTE.sunDir.clone() },
    uSunDisc: { value: DAY_PALETTE.sunDisc.clone() },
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
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenith, smoothstep(0.24, 0.85, h));

        // Soft solar halo + crisp sun disc
        float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
        col += uSunDisc * pow(sunAmt, 14.0) * 0.28;
        col += uSunDisc * smoothstep(0.9975, 0.9993, sunAmt) * 0.95;

        // Below horizon smoothly matches haze
        if (dir.y < 0.0) {
          col = mix(uHorizon, uHorizon * 0.72, clamp(-dir.y * 4.0, 0.0, 1.0));
        }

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
  const syncClouds = () => {
    let idx = 0;
    for (let c = 0; c < clusters.length; c++) {
      const cl = clusters[c];
      for (let p = 0; p < cl.puffs.length; p++) {
        const pf = cl.puffs[p];
        dummy.position.set(cl.x + pf.ox, cl.y + pf.oy, cl.z + pf.oz);
        dummy.scale.set(pf.sx, pf.sy, pf.sz);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        cloudInst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    cloudInst.instanceMatrix.needsUpdate = true;
  };
  syncClouds();

  let currentSunDir = DAY_PALETTE.sunDir.clone();

  const setTimeOfDay = (mode: TimeOfDay) => {
    const p = mode === 'day' ? DAY_PALETTE : DUSK_PALETTE;
    skyUniforms.uZenith.value.copy(p.zenith);
    skyUniforms.uMidSky.value.copy(p.midSky);
    skyUniforms.uHorizon.value.copy(p.horizon);
    skyUniforms.uSunDir.value.copy(p.sunDir);
    skyUniforms.uSunDisc.value.copy(p.sunDisc);

    fog.color.copy(p.fog);
    fog.density = p.fogDensity;
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(p.fog);
    }

    sunLight.color.copy(p.sunColor);
    sunLight.intensity = p.sunIntensity;
    hemiLight.color.copy(p.hemiSky);
    hemiLight.groundColor.copy(p.hemiGround);
    hemiLight.intensity = p.hemiIntensity;
    cloudMat.color.copy(p.cloudColor);
    currentSunDir = p.sunDir.clone();
  };

  const setShadowQuality = (quality: 'high' | 'medium' | 'low', swGl: boolean) => {
    if (swGl) {
      sunLight.castShadow = false;
      renderer.setPixelRatio(1);
      return;
    }
    if (quality === 'high') {
      sunLight.castShadow = true;
      renderer.shadowMap.enabled = true;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    } else if (quality === 'medium') {
      sunLight.castShadow = true;
      renderer.shadowMap.enabled = true;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    } else {
      sunLight.castShadow = false;
      renderer.shadowMap.enabled = false;
      renderer.setPixelRatio(1);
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
    setShadowQuality,
    update,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
