import { KINMEN, KINMEN_LANE, greatBridge, kinmenMedian, kinmenOffset, type GreatBridge } from '../../sim/greatBridges';
import { curve, footOf, mirror, mirrorEdges, nameStone, overlap, pileCap, railing, stations, strip, wallPier, type BridgeModel, type BuildCtx, type Lod, type Strand } from './bridgeParts';
import { SURF, chamfer, ellipse, place, surf, type Frame, type Surf } from './solid';

/**
 * 金門大橋：五塔六跨的矮塔斜張主橋、三跨變斷面邊橋、等斷面引橋與兩端擋土牆引道。
 * 尺寸依公開資料（docs/bridges-r7.md）；橋塔的曲面、墩柱分叉的方向與鋼索間距為依文字描述推估，需驗證。
 */

/** 分隔護欄寬、欄杆底座寬（m） */
const DIVIDER_M = 0.45;
const CURB_M = 0.35;
/** 懸臂翼板（m） */
const WING_M = 3.25;
/** 樁帽頂面海拔（m）：厚 5 m、底部在最低潮位以下 1 m，平均海面約露出一公尺（需驗證） */
const CAP_TOP_M = 1.2;
const TOWER_TOP_M = KINMEN.towerM;
/** 每側鋼索數與在橋面、橋塔上的位置（m） */
const STAYS = 11;
const stayAlong = (i: number): number => 26 + 6 * i;
const stayUp = (i: number): number => 11.5 + 1.45 * i;

/** 車道右緣：與道路系統的單向路面切齊 */
const laneEdge = (s: number): number => kinmenOffset(s) + KINMEN_LANE.half;

/** 斷面：箱梁、翼板、欄杆座、慢車道、分隔護欄、車道與中央分隔帶 */
function section(ctx: BuildCtx, half: (s: number) => number) {
  const { bridge, level, lod } = ctx;
  return (s: number): Array<readonly [number, number]> => {
    const [y, d, w, m, r] = [level(s), bridge.depth(s), half(s), kinmenMedian(s), laneEdge(s)];
    const web = w - WING_M;
    // 中央：引橋為分向護欄（高 0.8 m），主橋為容納橋塔與鋼索的緣石（高 0.3 m）
    const k = Math.min(1, (m - 0.35) / 1.85);
    const [mh, mt] = [0.8 - 0.5 * k, m - 0.2 + 0.12 * k];
    if (lod === 2) return mirror([[web - 0.12 * d, y - d], [web, y - 0.6], [w, y - 0.3], [w, y + 0.2]]);
    const right: Array<readonly [number, number]> = [
      [web - 0.12 * d, y - d],
      [web, y - 0.62],
      [w, y - 0.32],
      [w, y + 0.22],
      [w - CURB_M, y + 0.22],
      [w - CURB_M, y],
      [r + DIVIDER_M, y],
      ...(lod === 0 ? ([[r + DIVIDER_M - 0.1, y + 0.35]] as const) : []),
      [r + DIVIDER_M - 0.15, y + 0.9],
      [r + 0.15, y + 0.9],
      ...(lod === 0 ? ([[r + 0.1, y + 0.35]] as const) : []),
      [r, y],
      [m, y],
      [mt, y + mh],
    ];
    return mirror(right);
  };
}

function edges(lod: Lod, glow: number): Array<Surf | null> {
  const body = surf(SURF.concrete, 1, glow, 50);
  const wing = surf(SURF.concrete, 0.92, glow * 0.6, 50);
  if (lod === 2) return mirrorEdges([body, wing, body], surf(SURF.asphalt, 1.25), surf(SURF.concrete, 0.8, glow * 0.5, 50));
  const kerb = surf(SURF.concrete, 1.05, 0.12);
  const wall = lod === 0 ? [kerb, kerb, kerb, kerb, kerb] : [kerb, kerb, kerb];
  return mirrorEdges([body, wing, body, kerb, kerb, surf(SURF.paving, 1, 0, 1), ...wall, surf(SURF.asphalt), kerb], kerb, surf(SURF.concrete, 0.8, glow * 0.5, 50));
}

/** 引道擋土牆：斷面同橋面，兩側牆面往下埋入地面 */
function approach(ctx: BuildCtx, from: number, to: number): void {
  const { bridge, solid, level, ground, lod } = ctx;
  const st = stations(bridge, from, to, lod === 0 ? 8 : 24);
  const full = section(ctx, bridge.half);
  solid.sweep(
    st,
    (s) => {
      const f = bridge.at(s);
      const w = bridge.half(s);
      const low = (sg: number) => {
        const p = place(f, 0, w * sg, 0);
        return Math.min(level(s) - 0.5, ground(p[0], p[2]) - 3);
      };
      const top = full(s);
      const n = top.length;
      // 去掉箱梁的兩點，改接到地面
      const right = top.slice(3, n - 3);
      return [[w, low(1)], ...right, [-w, low(-1)]];
    },
    (() => {
      const e = edges(lod, 0);
      const wall = surf(SURF.wall);
      return [wall, ...e.slice(3, e.length - 4), wall, null];
    })()
  );
}

/** 主橋的造型墩：樁帽上由方形漸變為八角形、十角形，再沿橋向分成兩支六角柱 */
function mainPier(ctx: BuildCtx, s: number): void {
  const { bridge, solid, level, lod } = ctx;
  const f = bridge.at(s);
  const top = level(s) - bridge.depth(s) + 0.1;
  const h = top - CAP_TOP_M;
  const y = (t: number) => CAP_TOP_M + h * t;
  pileCap(ctx, f, 10.5, 9.5, CAP_TOP_M, 5);
  const m = surf(SURF.concrete, 1.04, 0, 128 + 40);
  // 投光燈裝在樁帽上往上打：下段最亮，往上漸暗
  const glow = (v: number) => 0.12 + 0.5 * (1 - Math.min(1, Math.max(0, (v - CAP_TOP_M) / h))) ** 1.6;
  // 十點環：方形→八角形→十角形都用同一組頂點漸變；十角形就是兩個共用一邊的六角形
  const ring = (ha: number, hb: number, k: number, flat: number, valley: number): Array<[number, number]> => [
    [ha, -hb * k], [ha, hb * k], [ha * flat, hb], [0, hb - valley], [-ha * flat, hb],
    [-ha, hb * k], [-ha, -hb * k], [-ha * flat, -hb], [0, -hb + valley], [ha * flat, -hb],
  ];
  const [fork, legA, legB, notch] = [0.52, 1.6, 3.25, 0.58];
  solid.loft(
    f,
    [
      { y: y(-0.02), at: ring(3.6, 3.8, 0.97, 0.97, 0) },
      ...(lod < 2 ? [{ y: y(0.12), at: ring(3.45, 3.65, 0.88, 0.86, 0) }, { y: y(0.3), at: ring(3.2, 3.4, 0.7, 0.64, 0) }] : []),
      { y: y(fork), at: ring(legA * 2, legB, notch, 0.5, legB * (1 - notch)) },
    ],
    m,
    { glow }
  );
  for (const sg of [1, -1]) {
    // 分叉處兩支六角柱與下方的十角形完全重合，往上張開
    const hex = (c: number, ha: number, hb: number): Array<[number, number]> => [[c + ha, -hb * notch], [c + ha, hb * notch], [c, hb], [c - ha, hb * notch], [c - ha, -hb * notch], [c, -hb]];
    const steps = lod === 0 ? [0, 0.25, 0.5, 0.75, 1] : [0, 1];
    solid.loft(
      f,
      steps.map((t) => ({ y: y(fork + (1.01 - fork) * t), at: hex(sg * (legA + 2.35 * t ** 1.2), legA - 0.12 * t, legB + 0.4 * t) })),
      m,
      { glow, top: true }
    );
  }
}

const LEN: ReadonlyArray<readonly [number, number]> = [[0, 2.1], [0.2, 2.75], [0.45, 3.1], [0.7, 2.35], [0.88, 1.25], [1, 0.28]];
const OUT: ReadonlyArray<readonly [number, number]> = [[0, 1.2], [0.3, 1.42], [0.6, 1.44], [0.85, 0.95], [1, 0.22]];
const THICK: ReadonlyArray<readonly [number, number]> = [[0, 0.62], [0.5, 0.5], [0.85, 0.42], [1, 0.16]];

/** 橋塔：以高粱穗心為意象的兩片弧形塔身夾著中央鞍座，塔頂收成尖形 */
function tower(ctx: BuildCtx, s: number): void {
  const { bridge, solid, level, lod } = ctx;
  const f: Frame = bridge.at(s);
  const y0 = level(s);
  const m = surf(SURF.tower, 1, 0.8, 0);
  const glow = (y: number) => 1.05 - 0.55 * Math.min(1, Math.max(0, (y - y0) / TOWER_TOP_M));
  const n = [18, 8, 4][lod];
  const sides = [16, 10, 6][lod];
  for (const sg of [1, -1]) {
    solid.loft(
      f,
      Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n;
        return { y: y0 - 0.1 + (TOWER_TOP_M + 0.1) * t, at: ellipse(sides, curve(LEN, t), curve(THICK, t), 0, sg * curve(OUT, t)) };
      }),
      m,
      { smooth: true, top: true, glow }
    );
  }
  // 中央鞍座
  const core = [0, 0.3, 0.6, 0.84].map((t) => ({ y: y0 + TOWER_TOP_M * t, at: chamfer(curve(LEN, t) * 0.5, curve(OUT, t) - curve(THICK, t) * 0.6, 0.1) }));
  solid.loft(f, lod === 2 ? [core[0], core[3]] : core, surf(SURF.tower, 0.8, 0.9, 0), { top: true });
  if (lod > 0) return;
  // 穗粒：兩片塔身之間由下往上漸小的菱形塊，兼作鋼索導管的開口
  for (let i = 0; i < 19; i++) {
    const t = 0.1 + i * 0.043;
    const [a, b] = [curve(LEN, t) * 0.92, curve(OUT, t) - curve(THICK, t) * 0.8];
    const y = y0 + TOWER_TOP_M * t;
    solid.loft(f, [{ y: y - 0.42, at: chamfer(a * 0.62, b, 0.05) }, { y, at: chamfer(a, b, 0.05) }, { y: y + 0.42, at: chamfer(a * 0.62, b, 0.05) }], surf(SURF.tower, 0.92, 1, 0), { top: true, bottom: true });
  }
  // 塔基的警示色防撞座
  solid.box(f, 0, 0, y0, y0 + 0.55, 3.3, 1.95, surf(SURF.concrete, 0.9, 0.3, 0));
}

function strands(b: GreatBridge, level: (s: number) => number): Strand[] {
  const out: Strand[] = [];
  for (const s of KINMEN.towers) {
    const f = b.at(s);
    for (const sg of [1, -1]) {
      for (let i = 0; i < STAYS; i++) {
        const v = s + sg * stayAlong(i);
        const g = b.at(v);
        out.push({ top: place(f, sg * 0.6, 0, level(s) + stayUp(i)), foot: place(g, 0, 0, level(v) + 0.75), r: 0.14, glow: [1, 0.55], tone: 0 });
      }
    }
  }
  return out;
}

function build(ctx: BuildCtx, s0: number, s1: number): Array<() => void> {
  const { bridge, solid, level, lod } = ctx;
  const [a, b] = KINMEN.abutments;
  const [m0, m1] = [KINMEN.mid - KINMEN.mainHalfM, KINMEN.mid + KINMEN.mainHalfM];
  const tasks: Array<() => void> = [];
  const half = bridge.half;
  const girder = overlap(a, b, s0, s1);
  if (girder) {
    const curved = girder[1] > m0 - 370 && girder[0] < m1 + 370;
    const step = [curved ? 8 : 16, curved ? 20 : 40, curved ? 50 : 120][lod];
    const inMain = girder[1] > m0 && girder[0] < m1;
    tasks.push(() => {
      const st = stations(bridge, girder[0], girder[1], step);
      const e = edges(lod, inMain ? 0.11 : 0.05);
      solid.sweep(st, section(ctx, half), e, { cap: girder[0] <= a + 1 || girder[1] >= b - 1 });
    });
  }
  for (const [from, to] of [[0, a], [b, bridge.length]]) {
    const o = overlap(from, to, s0, s1);
    if (o) tasks.push(() => approach(ctx, o[0], o[1]));
  }
  // 橋緣燈帶
  tasks.push(() => strip(ctx, stations(bridge, s0, s1, [16, 40, 120][lod]), (s) => half(s) + 0.03, -0.14, 0.06, surf(SURF.led, 1, 1, 0)));
  if (lod === 0) {
    const n = Math.ceil((s1 - s0) / 160);
    for (let i = 0; i < n; i++) {
      const [p, q] = [s0 + ((s1 - s0) * i) / n, s0 + ((s1 - s0) * (i + 1)) / n];
      tasks.push(() => railing(ctx, p, q, (s) => half(s) - CURB_M / 2, 0.22, [0.55, 0.9, 1.35], 2.5, surf(SURF.steel, 1, 0, 0)));
    }
  } else if (lod === 1) {
    tasks.push(() => strip(ctx, stations(bridge, s0, s1, 40), (s) => half(s) - CURB_M / 2, 1.2, 1.38, surf(SURF.steel, 0.9, 0, 0)));
  }
  const towers: readonly number[] = KINMEN.towers;
  for (const p of bridge.piers) {
    if (p.s < s0 || p.s >= s1) continue;
    if (p.kind === 'main') {
      tasks.push(() => mainPier(ctx, p.s), () => tower(ctx, p.s));
      continue;
    }
    const big = p.s > m0 - 300 && p.s < m1 + 300;
    tasks.push(() => {
      const f = bridge.at(p.s);
      const top = level(p.s) - bridge.depth(p.s) - 0.5;
      const deep = ctx.ground(f.x, f.z) < 0.6;
      if (deep) pileCap(ctx, f, big ? 6.5 : 4.6, big ? 7.5 : 5.6, CAP_TOP_M, 4);
      wallPier(ctx, f, top, big ? 1.9 : 1.25, big ? 3.2 : 2.6, big ? 0.9 : 1.1, big ? 0.35 : 0);
    });
  }
  if (lod < 2) {
    // 鋼索在橋面的錨座
    for (const s of towers) {
      for (const sg of [1, -1]) {
        for (let i = 0; i < STAYS; i++) {
          const v = s + sg * stayAlong(i);
          if (v < s0 || v >= s1) continue;
          tasks.push(() => solid.box(bridge.at(v), -sg * 0.35, 0, level(v) + 0.25, level(v) + 0.95, 0.75, 0.42, surf(SURF.concrete, 1.05, 0.5, 0)));
        }
      }
    }
    // 兩端橋台與橋名牌
    for (const [s, side, toward] of [[a, 1, -1], [b, -1, 1]] as const) {
      if (s < s0 || s >= s1) continue;
      tasks.push(() => {
        const f = bridge.at(s);
        solid.box(f, side * 0.6, 0, footOf(ctx, f), level(s) - bridge.depth(s) - 0.4, 1.4, half(s) - 1.6, surf(SURF.concrete, 0.94, 0, 0));
        nameStone(ctx, s - side * 30, toward * -(half(s) + 6.5), '金門大橋', toward);
      });
    }
  }
  return tasks;
}

export function kinmenModel(): BridgeModel {
  const bridge = greatBridge('kinmen_bridge');
  return {
    bridge,
    cuts: [0, 740, 1425, 1925, 2425, 3010, 3700, 4340, bridge.length],
    // 夜間燈光有多種顏色輪替（公開報導為五色；實際色彩未載明，金色以外為遊戲設定，需驗證）
    lamps: [[1.0, 0.62, 0.20], [1.0, 0.82, 0.55], [0.25, 0.72, 1.0], [0.38, 1.0, 0.55], [0.92, 0.36, 0.80]],
    build,
    strands: (level) => strands(bridge, level),
    lights: (level) => [
      ...KINMEN.towers.map((s, i) => {
        const f = bridge.at(s);
        return { x: f.x, y: level(s) + TOWER_TOP_M + 0.6, z: f.z, color: 0xff2a1a, size: 5, mode: 1, phase: i * 0.05, nightOnly: 1 };
      }),
      // 主航道的橋下通航燈
      ...[-100, 100].map((d) => {
        const s = KINMEN.mid + d;
        const f = bridge.at(s);
        return { x: f.x, y: level(s) - bridge.depth(s) - 0.15, z: f.z, color: 0x46ff7a, size: 1.6, mode: 0, phase: 0, nightOnly: 1 };
      }),
    ],
  };
}
