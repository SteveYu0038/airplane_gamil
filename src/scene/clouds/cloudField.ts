import * as THREE from 'three';
import { HEAP_BASE, HEAP_COLS, HEAP_TILES, HEAP_VIEWS, loadCloudTextures, type CloudTextures } from './cloudAtlas';
import { CELL_M, cellCloud, cloudHeaps, DECK_RADIUS_M, deckHeaps, heapSunVisibility, type CloudWeather, type Heap } from './cloudLayout';
import { drawCloudShadow, updateCloudShadow } from './cloudShadow';

/**
 * 積雲與卷雲（第五輪第三批重做；配置見 cloudLayout.ts、貼圖見 cloudAtlas.ts）。
 *
 * 積雲：每朵雲由 2～11 塊「雲體」公告板組成，全部一次繪製（instanced）。雲體圖是 3D 密度場的體積積分結果，
 * 存有六個受光方向的亮度，著色器依太陽方向混合，因此有真正的自我遮蔽、明暗交界與透光的薄邊：
 * - 公告板直立（以世界的上方為準），不隨機身坡度旋轉；依相機仰角在四個視角之間交叉淡化；
 * - 同一朵雲的雲體之間另外計算太陽遮蔽（heapSunVisibility），雲塔會把影子落在旁邊的雲體上；
 * - 逆光時薄邊因前向散射而發亮（銀邊）；
 * - 相機進入雲體時該塊淡出，並回報「在雲中」的程度，由環境改以白霧表現穿雲（environmentRig.ts）；
 * - 同時把雲影畫到地面（cloudShadow.ts）。
 * 半透明雲體每 0.2 秒依距離由遠到近重新排序。貼圖在背景下載，完成後雲以 2 秒淡入。
 *
 * 卷雲：海拔約 8,500 m 一張跟隨相機的大平面，使用沿高空風場拉長的纖維貼圖，依高層雲量顯示；另疊一層高積雲小塊。
 */

export interface CloudSettings {
  enabled: boolean;
  /** 積雲產生半徑（m） */
  radiusM: number;
  /** 雲體數上限 */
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
  /** 相機在層雲之上時的層雲雲量與雲頂高度（m） */
  deckCover: number;
  deckTopM: number;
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
/** 重新產生雲體清單的相機移動距離（m）與排序間隔（s） */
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

const HEAP_VERTEX = /* glsl */ `
  attribute vec4 aHeap;   // xyz 單格中心、w 單格邊長
  attribute vec4 aInfo;   // x 雲體（欄），負值＝左右鏡射（−1−欄）、y 濃密程度、z 太陽可見度、w 變化
  varying vec2 vUv;
  varying vec2 vUvA;      // 兩個相鄰視角的貼圖座標與混合比例
  varying vec2 vUvB;
  varying float vMix;
  varying vec3 vSun;      // 太陽與天頂方向（公告板座標：右、上、朝相機）
  varying vec3 vSky;
  varying vec4 vInfo;
  varying float vNear;    // 相機距離 ÷ 單格邊長
  varying float vY;
  uniform vec3 uSunDir;
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  vec2 cell(float col, float row, vec2 p) {
    return vec2((col + 0.5 + 0.5 * p.x) / ${HEAP_COLS.toFixed(1)}, (row + 0.5 - 0.5 * p.y) / ${HEAP_VIEWS.length.toFixed(1)});
  }
  void main() {
    vUv = position.xy * 2.0;           // -1..1
    vec3 toCam = cameraPosition - aHeap.xyz;
    float dist = max(length(toCam), 1.0);
    vec3 dir = toCam / dist;
    // 以世界的上方為準直立，不隨相機滾轉
    vec3 right = cross(vec3(0.0, 1.0, 0.0), dir);
    float h = length(right);
    right = h > 1e-3 ? right / h : vec3(1.0, 0.0, 0.0);
    vec3 up = cross(dir, right);
    vec3 world = aHeap.xyz + (right * vUv.x + up * vUv.y) * aHeap.w * 0.5;
    bool flip = aInfo.x < 0.0;
    float col = flip ? -1.0 - aInfo.x : aInfo.x;
    float mx = flip ? -1.0 : 1.0;
    vec2 p = vec2(vUv.x * mx, vUv.y);
    // 視角列：−40°、0°、40°、90°；由正下方往上看時沿用 90° 的輪廓（上下顛倒）
    float el = degrees(asin(clamp(dir.y, -1.0, 1.0)));
    if (el < -40.0) {
      vUvA = cell(col, 3.0, vec2(p.x, -p.y)); vUvB = cell(col, 0.0, p); vMix = clamp((el + 78.0) / 26.0, 0.0, 1.0);
    } else if (el < 0.0) {
      vUvA = cell(col, 0.0, p); vUvB = cell(col, 1.0, p); vMix = smoothstep(0.1, 0.9, el / 40.0 + 1.0);
    } else if (el < 40.0) {
      vUvA = cell(col, 1.0, p); vUvB = cell(col, 2.0, p); vMix = smoothstep(0.1, 0.9, el / 40.0);
    } else {
      vUvA = cell(col, 2.0, p); vUvB = cell(col, 3.0, p); vMix = smoothstep(0.1, 0.9, (el - 40.0) / 50.0);
    }
    vSun = vec3(dot(uSunDir, right) * mx, dot(uSunDir, up), dot(uSunDir, dir));
    vSky = vec3(0.0, up.y, dir.y);
    vInfo = aInfo;
    vNear = dist / aHeap.w;
    vY = world.y;
    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }
`;

const HEAP_FRAGMENT = /* glsl */ `
  uniform sampler2D uLightA;
  uniform sampler2D uLightB;
  uniform sampler2D uNoise;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uAlbedo;
  uniform float uFlash;
  uniform float uFade;
  varying vec2 vUv;
  varying vec2 vUvA;
  varying vec2 vUvB;
  varying float vMix;
  varying vec3 vSun;
  varying vec3 vSky;
  varying vec4 vInfo;
  varying float vNear;
  varying float vY;
  uniform float uFloor;   // 雲海：此高度以下淡出（與層雲雲頂相接）
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  // 由六個軸向的亮度混合出任意方向的受光（權重＝方向分量平方，總和為 1）
  // back.x：背面透光的倍率；back.y：背面透光的收斂程度（見 main 的說明）
  float lit(vec3 a, vec3 b, vec3 d, vec2 back) {
    vec3 w = d * d;
    return w.x * (d.x > 0.0 ? a.r : b.r) + w.y * (d.y > 0.0 ? a.g : b.g) + w.z * (d.z > 0.0 ? a.b : b.b * back.x / (1.0 + b.b * back.y));
  }
  void main() {
    #include <logdepthbuf_fragment>
    // 兩個視角之間以雜訊溶解交接，不會出現整片半透明的重影
    float dn = texture2D(uNoise, vUv * 0.45 + vInfo.w).r;
    float m = smoothstep(dn - 0.16, dn + 0.16, vMix * 1.36 - 0.18);
    vec4 a = mix(texture2D(uLightA, vUvA), texture2D(uLightA, vUvB), m);
    float alpha = a.a;
    if (alpha < 0.004) discard;
    vec4 b = mix(texture2D(uLightB, vUvA), texture2D(uLightB, vUvB), m);
    // 近看時以雜訊補上貼圖解析度以下的雲絲與明暗
    float close = 1.0 - smoothstep(1.2, 5.0, vNear);
    float grain = 0.0;
    if (close > 0.0) {
      vec2 q = vUv * 1.6 + vec2(vInfo.w * 7.3, vInfo.w * 3.1);
      grain = (texture2D(uNoise, q).r - 0.5) + (texture2D(uNoise, q * 3.7 + 0.31).r - 0.5) * 0.6;
      alpha = clamp(alpha + grain * close * 3.2 * alpha * (1.0 - alpha), 0.0, 1.0);
    }
    // 濃密程度與成長、淡入以侵蝕表現（由邊緣往內消散），不是整塊變透明
    float d = vInfo.y * uFade;
    alpha = clamp((alpha - (1.0 - d) * 0.92) / max(d, 0.08), 0.0, 1.0) * smoothstep(0.0, 0.15, d);
    alpha *= smoothstep(0.26, 0.55, vNear) * smoothstep(uFloor - 20.0, uFloor + 110.0, vY);
    if (alpha < 0.004) discard;
    a.rgb *= a.rgb; b.rgb *= b.rgb;   // 貼圖存平方根
    vec3 viewDir = normalize(vFogWorldDir);
    float toward = max(dot(viewDir, uSunDir), 0.0);
    // 透光的亮邊只出現在後方沒有其他雲體的地方
    float open = vInfo.z * vInfo.z;
    // 逆光：貼圖的背面透光在輪廓內側一圈接近 1（光線路徑短、幾乎沒有被遮擋），但那裡的雲也薄、散射的光少；
    // 直接使用會在輪廓、雲底與前後雲體交界處描出一圈亮線。以 x / (1 + kx) 收斂亮部、保留暗部的起伏，
    // 只有靠近太陽方向時放寬，留下自然的透光亮邊
    float halo = pow(toward, 12.0);
    float sun = lit(a.rgb, b.rgb, normalize(vSun), vec2(open * (1.0 + 0.6 * halo), mix(4.0, 1.6, halo))) * vInfo.z;
    // 雲體交疊處：薄邊不應比後方的雲亮；單獨的薄邊透光但散射量少，逆光時不會變成一圈白線
    sun *= mix(smoothstep(-0.35, 0.75, alpha), smoothstep(-0.55, 0.60, alpha), open);
    // 雲底：同一朵雲的各塊雲體雲底相接，逆光時不該各自露出一條透亮的底邊（看起來像疊在一起的盤子）
    float belly = 1.0 - smoothstep(${(2 * HEAP_BASE - 1 + 0.02).toFixed(3)}, ${(2 * HEAP_BASE - 1 + 0.34).toFixed(3)}, vUv.y);
    sun *= 1.0 - 0.6 * belly * max(-normalize(vSun).z, 0.0);
    // 順光時每一面都直接受光，明暗只剩下凹處較少的多重散射：以六個方向的平均亮度當成凹陷程度
    // （貼圖實測 0.26～0.50）；貼圖的正面受光沒有自我遮蔽，幾乎是定值
    float cave = 1.0 - smoothstep(0.27, 0.50, dot(a.rgb + b.rgb, vec3(1.0 / 6.0)));
    sun *= 1.0 - mix(0.18, 0.74, max(normalize(vSun).z, 0.0)) * cave;
    float sky = lit(a.rgb, b.rgb, vSky, vec2(1.0, 0.0)) * 0.72 + dot(a.rgb + b.rgb, vec3(1.0 / 6.0)) * 0.28;
    float ground = lit(a.rgb, b.rgb, -vSky, vec2(1.0, 0.0));
    sky *= 1.0 - 0.35 * cave;
    sun *= 1.0 + grain * close * 0.22;
    // 由下往上看：雲底只有透下來的光，厚處灰、邊緣薄處較亮
    float under = smoothstep(0.3, 0.8, viewDir.y);
    float thin = 1.0 - smoothstep(0.25, 1.0, alpha);
    float big = texture2D(uNoise, vUv * 0.55 + vInfo.w * 5.1).r;
    sun = mix(sun, (0.16 + 0.34 * thin + 0.3 * (big - 0.5)) * vInfo.z, under * 0.85);
    vec3 col = uAlbedo * (uSunColor * pow(sun, 1.35) * 1.62 + uSkyColor * sky * 1.25 * mix(0.75, 1.0, vInfo.z) + uGroundColor * ground * 0.5) + vec3(uFlash) * (0.4 + 0.6 * b.b);
    // 亮部收斂：受光面的亮度遠高於 1，直接進色調映射會整片變成純白，看不出雲的起伏
    float cl = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col *= cl > 0.55 ? (0.55 + (cl - 0.55) / (1.0 + (cl - 0.55) * 0.95)) / cl : 1.0;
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
  uniform sampler2D uCirrus;
  uniform float uFade;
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
    // 貼圖 +X 為風向：纖維沿高空風拉長
    vec2 a = vec2(dot(p, uWindDir), dot(p, vec2(-uWindDir.y, uWindDir.x)));
    vec3 t1 = texture2D(uCirrus, a / vec2(62000.0, 44000.0)).rgb;
    vec3 t2 = texture2D(uCirrus, a.xy / vec2(27000.0, 21000.0) + vec2(0.37, 0.61)).rgb;
    float zone = texture2D(uCirrus, a / 118000.0 + 0.21).g;
    // 卷雲：大小兩層纖維，集中在雲區
    float veil = smoothstep(1.0 - uCover, 1.55 - uCover, zone * 0.75 + t1.g * 0.45);
    float fib = max(t1.r * 1.1, t2.r * 0.75);
    float alpha = veil * (0.06 + 0.62 * smoothstep(0.18, 0.95, fib));
    // 高積雲小塊：只出現在另一片雲區
    vec3 t3 = texture2D(uCirrus, a / vec2(38000.0, 30000.0)).rgb;
    float flock = smoothstep(1.05 - uCover * 0.55, 1.45 - uCover * 0.55, (1.0 - zone) * 0.8 + t2.g * 0.6);
    alpha = max(alpha, flock * smoothstep(0.05, 0.9, t3.b) * 0.3);
    // 平面邊緣淡出
    float edge = length(vWorld.xz - uCenter.xz) / uHalf;
    alpha *= 1.0 - smoothstep(0.55, 0.95, edge);
    alpha *= uFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uLit, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export const CLOUDS_SOFTWARE_GL: Readonly<CloudSettings> = Object.freeze({ enabled: true, radiusM: 12000, maxPuffs: 1500 });

/** 貼圖載入失敗後的重試間隔（s）與次數 */
const RETRY_S = 20;
const MAX_TRIES = 3;

export class CloudField {
  private settings: CloudSettings = { enabled: true, radiusM: 30000, maxPuffs: 7000 };
  private readonly noise = createNoiseTexture();
  private textures: CloudTextures | null = null;
  private loading = false;
  private tries = 0;
  private retryIn = 0;
  private disposed = false;
  /** 貼圖就緒後的淡入 0..1 */
  private fadeIn = 0;

  private geo = new THREE.InstancedBufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh;
  private aHeap = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
  private aInfo = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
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
  private lastKey = '';
  private sortTimer = 0;
  /** 目前的雲體（漂移座標系），與各自的不透明度、太陽可見度 */
  private heaps: Heap[] = [];
  private fade: number[] = [];
  private sunVis: number[] = [];
  private order: Uint32Array = new Uint32Array(0);
  private dist: Float32Array = new Float32Array(0);
  private cloudCount = 0;
  private shadowDirty = false;
  private inCloud = 0;
  private cirrusAxisSet = false;

  constructor(scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.geo.setAttribute('aHeap', this.aHeap);
    this.geo.setAttribute('aInfo', this.aInfo);
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: HEAP_VERTEX,
      fragmentShader: HEAP_FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uLightA: { value: null },
          uLightB: { value: null },
          uNoise: { value: null },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uSunColor: { value: new THREE.Color() },
          uSkyColor: { value: new THREE.Color() },
          uGroundColor: { value: new THREE.Color() },
          uAlbedo: { value: new THREE.Color(1, 1, 1) },
          uFlash: { value: 0 },
          uFade: { value: 0 },
          uFloor: { value: -1e6 },
        },
      ]),
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.mat.uniforms.uNoise.value = this.noise;
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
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
          uCirrus: { value: null },
          uFade: { value: 0 },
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
    this.cirrus = new THREE.Mesh(this.cirrusGeo, this.cirrusMat);
    this.cirrus.scale.set(CIRRUS_SIZE, 1, CIRRUS_SIZE);
    this.cirrus.frustumCulled = false;
    this.cirrus.visible = false;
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

  /** 相機在積雲中的程度 0..1（穿雲時由環境改以白霧表現） */
  get immersion(): number {
    return this.inCloud;
  }

  /** 第一次需要時在背景下載貼圖；失敗重試 */
  private ensureTextures(dt: number): boolean {
    if (this.textures) return true;
    this.retryIn -= dt;
    if (this.loading || this.tries >= MAX_TRIES || this.retryIn > 0) return false;
    this.loading = true;
    this.tries++;
    loadCloudTextures()
      .then((t) => {
        this.loading = false;
        if (this.disposed) {
          for (const x of Object.values(t)) x.dispose();
          return;
        }
        this.textures = t;
        this.mat.uniforms.uLightA.value = t.a;
        this.mat.uniforms.uLightB.value = t.b;
        this.cirrusMat.uniforms.uCirrus.value = t.cirrus;
      })
      .catch((err) => {
        this.loading = false;
        this.retryIn = RETRY_S;
        console.warn('[clouds] 雲貼圖載入失敗：', err);
      });
    return false;
  }

  update(f: CloudFrame): void {
    this.driftX += this.windX * f.dt;
    this.driftZ += this.windZ * f.dt;
    const enabled = this.settings.enabled && this.ensureTextures(f.dt);
    if (enabled) this.fadeIn = Math.min(1, this.fadeIn + f.dt / 2);
    const deck = f.deckCover > 0.5;
    this.mesh.visible = enabled && (deck || f.cumulusCover > 0.01);
    this.updateCirrus(f, enabled);
    this.setLighting(f);
    if (!this.mesh.visible) {
      this.inCloud = 0;
      updateCloudShadow(this.driftX, this.driftZ, f.baseM, f.sunDir, 0);
      return;
    }

    // 漂移座標系中的相機
    const cx = f.camera.x - this.driftX;
    const cz = f.camera.z - this.driftZ;
    const w: CloudWeather = { cover: f.cumulusCover, baseM: f.baseM, towering: f.towering };
    // 雲量量化到 1%，避免動態天候每幀重建；太陽方向改變（切換時段）時重算雲體間的遮蔽
    const sd = f.sunDir;
    const key = `${deck ? Math.round(f.deckTopM / 20) : 'c'}|${Math.round(w.cover * 100)}|${Math.round(w.baseM / 20)}|${Math.round(w.towering * 20)}|${sd.x.toFixed(2)},${sd.y.toFixed(2)},${sd.z.toFixed(2)}`;
    if (key !== this.lastKey || Math.hypot(cx - this.lastBuild.x, cz - this.lastBuild.z) > REBUILD_MOVE_M) {
      this.lastKey = key;
      this.lastBuild.set(cx, 0, cz);
      this.rebuild(cx, cz, w, sd, deck ? f.deckTopM : null);
      this.sortTimer = 0;
      this.shadowDirty = true;
    } else if (this.shadowDirty) {
      // 與重建錯開一幀，避免同一幀工作過多
      this.shadowDirty = false;
      drawCloudShadow(this.heaps, this.fade, cx, cz);
    }
    updateCloudShadow(this.driftX, this.driftZ, w.baseM, sd, deck ? 0 : this.fadeIn * (1 - 0.6 * f.grey));
    this.mat.uniforms.uFloor.value = deck ? f.deckTopM : -1e6;
    this.sortTimer -= f.dt;
    if (this.sortTimer <= 0) {
      this.sortTimer = SORT_INTERVAL_S;
      this.sortAndUpload(f.camera);
    }
    this.updateImmersion(cx, f.camera.y, cz);
  }

  /** deckTop：相機在層雲之上時改放雲海的雲堆（層雲雲頂高度），否則為 null */
  private rebuild(cx: number, cz: number, w: CloudWeather, sd: THREE.Vector3, deckTop: number | null): void {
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
    // 由近到遠，超過雲體上限的遠處雲省略
    clouds.sort((a, b) => a.d - b.d);
    const heaps: Heap[] = deckTop === null ? [] : deckHeaps(cx, cz, deckTop, Math.min(R, DECK_RADIUS_M));
    const fade: number[] = heaps.map((p) => 1 - THREE.MathUtils.smoothstep(Math.hypot(p.x - cx, p.z - cz) / Math.min(R, DECK_RADIUS_M), 0.6, 1));
    const vis: number[] = heaps.map(() => 1);
    const sun = [sd.x, sd.y, sd.z] as const;
    let n = heaps.length;
    for (const { d, c } of deckTop === null ? clouds : []) {
      const before = heaps.length;
      cloudHeaps(c, heaps);
      if (heaps.length > this.settings.maxPuffs) {
        heaps.length = before;
        break;
      }
      heapSunVisibility(heaps, before, heaps.length, sun, vis);
      // 遠處淡出（最外 20% 範圍）
      const k = Math.min(1, c.grow * 1.5) * (1 - Math.min(1, Math.max(0, (d - R * 0.8) / (R * 0.2))));
      for (let i = before; i < heaps.length; i++) fade.push(k);
      n++;
    }
    this.cloudCount = n;
    this.heaps = heaps;
    this.fade = fade;
    this.sunVis = vis;
    this.order = new Uint32Array(heaps.length);
    this.dist = new Float32Array(heaps.length);
    if (heaps.length > this.capacity) {
      // 實例數上限：three 在幾何第一次繪製時記下實例屬性長度（_maxInstanceCount），之後不再更新，
      // 因此加大容量時要換一個新的幾何，不能只換屬性
      this.capacity = Math.max(heaps.length, Math.ceil(this.capacity * 1.5), 256);
      const old = this.geo;
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = old.index;
      geo.setAttribute('position', old.getAttribute('position'));
      this.aHeap = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
      this.aInfo = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
      this.aHeap.setUsage(THREE.DynamicDrawUsage);
      this.aInfo.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aHeap', this.aHeap);
      geo.setAttribute('aInfo', this.aInfo);
      geo.instanceCount = 0;
      this.geo = geo;
      this.mesh.geometry = geo;
      old.dispose();
    }
  }

  /** 由遠到近排序後寫入實例屬性（半透明正確疊合） */
  private sortAndUpload(cam: THREE.Vector3): void {
    const n = this.heaps.length;
    const dx = this.driftX;
    const dz = this.driftZ;
    for (let i = 0; i < n; i++) {
      const p = this.heaps[i];
      this.order[i] = i;
      this.dist[i] = (p.x + dx - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z + dz - cam.z) ** 2;
    }
    const dist = this.dist;
    this.order.sort((a, b) => dist[b] - dist[a]);
    const ap = this.aHeap.array as Float32Array;
    const ai = this.aInfo.array as Float32Array;
    for (let k = 0; k < n; k++) {
      const i = this.order[k];
      const p = this.heaps[i];
      ap[k * 4] = p.x + dx;
      ap[k * 4 + 1] = p.y;
      ap[k * 4 + 2] = p.z + dz;
      ap[k * 4 + 3] = p.size;
      ai[k * 4] = p.mirror ? -1 - p.tile : p.tile;
      ai[k * 4 + 1] = p.density * this.fade[i];
      ai[k * 4 + 2] = this.sunVis[i];
      ai[k * 4 + 3] = p.seed;
    }
    this.aHeap.needsUpdate = true;
    this.aInfo.needsUpdate = true;
    this.geo.instanceCount = n;
  }

  /** 相機是否在雲體的橢球範圍內（只看最近的幾十塊；order 由遠到近） */
  private updateImmersion(cx: number, y: number, cz: number): void {
    let k = 0;
    for (let o = this.order.length - 1, m = 0; o >= 0 && m < 40; o--, m++) {
      const i = this.order[o];
      const p = this.heaps[i];
      const t = HEAP_TILES[p.tile];
      const rx = (p.size * t.width) / 2;
      const ry = (p.size * t.height) / 2;
      const yc = p.y - (0.5 - HEAP_BASE) * p.size + ry;
      const r = Math.hypot((p.x - cx) / rx, (p.z - cz) / rx, (y - yc) / ry);
      k = Math.max(k, THREE.MathUtils.smoothstep(1.02 - r, 0, 0.3) * p.density * this.fade[i]);
    }
    this.inCloud = k * this.fadeIn;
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
    u.uFade.value = this.fadeIn;
  }

  private updateCirrus(f: CloudFrame, enabled: boolean): void {
    this.cirrus.visible = enabled && f.highCover > 0.02;
    if (!this.cirrus.visible) return;
    this.cirrus.position.set(f.camera.x, CIRRUS_ALT_M, f.camera.z);
    const u = this.cirrusMat.uniforms;
    // 穿雲時看不到上方的卷雲
    u.uFade.value = this.fadeIn * (1 - this.inCloud);
    u.uCover.value = Math.min(1, f.highCover);
    // 高空風較強：卷雲漂移為積雲的 2 倍
    (u.uOffset.value as THREE.Vector2).set(-this.driftX * 2, -this.driftZ * 2);
    // 纖維方向取第一次顯示時的風向；之後風向改變不轉動貼圖（座標離原點很遠，轉動會讓整片雲快速掃過）
    const wl = Math.hypot(this.windX, this.windZ);
    if (!this.cirrusAxisSet && wl > 0.1) this.cirrusAxisSet = !!(u.uWindDir.value as THREE.Vector2).set(this.windX / wl, this.windZ / wl);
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
    this.disposed = true;
    updateCloudShadow(0, 0, 0, new THREE.Vector3(0, 1, 0), 0);
    this.mesh.removeFromParent();
    this.cirrus.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
    this.cirrusGeo.dispose();
    this.cirrusMat.dispose();
    this.noise.dispose();
    if (this.textures) for (const t of Object.values(this.textures)) (t as THREE.Texture).dispose();
  }
}
