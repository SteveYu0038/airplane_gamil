import * as THREE from 'three';

// 天候特效（渲染端）：層雲雲層與降雨。
// - 層雲：一片跟隨相機的大型水平面（1 次繪製呼叫），以可平鋪的雜訊貼圖產生雲紋，
//   相機在雲底下方時畫在雲底高度（底面灰暗），在雲頂上方時畫在雲頂高度（頂面受陽光照亮），
//   相機在雲中時隱藏（改由霧密度表現）。
// - 降雨：以線段表示雨絲（1 次繪製呼叫），雨滴位置在頂點著色器中依相機位置循環平鋪，
//   CPU 每幀只更新數個 uniform；雨絲方向為「雨滴相對相機的速度」，高速飛行時雨絲自然變長、前傾。
// - 無天候時兩者皆不繪製（visible = false），不增加繪製呼叫。

export interface WeatherEffectsFrame {
  /** 相機世界座標 */
  cameraPosition: THREE.Vector3;
  /** 相機（飛機）世界速度（m/s） */
  cameraVelocity: THREE.Vector3;
  /** 世界風速（m/s） */
  wind: THREE.Vector3;
  /** 層雲雲量、雲底、雲頂（m） */
  layerCover: number;
  layerBaseM: number;
  layerTopM: number;
  /** 相機處降雨強度（0..1） */
  rain: number;
  /** 是否為駕駛艙視角（雨絲不進入座艙） */
  cockpit: boolean;
  /** 主光（日／月）與天空散射光，用於雲層與雨絲著色 */
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  /** 霧色（雲底陰影色的參考） */
  fogColor: THREE.Color;
  /** 閃電閃光（0..1） */
  flash: number;
  dt: number;
}

/** 層雲平面邊長（m）：超過相機遠平面後由霧遮蔽 */
const DECK_SIZE = 90000;
/** 雲紋貼圖在世界中的平鋪尺寸（m） */
const DECK_TILE_M = 7000;
/** 雨滴循環平鋪的立方體邊長（m） */
const RAIN_BOX = 70;
/** 雨滴最大數量（大雨） */
const RAIN_MAX_DROPS = 9000;
/** 雨滴終端速度（m/s，一般雨滴約 6～9 m/s，取近似值） */
const RAIN_FALL_MS = 8;
/** 雨絲長度對應的曝光時間（s）【視覺調校值】 */
const RAIN_STREAK_S = 0.028;

/** 產生可平鋪的值雜訊分形貼圖（R 通道） */
function createTileableNoise(size = 256, seed = 1203): THREE.DataTexture {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let cells = 4; cells <= 64; cells *= 2) {
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = rand();
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * cells;
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      const y1 = (y0 + 1) % cells;
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells;
        const x0 = Math.floor(gx);
        const fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const x1 = (x0 + 1) % cells;
        const a = grid[y0 * cells + x0];
        const b = grid[y0 * cells + x1];
        const c = grid[y1 * cells + x0];
        const d = grid[y1 * cells + x1];
        out[y * size + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.round(THREE.MathUtils.clamp(out[i] / total, 0, 1) * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const DECK_VERTEX = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }
`;

const DECK_FRAGMENT = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uNoise;
  uniform vec2 uOffset;
  uniform float uTile;
  uniform float uCover;
  uniform float uFromAbove;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uSkyFill;
  uniform vec3 uSunDir;
  uniform vec3 uCamera;
  uniform float uFadeStart;
  uniform float uFadeEnd;
  varying vec3 vWorld;
  float relief(vec2 uv) {
    return texture2D(uNoise, uv).r * 0.58 + texture2D(uNoise, uv * 3.3 + vec2(0.37, 0.71)).r * 0.29 + texture2D(uNoise, uv * 9.7 + vec2(0.13, 0.29)).r * 0.13;
  }
  void main() {
    #include <logdepthbuf_fragment>
    vec3 toP = vWorld - uCamera;
    float dist = length(toP.xz);
    // 由上往下看時依視線方向位移取樣，雲頂的起伏近處有視差
    vec2 p = vWorld.xz;
    vec2 uv = p / uTile + uOffset;
    float grazing = max(abs(toP.y) / max(length(toP), 1.0), 0.12);
    float n0 = relief(uv);
    uv += (toP.xz / max(length(toP), 1.0)) / grazing * (0.5 - n0) * uFromAbove * 260.0 / uTile * (1.0 - smoothstep(6000.0, 16000.0, dist));
    float n = relief(uv);
    // 雲量越高，透光的門檻越低；密蔽時仍保留明暗紋理
    float thr = 1.0 - uCover;
    float a = smoothstep(thr - 0.12, thr + 0.18, n) * smoothstep(0.0, 0.15, uCover);
    a *= 1.0 - smoothstep(uFadeStart, uFadeEnd, dist);
    if (a < 0.003) discard;
    vec3 col;
    if (uFromAbove > 0.5) {
      // 雲頂：以起伏的坡度計算日照，凹處偏藍、向陽面近白
      float e = 0.012;
      vec2 g = vec2(relief(uv + vec2(e, 0.0)) - n, relief(uv + vec2(0.0, e)) - n) / (e * uTile) * 1500.0;
      vec3 nrm = normalize(vec3(-g.x, 1.0, -g.y));
      float sun = clamp(dot(nrm, uSunDir) * 0.75 + 0.25, 0.0, 1.0) / max(uSunDir.y * 0.75 + 0.25, 0.2);
      float open = smoothstep(0.15, 0.75, n);
      col = uLit * min(sun, 1.5) * mix(0.62, 1.0, open) + uSkyFill * mix(0.7, 1.0, open);
    } else {
      // 雲底：透下來的光隨厚度變化，薄處較亮；大尺度的明暗起伏
      float big = texture2D(uNoise, uv * 0.31 + 0.17).r;
      float thin = 1.0 - smoothstep(0.2, 0.85, n * 0.6 + big * 0.4);
      col = uShade * mix(0.66, 1.3, thin);
    }
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

const RAIN_VERTEX = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute vec3 aSeed;
  attribute float aEnd;
  uniform vec3 uCamera;
  uniform vec3 uShift;
  uniform vec3 uTail;
  uniform float uBox;
  uniform float uInner;
  uniform float uTop;
  varying float vAlpha;
  void main() {
    // 相機周圍循環平鋪：雨滴相對相機的位置落在 [-box/2, box/2)
    vec3 p = mod(aSeed * uBox + uShift, uBox) - 0.5 * uBox;
    float r = length(p);
    vec3 world = uCamera + p;
    float alive = step(uInner, r) * step(world.y, uTop);
    world -= uTail * aEnd;
    vAlpha = alive * (1.0 - smoothstep(0.3 * uBox, 0.5 * uBox, r)) * mix(1.0, 0.35, aEnd);
    vec4 mv = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`;

const RAIN_FRAGMENT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    #include <logdepthbuf_fragment>
    float a = vAlpha * uOpacity;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

export class WeatherEffects {
  public readonly deck: THREE.Mesh;
  public readonly rain: THREE.LineSegments;
  private readonly deckMat: THREE.ShaderMaterial;
  private readonly rainMat: THREE.ShaderMaterial;
  private readonly noise: THREE.DataTexture;
  private readonly deckGeo: THREE.PlaneGeometry;
  private readonly rainGeo = new THREE.BufferGeometry();
  /** 雨滴隨風與重力累積的位移（以 double 精度在 CPU 累積，避免著色器中大數值失準） */
  private readonly fallOffset = new THREE.Vector3();
  /** 雲紋隨風漂移的累積位移（m） */
  private readonly drift = new THREE.Vector2();
  private readonly _fall = new THREE.Vector3();
  private readonly _rel = new THREE.Vector3();
  private readonly _c = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.noise = createTileableNoise();

    // 層雲
    this.deckGeo = new THREE.PlaneGeometry(1, 1);
    this.deckGeo.rotateX(-Math.PI / 2);
    this.deckMat = new THREE.ShaderMaterial({
      vertexShader: DECK_VERTEX,
      fragmentShader: DECK_FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uNoise: { value: null },
          uOffset: { value: new THREE.Vector2() },
          uTile: { value: DECK_TILE_M },
          uCover: { value: 0 },
          uFromAbove: { value: 0 },
          uLit: { value: new THREE.Color(1, 1, 1) },
          uShade: { value: new THREE.Color(0.5, 0.5, 0.5) },
          uSkyFill: { value: new THREE.Color(0.2, 0.25, 0.3) },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uCamera: { value: new THREE.Vector3() },
          uFadeStart: { value: DECK_SIZE * 0.3 },
          uFadeEnd: { value: DECK_SIZE * 0.5 },
        },
      ]),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.deckMat.uniforms.uNoise.value = this.noise;
    this.deck = new THREE.Mesh(this.deckGeo, this.deckMat);
    this.deck.scale.set(DECK_SIZE, 1, DECK_SIZE);
    this.deck.frustumCulled = false;
    this.deck.renderOrder = 2;
    this.deck.name = 'WX_CloudLayer';
    this.deck.visible = false;
    scene.add(this.deck);

    // 降雨：每滴兩個頂點（頭、尾）
    const seeds = new Float32Array(RAIN_MAX_DROPS * 2 * 3);
    const ends = new Float32Array(RAIN_MAX_DROPS * 2);
    let s = 0x2f6b1c3d;
    const rand = () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      return s / 4294967296;
    };
    for (let i = 0; i < RAIN_MAX_DROPS; i++) {
      const x = rand();
      const y = rand();
      const z = rand();
      for (let e = 0; e < 2; e++) {
        const v = i * 2 + e;
        seeds[v * 3] = x;
        seeds[v * 3 + 1] = y;
        seeds[v * 3 + 2] = z;
        ends[v] = e;
      }
    }
    // position 屬性僅供 three.js 計算頂點數；實際位置由 aSeed 計算
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_MAX_DROPS * 2 * 3), 3));
    this.rainGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    this.rainGeo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    this.rainGeo.setDrawRange(0, 0);
    this.rainMat = new THREE.ShaderMaterial({
      vertexShader: RAIN_VERTEX,
      fragmentShader: RAIN_FRAGMENT,
      uniforms: {
        uCamera: { value: new THREE.Vector3() },
        uShift: { value: new THREE.Vector3() },
        uTail: { value: new THREE.Vector3() },
        uBox: { value: RAIN_BOX },
        uInner: { value: 1 },
        uTop: { value: 1e6 },
        uColor: { value: new THREE.Color(0.8, 0.84, 0.9) },
        uOpacity: { value: 0.3 },
      },
      transparent: true,
      depthWrite: false,
    });
    this.rain = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 6;
    this.rain.name = 'WX_Rain';
    this.rain.visible = false;
    scene.add(this.rain);
  }

  /** 目前繪製的雨滴數（測試與效能面板用） */
  public get rainDropCount(): number {
    return this.rain.visible ? this.rainGeo.drawRange.count / 2 : 0;
  }

  public update(f: WeatherEffectsFrame): void {
    const cam = f.cameraPosition;
    const sunI = f.sunLight.intensity;
    const hemiI = f.hemiLight.intensity;

    // --- 層雲 ---
    this.drift.x += f.wind.x * f.dt;
    this.drift.y += f.wind.z * f.dt;
    const cover = THREE.MathUtils.clamp(f.layerCover, 0, 1);
    const below = cam.y < f.layerBaseM;
    const above = cam.y > f.layerTopM;
    this.deck.visible = cover > 0.02 && (below || above);
    if (this.deck.visible) {
      this.deck.position.set(cam.x, below ? f.layerBaseM : f.layerTopM, cam.z);
      const u = this.deckMat.uniforms;
      // 雲紋固定在世界中（隨風漂移），不隨相機平移
      (u.uOffset.value as THREE.Vector2).set(-this.drift.x / DECK_TILE_M, -this.drift.y / DECK_TILE_M);
      u.uCover.value = cover;
      u.uFromAbove.value = above ? 1 : 0;
      (u.uCamera.value as THREE.Vector3).copy(cam);
      // 頂面：日光加上天空的藍色補光（夜間為月光）；底面：天空散射光的灰色
      (u.uSunDir.value as THREE.Vector3).subVectors(f.sunLight.position, f.sunLight.target.position).normalize();
      (u.uLit.value as THREE.Color).setRGB(1, 1, 1).lerp(f.sunLight.color, 0.45).multiplyScalar(0.03 + Math.min(1.05, 0.21 * sunI));
      (u.uSkyFill.value as THREE.Color).copy(f.hemiLight.color).lerp(this._c.setScalar(0.75), 0.35).multiplyScalar(Math.min(0.3, 0.9 * hemiI));
      (u.uShade.value as THREE.Color).copy(f.fogColor).multiplyScalar(0.8).add(this._c.setScalar(f.flash * 0.5));
    }

    // --- 降雨 ---
    const rain = THREE.MathUtils.clamp(f.rain, 0, 1);
    const drops = Math.round(RAIN_MAX_DROPS * rain);
    this.rain.visible = drops > 20;
    if (!this.rain.visible) return;
    this.rainGeo.setDrawRange(0, drops * 2);
    // 雨滴世界速度：重力下落＋隨風水平移動
    this._fall.set(f.wind.x, -RAIN_FALL_MS, f.wind.z);
    this.fallOffset.addScaledVector(this._fall, f.dt);
    // 保持在 [0, box) 以維持精度
    this.fallOffset.set(
      THREE.MathUtils.euclideanModulo(this.fallOffset.x, RAIN_BOX),
      THREE.MathUtils.euclideanModulo(this.fallOffset.y, RAIN_BOX),
      THREE.MathUtils.euclideanModulo(this.fallOffset.z, RAIN_BOX),
    );
    const u = this.rainMat.uniforms;
    (u.uCamera.value as THREE.Vector3).copy(cam);
    (u.uShift.value as THREE.Vector3).set(
      THREE.MathUtils.euclideanModulo(this.fallOffset.x - cam.x + RAIN_BOX / 2, RAIN_BOX),
      THREE.MathUtils.euclideanModulo(this.fallOffset.y - cam.y + RAIN_BOX / 2, RAIN_BOX),
      THREE.MathUtils.euclideanModulo(this.fallOffset.z - cam.z + RAIN_BOX / 2, RAIN_BOX),
    );
    // 雨絲尾端：雨滴相對相機的速度 × 曝光時間（長度 0.4～7 m）
    this._rel.copy(this._fall).sub(f.cameraVelocity).multiplyScalar(RAIN_STREAK_S);
    const len = this._rel.length();
    if (len < 0.4) this._rel.multiplyScalar(0.4 / Math.max(1e-4, len));
    else if (len > 7) this._rel.multiplyScalar(7 / len);
    (u.uTail.value as THREE.Vector3).copy(this._rel);
    u.uInner.value = f.cockpit ? 5.5 : 1.2;
    u.uTop.value = f.layerBaseM + 60;
    // 雨絲比背景（霧色）略亮才看得見；夜間隨霧色變暗；閃電時瞬間變亮
    (u.uColor.value as THREE.Color)
      .copy(f.fogColor)
      .multiplyScalar(1.3)
      .addScalar(0.1 + f.flash * 0.6);
    u.uOpacity.value = 0.35 + 0.35 * rain;
  }

  public dispose(): void {
    this.deck.removeFromParent();
    this.rain.removeFromParent();
    this.deckGeo.dispose();
    this.deckMat.dispose();
    this.rainGeo.dispose();
    this.rainMat.dispose();
    this.noise.dispose();
  }
}
