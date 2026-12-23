import * as THREE from 'three';
import { nightUniforms } from './night/nightLights';

/**
 * 停放客機塗裝（第五輪第二批）：貼圖只有中性底色、窗門、接縫與髒污，塗裝在片段著色器內依機身座標
 * （公尺：x＝左右、y＝離地高、z＝距機鼻）即時計算，八種塗裝不需要各自的貼圖，近看線條仍銳利。
 *
 * 航空公司名稱、配色與標誌全部虛構，不對應任何真實業者（撞名檢查見 docs/apron-fleet-r5.md，需驗證）。
 */
export interface ParkedLivery {
  /** 機身標題；空字串＝無標題 */
  name: string;
  primary: number;
  secondary: number;
  /** 0＝尾翼色塊斜向延伸到後機身、1＝窗下腰線、2＝機腹色塊、3＝後機身斜紋、4＝整機單色 */
  pattern: 0 | 1 | 2 | 3 | 4;
  /** 尾翼標誌：0＝波浪、1＝日輪、2＝葉形、3＝斜紋、4＝圓環 */
  emblem: 0 | 1 | 2 | 3 | 4;
  /** 發動機罩是否塗主色 */
  paintedEngine: boolean;
}

/** 虛構塗裝；primary 同時是遠景模型的尾翼與發動機罩顏色 */
export const PARKED_LIVERIES: readonly ParkedLivery[] = [
  { name: 'KUROSHIO WINGS', primary: 0x1f4e8c, secondary: 0x6fb7dd, pattern: 0, emblem: 0, paintedEngine: true },
  { name: 'VERMILION AIR', primary: 0x9c2f3a, secondary: 0xe0a24a, pattern: 1, emblem: 1, paintedEngine: false },
  { name: 'VERDANTA', primary: 0x2e7d5b, secondary: 0xa9cf5a, pattern: 2, emblem: 2, paintedEngine: true },
  { name: 'AMBERLINE', primary: 0xd9822b, secondary: 0x7a2f1c, pattern: 3, emblem: 3, paintedEngine: true },
  { name: 'STRATELLE', primary: 0x5a4a8a, secondary: 0xd9c7ee, pattern: 4, emblem: 4, paintedEngine: true },
  { name: 'TEALBAY AIR', primary: 0x2a9db5, secondary: 0x174a63, pattern: 0, emblem: 0, paintedEngine: false },
  { name: '', primary: 0x3a4048, secondary: 0x9aa3ab, pattern: 1, emblem: 3, paintedEngine: false },
  { name: 'HIBISCUS AIR', primary: 0xb58a2a, secondary: 0x9e2f4c, pattern: 2, emblem: 1, paintedEngine: true },
];

/** 貼圖圖集版面（像素：x、y、寬、高，原點左上），與 tools/blender/apron_fleet_atlas.py 的 RECT 相同（單元測試核對） */
export const FLEET_ATLAS = {
  size: [4096, 2048],
  fus: [0, 0, 4096, 700],
  fin: [1716, 716, 780, 760],
  nac: [3308, 716, 788, 660],
  wl: [1716, 1492, 390, 540],
} as const;

/** 停放客機模型 extras.dims（公尺；距機鼻、離地高） */
export interface AircraftDims {
  length: number;
  belly: number;
  top: number;
  radius: number;
  /** 垂直尾翼：前緣、後緣距機鼻，下緣、上緣離地高 */
  fin: readonly [number, number, number, number];
}

/** 標題貼圖每列的寬高比（1024 × 128） */
const TITLE_ASPECT = 8;

/** 機身標題貼圖：每列一家，白字；著色器取紅色通道當遮罩 */
export function createTitleAtlas(): THREE.Texture {
  if (typeof document === 'undefined') return new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 1024;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1024, 1024);
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  PARKED_LIVERIES.forEach((l, i) => {
    g.font = `${i % 2 ? 'italic ' : ''}700 104px "Helvetica Neue", Arial, "Liberation Sans", sans-serif`;
    const w = g.measureText(l.name).width;
    g.save();
    g.translate(8, i * 128 + 68);
    g.scale(Math.min(1, 1004 / Math.max(w, 1)), 1);
    g.fillText(l.name, 0, 0);
    g.restore();
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.anisotropy = 8;
  return tex;
}

const inRect = (r: readonly number[]) => {
  const [W, H] = FLEET_ATLAS.size;
  const f = (v: number) => v.toFixed(5);
  return `step(${f(r[0] / W)}, lvUv.x) * step(lvUv.x, ${f((r[0] + r[2]) / W)}) * step(${f(r[1] / H)}, lvUv.y) * step(lvUv.y, ${f((r[1] + r[3]) / H)})`;
};

const LIVERY_FRAGMENT = /* glsl */ `
  float lvWindow = diffuseColor.a;
  diffuseColor.a = 1.0;
  {
    vec2 lvUv = vMapUv;
    int lvI = int(vLivery + 0.5);
    vec3 lvA = uLivA[lvI];
    vec3 lvB = uLivB[lvI];
    vec4 lvS = uLivS[lvI];
    vec3 lvBase = vec3(0.81);
    vec3 lvCol = lvBase;
    float lvR = uAcDim.w;
    float lvL = uAcDim.x;
    float lvCy = uAcDim.y + lvR;
    float d = vAcPos.z;
    float h = (vAcPos.y - lvCy) / lvR;
    float aa = max(fwidth(d), fwidth(vAcPos.y)) + 1e-4;
    float isFus = ${inRect(FLEET_ATLAS.fus)};
    float isFin = ${inRect(FLEET_ATLAS.fin)};
    float isNac = ${inRect(FLEET_ATLAS.nac)};
    float isWl = ${inRect(FLEET_ATLAS.wl)};
    if (isFus > 0.5) {
      float e;
      if (lvS.x < 0.5) {
        // 尾翼色塊沿垂尾前緣的延伸線切到後機身，前方一條副色細帶
        e = d - (0.715 * lvL + (vAcPos.y - lvCy) * 1.25);
        lvCol = mix(lvCol, lvB, lvEdge(e + 0.16 * lvR, aa) * (1.0 - lvEdge(e + 0.02 * lvR, aa)) + lvEdge(e + 0.42 * lvR, aa) * (1.0 - lvEdge(e + 0.30 * lvR, aa)));
        lvCol = mix(lvCol, lvA, lvEdge(e, aa));
      } else if (lvS.x < 1.5) {
        // 窗下腰線：主色寬帶＋副色細線，往機尾上揚接到垂尾
        float rise = smoothstep(0.62, 1.0, d / lvL);
        float c = lvR * (-0.17 + 0.95 * rise * rise);
        float y = vAcPos.y - lvCy - c;
        float w = lvR * (0.10 + 0.55 * rise);
        lvCol = mix(lvCol, lvA, lvEdge(y + w, aa) * (1.0 - lvEdge(y - w, aa)));
        lvCol = mix(lvCol, lvB, lvEdge(y + w + 0.15 * lvR, aa) * (1.0 - lvEdge(y + w + 0.08 * lvR, aa)));
      } else if (lvS.x < 2.5) {
        // 機腹色塊：下緣自機鼻起，往機尾上揚
        float k = max(0.0, d / lvL - 0.40) / 0.60;
        e = lvR * (-0.40 + 0.10 * smoothstep(0.0, 0.12, d / lvL) + 1.45 * k * k) - (vAcPos.y - lvCy);
        lvCol = mix(lvCol, lvB, lvEdge(e + 0.09 * lvR, aa));
        lvCol = mix(lvCol, lvBase, lvEdge(e + 0.035 * lvR, aa));
        lvCol = mix(lvCol, lvA, lvEdge(e, aa));
      } else if (lvS.x < 3.5) {
        // 後機身三道漸寬斜紋
        e = d - (0.66 * lvL + (vAcPos.y - lvCy) * 1.1);
        lvCol = mix(lvCol, lvA, lvEdge(e, aa) * (1.0 - lvEdge(e - 0.20 * lvR, aa)));
        lvCol = mix(lvCol, lvB, lvEdge(e - 0.45 * lvR, aa) * (1.0 - lvEdge(e - 0.85 * lvR, aa)));
        lvCol = mix(lvCol, lvA, lvEdge(e - 1.10 * lvR, aa));
      } else {
        // 整機單色、機腹淺灰
        lvCol = mix(lvA, vec3(0.55), 1.0 - lvEdge(h + 0.62, fwidth(h) + 1e-4));
        lvCol = mix(lvCol, lvB, lvEdge(h + 0.62, fwidth(h) + 1e-4) * (1.0 - lvEdge(h + 0.56, fwidth(h) + 1e-4)));
      }
      // 機身標題：窗線上方；左舷由機鼻往機尾讀，右舷反向
      float t = (lvUv.y * ${FLEET_ATLAS.size[1].toFixed(1)} - 2.0) / ${(FLEET_ATLAS.fus[3] - 4).toFixed(1)};
      float th = 0.42 * lvR;
      vec2 q = vec2((d - uTitle.x) / (th * ${TITLE_ASPECT.toFixed(1)}), (t - 0.322) * 3.14159 * lvR / th + 0.5);
      if (vAcPos.x > 0.0) q.x = 1.0 - q.x;
      vec2 ts = vec2(q.x, (float(lvI) + clamp(q.y, 0.03, 0.97)) / 8.0);
      float ink = texture2D(uTitles, ts).r;
      ink *= step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
      lvCol = mix(lvCol, lvS.x > 3.5 ? vec3(0.86) : lvA, ink);
    }
    if (isFin + isWl > 0.5) {
      lvCol = lvA;
      if (isFin > 0.5) {
        vec2 f = vec2((d - uFin.x) / (uFin.y - uFin.x), (vAcPos.y - uFin.z) / (uFin.w - uFin.z));
        float H = uFin.w - uFin.z;
        // 尾翼根部的副色斜帶
        float g = f.y - 0.16 + (f.x - 0.5) * 0.22;
        float ga = fwidth(g) + 1e-4;
        if (lvS.x < 1.5 || lvS.x > 2.5) lvCol = mix(lvCol, lvB, lvEdge(-g, ga) * lvEdge(g + 0.045, ga));
        vec2 p = vec2((d - mix(uFin.x, uFin.y, 0.70)) , vAcPos.y - mix(uFin.z, uFin.w, 0.58)) / (H * 0.17);
        if (vAcPos.x > 0.0) p.x = -p.x;
        float pa = fwidth(p.x) + fwidth(p.y) + 1e-4;
        lvCol = mix(lvCol, lvS.y > 0.5 && lvS.y < 1.5 ? lvB : vec3(0.84), lvEmblem(p, lvS.y, pa));
      }
    }
    if (isNac > 0.5) lvCol = mix(lvBase, lvA, lvS.z);
    diffuseColor.rgb *= min(lvCol / lvBase, vec3(1.15));
  }
`;

const LIVERY_PARS = /* glsl */ `
varying vec3 vAcPos;
varying float vLivery;
uniform vec3 uLivA[8];
uniform vec3 uLivB[8];
uniform vec4 uLivS[8];
uniform vec4 uAcDim;
uniform vec4 uFin;
uniform vec4 uTitle;
uniform sampler2D uTitles;
uniform float uAcNight;
float lvEdge(float x, float a) { return clamp(x / a + 0.5, 0.0, 1.0); }
// 尾翼標誌（以標誌半徑為 1 的座標）
float lvEmblem(vec2 p, float kind, float a) {
  float r = length(p);
  if (kind < 0.5) {                                    // 波浪：圓形內三道
    float w = 0.0;
    for (int i = 0; i < 3; i++) {
      float y = p.y + 0.52 - float(i) * 0.48 - 0.16 * sin(p.x * 3.6 + float(i) * 0.9);
      w = max(w, lvEdge(0.13 - abs(y), a));
    }
    return w * lvEdge(1.0 - r, a);
  }
  if (kind < 1.5) {                                    // 日輪：圓心＋十二道光芒
    float t = atan(p.y, p.x) * 12.0 / 6.28318;
    float ray = lvEdge(0.26 - abs(fract(t) - 0.5), a / max(r, 0.2) * 1.9) * lvEdge(r - 0.66, a) * lvEdge(1.05 - r, a);
    return max(lvEdge(0.55 - r, a), ray);
  }
  if (kind < 2.5) {                                    // 葉形：兩圓交集，中脈留空
    vec2 q = vec2(p.x * 0.7071 + p.y * 0.7071, -p.x * 0.7071 + p.y * 0.7071);
    float leaf = min(1.32 - length(q - vec2(0.0, 0.82)), 1.32 - length(q + vec2(0.0, 0.82)));
    return lvEdge(leaf, a) * (1.0 - lvEdge(0.05 - abs(q.y), a) * lvEdge(0.75 - q.x, a));
  }
  if (kind < 3.5) {                                    // 斜紋：平行四邊形三道
    float x = p.x + p.y * 0.55;
    float s = 0.0;
    for (int i = 0; i < 3; i++) s = max(s, lvEdge(0.17 - abs(x - (float(i) - 1.0) * 0.55), a));
    return s * lvEdge(0.72 - abs(p.y), a);
  }
  return max(lvEdge(0.17 - abs(r - 0.86), a), lvEdge(0.40 - r, a));   // 圓環＋圓心
}
`;

const linear = (hex: number) => {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
};

/**
 * 安裝到停放客機材質（M_ACFT_N／W）：幾何需有逐實例屬性 aLivery（塗裝序號）。
 * 夜間：底色貼圖 alpha 為窗光遮罩；另加少量停機坪照明，避免整架全黑（強度為遊戲設定）。
 */
export function applyParkedLivery(mat: THREE.MeshStandardMaterial, dims: AircraftDims, titles: THREE.Texture): void {
  const uniforms = {
    uLivA: { value: PARKED_LIVERIES.map((l) => linear(l.primary)) },
    uLivB: { value: PARKED_LIVERIES.map((l) => linear(l.secondary)) },
    uLivS: { value: PARKED_LIVERIES.map((l) => new THREE.Vector4(l.pattern, l.emblem, l.paintedEngine ? 1 : 0, 0)) },
    uAcDim: { value: new THREE.Vector4(dims.length, dims.belly, dims.top, dims.radius) },
    uFin: { value: new THREE.Vector4(...dims.fin) },
    /** x＝標題前緣距機鼻：第一道登機門之後（窄體門中心 5.2 m、廣體 7.6 m） */
    uTitle: { value: new THREE.Vector4(dims.length < 50 ? 6.05 : 9.5, 0, 0, 0) },
    uTitles: { value: titles },
    uAcNight: nightUniforms.uNight,
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLivery;\nvarying float vLivery;\nvarying vec3 vAcPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vAcPos = position;\n  vLivery = aLivery;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIVERY_PARS}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${LIVERY_FRAGMENT}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  totalEmissiveRadiance += (vec3(1.0, 0.84, 0.62) * lvWindow * 0.9 + diffuseColor.rgb * vec3(1.0, 0.93, 0.82) * 0.035) * uAcNight;`
      );
  };
  mat.customProgramCacheKey = () => 'parked-livery';
  mat.needsUpdate = true;
}
