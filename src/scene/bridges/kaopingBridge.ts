import { KAOPING, KAOPING_PARAPET, greatBridge, kaopingMedian, type GreatBridge } from '../../sim/greatBridges';
import { footOf, mirror, mirrorEdges, overlap, railing, stations, strip, wallPier, type BridgeModel, type BuildCtx, type Lod, type Strand } from './bridgeParts';
import { SURF, chamfer, place, surf, type Surf } from './solid';

/**
 * 高屏溪斜張橋（國道 3 號）：非對稱單塔斜張橋，倒 Y 形混凝土橋塔、單索面半扇形鋼索；
 * 側跨為預力混凝土箱梁、主跨為鋼箱梁，其後接變斷面懸臂跨與等斷面引橋。
 * 尺寸依公開論文與設計單位資料（docs/bridges-r7.md）；塔腳間距、鋼索錨點間距與引橋配置為推估，需驗證。
 */
const { tower: T, mainEnd, towerM, joinM, stays, bedM } = KAOPING;
/** 塔腳中心離橋軸（m） */
const FOOT_M = 27;
/** 鋼索最低與最高錨點離塔頂的距離（m） */
const [ANCHOR_LOW, ANCHOR_HIGH] = [57, 9];

function section(ctx: BuildCtx) {
  const { bridge, level, lod } = ctx;
  return (s: number): Array<readonly [number, number]> => {
    const [y, d, w, m] = [level(s), bridge.depth(s), bridge.half(s), kaopingMedian(s, bridge.length)];
    // 斜張段為扁平的流線箱梁，其餘為懸臂翼板較長的箱梁
    const k = Math.max(0, Math.min(1, (mainEnd + 4 - s) / 8));
    const bw = w * (0.44 + 0.18 * k) - 0.1 * d;
    const right: Array<readonly [number, number]> = [
      [bw, y - d],
      [w * (0.5 + 0.44 * k), y - 0.7 - 0.75 * k],
      [w, y - 0.35 - 0.25 * k],
      [w, y + 1.0],
    ];
    if (lod === 2) return mirror(right);
    const mt = m - 0.23;
    return mirror([
      ...right,
      [w - KAOPING_PARAPET + 0.3, y + 1.0],
      ...(lod === 0 ? ([[w - KAOPING_PARAPET + 0.18, y + 0.4]] as const) : []),
      [w - KAOPING_PARAPET, y],
      [m, y],
      [mt, y + (m > 1.2 ? 0.45 : 0.85)],
    ]);
  };
}

function edges(lod: Lod, steel: boolean): Array<Surf | null> {
  const body = steel ? surf(SURF.steel, 1.05, 0.2, 2) : surf(SURF.concrete, 1, 0.12, 50);
  const low = steel ? surf(SURF.steel, 0.86, 0.12, 2) : surf(SURF.concrete, 0.82, 0.1, 50);
  if (lod === 2) return mirrorEdges([low, body, body], surf(SURF.asphalt, 1.5), low);
  const c = surf(SURF.concrete, 1.06, 0.06);
  return mirrorEdges([low, body, body, c, ...(lod === 0 ? [c, c] : [c]), surf(SURF.asphalt), c], c, low);
}

function pylon(ctx: BuildCtx): void {
  const { bridge, solid, level, lod } = ctx;
  const f = bridge.at(T);
  const g = bedM;
  const m = surf(SURF.tower, 1, 0.9, 128 + 45);
  const top = g + towerM;
  // 由下往上投光：腳部最亮，向上漸暗，塔頂燈室另外發光
  const glow = (y: number) => 0.42 + 0.4 * Math.exp(-Math.max(0, y - g) / 45) + 0.3 * Math.max(0, (y - g - 125) / 58);
  const centre = (h: number) => FOOT_M + (2.15 - FOOT_M) * Math.min(1, h / joinM);
  const steps = [12, 4, 2][lod];
  const cut = lod === 2 ? 0.05 : 0.7;
  const long = (h: number) => 4.5 + (2.49 - 4.5) * Math.min(1, h / joinM);
  const wide = (h: number) => 2.5 + (2.05 - 2.5) * Math.min(1, h / joinM);
  for (const sg of [1, -1]) {
    solid.loft(f, Array.from({ length: steps + 1 }, (_, i) => {
      const h = -4 + ((joinM + 6) * i) / steps;
      return { y: g + h, at: chamfer(long(h), wide(h), cut, 0, sg * centre(Math.max(0, h))) };
    }), m, { glow, top: true });
    // 基礎
    const p = place(f, 0, sg * FOOT_M, 0);
    const base = ctx.ground(p[0], p[2]);
    solid.box(f, 0, sg * FOOT_M, base - 4, base + 0.8, 8, 6.5, surf(SURF.concrete, 0.92, 0.3, 0));
  }
  // 塔身：兩腿相接後逐漸收窄
  const mast = [[joinM - 4, 3.6, 2.44], [joinM + 2, 4.2, 2.49], [joinM + 9, 3.35, 2.49], [joinM + 20, 2.75, 2.49], [towerM - 7, 2.35, 2.49]] as const;
  solid.loft(f, (lod === 2 ? [mast[1], mast[4]] : mast).map(([h, b, a]) => ({ y: g + h, at: chamfer(a, b, cut) })), m, { glow, top: true });
  // 塔頂燈室與頂蓋
  const room = [top - 7, top - 1.2];
  if (lod < 2) {
    solid.box(f, 0, 0, room[0], room[0] + 0.5, 3.1, 3.0, m, true);
    solid.box(f, 0, 0, room[0] + 0.5, room[1], 2.7, 2.6, surf(SURF.steel, 1.2, 1, 6));
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0]] as const) solid.box(f, a * 2.75, b * 2.65, room[0] + 0.5, room[1], 0.16, 0.16, m);
    solid.box(f, 0, 0, room[1], top, 3.1, 3.0, m, true);
  } else solid.box(f, 0, 0, room[0], top, 2.7, 2.6, surf(SURF.tower, 1, 1, 0));
  // 橋面下的橫梁
  const soffit = level(T) - bridge.depth(T) - 0.5;
  const h = soffit - 2.4 - g;
  solid.box(f, 0, 0, soffit - 4.8, soffit, long(h) * 0.72, centre(h) - wide(h) + 0.6, surf(SURF.tower, 0.96, 0.6, 0), true);
  if (lod === 0) {
    for (const sg of [1, -1]) solid.box(f, 0, sg * 7, soffit, soffit + 0.5, 1.4, 1.2, surf(SURF.steel, 1, 0, 3));
    // 塔身兩側的錨碇區凹槽
    for (const sg of [1, -1]) {
      for (let i = 0; i < stays; i++) {
        const y = top - ANCHOR_LOW + ((ANCHOR_LOW - ANCHOR_HIGH) * i) / (stays - 1);
        solid.box(f, sg * 2.55, 0, y - 0.8, y + 0.8, 0.12, 0.55, surf(SURF.steel, 0.9, 0.7, 3), true);
      }
    }
  }
}

/** 鋼索在橋面的里程（i 由塔往外） */
const stayAt = (i: number, side: 1 | -1): number => (side > 0 ? T + 30 + 20 * i : T - 12.5 - 11.5 * i);

function strands(b: GreatBridge, level: (s: number) => number): Strand[] {
  const f = b.at(T);
  const top = bedM + towerM;
  const out: Strand[] = [];
  for (const side of [1, -1] as const) {
    for (let i = 0; i < stays; i++) {
      const s = stayAt(i, side);
      const g = b.at(s);
      out.push({ top: place(f, side * 2.6, 0, top - ANCHOR_LOW + ((ANCHOR_LOW - ANCHOR_HIGH) * i) / (stays - 1)), foot: place(g, 0, 0, level(s) + 1.1), r: 0.13, glow: [0.9, 0.5], tone: 1 });
    }
  }
  return out;
}

function build(ctx: BuildCtx, s0: number, s1: number): Array<() => void> {
  const { bridge, solid, level, ground, lod } = ctx;
  const [a, b] = KAOPING.abutments;
  const tasks: Array<() => void> = [];
  const sec = section(ctx);
  // 主跨鋼箱梁由塔中心往河側 12 m 處開始
  for (const [from, to, steel] of [[a, T + 12, false], [T + 12, mainEnd, true], [mainEnd, b, false]] as const) {
    const o = overlap(from, to, s0, s1);
    if (!o) continue;
    const curved = o[0] < mainEnd + 405 && o[1] > mainEnd + 10;
    tasks.push(() => solid.sweep(stations(bridge, o[0], o[1], [curved ? 8 : 14, curved ? 20 : 40, curved ? 40 : 110][lod]), sec, edges(lod, steel), { cap: true }));
  }
  for (const [from, to] of [[0, a], [b, bridge.length]]) {
    const o = overlap(from, to, s0, s1);
    if (!o) continue;
    tasks.push(() => {
      const e = edges(lod, false);
      const wall = surf(SURF.wall);
      solid.sweep(
        stations(bridge, o[0], o[1], lod === 0 ? 8 : 30),
        (s) => {
          const f = bridge.at(s);
          const w = bridge.half(s);
          const top = sec(s);
          const low = (sg: number) => {
            const p = place(f, 0, w * sg, 0);
            return Math.min(level(s) - 0.5, ground(p[0], p[2]) - 3);
          };
          return [[w, low(1)], ...top.slice(3, top.length - 3), [-w, low(-1)]];
        },
        [wall, ...e.slice(3, e.length - 4), wall, null]
      );
    });
  }
  if (lod === 0) {
    const n = Math.ceil((s1 - s0) / 160);
    for (let i = 0; i < n; i++) tasks.push(() => railing(ctx, s0 + ((s1 - s0) * i) / n, s0 + ((s1 - s0) * (i + 1)) / n, (s) => bridge.half(s) - 0.14, 1.0, [1.38], 3, surf(SURF.steel, 1, 0, 1)));
  }
  const lit = overlap(a, mainEnd, s0, s1);
  if (lit) tasks.push(() => strip(ctx, stations(bridge, lit[0], lit[1], [16, 40, 110][lod]), (s) => bridge.half(s) + 0.03, -0.3, -0.16, surf(SURF.led, 1, 0.8, 0)));
  if (T >= s0 && T < s1) tasks.push(() => pylon(ctx));
  for (const p of bridge.piers) {
    if (p.kind === 'pylon' || p.s < s0 || p.s >= s1) continue;
    tasks.push(() => {
      const f = bridge.at(p.s);
      const top = level(p.s) - bridge.depth(p.s) - 0.5;
      const big = p.s <= mainEnd + 401;
      wallPier(ctx, f, top, big ? 2.0 : 1.3, big ? 4.6 : 3.6, big ? 1.4 : 2.2, p.s === mainEnd ? 0.25 : 0);
      if (big && lod < 2) solid.box(f, 0, 0, ground(f.x, f.z) - 3, ground(f.x, f.z) + 0.5, 4.5, 7.5, surf(SURF.concrete, 0.88));
    });
  }
  if (lod < 2) {
    for (const side of [1, -1] as const) {
      for (let i = 0; i < stays; i++) {
        const s = stayAt(i, side);
        if (s < s0 || s >= s1) continue;
        tasks.push(() => {
          const f = bridge.at(s);
          solid.box(f, side * -0.6, 0, level(s) + 0.4, level(s) + 1.25, 1.2, 0.5, surf(SURF.concrete, 1.05, 0.4));
        });
      }
    }
    for (const [s, side] of [[a, 1], [b, -1]] as const) {
      if (s < s0 || s >= s1) continue;
      tasks.push(() => {
        const f = bridge.at(s);
        solid.box(f, side * 0.4, 0, footOf(ctx, f), level(s) - bridge.depth(s) - 0.4, 1.2, bridge.half(s) - 0.4, surf(SURF.concrete, 0.94));
      });
    }
  }
  return tasks;
}

export function kaopingModel(): BridgeModel {
  const bridge = greatBridge('kaoping_bridge');
  return {
    bridge,
    cuts: [0, mainEnd, 1000, bridge.length],
    lamps: [[1.0, 0.86, 0.62]],
    build,
    strands: (level) => strands(bridge, level),
    lights: () => {
      const f = bridge.at(T);
      const g = bedM;
      return [[0, 0, towerM + 1], [0, centreAt(92), 92], [0, -centreAt(92), 92]].map(([a, b, h], i) => {
        const [x, y, z] = place(f, a, b, g + h);
        return { x, y, z, color: 0xff2a1a, size: i ? 5 : 7, mode: 1, phase: i ? 0.5 : 0, nightOnly: 1 };
      });
    },
  };
}
/** 塔腿外側面離橋軸的距離 */
const centreAt = (h: number): number => FOOT_M + (2.15 - FOOT_M) * (h / joinM) + 2.6;
