import * as THREE from 'three';

/**
 * 座艙面材的細部凹凸（A350 v54）。
 *
 * 座艙圖集每公尺 800～1,600 像素，近看時一條皮革紋占好幾個螢幕像素，只靠底色明暗會像印上去的圖案。
 * 這裡用一張可重複的小貼圖存兩種凹凸（皮革粒面、烤漆橘皮紋），依圖集位置判斷該處是哪一種面材，
 * 再擾動法線；反光隨視角變化，看起來才是立體的。貼圖於載入時產生，不增加下載量，遠處由縮小圖自然變平。
 */

/** 細部貼圖邊長（像素）與涵蓋的實際尺寸（公尺） */
export const DETAIL_SIZE = 256;
export const DETAIL_TILE_M = 0.064;

/** 座艙圖集邊長（像素） */
const ATLAS = 2048;

interface DetailRegion {
  /** 圖集內的左上角與寬高（像素） */
  rect: readonly [number, number, number, number];
  /** 該區塊橫向、縱向每公尺像素 */
  ppm: readonly [number, number];
  /** 皮革粒面、烤漆橘皮紋的法線強度 */
  leather: number;
  paint: number;
}

/** 與 tools/blender/a350_v49～v52 的圖集分區一致；強度為遊戲設定值，不是實測。 */
export const DETAIL_REGIONS: readonly DetailRegion[] = [
  { rect: [1032, 520, 320, 320], ppm: [1600, 1600], leather: 0.55, paint: 0 }, // 座椅皮革
  { rect: [1364, 520, 320, 320], ppm: [1600, 1600], leather: 0.35, paint: 0 }, // 座椅打孔嵌片
  { rect: [1840, 520, 176, 176], ppm: [1000, 1000], leather: 0, paint: 0.3 }, // 中央台與側台烤漆
  { rect: [1032, 848, 792, 136], ppm: [1600, 1600], leather: 0.4, paint: 0 }, // 遮光罩軟質面材
  { rect: [764, 872, 256, 256], ppm: [800, 800], leather: 0.35, paint: 0 }, // 內壁上半皮革紋
  { rect: [0, 0, 1024, 512], ppm: [522, 708], leather: 0, paint: 0.25 }, // 主儀表板烤漆
];

/** 可重現的亂數（0～1） */
function hash(x: number, y: number, k: number): number {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(k + 1, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 皮革粒面的高度：到最近與次近種子的距離差，粒面圓鼓、交界是溝。上下左右可接續。 */
function leatherHeight(size: number, cells: number): Float32Array {
  const out = new Float32Array(size * size);
  const step = size / cells;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = Math.floor(x / step);
      const cy = Math.floor(y / step);
      let d1 = Infinity;
      let d2 = Infinity;
      for (let j = cy - 1; j <= cy + 1; j += 1) {
        for (let i = cx - 1; i <= cx + 1; i += 1) {
          const wi = (i + cells) % cells;
          const wj = (j + cells) % cells;
          const dx = (i + 0.15 + 0.7 * hash(wi, wj, 1)) * step - x;
          const dy = (j + 0.15 + 0.7 * hash(wi, wj, 2)) * step - y;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
      const t = Math.min(1, (d2 - d1) / (step * 0.7));
      out[y * size + x] = t * (2 - t);
    }
  }
  return out;
}

/** 烤漆橘皮紋的高度：兩層平滑雜訊。上下左右可接續。 */
function paintHeight(size: number, cells: number): Float32Array {
  const out = new Float32Array(size * size);
  for (const [n, gain, seed] of [[cells, 0.65, 3], [cells * 2, 0.35, 4]] as const) {
    const step = size / n;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const gx = Math.floor(x / step);
        const gy = Math.floor(y / step);
        const fx = x / step - gx;
        const fy = y / step - gy;
        const u = fx * fx * (3 - 2 * fx);
        const v = fy * fy * (3 - 2 * fy);
        const a = hash(gx % n, gy % n, seed);
        const b = hash((gx + 1) % n, gy % n, seed);
        const c = hash(gx % n, (gy + 1) % n, seed);
        const d = hash((gx + 1) % n, (gy + 1) % n, seed);
        out[y * size + x] += gain * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
      }
    }
  }
  return out;
}

/** 細部貼圖資料：RG 為皮革、BA 為烤漆的法線 xy（0.5 為平）。 */
export function detailPixels(size = DETAIL_SIZE): Uint8Array<ArrayBuffer> {
  const layers = [leatherHeight(size, 40), paintHeight(size, 40)];
  const data = new Uint8Array(size * size * 4);
  const relief = 3;
  layers.forEach((h, layer) => {
    const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const nx = ((at(x - 1, y) - at(x + 1, y)) / 2) * relief;
        const ny = ((at(x, y - 1) - at(x, y + 1)) / 2) * relief;
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        const k = (y * size + x) * 4 + layer * 2;
        data[k] = Math.round((nx * inv * 0.5 + 0.5) * 255);
        data[k + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      }
    }
  });
  return data;
}

export function createDetailTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(detailPixels(), DETAIL_SIZE, DETAIL_SIZE, THREE.RGBAFormat);
  tex.name = 'cockpit-detail';
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const f = (v: number) => v.toFixed(3);

/** 插在 normal_fragment_maps 之後：找出所在面材，取樣凹凸並擾動法線。 */
export function detailChunk(regions: readonly DetailRegion[] = DETAIL_REGIONS): string {
  const picks = regions
    .map(({ rect: [x, y, w, h], ppm, leather, paint }) =>
      `if (all(greaterThanEqual(ckP, vec2(${f(x)}, ${f(y)}))) && all(lessThan(ckP, vec2(${f(x + w)}, ${f(y + h)})))) ck = vec4(${f(ppm[0])}, ${f(ppm[1])}, ${f(leather)}, ${f(paint)});`
    )
    .join('\n    else ');
  return `
  {
    vec2 ckP = vMapUv * ${f(ATLAS)};
    vec2 ckDx = dFdx(ckP);
    vec2 ckDy = dFdy(ckP);
    vec4 ck = vec4(0.0);
    ${picks}
    if (ck.x > 0.0) {
      vec2 ckS = 1.0 / (ck.xy * ${f(DETAIL_TILE_M)});
      vec4 ckT = textureGrad(uCockpitDetail, ckP * ckS, ckDx * ckS, ckDy * ckS) * 2.0 - 1.0;
      vec2 ckN = ckT.xy * ck.z + ckT.zw * ck.w;
      vec3 ckQ0 = dFdx(-vViewPosition);
      vec3 ckQ1 = dFdy(-vViewPosition);
      vec3 ckA = cross(ckQ1, normal);
      vec3 ckB = cross(normal, ckQ0);
      vec3 ckU = ckA * ckDx.x + ckB * ckDy.x;
      vec3 ckV = ckA * ckDx.y + ckB * ckDy.y;
      float ckL = max(dot(ckU, ckU), dot(ckV, ckV));
      if (ckL > 0.0) normal = normalize(normal + (ckU * ckN.x + ckV * ckN.y) * inversesqrt(ckL));
    }
  }`;
}

/**
 * 座艙圖集材質加上細部凹凸。保留既有的著色器修改（夜間泛光、天光），回傳共用貼圖供呼叫端釋放；
 * 找不到材質時回傳 null。
 */
export function applyCockpitDetail(materials: Iterable<THREE.MeshStandardMaterial>, name: string): THREE.DataTexture | null {
  let texture: THREE.DataTexture | null = null;
  for (const mat of materials) {
    if (mat.name !== name || !mat.map) continue;
    texture ??= createDetailTexture();
    const uniform = { value: texture };
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      shader.uniforms.uCockpitDetail = uniform;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uCockpitDetail;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${detailChunk()}`);
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|ckdetail`;
    mat.needsUpdate = true;
  }
  return texture;
}
