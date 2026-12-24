import raw from './greatBridgeData.json';

/**
 * 三座大型橋梁的橋軸、橋面高程與橋墩配置（純資料與純函式，道路、車流、路燈與橋體共用）。
 * 橋軸取自 OpenStreetMap 的實際線形（經 Overture Maps，ODbL-1.0），由 tools/world/build_great_bridges_v01.py 產生。
 * 跨徑、寬度、梁深與塔高的公開資料與推估項目見 docs/bridges-r7.md。
 */
export type GreatBridgeId = 'kinmen_bridge' | 'penghu_bridge' | 'kaoping_bridge';

/** 橋下支承：樁帽或基礎的類型 */
export type PierKind =
  /** 金門：矮塔斜張主橋的造型墩（上方有橋塔） */
  | 'main'
  /** 單柱墩 */
  | 'wall'
  /** 圓形雙柱墩 */
  | 'twin'
  /** 方塊基礎 */
  | 'block'
  /** 倒 Y 橋塔（橋面由橫梁支承） */
  | 'pylon';

export interface GreatPier {
  s: number;
  kind: PierKind;
}

export interface AxisPoint {
  x: number;
  z: number;
  /** 沿橋前進的單位向量；右側為 (−dz, dx) */
  dx: number;
  dz: number;
}

/** 結構分段：連續梁、引道擋土牆、海堤 */
export interface GreatSpan {
  from: number;
  to: number;
  kind: 'girder' | 'wall' | 'dike';
}

export interface GreatBridge {
  id: GreatBridgeId;
  name: string;
  length: number;
  at: (s: number) => AxisPoint;
  /** 設計橋面高程（海拔 m）；兩端再依畫面上的地面修正，見 roads/greatBridgeRoads.ts */
  level: (s: number) => number;
  /** 橋面半寬（m） */
  half: (s: number) => number;
  /** 梁深（m） */
  depth: (s: number) => number;
  spans: readonly GreatSpan[];
  piers: readonly GreatPier[];
}

interface RawBridge {
  axis: number[];
  split?: number[];
  open?: number[][];
  ends?: number[][];
  level?: number[];
}
const RAW = raw.bridges as unknown as Record<GreatBridgeId, RawBridge>;
/** 橋軸取樣間距（m） */
const AXIS_STEP_M = 5;

const smooth = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};
/** 在 s0 前後 len 內由 a 平順變到 b */
const ease = (s: number, s0: number, len: number, a: number, b: number): number => a + (b - a) * smooth((s - s0) / len + 0.5);

/** 向心 Catmull-Rom 曲線等距取樣：通過每個原始點，轉折處平順 */
function sampleAxis(p: readonly number[]): { length: number; at: (s: number) => AxisPoint } {
  const n = p.length / 2;
  const get = (i: number): [number, number] => {
    if (i < 0) return [2 * p[0] - p[2], 2 * p[1] - p[3]];
    if (i >= n) return [2 * p[n * 2 - 2] - p[n * 2 - 4], 2 * p[n * 2 - 1] - p[n * 2 - 3]];
    return [p[i * 2], p[i * 2 + 1]];
  };
  const pts: number[] = [p[0], p[1]];
  const dist: number[] = [0];
  for (let i = 0; i < n - 1; i++) {
    const q = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    const t = [0, 0, 0, 0];
    for (let k = 1; k < 4; k++) t[k] = t[k - 1] + Math.sqrt(Math.max(1e-3, Math.hypot(q[k][0] - q[k - 1][0], q[k][1] - q[k - 1][1])));
    const steps = Math.max(1, Math.ceil(Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]) / AXIS_STEP_M));
    for (let j = 1; j <= steps; j++) {
      const u = t[1] + ((t[2] - t[1]) * j) / steps;
      const c = [0, 1].map((k) => {
        const mix = (a: number, b: number, ta: number, tb: number) => (a * (tb - u) + b * (u - ta)) / (tb - ta);
        const a1 = mix(q[0][k], q[1][k], t[0], t[1]);
        const a2 = mix(q[1][k], q[2][k], t[1], t[2]);
        const a3 = mix(q[2][k], q[3][k], t[2], t[3]);
        return mix(mix(a1, a2, t[0], t[2]), mix(a2, a3, t[1], t[3]), t[1], t[2]);
      });
      const [x, z] = j === steps ? q[2] : c;
      dist.push(dist[dist.length - 1] + Math.hypot(x - pts[pts.length - 2], z - pts[pts.length - 1]));
      pts.push(x, z);
    }
  }
  const length = dist[dist.length - 1];
  const m = dist.length;
  const find = (s: number): number => {
    let lo = 0;
    let hi = m - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (dist[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const dirAt = (i: number): [number, number] => {
    const a = Math.max(0, i - 1);
    const b = Math.min(m - 1, i + 1);
    const [dx, dz] = [pts[b * 2] - pts[a * 2], pts[b * 2 + 1] - pts[a * 2 + 1]];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  return {
    length,
    at: (s) => {
      const k = find(Math.max(0, Math.min(length, s)));
      const f = (Math.max(0, Math.min(length, s)) - dist[k]) / (dist[k + 1] - dist[k] || 1);
      const [ax, az] = dirAt(k);
      const [bx, bz] = dirAt(k + 1);
      const [dx, dz] = [ax + (bx - ax) * f, az + (bz - az) * f];
      const l = Math.hypot(dx, dz) || 1;
      return { x: pts[k * 2] + (pts[k * 2 + 2] - pts[k * 2]) * f, z: pts[k * 2 + 1] + (pts[k * 2 + 3] - pts[k * 2 + 1]) * f, dx: dx / l, dz: dz / l };
    },
  };
}

/** 縱斷面：變坡點（里程、高程、豎曲線長度），曲線段為拋物線 */
export function profile(pvi: ReadonlyArray<readonly [number, number, number?]>): (s: number) => number {
  const n = pvi.length;
  const grade = (i: number): number => (pvi[i + 1][1] - pvi[i][1]) / (pvi[i + 1][0] - pvi[i][0]);
  return (s) => {
    let i = 0;
    while (i < n - 2 && s > pvi[i + 1][0]) i++;
    let y = pvi[i][1] + grade(i) * (s - pvi[i][0]);
    for (const k of [i, i + 1]) {
      const len = pvi[k]?.[2] ?? 0;
      if (k < 1 || k > n - 2 || len <= 0) continue;
      const d = len / 2 - Math.abs(s - pvi[k][0]);
      if (d > 0) y += ((grade(k) - grade(k - 1)) * d * d) / (2 * len);
    }
    return y;
  };
}

/** 由 from 到 to 等分跨徑，每跨不超過 span；回傳中間各墩的里程（不含兩端） */
const between = (from: number, to: number, span: number): number[] => {
  const n = Math.max(1, Math.round((to - from) / span));
  return Array.from({ length: n - 1 }, (_, i) => from + ((to - from) * (i + 1)) / n);
};
/** 變斷面箱梁：墩頂最深，向跨中以拋物線遞減 */
const haunch = (s: number, piers: readonly number[], reach: number, deep: number, thin: number): number => {
  let d = Infinity;
  for (const p of piers) d = Math.min(d, Math.abs(s - p));
  const k = Math.max(0, 1 - d / reach);
  return thin + (deep - thin) * k * k;
};

// ---------------------------------------------------------------------------
// 金門大橋：主橋 125＋4×200＋125 m（五塔）、兩側邊橋 110＋150＋100 m、引橋跨徑 35～50 m
// ---------------------------------------------------------------------------
export const KINMEN = {
  /** 主橋中央塔（P46）的里程；以分成兩個方向的寬橋面段中點推得 */
  mid: 2025,
  mainHalfM: 525,
  towers: [-400, -200, 0, 200, 400].map((d) => 2025 + d),
  /** 主橋與引橋的橋面半寬（m） */
  wide: 9.4,
  narrow: 7.5,
  /** 塔頂高出橋面（m） */
  towerM: 31.5,
  /** 橋面最高點（m）：塔頂海拔 78.5 m 減塔高 */
  crestM: 47,
  /** 橋台的里程：陸上改為擋土牆引道 */
  abutments: [46, 4885] as const,
} as const;

/** 中央分隔帶半寬（m）：引橋為分向護欄，主橋加寬以容納橋塔與鋼索 */
export const kinmenMedian = (s: number): number => {
  const [a, b] = [KINMEN.mid - KINMEN.mainHalfM - 30, KINMEN.mid + KINMEN.mainHalfM + 30];
  return s < KINMEN.mid ? ease(s, a, 110, 0.35, 2.2) : ease(s, b, 110, 2.2, 0.35);
};
/** 單向路面：中心線離中央分隔帶的距離與路面右半寬（m） */
export const KINMEN_LANE = { inner: 0.25, half: 4 } as const;
export const kinmenOffset = (s: number): number => kinmenMedian(s) + KINMEN_LANE.inner;

function kinmen(): GreatBridge {
  const axis = sampleAxis(RAW.kinmen_bridge.axis);
  const L = axis.length;
  const { mid, mainHalfM, crestM, towers } = KINMEN;
  const [a, b] = KINMEN.abutments;
  // 拋物線頂點曲線 R＝15,000 m、最大縱坡 2.7%，兩側降到引橋的水平段
  const g = 0.0267;
  const low = 12;
  const run = (crestM - low) / g + (g * 15000) / 2;
  const level = profile([
    [0, 10.7],
    [150, low, 120],
    [mid - run, low, 260],
    [mid, crestM + (g * g * 15000) / 2, 2 * g * 15000],
    [mid + run, low, 260],
    [L - 160, low, 120],
    [L, 10.3],
  ]);
  const [m0, m1] = [mid - mainHalfM, mid + mainHalfM];
  // 邊橋由主橋往外依序 110、150、100 m（順序為推估，需驗證）
  const side = [m0 - 110, m0 - 260, m0 - 360, m1 + 110, m1 + 260, m1 + 360];
  const joints = [m0, m1, side[2], side[5]];
  const deepSide = [side[0], side[1], side[3], side[4]];
  const piers: GreatPier[] = [
    ...towers.map((s) => ({ s, kind: 'main' as const })),
    ...[m0, m1, ...side, ...between(a, side[2], 50), ...between(side[5], b, 50)].map((s) => ({ s, kind: 'wall' as const })),
  ];
  return {
    id: 'kinmen_bridge',
    name: '金門大橋',
    length: L,
    at: axis.at,
    level,
    half: (s) => (s < mid ? ease(s, m0 - 30, 110, KINMEN.narrow, KINMEN.wide) : ease(s, m1 + 30, 110, KINMEN.wide, KINMEN.narrow)),
    depth: (s) => {
      if (s > m0 && s < m1) return haunch(s, towers, 88, 7, 3.3);
      if (s > side[2] && s < side[5]) return haunch(s, deepSide, 52, 7.5, 3.3) - 0.3 * smooth(1 - Math.min(...joints.map((j) => Math.abs(s - j))) / 20);
      return 3;
    },
    spans: [
      { from: 0, to: a, kind: 'wall' },
      { from: a, to: b, kind: 'girder' },
      { from: b, to: L, kind: 'wall' },
    ],
    piers: piers.sort((p, q) => p.s - q.s),
  };
}

// ---------------------------------------------------------------------------
// 澎湖跨海大橋：海堤 1,519 m＋橋梁 975 m；2 跨 50 m 鋼箱梁＋26 跨 30 m 預力梁
// ---------------------------------------------------------------------------
export const PENGHU = {
  half: 6.5,
  /** 車道半寬 4.75 m，兩側為紐澤西護欄與 1.75 m 人行道 */
  lane: 4.75,
  /** 主要橋梁段與通水口的起迄里程 */
  main: RAW.penghu_bridge.open![1] as [number, number],
  gap: RAW.penghu_bridge.open![0] as [number, number],
  /** 兩跨鋼箱梁的長度（m） */
  steelSpan: 50,
  /** 拱門的里程 */
  gates: [52, 2436] as const,
  /** 海堤兩側碼頭面的高程（m；人工岸線資料 harbors_v03） */
  quayM: 2.2,
} as const;

/** 鋼箱梁兩跨的起迄（航道，取最深處附近） */
export const penghuSteel = (): [number, number] => {
  const [a] = PENGHU.main;
  const from = a + 20 * ((PENGHU.main[1] - a - 100) / 26);
  return [from, from + 100];
};

function penghu(): GreatBridge {
  const axis = sampleAxis(RAW.penghu_bridge.axis);
  const L = axis.length;
  const [a, b] = PENGHU.main;
  const [ga, gb] = PENGHU.gap;
  const [sa, sb] = penghuSteel();
  const at = [...between(a, sa, 29.2), sa, (sa + sb) / 2, sb, ...between(sb, b, 29.2)];
  // 兩端各 4 座為方塊基礎，其餘為圓形雙柱墩（公開資料為兩端各 4～10 座）
  const piers: GreatPier[] = at.map((s, i) => ({ s, kind: i < 4 || i >= at.length - 4 ? ('block' as const) : ('twin' as const) }));
  piers.unshift({ s: (ga + gb) / 2, kind: 'block' });
  return {
    id: 'penghu_bridge',
    name: '澎湖跨海大橋',
    length: L,
    at: axis.at,
    level: profile([[0, 1.2], [105, 5, 60], [a - 60, 5, 90], [a + 175, 10, 110], [b - 175, 10, 110], [b + 60, 5, 90], [L - 70, 5, 40], [L, 3.8]]),
    half: () => PENGHU.half,
    depth: (s) => (s > sa && s < sb ? 2.4 : 1.9),
    spans: [
      { from: 0, to: ga, kind: 'dike' },
      { from: ga, to: gb, kind: 'girder' },
      { from: gb, to: a, kind: 'dike' },
      { from: a, to: b, kind: 'girder' },
      { from: b, to: L, kind: 'dike' },
    ],
    piers,
  };
}

// ---------------------------------------------------------------------------
// 高屏溪斜張橋：側跨 180 m＋主跨 330 m，倒 Y 塔高 183.5 m；其後 80、120 m 懸臂跨與 45.5 m 跨
// ---------------------------------------------------------------------------
export const KAOPING = {
  tower: 180,
  mainEnd: 510,
  towerM: 183.5,
  /** 橋塔所在河灘地的高程（m），橋塔高度由此起算 */
  bedM: 21.2,
  /** 兩腿相接處離地高度（m） */
  joinM: 110,
  /** 每側鋼索數 */
  stays: 15,
  abutments: [6, 1478] as const,
} as const;

/** 中央分隔帶半寬（m）：斜張段容納單索面的錨座，兩端收回到資料原有的線位 */
export const kaopingMedian = (s: number, length: number): number => Math.min(ease(s, 45, 80, 0.35, 2.35), ease(s, KAOPING.mainEnd + 150, 260, 2.35, 0.35), ease(s, length - 40, 60, 2.35, 0.35));
/** 單向車道中心線離橋軸的距離（m）；兩端與資料的線位相同（約 4.85 m） */
export const kaopingOffset = (s: number, length: number): number => 4.85 + (kaopingMedian(s, length) - 0.35) * 1.375;
/** 國道路面半寬與外側胸牆寬（m） */
export const KAOPING_LANE_HALF = 5.5;
export const KAOPING_PARAPET = 0.55;
/** 外側路肩（m）：橋寬 34.4 m 扣除車道、中央分隔帶與胸牆；兩端漸縮到相接的高架橋寬度 */
export const kaopingShoulder = (s: number, length: number): number => Math.min(ease(s, 45, 80, 0, 3.55), ease(s, length - 45, 80, 3.55, 0));

function kaoping(): GreatBridge {
  const axis = sampleAxis(RAW.kaoping_bridge.axis);
  const L = axis.length;
  const { tower, mainEnd } = KAOPING;
  const [a, b] = KAOPING.abutments;
  const [y0, y1] = RAW.kaoping_bridge.level!;
  const deep = [mainEnd + 80, mainEnd + 200, mainEnd + 320];
  const last = mainEnd + 400;
  return {
    id: 'kaoping_bridge',
    name: '高屏溪斜張橋',
    length: L,
    at: axis.at,
    level: profile([[0, y0], [705, 32.6, 300], [1440, 32.5, 120], [L, y1]]),
    half: (s) => kaopingOffset(s, L) + KAOPING_LANE_HALF + kaopingShoulder(s, L) + KAOPING_PARAPET,
    depth: (s) => (s <= mainEnd ? 3.2 : s < last ? haunch(s, deep, 50, 6.2, 2.8) : 2.5),
    spans: [
      { from: 0, to: a, kind: 'wall' },
      { from: a, to: b, kind: 'girder' },
      { from: b, to: L, kind: 'wall' },
    ],
    piers: [{ s: tower, kind: 'pylon' }, ...[mainEnd, ...deep, last, ...between(last, b, 45.5)].map((s) => ({ s, kind: 'wall' as const }))],
  };
}

let cache: GreatBridge[] | null = null;
export function greatBridges(): readonly GreatBridge[] {
  return (cache ??= [kinmen(), penghu(), kaoping()]);
}
export const greatBridge = (id: GreatBridgeId): GreatBridge => greatBridges().find((b) => b.id === id)!;

/** 每 40 m 一點的橋軸與外框，供 locate 粗找 */
const COARSE_M = 40;
const coarse = new WeakMap<GreatBridge, { pts: Float64Array; minX: number; maxX: number; minZ: number; maxZ: number }>();
function coarseOf(b: GreatBridge) {
  let c = coarse.get(b);
  if (!c) {
    const n = Math.ceil(b.length / COARSE_M);
    c = { pts: new Float64Array((n + 1) * 2), minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let i = 0; i <= n; i++) {
      const p = b.at(Math.min(b.length, i * COARSE_M));
      c.pts.set([p.x, p.z], i * 2);
      [c.minX, c.maxX, c.minZ, c.maxZ] = [Math.min(c.minX, p.x), Math.max(c.maxX, p.x), Math.min(c.minZ, p.z), Math.max(c.maxZ, p.z)];
    }
    coarse.set(b, c);
  }
  return c;
}
/** 外框（minX～maxZ）是否在橋的外框加 marginM 以內 */
export function nearBridge(b: GreatBridge, r: { minX: number; maxX: number; minZ: number; maxZ: number }, marginM: number): boolean {
  const c = coarseOf(b);
  return r.maxX > c.minX - marginM && r.minX < c.maxX + marginM && r.maxZ > c.minZ - marginM && r.minZ < c.maxZ + marginM;
}

/** (x, z) 到橋軸的最近里程與橫向距離（右側為正）；離橋軸超過 reachM 時為 null */
export function locate(b: GreatBridge, x: number, z: number, reachM: number): { s: number; u: number } | null {
  const c = coarseOf(b);
  if (x < c.minX - reachM || x > c.maxX + reachM || z < c.minZ - reachM || z > c.maxZ + reachM) return null;
  let best = Infinity;
  let at = 0;
  for (let i = 0; i < c.pts.length; i += 2) {
    const d = (x - c.pts[i]) ** 2 + (z - c.pts[i + 1]) ** 2;
    if (d < best) [best, at] = [d, Math.min(b.length, (i / 2) * COARSE_M)];
  }
  if (Math.sqrt(best) > reachM + COARSE_M) return null;
  for (let k = 0; k < 4; k++) {
    const p = b.at(at);
    at = Math.max(0, Math.min(b.length, at + (x - p.x) * p.dx + (z - p.z) * p.dz));
  }
  const p = b.at(at);
  const u = (x - p.x) * -p.dz + (z - p.z) * p.dx;
  return Math.hypot(x - p.x, z - p.z) > reachM ? null : { s: at, u };
}

/** 是否在大型橋梁突出橋面以外的基礎、護坡與名牌上（樹木避讓用） */
export function onGreatFooting(x: number, z: number): boolean {
  for (const b of greatBridges()) {
    const at = locate(b, x, z, 40);
    if (!at || at.s <= 0 || at.s >= b.length) continue;
    const u = Math.abs(at.u);
    if (u < b.half(at.s) + (b.id === 'penghu_bridge' ? 9 : 3)) return true;
    if (b.id === 'kaoping_bridge' && Math.abs(at.s - KAOPING.tower) < 11 && u < 36) return true;
    if (b.id === 'kinmen_bridge' && u < b.half(at.s) + 11 && KINMEN.abutments.some((s) => Math.abs(at.s - s) < 36)) return true;
  }
  return false;
}
