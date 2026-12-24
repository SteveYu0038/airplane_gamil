/**
 * 第七輪第二批：山區地面的分布規則（純函式，便於測試）。
 *
 * 著色器（terrainMountain.ts）逐像素判斷岩壁、裸地與林色；樹木（vegetation/）與岩塊模型（cliffs/）
 * 在 CPU 端用同一組公式，樹才不會長在畫出岩壁的地方、岩塊也只出現在岩壁上。
 * 兩邊的雜訊函式相同，GPU 為 float32，數值誤差約 1%。
 *
 * 遊戲世界水平 0.5 倍、垂直 0.8 倍，坡度（高差／水平距離）為實際的 1.6 倍。
 * 門檻與顏色為視覺調校值，需驗證。
 */

/** 遊戲坡度／實際坡度 */
export const SLOPE_EXAGGERATION = 0.8 / 0.5;

/** 大理岩與片麻岩出露範圍（太魯閣至清水斷崖）的概略中心與半徑（世界座標，公尺） */
export const MARBLE_ZONE = { x: 17500, z: 50500, radiusM: 12000 } as const;

/** 岩壁開始出現的坡度（遊戲座標）與各項調整 */
export const ROCK = {
  slope: 1.9,
  marble: 0.42,
  /** 低海拔的陡崖（臨海、峽谷）較常裸露 */
  low: 0.2,
  /** 影像看得到裸露 */
  bare: 0.45,
  /** 高山 */
  alpine: 0.45,
  patchNoise: 0.95,
  streakNoise: 0.9,
  fade0: -0.1,
  fade1: 0.55,
} as const;

/** 林色（線性）：低海拔闊葉林、針葉林帶、高山箭竹與灌叢 */
export const LEAF = {
  low: [0.044, 0.084, 0.026],
  high: [0.044, 0.089, 0.038],
  alpine: [0.098, 0.102, 0.048],
} as const;

/**
 * 低地荒地的草被（第六輪補修二十）：地面著色（terrainMountain.ts）與灌草叢的種植（vegetation/）共用。
 * 草被 = smoothstep(0.36, 0.64, cover − bare × 裸露程度 ＋ patch × 雜訊)；海岸草地的裸露程度為 coast0 ＋ coast1 × 雜訊。
 */
export const SCRUB = { cover: 0.96, bare: 0.58, patch: 0.8, coast0: 0.08, coast1: 0.5 } as const;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const fract = (v: number) => v - Math.floor(v);
const f32 = Math.fround;

/** 與 terrainDetail.ts 的 tdHash 相同 */
export function tdHash(i: number, j: number): number {
  const m = (v: number) => v - 4096 * Math.floor(v / 4096);
  let a = fract(f32(m(i) * 0.1031));
  let b = fract(f32(m(j) * 0.1031));
  let c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
}

/** 與 terrainDetail.ts 的 tdNoise 相同（0～1） */
export function tdNoise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = x - i;
  const v = y - j;
  const s = u * u * (3 - 2 * u);
  const t = v * v * (3 - 2 * v);
  return mix(mix(tdHash(i, j), tdHash(i + 1, j), s), mix(tdHash(i, j + 1), tdHash(i + 1, j + 1), s), t);
}

export function marbleWeight(x: number, z: number): number {
  return 1 - smooth(0.7, 1, Math.hypot(x - MARBLE_ZONE.x, z - MARBLE_ZONE.z) / MARBLE_ZONE.radiusM);
}

const FOOT_DIRS = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);
/**
 * 臨海崖腳的礫灘與落石帶 0～1（花蓮清水斷崖一帶）：低處、靠海、後方緊接陡崖。
 * 地形頂點（terrainStreamer.ts）、樹木與落石（cliffs/）共用。
 */
export function cliffFoot(x: number, z: number, y: number, height: (x: number, z: number) => number): number {
  if (y < 0.5 || y > 30) return 0;
  const marble = marbleWeight(x, z);
  if (marble <= 0) return 0;
  let steep = 0;
  let sea = false;
  for (const [cx, cz] of FOOT_DIRS) {
    for (const r of [60, 120]) {
      const h = height(x + cx * r, z + cz * r);
      if (h < 0.3) sea = true;
      steep = Math.max(steep, (h - y) / r);
    }
  }
  return sea ? marble * smooth(0.75, 1.15, steep) * (1 - smooth(16, 30, y)) : 0;
}

/** 高山帶（森林界線以上）的比例；n1 為 131 m 尺度的雜訊 */
export const alpineWeight = (y: number, n1: number) => smooth(2350, 2850, y + (n1 - 0.5) * 500);

const LIN = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});
const lin = (v: number) => LIN[Math.max(0, Math.min(255, Math.round(v)))];

export interface MountainCover {
  /** 岩壁覆蓋 0～1 */
  rock: number;
  /** 裸露程度（崩塌地、河床、高山碎石坡）0～1，由影像判斷 */
  bare: number;
  /** 林色（線性 RGB） */
  leaf: [number, number, number];
}

/**
 * 影像顏色（sRGB 0～255）→ 綠色程度與裸露程度：偏暖的亮處是裸地，偏藍的亮斑是影像殘留的雲。
 * slope 為地形斜率、y 為高度：低處山谷平緩而明亮的地方是河床，影像中礫石偏灰綠，放寬綠色與色溫條件；
 * 高山的平緩處是草坡，不放寬
 */
export function classifySlopeColor(r8: number, g8: number, b8: number, slope = 1, y = 0): { green: number; bare: number; lum: number } {
  const r = lin(r8);
  const g = lin(g8);
  const b = lin(b8);
  const lum = Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 1e-3);
  const bed = (1 - smooth(0.22, 0.5, slope)) * (1 - smooth(900, 1300, y));
  const green = smooth(0.02 + 0.17 * bed, 0.22 + 0.15 * bed, (g - Math.max(r, b)) / Math.max(g, 1e-3));
  const bare = (1 - green) * smooth(0.075, 0.16, lum) * smooth(0.02 - 0.27 * bed, 0.16 - 0.21 * bed, (r - b) / lum);
  return { green, bare, lum };
}

/**
 * 山坡上某一點的地面：gx、gz 為地形高度對 x、z 的斜率。
 * sat 為影像顏色（sRGB 0～255），沒有影像時傳 null。
 */
export function mountainCover(x: number, y: number, z: number, gx: number, gz: number, sat: { r: number; g: number; b: number } | null): MountainCover {
  const slope = Math.hypot(gx, gz);
  const c = sat ? classifySlopeColor(sat.r, sat.g, sat.b, slope, y) : { green: 1, bare: 0, lum: 0.068 };
  const n1 = tdNoise(x / 131 + 7, z / 131 + 7);
  const wx = Math.pow(Math.abs(gx) + 1e-3, 3);
  const wz = Math.pow(Math.abs(gz) + 1e-3, 3);
  const st = (tdNoise(z / 38 + 11, y / 210 + 11) * wx + tdNoise(x / 38 + 23, y / 210 + 23) * wz) / (wx + wz);
  const alp = alpineWeight(y, n1);
  const thr =
    ROCK.slope -
    ROCK.marble * marbleWeight(x, z) -
    ROCK.low * (1 - smooth(60, 320, y)) -
    ROCK.bare * c.bare -
    ROCK.alpine * alp +
    (n1 - 0.5) * ROCK.patchNoise +
    (st - 0.5) * ROCK.streakNoise;
  const rock = smooth(ROCK.fade0, ROCK.fade1, slope - thr);
  const high = smooth(1300, 2100, y + (n1 - 0.5) * 500);
  const tone = mix(1, Math.max(0.62, Math.min(1.55, c.lum / 0.068)), 0.55 * c.green);
  const sr = sat ? [lin(sat.r) * 1.15, lin(sat.g) * 0.72, lin(sat.b) * 0.62] : null;
  const leaf = [0, 1, 2].map((i) => {
    let v = mix(LEAF.low[i], LEAF.high[i], high) * tone;
    v = mix(v, LEAF.alpine[i], alp * 0.8);
    // 高山的樹多為深色針葉樹，不跟著草坡變亮
    return sr ? mix(v, sr[i], 0.25 * c.green) : v;
  }) as [number, number, number];
  return { rock, bare: c.bare, leaf };
}

/** 某點的草被程度 0～1（不含小尺度雜訊）；bare 為影像的裸露程度，海岸草地傳 null */
export function grassCover(x: number, z: number, bare: number | null): number {
  const b = bare ?? SCRUB.coast0 + SCRUB.coast1 * tdNoise(x / 131 + 7, z / 131 + 7);
  return smooth(0.36, 0.64, SCRUB.cover - SCRUB.bare * b + SCRUB.patch * (tdNoise(x / 37 + 19, z / 37 + 19) - 0.5));
}
