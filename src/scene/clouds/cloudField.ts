import * as THREE from 'three';
import { CELL_M, cellCloud, cloudPuffs, type CloudWeather, type Puff } from './cloudLayout';

/**
 * V2 積雲與卷雲（雲片 impostor 版）。
 *
 * 積雲：跟隨相機、依天候雲量在世界格子上產生（cloudLayout.ts），每朵雲由 6～26 個面向相機的雲團公告板組成，
 * 全部雲團一次繪製（InstancedMesh）。著色器以公告板上的球面法線計算日照：
 * - 迎光面亮、背光面以天空光為主；雲團越靠雲底越暗（雲體自我遮蔽的近似）；
 * - 逆光時邊緣的「銀邊」（前向散射）；
 * - 雲底以下的部分切掉，形成積雲平坦的雲底；
 * - 雲緣以雜訊侵蝕，相機靠近時雲團淡出（穿雲時不會撞上一張平面）。
 * 半透明雲團每 0.2 秒依距離由遠到近重新排序。
 *
 * 卷雲：海拔約 8,500 m 一張跟隨相機的大平面，沿風向拉長的雜訊條紋，依高層雲量顯示。
 */

export interface CloudSettings {
  enabled: boolean;
  /** 積雲產生半徑（m） */
  radiusM: number;
  /** 雲團數上限 */
  maxPuffs: number;
}

export interface CloudFrame {
  camera: THREE.Vector3;
  dt: number;
  /** 天候 */
  cumulusCover: number;
  highCover: number;
  baseM: number;
  towering: number;
  /** 0..1：雨天雲變灰 */
  grey: number;
  /** 閃電 0..1 */
  flash: number;
  /** 光照 */
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  skyColor: THREE.Color;
  groundColor: THREE.Color;
  /** 雲的反照率色（隨時段，例如黃昏偏暖） */
  albedo: THREE.Color;
}

export interface CloudStats {
  clouds: number;
  puffs: number;
}

/** 卷雲平面邊長與高度（m） */
const CIRRUS_SIZE = 160000;
const CIRRUS_ALT_M = 8500;
/** 重新產生雲團清單的相機移動距離（m）與排序間隔（s） */
const REBUILD_MOVE_M = 600;
const SORT_INTERVAL_S = 0.2;

/** 可平鋪的值雜訊分形（R 通道） */
function createNoiseTexture(size = 128, seed = 2207): THREE.DataTexture {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Float32Array(size * size);
  let amp = 0.5;
  let total = 0;
  for (let cells = 4; cells <= 64; cells *= 2) {
    const g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells;
        const fy = (y / size) * cells;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const sx = tx * tx * (3 - 2 * tx);
        const sy = ty * ty * (3 - 2 * ty);
        const at = (ix: number, iy: number) => g[((iy % cells) * cells + (ix % cells)) | 0];
        const v = (at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx) * (1 - sy) + (at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx) * sy;
        out[y * size + x] += v * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.round((out[i] / total) * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const PUFF_VERTEX = /* glsl */ `
  attribute vec4 aPuff;   // xyz 世界位置、w 半徑
  attribute vec4 aCloud;  // x 雲底、y 雲厚、z 變化、w 成長
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec4 vCloud;
  varying float vRadius;
  varying float vCamDist;
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vUv = position.xy * 2.0;           // -1..1
    vCloud = aCloud;
    vRadius = aPuff.w;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 world = aPuff.xyz + (right * vUv.x + up * vUv.y) * aPuff.w;
    vWorld = world;
    vCamDist = distance(aPuff.xyz, cameraPosition);
    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }
`;

const PUFF_FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uAlbedo;
  uniform float uFlash;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec4 vCloud;
  varying float vRadius;
  varying float vCamDist;
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    float r2 = dot(vUv, vUv);
    if (r2 > 1.0) discard;
    // 雲緣：球形密度減去雜訊侵蝕
    vec2 nUv = vUv * 0.42 + vec2(vCloud.z * 7.31, vCloud.z * 3.17);
    float n = texture2D(uNoise, nUv).r * 0.65 + texture2D(uNoise, nUv * 2.7 + 0.37).r * 0.35;
    // 細部雜訊：雲緣的小團塊（花椰菜狀）
    float nd = texture2D(uNoise, vUv * 0.7 + vec2(vCloud.z * 5.7, vCloud.z * 1.9)).r;
    float dens = (1.0 - r2) * 1.25 + (n - 0.5) * 0.9 + (nd - 0.5) * 0.45;
    float alpha = smoothstep(0.08, 0.30, dens);
    // 雲底切平（50 m 過渡）
    alpha *= smoothstep(vCloud.x - 25.0, vCloud.x + 25.0, vWorld.y);
    // 相機靠近時淡出（穿雲）
    alpha *= smoothstep(vRadius * 0.35, vRadius * 1.1, vCamDist);
    alpha *= vCloud.w;
    if (alpha < 0.01) discard;

    // 公告板上的球面法線（視空間 → 世界）
    // 法線加上雜訊擾動，表面有起伏的團塊明暗
    vec2 bUv = vUv * 0.5 + vec2(vCloud.z * 4.3, vCloud.z * 2.9);
    float b0 = texture2D(uNoise, bUv).r;
    vec2 bump = vec2(texture2D(uNoise, bUv + vec2(0.03, 0.0)).r - b0, texture2D(uNoise, bUv + vec2(0.0, 0.03)).r - b0) * 7.0;
    vec3 nView = normalize(vec3(vUv * 0.9 + bump * 0.3, sqrt(max(0.0, 1.0 - r2 * 0.81))));
    float ao = mix(0.8, 1.0, smoothstep(0.3, 0.7, b0));
    vec3 nWorld = normalize((vec4(nView, 0.0) * viewMatrix).xyz);
    // 雲內高度：0 雲底、1 雲頂
    float h = clamp((vWorld.y - vCloud.x) / max(vCloud.y, 1.0), 0.0, 1.0);
    float wrap = clamp((dot(nWorld, uSunDir) + 0.35) / 1.35, 0.0, 1.0);
    // 越低越受上方雲體遮蔽；太陽低時遮蔽更明顯
    float selfShadow = mix(0.38, 1.0, smoothstep(0.0, 0.75, h)) * mix(0.7, 1.0, clamp(uSunDir.y * 2.0, 0.0, 1.0));
    vec3 viewDir = normalize(vWorld - cameraPosition);
    float forward = pow(max(dot(viewDir, uSunDir), 0.0), 6.0);
    float rim = forward * smoothstep(0.35, 0.95, r2) * (1.0 - alpha * 0.5);
    float skyK = mix(0.55, 1.0, h) * (0.75 + 0.25 * nWorld.y);
    vec3 col = uAlbedo * (uSunColor * wrap * selfShadow * mix(0.85, 1.0, ao) + uSkyColor * skyK * ao + uGroundColor * (1.0 - h) * 0.35)
      + uSunColor * rim * 1.6 + vec3(uFlash);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

const CIRRUS_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }
`;

const CIRRUS_FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uCover;
  uniform vec2 uOffset;
  uniform vec2 uWindDir;
  uniform vec3 uLit;
  uniform vec3 uCenter;
  uniform float uHalf;
  varying vec3 vWorld;
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = vWorld.xz + uOffset;
    // 沿風向拉長（卷雲纖維狀）
    vec2 a = vec2(dot(p, uWindDir), dot(p, vec2(-uWindDir.y, uWindDir.x)));
    vec2 q = vec2(a.x / 26000.0, a.y / 5200.0);
    float n = texture2D(uNoise, q).r * 0.6 + texture2D(uNoise, q * vec2(2.3, 4.1) + 0.21).r * 0.4;
    float fib = texture2D(uNoise, vec2(a.x / 9000.0, a.y / 420.0)).r;
    float d = n * 0.7 + fib * 0.3 - (1.0 - texture2D(uNoise, q * 0.37 + 0.5).r) * 0.25;
    float alpha = smoothstep(1.0 - uCover * 0.7, 1.0 - uCover * 0.7 + 0.3, d) * 0.38;
    // 平面邊緣淡出
    float edge = length(vWorld.xz - uCenter.xz) / uHalf;
    alpha *= 1.0 - smoothstep(0.55, 0.95, edge);
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(uLit, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export const CLOUDS_SOFTWARE_GL: Readonly<CloudSettings> = Object.freeze({ enabled: true, radiusM: 12000, maxPuffs: 1500 });

export class CloudField {
  private settings: CloudSettings = { enabled: true, radiusM: 30000, maxPuffs: 7000 };
  private readonly noise = createNoiseTexture();
  private geo = new THREE.InstancedBufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh;
  private aPuff: THREE.InstancedBufferAttribute;
  private aCloud: THREE.InstancedBufferAttribute;
  private capacity = 0;

  private readonly cirrusGeo = new THREE.PlaneGeometry(1, 1);
  private readonly cirrusMat: THREE.ShaderMaterial;
  private readonly cirrus: THREE.Mesh;

  /** 雲隨風漂移的累積位移（m） */
  private driftX = 0;
  private driftZ = 0;
  private windX = 4;
  private windZ = 0;
  private readonly lastBuild = new THREE.Vector3(Infinity, 0, Infinity);
  private lastWeatherKey = '';
  private sortTimer = 0;
  /** 目前的雲團（漂移座標系）與每個雲團所屬雲的參數 */
  private puffs: Puff[] = [];
  private puffCloud: Float32Array = new Float32Array(0);
  private order: Uint32Array = new Uint32Array(0);
  private dist: Float32Array = new Float32Array(0);
  private cloudCount = 0;

  constructor(scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.aPuff = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
    this.aCloud = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
    this.geo.setAttribute('aPuff', this.aPuff);
    this.geo.setAttribute('aCloud', this.aCloud);
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PUFF_VERTEX,
      fragmentShader: PUFF_FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uNoise: { value: null },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uSunColor: { value: new THREE.Color() },
          uSkyColor: { value: new THREE.Color() },
          uGroundColor: { value: new THREE.Color() },
          uAlbedo: { value: new THREE.Color(1, 1, 1) },
          uFlash: { value: 0 },
        },
      ]),
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.mat.uniforms.uNoise.value = this.noise;
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.name = 'WX_Cumulus';
    scene.add(this.mesh);

    this.cirrusGeo.rotateX(-Math.PI / 2);
    this.cirrusMat = new THREE.ShaderMaterial({
      vertexShader: CIRRUS_VERTEX,
      fragmentShader: CIRRUS_FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uNoise: { value: null },
          uCover: { value: 0 },
          uOffset: { value: new THREE.Vector2() },
          uWindDir: { value: new THREE.Vector2(1, 0) },
          uLit: { value: new THREE.Color(1, 1, 1) },
          uCenter: { value: new THREE.Vector3() },
          uHalf: { value: CIRRUS_SIZE / 2 },
        },
      ]),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.cirrusMat.uniforms.uNoise.value = this.noise;
    this.cirrus = new THREE.Mesh(this.cirrusGeo, this.cirrusMat);
    this.cirrus.scale.set(CIRRUS_SIZE, 1, CIRRUS_SIZE);
    this.cirrus.frustumCulled = false;
    this.cirrus.renderOrder = 1;
    this.cirrus.name = 'WX_Cirrus';
    scene.add(this.cirrus);
  }

  apply(settings: CloudSettings): void {
    const changed = settings.radiusM !== this.settings.radiusM || settings.maxPuffs !== this.settings.maxPuffs;
    this.settings = { ...settings };
    if (changed) this.lastBuild.set(Infinity, 0, Infinity);
  }

  /** 雲層高度的風（m/s，世界座標，指向風吹去的方向） */
  setWind(x: number, z: number): void {
    this.windX = x;
    this.windZ = z;
  }

  getStats(): CloudStats {
    return { clouds: this.mesh.visible ? this.cloudCount : 0, puffs: this.mesh.visible ? this.geo.instanceCount : 0 };
  }

  update(f: CloudFrame): void {
    this.driftX += this.windX * f.dt;
    this.driftZ += this.windZ * f.dt;
    const enabled = this.settings.enabled;
    this.mesh.visible = enabled && f.cumulusCover > 0.01;
    this.updateCirrus(f, enabled);
    this.setLighting(f);
    if (!this.mesh.visible) return;

    // 漂移座標系中的相機
    const cx = f.camera.x - this.driftX;
    const cz = f.camera.z - this.driftZ;
    const w: CloudWeather = { cover: f.cumulusCover, baseM: f.baseM, towering: f.towering };
    // 雲量量化到 1%，避免動態天候每幀重建
    const key = `${Math.round(w.cover * 100)}|${Math.round(w.baseM / 20)}|${Math.round(w.towering * 20)}`;
    if (key !== this.lastWeatherKey || Math.hypot(cx - this.lastBuild.x, cz - this.lastBuild.z) > REBUILD_MOVE_M) {
      this.lastWeatherKey = key;
      this.lastBuild.set(cx, 0, cz);
      this.rebuild(cx, cz, w);
      this.sortTimer = 0;
    }
    this.sortTimer -= f.dt;
    if (this.sortTimer <= 0) {
      this.sortTimer = SORT_INTERVAL_S;
      this.sortAndUpload(f.camera);
    }
  }

  private rebuild(cx: number, cz: number, w: CloudWeather): void {
    const R = this.settings.radiusM;
    const r0 = Math.floor((cx - R) / CELL_M);
    const r1 = Math.floor((cx + R) / CELL_M);
    const q0 = Math.floor((cz - R) / CELL_M);
    const q1 = Math.floor((cz + R) / CELL_M);
    const clouds: Array<{ d: number; c: NonNullable<ReturnType<typeof cellCloud>> }> = [];
    for (let ix = r0; ix <= r1; ix++) {
      for (let iz = q0; iz <= q1; iz++) {
        const c = cellCloud(ix, iz, w);
        if (!c) continue;
        const d = Math.hypot(c.x - cx, c.z - cz);
        if (d > R) continue;
        clouds.push({ d, c });
      }
    }
    // 由近到遠，超過雲團上限的遠處雲省略
    clouds.sort((a, b) => a.d - b.d);
    const puffs: Puff[] = [];
    const meta: number[] = [];
    let n = 0;
    for (const { d, c } of clouds) {
      const before = puffs.length;
      cloudPuffs(c, puffs);
      if (puffs.length > this.settings.maxPuffs) {
        puffs.length = before;
        break;
      }
      // 遠處淡出（最外 20% 範圍）
      const fade = 1 - Math.min(1, Math.max(0, (d - R * 0.8) / (R * 0.2)));
      for (let i = before; i < puffs.length; i++) meta.push(c.baseM, c.heightM, puffs[i].seed, Math.min(1, c.grow * 1.5) * fade);
      n++;
    }
    this.cloudCount = n;
    this.puffs = puffs;
    this.puffCloud = new Float32Array(meta);
    this.order = new Uint32Array(puffs.length);
    this.dist = new Float32Array(puffs.length);
    if (puffs.length > this.capacity) {
      // 實例數上限：three 在幾何第一次繪製時記下實例屬性長度（_maxInstanceCount），之後不再更新，
      // 因此加大容量時要換一個新的幾何，不能只換屬性
      this.capacity = Math.max(puffs.length, Math.ceil(this.capacity * 1.5), 256);
      const old = this.geo;
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = old.index;
      geo.setAttribute('position', old.getAttribute('position'));
      this.aPuff = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
      this.aCloud = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
      this.aPuff.setUsage(THREE.DynamicDrawUsage);
      this.aCloud.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aPuff', this.aPuff);
      geo.setAttribute('aCloud', this.aCloud);
      geo.instanceCount = 0;
      this.geo = geo;
      this.mesh.geometry = geo;
      old.dispose();
    }
  }

  /** 由遠到近排序後寫入實例屬性（半透明正確疊合） */
  private sortAndUpload(cam: THREE.Vector3): void {
    const n = this.puffs.length;
    const dx = this.driftX;
    const dz = this.driftZ;
    for (let i = 0; i < n; i++) {
      const p = this.puffs[i];
      this.order[i] = i;
      this.dist[i] = (p.x + dx - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z + dz - cam.z) ** 2;
    }
    const dist = this.dist;
    this.order.sort((a, b) => dist[b] - dist[a]);
    const ap = this.aPuff.array as Float32Array;
    const ac = this.aCloud.array as Float32Array;
    for (let k = 0; k < n; k++) {
      const i = this.order[k];
      const p = this.puffs[i];
      ap[k * 4] = p.x + dx;
      ap[k * 4 + 1] = p.y;
      ap[k * 4 + 2] = p.z + dz;
      ap[k * 4 + 3] = p.r;
      ac[k * 4] = this.puffCloud[i * 4];
      ac[k * 4 + 1] = this.puffCloud[i * 4 + 1];
      ac[k * 4 + 2] = this.puffCloud[i * 4 + 2];
      ac[k * 4 + 3] = this.puffCloud[i * 4 + 3];
    }
    this.aPuff.needsUpdate = true;
    this.aCloud.needsUpdate = true;
    this.geo.instanceCount = n;
  }

  private setLighting(f: CloudFrame): void {
    const u = this.mat.uniforms;
    (u.uSunDir.value as THREE.Vector3).copy(f.sunDir).normalize();
    (u.uSunColor.value as THREE.Color).copy(f.sunColor);
    (u.uSkyColor.value as THREE.Color).copy(f.skyColor);
    (u.uGroundColor.value as THREE.Color).copy(f.groundColor);
    // 雨雲較灰暗（反照率降低）
    (u.uAlbedo.value as THREE.Color).copy(f.albedo).multiplyScalar(1 - 0.5 * f.grey);
    u.uFlash.value = f.flash * 0.6;
  }

  private updateCirrus(f: CloudFrame, enabled: boolean): void {
    this.cirrus.visible = enabled && f.highCover > 0.02;
    if (!this.cirrus.visible) return;
    this.cirrus.position.set(f.camera.x, CIRRUS_ALT_M, f.camera.z);
    const u = this.cirrusMat.uniforms;
    u.uCover.value = Math.min(1, f.highCover);
    // 高空風較強：卷雲漂移為積雲的 2 倍
    (u.uOffset.value as THREE.Vector2).set(-this.driftX * 2, -this.driftZ * 2);
    const wl = Math.hypot(this.windX, this.windZ);
    if (wl > 0.1) (u.uWindDir.value as THREE.Vector2).set(this.windX / wl, this.windZ / wl);
    (u.uCenter.value as THREE.Vector3).copy(this.cirrus.position);
    // 卷雲為冰晶，受日光直射，亮度接近日光＋天空光
    (u.uLit.value as THREE.Color)
      .copy(f.sunColor)
      .multiplyScalar(0.55)
      .add(f.skyColor)
      .multiply(f.albedo)
      .multiplyScalar(1 - 0.4 * f.grey);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.cirrus.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
    this.cirrusGeo.dispose();
    this.cirrusMat.dispose();
    this.noise.dispose();
  }
}
