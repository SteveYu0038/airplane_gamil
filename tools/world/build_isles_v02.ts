// 產生八座主題島的地形高度與地表分類（虛構地形，無外部資料）。
//
//   npx tsx tools/world/build_isles_v02.ts            產生 region_isl_*_v02.bin 與 world_layout_v18.json
//   npx tsx tools/world/build_isles_v02.ts --only isl_castle --out /tmp/x   只算一座、寫到別處（調整用）
//
// 作法：手繪岸線（tools/world/isles/shapes.ts）→ 平滑與碎形起伏 → 有號距離（陸正海負）→ 依岸型決定岸邊剖面
// → 疊上山丘、山脊、岩塔、沙丘與整地。聚落的水道與平台位置和遊戲內的配置共用 src/sim/isles/sites.ts。
// 岸邊高度由距離連續變化，遊戲以三次內插取樣 50 m 格，因此水線平滑、不會出現階梯。

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { SimplexNoise2D } from '../../src/sim/noise';
import type { P2 } from '../../src/sim/isles/sites';
import { ISLE_SHAPES, type Feature, type IsleShape, type Shape, type ShoreKind } from './isles/shapes';

const WORLD = 'public/world/';
const LAYOUT_IN = 'world_layout_v17.json';
const LAYOUT_OUT = 'world_layout_v18.json';
const COVER = { sea: 0, beach: 1, farmland: 2, urban: 3, forest: 4, alpine: 5, airport: 7 } as const;
/** 分類位元組的最高位元：細部起伏與「森林、高山才有」的原則相反（terrainData.ts 的 RELIEF_FLIP） */
const RELIEF_FLIP = 0x80;

const KINDS: readonly ShoreKind[] = ['b', 'r', 'c', 'd', 'm', 'q', 'v'];
/**
 * 各岸型的剖面：berm 為離岸 s 公尺處的岸邊高度，ramp 為多遠後完全接上內陸地形，
 * slope／shelf 為水下坡度與近岸水深，rough 為岸線碎形起伏的倍率。
 */
const PROFILE: Readonly<Record<ShoreKind, { berm: (s: number) => number; ramp: number; slope: number; shelf: number; rough: number }>> = {
  b: { berm: (s) => 2.8 * (1 - Math.exp(-s / 68)), ramp: 260, slope: 0.028, shelf: 5, rough: 0.35 },
  r: { berm: (s) => 6 * (1 - Math.exp(-s / 32)), ramp: 170, slope: 0.12, shelf: 9, rough: 1 },
  c: { berm: (s) => 14 * (1 - Math.exp(-s / 26)), ramp: 85, slope: 0.32, shelf: 18, rough: 0.9 },
  d: { berm: (s) => 4.6 * smooth(0, 34, s) * (1 - 0.45 * smooth(48, 95, s)), ramp: 130, slope: 0.12, shelf: 5, rough: 0.12 },
  m: { berm: (s) => 1.5 * (1 - Math.exp(-s / 85)), ramp: 330, slope: 0.012, shelf: 1.8, rough: 0.8 },
  q: { berm: (s) => 2.6 * smooth(-8, 34, s), ramp: 75, slope: 0.16, shelf: 5.5, rough: 0 },
  v: { berm: (s) => 6 * (1 - Math.exp(-s / 20)), ramp: 90, slope: 0.25, shelf: 14, rough: 0.2 },
};

const clamp = (v: number, a = 0, b = 1): number => Math.max(a, Math.min(b, v));
function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

interface Sample {
  x: number;
  z: number;
  kind: number;
}

/** 控制點 → 平滑的閉合折線（Catmull-Rom，約每 25 m 一點），岸型取較近的控制點 */
function smoothCoast(coast: IsleShape['coast']): Sample[] {
  const n = coast.length;
  const out: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [coast[(i + n - 1) % n], coast[i], coast[(i + 1) % n], coast[(i + 2) % n]];
    const steps = Math.max(2, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 25));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const f = (k: 0 | 1): number => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      out.push({ x: f(0), z: f(1), kind: KINDS.indexOf((t < 0.5 ? b : c)[2]) });
    }
  }
  return out;
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): { d: number; t: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1));
  return { d: Math.hypot(px - ax - dx * t, pz - az - dz * t), t };
}

/** 多邊形的有號距離（內部為正） */
function polySd(poly: readonly (readonly [number, number])[], x: number, z: number): number {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j];
    const [bx, bz] = poly[i];
    d = Math.min(d, segDist(x, z, ax, az, bx, bz).d);
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside ? d : -d;
}

/** 形狀的有號距離（內部為正） */
function shapeSd(s: Shape, x: number, z: number): number {
  if ('circle' in s) return s.r - Math.hypot(x - s.circle[0], z - s.circle[1]);
  if ('poly' in s) return polySd(s.poly, x, z);
  let best = -Infinity;
  for (let i = 0; i + 1 < s.path.length; i++) {
    const [a, b] = [s.path[i], s.path[i + 1]];
    const { d, t } = segDist(x, z, a[0], a[1], b[0], b[1]);
    best = Math.max(best, mix(a[2] ?? s.half ?? 30, b[2] ?? s.half ?? 30, t) - d);
  }
  return best;
}

export interface IsleGrid {
  ox: number;
  oz: number;
  sp: number;
  cols: number;
  rows: number;
  /** 島中心的世界座標 */
  cx: number;
  cz: number;
  airport?: { x: number; z: number; heading: number; y: number; along: P2; cross: P2 };
}

/** 依島的定義計算整個格網；回傳高度（公尺）與地表分類 */
export function buildIsle(shape: IsleShape, g: IsleGrid): { heights: Float32Array; cover: Uint8Array } {
  const n1 = new SimplexNoise2D(shape.seed * 7919 + 1);
  const n2 = new SimplexNoise2D(shape.seed * 7919 + 2);
  const fbm = (x: number, z: number, oct: number): number => n2.fbm(x, z, oct);
  const coast = shape.coast.length ? smoothCoast(shape.coast) : [];
  const poly = coast.map((c) => [c.x, c.z] as const);
  const heights = new Float32Array(g.cols * g.rows);
  const cover = new Uint8Array(g.cols * g.rows);
  const w = new Float64Array(KINDS.length);

  /** 距場站的距離（世界座標） */
  const airfield = (x: number, z: number): number => {
    const a = g.airport;
    if (!a) return Infinity;
    const t = (a.heading * Math.PI) / 180;
    const [fx, fz] = [Math.sin(t), -Math.cos(t)];
    const [dx, dz] = [x + g.cx - a.x, z + g.cz - a.z];
    const [al, cr] = [dx * fx + dz * fz, -dx * fz + dz * fx];
    return Math.hypot(Math.max(0, a.along[0] - al, al - a.along[1]), Math.max(0, a.cross[0] - cr, cr - a.cross[1]));
  };

  /** 岸線的有號距離與各岸型權重 */
  const shore = (px: number, pz: number): number => {
    w.fill(0);
    let sd = -Infinity;
    if (coast.length) {
      let rough = 0;
      let sum = 0;
      for (const c of coast) {
        const d2 = (px - c.x) ** 2 + (pz - c.z) ** 2;
        const k = 1 / (d2 + 900) ** 2.5;
        w[c.kind] += k;
        rough += k * PROFILE[KINDS[c.kind]].rough;
        sum += k;
      }
      rough /= sum;
      for (let i = 0; i < w.length; i++) w[i] /= sum;
      // 碎形起伏：約 520 m 與 210 m 兩種尺度，沿岸型的粗糙度縮放；機場附近減弱
      const calm = rough * smooth(100, 420, airfield(px, pz));
      const wx = (n1.noise2D(px / 520, pz / 520) * 70 + n1.noise2D(px / 210 + 9, pz / 210) * 36) * calm;
      const wz = (n1.noise2D(px / 520 + 31, pz / 520) * 70 + n1.noise2D(px / 210, pz / 210 + 17) * 36) * calm;
      sd = polySd(poly, px + wx, pz + wz);
    }
    const blend = (s: Shape, d: number, next: number): void => {
      // 新形狀決定最近的岸線時，岸型改用它的；相近時依距離混合
      const k = 1 - smooth(0, 60, Math.abs(d - next));
      const i = KINDS.indexOf(s.kind);
      const take = d === next ? 0.5 + 0.5 * (1 - k) : 0.5 * k;
      for (let j = 0; j < w.length; j++) w[j] *= 1 - take;
      w[i] += take;
    };
    const warp = (s: Shape): readonly [number, number] => {
      const r = s.rough ?? 0.6;
      if (!r) return [px, pz];
      return [px + (n1.noise2D(px / 330, pz / 330 + 5) * 55 + n1.noise2D(px / 140, pz / 140) * 26) * r, pz + (n1.noise2D(px / 330 + 13, pz / 330) * 55 + n1.noise2D(px / 140 + 3, pz / 140) * 26) * r];
    };
    for (const s of shape.adds) {
      const d = shapeSd(s, ...warp(s));
      const m = Math.max(sd, d);
      if (d > sd - 60) blend(s, d, m);
      if (sd === -Infinity) w[KINDS.indexOf(s.kind)] = 1;
      sd = m;
    }
    for (const s of shape.cuts) {
      const d = -shapeSd(s, ...warp(s));
      const m = Math.min(sd, d);
      if (d < sd + 60) blend(s, d, m);
      sd = m;
    }
    let sum = 0;
    for (const v of w) sum += v;
    for (let i = 0; i < w.length; i++) w[i] /= sum || 1;
    return sd;
  };

  const feature = (f: Feature, h: number, x: number, z: number): number => {
    if ('pad' in f) return mix(f.y, h, smooth(f.r, f.r + f.blend, Math.hypot(x - f.pad[0], z - f.pad[1])));
    if ('padPoly' in f) return mix(f.y, h, smooth(0, f.blend, -polySd(f.padPoly, x, z)));
    if ('fan' in f) {
      const [dx, dz] = [x - f.fan[0], z - f.fan[1]];
      const az = (Math.atan2(dx, -dz) * 180) / Math.PI;
      const r = Math.hypot(dx, dz);
      const t = clamp((r - f.foot) / (f.crest - f.foot));
      const out = Math.max(f.arc[0] - az, az - f.arc[1], 0);
      const k = (1 - smooth(0, f.blend, out)) * (1 - smooth(f.crest, f.crest + 220, r));
      return mix(h, mix(f.y[0], f.y[1], t), k);
    }
    if ('tower' in f) {
      const d = Math.hypot(x - f.tower[0], z - f.tower[1]) * (1 + 0.16 * n1.noise2D(x / 60, z / 60));
      const t = 1 - smooth(f.r * 0.42, f.r, d);
      return h + (f.h - h) * t * (0.9 + 0.1 * n1.noise2D(x / 45 + 3, z / 45));
    }
    let k: number;
    let top: number;
    let q: number;
    if ('hill' in f) {
      const t = ((f.turn ?? 0) * Math.PI) / 180;
      const [dx, dz] = [x - f.hill[0], z - f.hill[1]];
      q = Math.hypot((dx * Math.cos(t) + dz * Math.sin(t)) / f.r[0], (-dx * Math.sin(t) + dz * Math.cos(t)) / f.r[1]);
      top = f.h;
    } else {
      q = Infinity;
      top = 0;
      let sum = 0;
      for (let i = 0; i + 1 < f.ridge.length; i++) {
        const [a, b] = [f.ridge[i], f.ridge[i + 1]];
        const { d, t } = segDist(x, z, a[0], a[1], b[0], b[1]);
        q = Math.min(q, d / f.w);
        const c = 1 / (d + 20) ** 3;
        top += mix(a[2], b[2], t) * c;
        sum += c;
      }
      top /= sum;
    }
    q *= 1 + (f.rough ?? 0.2) * 0.55 * fbm(x / 420, z / 420, 3);
    if (q >= 1) return h;
    k = (0.5 + 0.5 * Math.cos(Math.PI * q)) ** (f.p ?? 1);
    // 山脊與溪谷的褶皺
    const fold = 1 - (f.rough ?? 0.2) * 0.42 * Math.abs(fbm(x / 300 + 7, z / 300, 4)) * 2 * smooth(0, 0.35, q);
    return h + top * k * fold;
  };

  const duneAt = (x: number, z: number): number => {
    const d = shape.dunes;
    if (!d) return 0;
    const t = (d.dir * Math.PI) / 180;
    const [ux, uz] = [Math.sin(t), -Math.cos(t)];
    const bend = n1.noise2D(x / 900, z / 900) * 210 + n1.noise2D(x / 380, z / 380) * 80;
    const u = (((x * ux + z * uz + bend) / d.len) % 1 + 1) % 1;
    // 迎風坡緩、背風坡陡
    const prof = u < 0.72 ? smooth(0, 1, u / 0.72) : 1 - smooth(0, 1, (u - 0.72) / 0.28);
    const amp = 0.35 + 0.65 * smooth(-0.35, 0.5, n1.noise2D(x / 1100 + 5, z / 1100));
    let keep = 1;
    for (const k of d.keep) keep *= smooth(k.r, k.r + 260, Math.hypot(x - k.c[0], z - k.c[1]));
    return d.h * prof * amp * keep;
  };

  for (let i = 0; i < g.rows; i++) {
    for (let j = 0; j < g.cols; j++) {
      const x = g.ox + j * g.sp - g.cx;
      const z = g.oz + i * g.sp - g.cz;
      const sd = shore(x, z);
      const af = airfield(x, z);
      // 內陸地形
      let base = shape.plain + shape.roll * (0.75 * fbm(x / 900, z / 900, 4) + 0.35 * fbm(x / 260 + 3, z / 260, 3));
      base = Math.max(base, 1.9) + duneAt(x, z);
      const pads: Feature[] = [];
      for (const f of shape.features) {
        if ('pad' in f || 'padPoly' in f || 'fan' in f || pads.length) pads.push(f);
        else base = feature(f, base, x, z);
      }
      let h = 0;
      if (sd >= 0) {
        for (let k = 0; k < KINDS.length; k++) {
          if (w[k] < 1e-4) continue;
          const p = PROFILE[KINDS[k]];
          h += w[k] * mix(p.berm(sd), base, smooth(0, p.ramp, sd));
        }
        // 整地以陸地高度為準，再依離岸距離收斂到水線
        let y = h;
        for (const f of pads) y = feature(f, y, x, z);
        h = mix(h, y, smooth(0, 40, sd));
      } else {
        for (let k = 0; k < KINDS.length; k++) {
          if (w[k] < 1e-4) continue;
          const p = PROFILE[KINDS[k]];
          h -= w[k] * p.shelf * (1 - Math.exp((p.slope * sd) / p.shelf));
        }
        h = mix(h, -46, smooth(420, 1500, -sd));
      }
      const reef = shape.reef;
      if (reef && sd < 0) {
        // 環礁：礁台淺而平，外側急降、內側緩降到潟湖，潟湖內有零星珊瑚礁頭
        const rr = Math.hypot(x / reef.a, z / reef.b);
        const off = (rr - 1) * ((reef.a + reef.b) / 2) + n1.noise2D(x / 420, z / 420) * 55;
        const flat = -1.15 + 0.45 * n1.noise2D(x / 130, z / 130);
        const lagoon = -reef.lagoon * (0.75 + 0.35 * n1.noise2D(x / 600, z / 600)) + 5 * smooth(0.6, 0.9, n1.noise2D(x / 120 + 8, z / 120));
        const inner = mix(flat, lagoon, smooth(reef.flat * 0.25, reef.flat * 1.25, -off));
        const y = off < 0 ? inner : mix(flat, -46, smooth(reef.flat * 0.55, reef.flat * 1.5, off));
        const near = smooth(0, 90, -sd);
        h = mix(Math.max(h, flat), y, near);
      }
      // 機場：場站外緣維持機場高度，再漸變到新地形
      if (g.airport && sd > 0) h = mix(g.airport.y, h, smooth(90, 460, af));
      const k = i * g.cols + j;
      heights[k] = h;

      // 地表分類
      const edge = n1.noise2D(x / 160, z / 160) * 0.22 + n1.noise2D(x / 60, z / 60) * 0.1;
      const inside = (list: readonly { c: P2; r: number }[]): boolean => list.some((q) => Math.hypot(x - q.c[0], z - q.c[1]) < q.r * (1 + edge));
      const sandy = w[KINDS.indexOf('b')] + (shape.id === 'isl_atoll' ? 1 : 0);
      let c: number;
      if (h < 0) c = COVER.sea;
      else if (g.airport && af <= 60) c = COVER.airport;
      else if (h < 1.9 && sandy > 0.5 && sd < 130) c = COVER.beach;
      else if (inside(shape.cover.town)) c = COVER.urban;
      else if (inside(shape.cover.forest)) c = COVER.forest;
      else if (shape.cover.base === 'sand' && !inside(shape.cover.farm)) c = COVER.beach;
      else if (inside(shape.cover.farm) || shape.cover.base === 'farm') c = COVER.farmland;
      else if (shape.cover.base === 'forest') c = COVER.forest;
      else c = COVER.alpine;
      cover[k] = c;
    }
  }
  // 坡度：陡坡不耕作；細部起伏只留在聚落以外的坡地
  for (let i = 1; i < g.rows - 1; i++) {
    for (let j = 1; j < g.cols - 1; j++) {
      const k = i * g.cols + j;
      const s = Math.hypot(heights[k + 1] - heights[k - 1], heights[k + g.cols] - heights[k - g.cols]) / (2 * g.sp);
      if (cover[k] === COVER.farmland && s > 0.24) cover[k] = shape.cover.base === 'forest' ? COVER.forest : COVER.alpine;
      const x = g.ox + j * g.sp - g.cx;
      const z = g.oz + i * g.sp - g.cz;
      const town = shape.cover.town.some((q) => Math.hypot(x - q.c[0], z - q.c[1]) < q.r * 1.25);
      if ((cover[k] === COVER.forest || cover[k] === COVER.alpine) && town) cover[k] |= RELIEF_FLIP;
    }
  }
  return { heights, cover };
}

if (process.argv[1]?.endsWith('build_isles_v02.ts')) {
  const arg = (k: string): string | undefined => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
  const only = arg('--only');
  const out = arg('--out');
  const dir = out ? `${out}/` : WORLD;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const layout = JSON.parse(readFileSync(WORLD + LAYOUT_IN, 'utf8')) as any;
  for (const shape of ISLE_SHAPES) {
    if (only && shape.id !== only) continue;
    const region = layout.regions.find((r: { id: string }) => r.id === shape.id);
    const isle = layout.islands.find((r: { region: string }) => r.region === shape.id);
    const a = layout.airports.find((r: { region?: string }) => r.region === shape.id);
    const { origin_x: ox, origin_z: oz, spacing_m: sp, cols, rows } = region.grid;
    const { heights, cover } = buildIsle(shape, {
      ox, oz, sp, cols, rows, cx: isle.x, cz: isle.z,
      airport: a && { x: a.x, z: a.z, heading: a.heading_deg, y: a.elevation_m, along: a.site?.along ?? [-a.length_m / 2 - 350, a.length_m / 2 + 350], cross: a.site?.cross ?? [-130, 520] },
    });
    const raw = new Uint16Array(heights.length);
    for (let i = 0; i < raw.length; i++) raw[i] = Math.round((heights[i] + 100) * 10);
    const files = { h: `region_${shape.id}_height_v02.bin`, c: `region_${shape.id}_landcover_v02.bin` };
    writeFileSync(dir + files.h, new Uint8Array(raw.buffer));
    writeFileSync(dir + files.c, cover);
    if (!out) for (const f of [region.height_file, region.landcover_file]) if (f !== files.h && f !== files.c) rmSync(WORLD + f, { force: true });
    region.height_file = files.h;
    region.landcover_file = files.c;
    region.version = `region_${shape.id}_v02`;
    region.projection.note = '虛構島嶼：地形由 tools/world/build_isles_v02.ts 程序化產生，非真實地理';
    delete isle.placements;
    delete isle.kit;
    const top = heights.reduce((m, v) => Math.max(m, v), -99);
    console.log(shape.id, 'max', top.toFixed(1));
  }
  if (!only) {
    writeFileSync(dir + LAYOUT_OUT, JSON.stringify(layout));
    if (!out) rmSync(WORLD + LAYOUT_IN);
  }
}
