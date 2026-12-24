import { EARTH_SHOULDER_M, type DamChute, type DamSpec, type WeirSpec } from './damData';

/**
 * 水庫大壩與攔河堰的造型（純函式，可單元測試）。
 * 斷面、閘墩、閘門、操作橋與護欄依一般壩工比例推估，是遊戲設定，不是實測值。
 * 座標：離軸距離以下游為正；所有面由外側看為逆時針。
 */

/** 部位代碼，與 damMaterial.ts 的著色器一致 */
export const DamPart = { face: 0, deck: 1, grass: 2, riprap: 3, road: 4, gate: 5, steel: 6, rubber: 7, parapet: 8, house: 9, lamp: 10, berm: 11, floor: 12, roof: 13 } as const;
/** 白水的種類：順著面流下、消能後的泡沫、薄薄一層溢流 */
export const FlowPart = { fall: 0, foam: 1, film: 2 } as const;

export interface DamSink {
  /** 相對於原點的座標 */
  pos: number[];
  normal: number[];
  /** 部位、沿軸距離、第二座標（多為離壩頂的深度或離邊緣的距離，m）、第三座標（離壩底高度或亂數） */
  info: number[];
  index: number[];
  /** 近看才畫的細件（欄杆、燈桿、消能墩） */
  fine: number[];
  /** 白水（半透明，分開繪製） */
  flow: { pos: number[]; normal: number[]; info: number[]; index: number[] };
  lamps: Array<{ x: number; y: number; z: number }>;
}

export const createDamSink = (): DamSink => ({ pos: [], normal: [], info: [], index: [], fine: [], flow: { pos: [], normal: [], info: [], index: [] }, lamps: [] });

type P3 = readonly [number, number, number];
type Info = readonly [number, number, number];

/** 壩軸上的一站：m 為指向上游的向量（轉折處加長以保持寬度） */
interface Station {
  x: number;
  z: number;
  mx: number;
  mz: number;
  along: number;
  foot: number;
}

/** 土石壩每一階的高度與平台寬度（m） */
export const TIER_H_M = 12;
export const BERM_W_M = 3;
/** 土石壩上游護坡往水面下延伸的深度（m） */
const RIPRAP_DEPTH_M = 16;
const LAMP_STEP_M = 24;
const LAMP_H_M = 6;

/** 四邊形 a→b→c→d；同一面使用面法線，或由 normals 指定各頂點法線 */
function quad(s: DamSink, part: number, p: readonly [P3, P3, P3, P3], v: readonly [Info, Info, Info, Info] | null, fine = false, normals: readonly P3[] | null = null): void {
  const [a, b, c, d] = p;
  // 對角線的外積：其中一邊退化成一點時仍有正確的方向
  const [ux, uy, uz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const [wx, wy, wz] = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
  const n: P3 = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
  const l = Math.hypot(n[0], n[1], n[2]);
  if (l < 1e-6) return;
  const flat: P3 = [n[0] / l, n[1] / l, n[2] / l];
  const base = s.pos.length / 3;
  for (let i = 0; i < 4; i++) {
    s.pos.push(p[i][0], p[i][1], p[i][2]);
    const q = normals?.[i] ?? flat;
    s.normal.push(q[0], q[1], q[2]);
    const w = v?.[i] ?? [0, 0, 0];
    s.info.push(part, w[0], w[1], w[2]);
  }
  (fine ? s.fine : s.index).push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function flowQuad(s: DamSink, kind: number, p: readonly [P3, P3, P3, P3], v: readonly [Info, Info, Info, Info]): void {
  const f = s.flow;
  const base = f.pos.length / 3;
  for (let i = 0; i < 4; i++) {
    f.pos.push(p[i][0], p[i][1], p[i][2]);
    f.normal.push(0, 1, 0);
    f.info.push(kind, v[i][0], v[i][1], v[i][2]);
  }
  f.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** 壩軸各站；extra 為另外插入的沿軸位置 */
export function stationsOf(axis: ReadonlyArray<readonly number[]>, foot: readonly number[] | undefined, ox: number, oz: number, extra: readonly number[] = []): Station[] {
  const raw: Array<{ x: number; z: number; along: number; foot: number }> = [];
  let along = 0;
  axis.forEach((p, i) => {
    if (i) {
      const [ax, az] = axis[i - 1];
      const len = Math.hypot(p[0] - ax, p[1] - az);
      for (const s of [...extra].sort((a, b) => a - b)) {
        const t = (s - along) / len;
        if (t > 0.01 && t < 0.99) raw.push({ x: ax + (p[0] - ax) * t - ox, z: az + (p[1] - az) * t - oz, along: s, foot: foot ? foot[i - 1] + (foot[i] - foot[i - 1]) * t : 0 });
      }
      along += len;
    }
    raw.push({ x: p[0] - ox, z: p[1] - oz, along, foot: foot?.[i] ?? 0 });
  });
  return raw.map((r, i) => {
    const dir = (a: number, b: number): [number, number] => {
      const [dx, dz] = [raw[b].x - raw[a].x, raw[b].z - raw[a].z];
      const l = Math.hypot(dx, dz) || 1;
      return [dz / l, -dx / l];
    };
    const p = dir(Math.max(i - 1, 0), Math.max(i, 1));
    const q = dir(Math.min(i, raw.length - 2), Math.min(i + 1, raw.length - 1));
    const [mx, mz] = [p[0] + q[0], p[1] + q[1]];
    const k = Math.min(2 / Math.max(mx * mx + mz * mz, 1e-6), 1.6 / Math.max(Math.hypot(mx, mz), 1e-6));
    return { ...r, mx: mx * k, mz: mz * k };
  });
}

/** 沿軸距離 s 處的站 */
function stationAt(st: readonly Station[], s: number): Station {
  let i = 1;
  while (i < st.length - 1 && st[i].along < s) i++;
  const [a, b] = [st[i - 1], st[i]];
  const len = b.along - a.along || 1;
  const t = (s - a.along) / len;
  const [dx, dz] = [(b.x - a.x) / len, (b.z - a.z) / len];
  return { x: a.x + dx * (s - a.along), z: a.z + dz * (s - a.along), mx: dz, mz: -dx, along: s, foot: a.foot + (b.foot - a.foot) * Math.max(0, Math.min(1, t)) };
}

/** 站 s 往下游 d、沿軸 a、高度 y 的點 */
const at = (s: Station, d: number, y: number, a = 0): P3 => [s.x - s.mx * d - s.mz * a, y, s.z - s.mz * d + s.mx * a];

interface Row {
  d: number;
  y: number;
  /** 寫入屬性的第二、三座標 */
  v?: number;
  w?: number;
}
type RowOf = (s: Station) => Row;

/** 沿壩軸拉伸一條帶：p、q 為斷面上相鄰的兩點，由下游側底部往上、再往上游排列時面朝外 */
function loft(k: DamSink, part: number, st: readonly Station[], p: RowOf, q: RowOf, fine = false, smooth = false): void {
  for (let i = 1; i < st.length; i++) {
    const [a, b] = [st[i - 1], st[i]];
    const [pa, pb, qa, qb] = [p(a), p(b), q(a), q(b)];
    if (Math.abs(pa.d - qa.d) + Math.abs(pa.y - qa.y) + Math.abs(pb.d - qb.d) + Math.abs(pb.y - qb.y) < 1e-3) continue;
    const info = (s: Station, r: Row): Info => [s.along, r.v ?? 0, r.w ?? 0];
    // 拱壩：各站沿軸方向取該站的切線，壩面不會出現一片一片的折面
    const nr = (s: Station, r0: Row, r1: Row): P3 => {
      const [dd, dy] = [r1.d - r0.d, r1.y - r0.y];
      const l = Math.hypot(dd, dy) || 1;
      const ml = Math.hypot(s.mx, s.mz) || 1;
      return [(-s.mx / ml) * (dy / l), -dd / l, (-s.mz / ml) * (dy / l)];
    };
    quad(k, part, [at(a, pa.d, pa.y), at(b, pb.d, pb.y), at(b, qb.d, qb.y), at(a, qa.d, qa.y)], [info(a, pa), info(b, pb), info(b, qb), info(a, qa)], fine, smooth ? [nr(a, pa, qa), nr(b, pb, qb), nr(b, pb, qb), nr(a, pa, qa)] : null);
  }
}

/** 沿軸 [a0, a1]、離軸 [d0, d1]、高度 [y0, y1] 的方塊；under 為真時加上底面 */
function box(k: DamSink, part: number, s: Station, a0: number, a1: number, d0: number, d1: number, y0: number, y1: number, opt: { fine?: boolean; under?: boolean; top?: number; seed?: number } = {}): void {
  const { fine = false, under = false, top = part, seed = 0 } = opt;
  const h = y1 - y0;
  const face = (p: readonly [P3, P3, P3, P3], len: number, off: number) => quad(k, part, p, [[off, h, 0], [off + len, h, 0], [off + len, 0, h], [off, 0, h]].map((v) => [v[0], v[1], part === DamPart.house ? seed : v[2]]) as unknown as [Info, Info, Info, Info], fine);
  const o = s.along;
  face([at(s, d1, y0, a0), at(s, d1, y0, a1), at(s, d1, y1, a1), at(s, d1, y1, a0)], a1 - a0, o + a0);
  face([at(s, d0, y0, a1), at(s, d0, y0, a0), at(s, d0, y1, a0), at(s, d0, y1, a1)], a1 - a0, o + a0);
  face([at(s, d1, y0, a1), at(s, d0, y0, a1), at(s, d0, y1, a1), at(s, d1, y1, a1)], d1 - d0, o + d0);
  face([at(s, d0, y0, a0), at(s, d1, y0, a0), at(s, d1, y1, a0), at(s, d0, y1, a0)], d1 - d0, o + d0);
  const flat = (y: number, up: boolean) => {
    const c: [P3, P3, P3, P3] = [at(s, d1, y, a0), at(s, d1, y, a1), at(s, d0, y, a1), at(s, d0, y, a0)];
    if (!up) c.reverse();
    quad(k, up ? top : part, c, [[o + a0, 0, 0], [o + a1, 0, 0], [o + a1, d1 - d0, 0], [o + a0, d1 - d0, 0]], fine);
  };
  flat(y1, true);
  if (under) flat(y0, false);
}

/** 沿軸的護欄：兩道橫桿與立柱（細件） */
function rail(k: DamSink, st: readonly Station[], d: number, y: RowOf): void {
  for (const h of [0.55, 1.0]) {
    loft(k, DamPart.steel, st, (s) => ({ d: d + 0.05, y: y(s).y + h }), (s) => ({ d: d + 0.05, y: y(s).y + h + 0.1 }), true);
    loft(k, DamPart.steel, st, (s) => ({ d: d + 0.05, y: y(s).y + h + 0.1 }), (s) => ({ d: d - 0.05, y: y(s).y + h + 0.1 }), true);
    loft(k, DamPart.steel, st, (s) => ({ d: d - 0.05, y: y(s).y + h + 0.1 }), (s) => ({ d: d - 0.05, y: y(s).y + h }), true);
  }
  const end = st[st.length - 1].along;
  for (let a = st[0].along + 1.5; a < end; a += 3) {
    const s = stationAt(st, a);
    box(k, DamPart.steel, s, -0.06, 0.06, d - 0.06, d + 0.06, y(s).y, y(s).y + 1.05, { fine: true });
  }
}

/** 混凝土胸牆：離軸 [d0, d1]、高度 y～y+h */
function parapet(k: DamSink, st: readonly Station[], d0: number, d1: number, y: number, h: number): void {
  const row = (d: number, yy: number, v: number): RowOf => () => ({ d, y: yy, v });
  loft(k, DamPart.parapet, st, row(d1, y - 0.3, h), row(d1, y + h, 0));
  loft(k, DamPart.parapet, st, row(d1, y + h, 0), row(d0, y + h, 0));
  loft(k, DamPart.parapet, st, row(d0, y + h, 0), row(d0, y - 0.3, h));
}

/** 壩頂路燈：光點全部距離顯示，燈桿為細件 */
function lamps(k: DamSink, st: readonly Station[], d: number, y: number, step = LAMP_STEP_M): void {
  const end = st[st.length - 1].along;
  const n = Math.max(1, Math.round((end - st[0].along) / step));
  for (let i = 0; i < n; i++) {
    const s = stationAt(st, st[0].along + ((i + 0.5) / n) * (end - st[0].along));
    box(k, DamPart.steel, s, -0.08, 0.08, d - 0.08, d + 0.08, y, y + LAMP_H_M, { fine: true });
    box(k, DamPart.lamp, s, -0.18, 0.18, d - 0.9, d + 0.2, y + LAMP_H_M, y + LAMP_H_M + 0.14, { fine: true, under: true, top: DamPart.steel });
    const p = at(s, d - 0.5, y + LAMP_H_M - 0.05);
    k.lamps.push({ x: p[0], y: p[1], z: p[2] });
  }
}

/** 土石壩下游面在壩頂下 depth 公尺處的離軸距離；berm 為真時取平台外緣 */
export function earthOffset(d: DamSpec, depth: number, berm = false): number {
  const slope = (d.down ?? 1.3) - BERM_W_M / TIER_H_M;
  const steps = Math.floor(depth / TIER_H_M + (berm ? 1e-6 : -1e-6));
  return d.topW / 2 + EARTH_SHOULDER_M + slope * depth + BERM_W_M * Math.max(0, steps);
}

function emitEarth(k: DamSink, d: DamSpec, ox: number, oz: number): void {
  const st = stationsOf(d.axis!, d.foot, ox, oz);
  const crest = d.crest!;
  const hw = d.topW / 2;
  const deep = Math.max(...st.map((s) => crest - s.foot));
  const below = (s: Station, depth: number, berm: boolean): Row => {
    const total = crest - s.foot;
    const y = Math.min(depth, total);
    return { d: earthOffset(d, y, berm && total > depth), y: crest - y, v: y, w: total - y };
  };
  for (let top = 0; top < deep; top += TIER_H_M) {
    loft(k, DamPart.grass, st, (s) => below(s, top + TIER_H_M, false), (s) => below(s, top, true));
    const edge = (s: Station, off: number, berm: boolean): Row => ({ ...below(s, top + TIER_H_M, berm), v: off });
    if (top + TIER_H_M < deep) loft(k, DamPart.berm, st, (s) => edge(s, 0, true), (s) => edge(s, BERM_W_M, false));
  }
  const flat = (off: number, v: number): RowOf => () => ({ d: off, y: crest, v, w: 1e3 });
  loft(k, DamPart.grass, st, flat(hw + EARTH_SHOULDER_M, 0), flat(hw, 0));
  loft(k, DamPart.road, st, flat(hw, hw), flat(-hw, -hw));
  parapet(k, st, -hw, -hw + 0.4, crest, 1.0);
  const up = d.up ?? 1.5;
  loft(k, DamPart.riprap, st, () => ({ d: -hw, y: crest, v: 0 }), () => ({ d: -hw - up * RIPRAP_DEPTH_M, y: crest - RIPRAP_DEPTH_M, v: RIPRAP_DEPTH_M }));
  rail(k, st, hw - 0.3, () => ({ d: 0, y: crest }));
  lamps(k, st, hw - 0.6, crest);
  // 下游面的階梯與兩側的截水溝：三等分處
  const end = st[st.length - 1].along;
  for (const t of end > 150 ? [0.3, 0.5, 0.7] : [0.5]) {
    const s = stationAt(st, end * t);
    const total = crest - s.foot;
    for (let top = 0; top < total; top += TIER_H_M) {
      const bottom = Math.min(top + TIER_H_M, total);
      const [d0, d1] = [earthOffset(d, top, true), earthOffset(d, bottom)];
      for (const [a0, a1, lift] of [[-0.9, 0.9, 0.22], [-1.5, -0.9, 0.34], [0.9, 1.5, 0.34]] as const) {
        quad(k, DamPart.floor, [at(s, d1, crest - bottom + lift, a0), at(s, d1, crest - bottom + lift, a1), at(s, d0, crest - top + lift, a1), at(s, d0, crest - top + lift, a0)], [[a0, bottom, 1], [a1, bottom, 1], [a1, top, 1], [a0, top, 1]]);
      }
    }
  }
}

/** 弧形閘門：向上游微凸的鋼板與兩側支臂；bottom 抬高時為開啟 */
function gate(k: DamSink, s: Station, a0: number, a1: number, d: number, bottom: number, top: number, arms: number): void {
  const n = 4;
  const bulge = (t: number) => -Math.sin(t * Math.PI) * (top - bottom) * 0.12;
  for (let i = 0; i < n; i++) {
    const [t0, t1] = [i / n, (i + 1) / n];
    const [y0, y1] = [bottom + (top - bottom) * t0, bottom + (top - bottom) * t1];
    const [d0, d1] = [d + bulge(t0), d + bulge(t1)];
    const v = (a: number, y: number): Info => [a - a0, y - bottom, a1 - a0];
    quad(k, DamPart.gate, [at(s, d0, y0, a0), at(s, d0, y0, a1), at(s, d1, y1, a1), at(s, d1, y1, a0)], [v(a0, y0), v(a1, y0), v(a1, y1), v(a0, y1)]);
    quad(k, DamPart.gate, [at(s, d0 - 0.25, y0, a1), at(s, d0 - 0.25, y0, a0), at(s, d1 - 0.25, y1, a0), at(s, d1 - 0.25, y1, a1)], [v(a1, y0), v(a0, y0), v(a0, y1), v(a1, y1)]);
  }
  quad(k, DamPart.gate, [at(s, d, top, a0), at(s, d, top, a1), at(s, d - 0.25, top, a1), at(s, d - 0.25, top, a0)], null);
  quad(k, DamPart.gate, [at(s, d - 0.25, bottom, a0), at(s, d - 0.25, bottom, a1), at(s, d, bottom, a1), at(s, d, bottom, a0)], null);
  if (arms <= 0) return;
  const mid = (bottom + top) / 2;
  for (const a of [a0 + (a1 - a0) * 0.2, a0 + (a1 - a0) * 0.8]) {
    for (const y of [mid - (top - bottom) * 0.28, mid + (top - bottom) * 0.28]) {
      const [p, q] = [at(s, d, y, a), at(s, d + arms, mid, a)];
      for (const [w0, w1] of [[-0.15, 0.15], [0.15, -0.15]]) {
        const o = (c: P3, w: number): P3 => [c[0] - s.mz * w, c[1], c[2] + s.mx * w];
        quad(k, DamPart.steel, [o(p, w0), o(p, w1), o(q, w1), o(q, w0)], null, true);
      }
      quad(k, DamPart.steel, [[p[0], p[1] - 0.15, p[2]], [q[0], q[1] - 0.15, q[2]], [q[0], q[1] + 0.15, q[2]], [p[0], p[1] + 0.15, p[2]]], null, true);
      quad(k, DamPart.steel, [[q[0], q[1] - 0.15, q[2]], [p[0], p[1] - 0.15, p[2]], [p[0], p[1] + 0.15, p[2]], [q[0], q[1] + 0.15, q[2]]], null, true);
    }
  }
}

/** 混凝土壩溢流段：閘門與閘墩寬度、堰頂在水位以下的深度（m） */
const SPILL = { gateW: 7, pierW: 1.6, sillM: 5 };

function emitConcrete(k: DamSink, d: DamSpec, ox: number, oz: number): void {
  const crest = d.crest!;
  const hw = d.topW / 2;
  const arch = d.kind === 'arch';
  const base = stationsOf(d.axis!, d.foot, ox, oz);
  const end = base[base.length - 1].along;
  const low = base.reduce((a, b) => (b.foot < a.foot ? b : a));
  // 溢流段置中於河谷最深處，並完全落在壩長之內
  const n = d.gates ?? 0;
  const pitch = SPILL.gateW + SPILL.pierW;
  const count = Math.min(n, Math.max(0, Math.floor((end * 0.7 - SPILL.pierW) / pitch)));
  const width = count ? count * pitch + SPILL.pierW : 0;
  const mid = Math.max(end * 0.12 + width / 2, Math.min(end * 0.88 - width / 2, arch ? end / 2 : (low.along + end) / 3 + end / 6));
  const [s0, s1] = [mid - width / 2, mid + width / 2];
  const st = stationsOf(d.axis!, d.foot, ox, oz, count ? [s0, s1] : []);
  const H = Math.max(...st.map((s) => crest - s.foot));
  const thick = d.thick ?? 1;
  const slope = (d.down ?? 0.3) * thick;
  const downOff = (y: number) => (arch ? hw + slope * y * (0.7 + (0.5 * y) / H) : hw + slope * Math.max(0, y - 3));
  const upOff = (y: number) => (arch ? hw + 0.07 * H * Math.sin(Math.min(1, y / H) * Math.PI * 0.85) : hw + 0.03 * y);
  const sill = crest - (d.level - Math.min(SPILL.sillM, (crest - low.foot) * 0.4));
  const inSpill = (a: Station, b: Station) => count > 0 && a.along >= s0 - 0.05 && b.along <= s1 + 0.05;
  const rows = arch ? 10 : 6;
  for (let i = 1; i < st.length; i++) {
    const seg = [st[i - 1], st[i]];
    const cut = inSpill(seg[0], seg[1]) ? sill : 0;
    const row = (r: number, side: 1 | -1): RowOf => (s) => {
      const total = crest - s.foot;
      const y = Math.min(total, cut + ((total - cut) * r) / rows);
      return { d: side * (side > 0 ? downOff(y) : upOff(y)), y: crest - y, v: y, w: total - y };
    };
    for (let r = rows; r > 0; r--) loft(k, DamPart.face, seg, row(r, 1), row(r - 1, 1), false, arch);
    for (let r = 0; r < rows; r++) loft(k, DamPart.face, seg, row(r, -1), row(r + 1, -1), false, arch);
    if (cut) {
      loft(k, DamPart.floor, seg, () => ({ d: downOff(cut), y: crest - cut, v: 0 }), () => ({ d: -upOff(cut), y: crest - cut, v: 6 }));
      if (arch) {
        // 自由跌水的挑流唇
        const [l0, l1, y0, y1] = [downOff(cut), downOff(cut) + 5.5, crest - cut, crest - cut - 2.4];
        loft(k, DamPart.floor, seg, () => ({ d: l1, y: y1, v: 0 }), () => ({ d: l0, y: y0, v: 6 }));
        loft(k, DamPart.face, seg, () => ({ d: l1, y: y1 - 1.1, v: cut + 3 }), () => ({ d: l1, y: y1, v: cut + 2 }));
        loft(k, DamPart.face, seg, () => ({ d: downOff(cut + 7), y: crest - cut - 7, v: cut + 7 }), () => ({ d: l1, y: y1 - 1.1, v: cut + 3 }));
      }
    }
  }
  // 壩頂：路面與兩側胸牆連續通過溢流段（該段為橋）
  const flat = (off: number): RowOf => () => ({ d: off, y: crest, v: off });
  loft(k, DamPart.deck, st, flat(hw), flat(-hw));
  parapet(k, st, hw - 0.3, hw, crest, 1.0);
  parapet(k, st, -hw, -hw + 0.3, crest, 1.0);
  lamps(k, st, hw - 0.5, crest);
  if (!count) return;
  const zone = st.filter((s) => s.along >= s0 - 0.05 && s.along <= s1 + 0.05);
  for (const [p, q] of [[{ d: hw, y: crest - 1.3 }, { d: hw, y: crest }], [{ d: -hw, y: crest - 1.3 }, { d: hw, y: crest - 1.3 }], [{ d: -hw, y: crest }, { d: -hw, y: crest - 1.3 }]] as const) loft(k, DamPart.parapet, zone, () => p, () => q);
  const nose = arch ? downOff(sill) + 4.5 : downOff(sill) + 1.5;
  for (let j = 0; j <= count; j++) {
    const s = stationAt(st, s0 + SPILL.pierW / 2 + j * pitch);
    const w = SPILL.pierW / 2;
    box(k, DamPart.face, s, -w, w, -hw - 2, hw + 0.2, crest - sill - 2.5, crest - 1.2);
    box(k, DamPart.face, s, -w, w, hw + 0.2, nose, crest - sill - 3, crest - sill + 3.2);
    if (j === count) break;
    const c = stationAt(st, s0 + SPILL.pierW + SPILL.gateW / 2 + j * pitch);
    gate(k, c, -SPILL.gateW / 2, SPILL.gateW / 2, -hw + 0.6, crest - sill, d.level + 0.6, hw + 1.5);
    // 吊門機房
    box(k, DamPart.house, c, -1.6, 1.6, -hw - 1.2, -hw + 1.2, crest, crest + 2.6, { top: DamPart.roof, seed: 0.5 });
  }
  if (arch) return;
  // 重力壩：溢流面兩側的導流牆，沿壩面到壩趾
  for (const s of [stationAt(st, s0 + SPILL.pierW / 2), stationAt(st, s1 - SPILL.pierW / 2)]) {
    const total = crest - s.foot;
    const [w, steps] = [0.5, 6];
    for (let r = 0; r < steps; r++) {
      const [y0, y1] = [sill + ((total - sill) * r) / steps, sill + ((total - sill) * (r + 1)) / steps];
      const p = (y: number, a: number, h: number): P3 => at(s, downOff(y) + h * 0.9, crest - y + h * 0.4, a);
      const v = (y: number, h: number): Info => [y, 2.2 - h, 9];
      quad(k, DamPart.parapet, [p(y1, w, 0), p(y0, w, 0), p(y0, w, 2.2), p(y1, w, 2.2)], [v(y1, 0), v(y0, 0), v(y0, 2.2), v(y1, 2.2)]);
      quad(k, DamPart.parapet, [p(y0, -w, 0), p(y1, -w, 0), p(y1, -w, 2.2), p(y0, -w, 2.2)], [v(y0, 0), v(y1, 0), v(y1, 2.2), v(y0, 2.2)]);
      quad(k, DamPart.parapet, [p(y1, -w, 2.2), p(y1, w, 2.2), p(y0, w, 2.2), p(y0, -w, 2.2)], null);
    }
  }
}

/** 溢洪道陡槽：U 形槽身、閘墩與閘門（或自由溢流的堰頂）、末端挑流 */
function emitChute(k: DamSink, c: DamChute, level: number, crest: number, ox: number, oz: number): void {
  const st = stationsOf(c.path, c.path.map((p) => p[2]), ox, oz);
  const hw = c.width / 2;
  const wall = 0.7;
  const end = st[st.length - 1].along;
  // 邊牆高度：堰頂附近與壩頂同高，往下游降為 3 m
  const rise = (s: Station) => Math.max(3, (crest + 0.3 - s.foot) * Math.max(0, 1 - Math.max(0, s.along - 14) / 26));
  const lip = (s: Station) => 1.8 * Math.max(0, (s.along - end + 10) / 10) ** 2;
  // 這裡的橫向座標沿用離軸距離：槽中線為軸
  for (let i = 1; i < st.length; i++) {
    const seg = [st[i - 1], st[i]];
    const f = (d: number, h: (s: Station) => number, v: number, w = 0): RowOf => (s) => ({ d, y: s.foot + h(s), v, w });
    loft(k, DamPart.floor, seg, f(hw, lip, hw), f(-hw, lip, -hw));
    for (const side of [1, -1] as const) {
      const rowsOf: RowOf[] = [f(side * hw, () => -0.2, 3), f(side * hw, rise, 0), f(side * (hw + wall), rise, 0), f(side * (hw + wall), () => -4, 7)];
      for (let r = 1; r < rowsOf.length; r++) {
        if (side > 0) loft(k, DamPart.parapet, seg, rowsOf[r], rowsOf[r - 1]);
        else loft(k, DamPart.parapet, seg, rowsOf[r - 1], rowsOf[r]);
      }
    }
  }
  // 末端：挑流唇的立面
  const e = stationAt(st, end);
  box(k, DamPart.face, e, -1.2, 0.05, -hw - wall, hw + wall, e.foot - 5, e.foot + lip(e) - 0.02);
  // 堰頂的橫向結構：以槽中線為基準，沿流向為軸
  const s = stationAt(st, 8);
  const across = (a: number, w: number, y0: number, y1: number, part: number, from: number, to: number, opt = {}) => box(k, part, s, from, to, a - w / 2, a + w / 2, y0, y1, opt);
  if (c.gates > 0) {
    const pier = 1.8;
    const pitch = (c.width - pier) / c.gates;
    const deck = Math.max(crest, level + 3);
    for (let j = 0; j <= c.gates; j++) {
      const a = -hw + pier / 2 + j * pitch;
      across(a, pier, c.sill - 3, deck - 1, DamPart.face, -7, 7);
      if (j === c.gates) break;
      // 閘門面朝上游：以流向為離軸方向建一個轉 90° 的站
      const g: Station = { x: s.x + s.mz * 1.5 - s.mx * (a + pitch / 2), z: s.z - s.mx * 1.5 - s.mz * (a + pitch / 2), mx: s.mz, mz: -s.mx, along: 0, foot: 0 };
      gate(k, g, -(pitch - pier) / 2, (pitch - pier) / 2, 0, c.sill, level + 0.6, 5);
      box(k, DamPart.house, g, -1.7, 1.7, -1.6, 1.2, deck, deck + 2.7, { top: DamPart.roof, seed: 0.5 });
    }
    // 閘墩上的操作橋
    box(k, DamPart.parapet, s, -4, 3, -hw - wall, hw + wall, deck - 1.1, deck, { under: true, top: DamPart.deck });
    const bridge = (d: number, y: number) => at(s, d, y, 0);
    for (let i = 0; i < 4; i++) k.lamps.push(lampAt(bridge(-hw + ((i + 0.5) / 4) * c.width, deck + 4)));
  } else if (c.labyrinth) {
    // 迷宮堰：折線形薄牆，同寬度下溢流長度較長
    const n = Math.max(3, Math.round(c.width / 8));
    const zig: Array<[number, number]> = [];
    for (let j = 0; j <= n * 2; j++) zig.push([j % 2 ? 6 : -4, -hw + (c.width * j) / (n * 2)]);
    for (let j = 1; j < zig.length; j++) {
      const [[a0, d0], [a1, d1]] = [zig[j - 1], zig[j]];
      const [y0, y1] = [c.sill - 4.5, c.sill];
      const [p, q] = [(y: number, o = 0) => at(s, d0, y, a0 + o), (y: number, o = 0) => at(s, d1, y, a1 + o)];
      const len = Math.hypot(a1 - a0, d1 - d0);
      const v: [Info, Info, Info, Info] = [[0, 4.5, 0], [len, 4.5, 0], [len, 0, 4], [0, 0, 4]];
      quad(k, DamPart.face, [q(y0, 0.5), p(y0, 0.5), p(y1, 0.5), q(y1, 0.5)], v);
      quad(k, DamPart.face, [p(y0), q(y0), q(y1), p(y1)], v);
      quad(k, DamPart.face, [p(y1), q(y1), q(y1, 0.5), p(y1, 0.5)], v);
    }
  } else {
    // 自由溢流：圓頂堰
    const prof: Array<[number, number]> = [[-6, -4], [-5, -0.7], [-3.5, 0], [-1, -0.2], [2, -1.4], [6, -4]];
    for (let j = 1; j < prof.length; j++) {
      const [[a0, y0], [a1, y1]] = [prof[j - 1], prof[j]];
      quad(k, DamPart.floor, [at(s, hw, c.sill + y0, a0), at(s, hw, c.sill + y1, a1), at(s, -hw, c.sill + y1, a1), at(s, -hw, c.sill + y0, a0)], [[a0, hw, 0], [a1, hw, 0], [a1, -hw, 0], [a0, -hw, 0]]);
    }
  }
}

const lampAt = (p: P3) => ({ x: p[0], y: p[1], z: p[2] });

/** 攔河堰：閘孔中心距與閘墩寬度（m） */
const BAY_M = 10.5;
const PIER_M = 2;
const HOIST_M = 6;

function emitBarrage(k: DamSink, d: DamSpec, ox: number, oz: number): void {
  const st = stationsOf(d.axis!, undefined, ox, oz);
  const L = st[st.length - 1].along;
  const [U, T, deck] = [d.level, d.tail!, d.crest!];
  const hw = d.topW / 2;
  const n = Math.max(2, Math.round((L - PIER_M) / BAY_M));
  const pitch = (L - PIER_M) / n;
  const base = T - 3;
  // 堰底與下游護坦
  const sec: Array<[number, number]> = [[16, T - 2.2], [7, T - 0.3], [-3.5, T + 0.5], [-8, T + 0.5], [-8, T - 2.5]];
  for (let i = 1; i < sec.length; i++) loft(k, DamPart.floor, st, () => ({ d: sec[i - 1][0], y: sec[i - 1][1], v: sec[i - 1][0] }), () => ({ d: sec[i][0], y: sec[i][1], v: sec[i][0] }));
  const open = new Set([Math.floor(n * 0.4), Math.floor(n * 0.4) + 1]);
  for (let j = 0; j <= n; j++) {
    const s = stationAt(st, PIER_M / 2 + j * pitch);
    const w = PIER_M / 2;
    box(k, DamPart.face, s, -w, w, -6, 3.4, base, deck - 1);
    box(k, DamPart.face, s, -w, w, 3.4, 8, base, Math.min(deck - 1, U + 0.6));
    // 上游側的尖形墩頭
    for (const side of [1, -1] as const) {
      const p = (d0: number, a: number, y: number) => at(s, d0, y, a);
      const v: [Info, Info, Info, Info] = [[0, deck - 1 - base, 0], [2, deck - 1 - base, 0], [2, 0, 9], [0, 0, 9]];
      if (side > 0) quad(k, DamPart.face, [p(-6, w, base), p(-7.4, 0, base), p(-7.4, 0, deck - 1), p(-6, w, deck - 1)], v);
      else quad(k, DamPart.face, [p(-7.4, 0, base), p(-6, -w, base), p(-6, -w, deck - 1), p(-7.4, 0, deck - 1)], v);
    }
    // 吊門架的門柱
    box(k, DamPart.parapet, s, -w * 0.8, w * 0.8, -5.6, -3.4, deck - 1, deck + HOIST_M);
    if (j === n) break;
    const c = stationAt(st, PIER_M / 2 + (j + 0.5) * pitch);
    const half = pitch / 2 - w;
    const sill = T + 0.5;
    const lift = open.has(j) ? Math.min(1.6, (U - sill) * 0.4) : 0;
    gate(k, c, -half, half, -4.4, sill + lift, U + 0.7 + lift, 0);
    // 門槽鋼索與機房
    box(k, DamPart.house, c, -1.8, 1.8, -5.9, -3.1, deck + HOIST_M + 1, deck + HOIST_M + 3.4, { top: DamPart.roof, seed: (j * 0.37) % 1 });
    for (const a of [-half * 0.7, half * 0.7]) box(k, DamPart.steel, c, a - 0.05, a + 0.05, -4.5, -4.4, U + 0.7 + lift, deck + HOIST_M, { fine: true });
    if (lift > 0) {
      const prof: Array<[number, number]> = [[-4.4, sill + lift * 0.9], [-1, sill + lift * 0.75], [4, T + 0.7], [8, T + 0.2]];
      let along = 0;
      for (let i = 1; i < prof.length; i++) {
        const [[d0, y0], [d1, y1]] = [prof[i - 1], prof[i]];
        const len = Math.hypot(d1 - d0, y1 - y0);
        flowQuad(k, FlowPart.fall, [at(c, d1, y1, -half), at(c, d1, y1, half), at(c, d0, y0, half), at(c, d0, y0, -half)], [[-half, along + len, 1], [half, along + len, 1], [half, along, 1], [-half, along, 1]]);
        along += len;
      }
      flowQuad(k, FlowPart.foam, [at(c, 46, T - 0.35, -half - 7), at(c, 46, T - 0.35, half + 7), at(c, 6, T - 0.35, half + 1), at(c, 6, T - 0.35, -half - 1)], [[-half - 7, 40, 0], [half + 7, 40, 0], [half + 1, 0, 1], [-half - 1, 0, 1]]);
    }
    // 消能墩
    for (let a = -half + 0.8; a < half - 0.5; a += 2.4) box(k, DamPart.face, c, a, a + 1.2, 9, 10.4, T - 2, T + 0.1, { fine: true });
  }
  // 吊門架橫梁與操作橋
  const slab = (part: number, top: number, d0: number, d1: number, y0: number, y1: number) => {
    loft(k, part, st, () => ({ d: d1, y: y0, v: y1 - y0 }), () => ({ d: d1, y: y1, v: 0 }));
    loft(k, top, st, () => ({ d: d1, y: y1, v: d1 }), () => ({ d: d0, y: y1, v: d0 }));
    loft(k, part, st, () => ({ d: d0, y: y1, v: 0 }), () => ({ d: d0, y: y0, v: y1 - y0 }));
    loft(k, part, st, () => ({ d: d0, y: y0, v: 0 }), () => ({ d: d1, y: y0, v: 0 }));
  };
  slab(DamPart.parapet, DamPart.deck, -6.2, -2.8, deck + HOIST_M, deck + HOIST_M + 1);
  slab(DamPart.parapet, DamPart.deck, -hw, hw, deck - 1, deck);
  rail(k, st, hw - 0.15, () => ({ d: 0, y: deck }));
  rail(k, st, -hw + 0.15, () => ({ d: 0, y: deck }));
  rail(k, st, -2.9, () => ({ d: 0, y: deck + HOIST_M + 1 }));
  lamps(k, st, hw - 0.4, deck, pitch * 2);
  // 兩岸橋台與下游翼牆
  for (const [s, side] of [[stationAt(st, 0), -1], [stationAt(st, L), 1]] as const) {
    const [a0, a1] = side < 0 ? [-6, 0.4] : [-0.4, 6];
    box(k, DamPart.face, s, a0, a1, -9, 9, base, deck + 0.02, { top: DamPart.deck });
    const [w0, w1] = side < 0 ? [-1, -0.2] : [0.2, 1];
    for (let r = 0; r < 4; r++) box(k, DamPart.face, s, w0, w1, 9 + r * 6, 15 + r * 6, base, deck - ((deck - T - 1.5) * (r + 1)) / 4);
    box(k, DamPart.face, s, w0, w1, -20, -9, base, Math.min(deck, U + 1.6));
  }
}

/** 橡皮壩：混凝土堰座上的充氣橡皮袋，每隔一段設閘墩；水由袋頂薄薄溢流 */
function emitRubber(k: DamSink, d: DamSpec, ox: number, oz: number): void {
  const st = stationsOf(d.axis!, undefined, ox, oz);
  const L = st[st.length - 1].along;
  const [U, T] = [d.level, d.tail!];
  const top = T + 0.35;
  const sec: Array<[number, number]> = [[12, T - 1.6], [6, T - 0.1], [-4, top], [-5, T - 1.6]];
  for (let i = 1; i < sec.length; i++) loft(k, DamPart.floor, st, () => ({ d: sec[i - 1][0], y: sec[i - 1][1], v: sec[i - 1][0] }), () => ({ d: sec[i][0], y: sec[i][1], v: sec[i][0] }));
  const h = U + 0.12 - top;
  const steps = 8;
  const arc = (r: number): Row => {
    const t = (r / steps) * Math.PI;
    return { d: Math.cos(t) * h * 1.15, y: top + Math.sin(t) ** 0.7 * h, v: r / steps };
  };
  for (let r = 1; r <= steps; r++) loft(k, DamPart.rubber, st, () => arc(r - 1), () => arc(r), false, true);
  const spans = Math.max(1, Math.round(L / 60));
  for (let j = 0; j <= spans; j++) {
    const s = stationAt(st, 0.8 + ((L - 1.6) * j) / spans);
    box(k, DamPart.face, s, -0.8, 0.8, -4, 5, T - 2, U + 1);
  }
  for (let i = 1; i < st.length; i++) {
    const [a, b] = [st[i - 1], st[i]];
    for (let r = 1; r <= steps / 2; r++) {
      const [p, q] = [arc(r - 1), arc(r)];
      const y = (x: Row) => x.y + 0.05;
      flowQuad(k, FlowPart.film, [at(a, p.d + 0.05, y(p)), at(b, p.d + 0.05, y(p)), at(b, q.d + 0.05, y(q)), at(a, q.d + 0.05, y(q))], [[a.along, 3 - r * 0.7, 1], [b.along, 3 - r * 0.7, 1], [b.along, 2.3 - r * 0.7, 1], [a.along, 2.3 - r * 0.7, 1]]);
    }
    flowQuad(k, FlowPart.foam, [at(a, 13, T - 0.3), at(b, 13, T - 0.3), at(b, h, T + 0.3), at(a, h, T + 0.3)], [[a.along, 12, 0], [b.along, 12, 0], [b.along, 0, 0.8], [a.along, 0, 0.8]]);
  }
}

/** 一座水壩的網格，追加到 sink；(ox, oz) 為原點 */
export function emitDam(sink: DamSink, d: DamSpec, ox: number, oz: number): void {
  if (d.kind === 'earth') emitEarth(sink, d, ox, oz);
  else if (d.kind === 'arch' || d.kind === 'gravity') emitConcrete(sink, d, ox, oz);
  else if (d.kind === 'barrage') emitBarrage(sink, d, ox, oz);
  else if (d.kind === 'rubber') emitRubber(sink, d, ox, oz);
  if (d.chute) emitChute(sink, d.chute, d.level, d.crest ?? d.level + 3, ox, oz);
}

/** 低堰與固床工：梯形混凝土堰體、堰面白水與下游泡沫 */
export function emitWeir(sink: DamSink, w: WeirSpec, ox: number, oz: number): void {
  const [top, foot, tail] = w;
  const axis: Array<[number, number]> = [];
  for (let i = 3; i < w.length; i += 2) axis.push([w[i], w[i + 1]]);
  const st = stationsOf(axis, undefined, ox, oz);
  const drop = top - foot;
  const toe = 0.6 + drop * 0.8;
  const sec: Array<[number, number]> = [[toe, foot], [0.6, top], [-0.6, top], [-0.6, foot]];
  for (let i = 1; i < sec.length; i++) loft(sink, DamPart.floor, st, () => ({ d: sec[i - 1][0], y: sec[i - 1][1], v: sec[i - 1][0] }), () => ({ d: sec[i][0], y: sec[i][1], v: sec[i][0] }));
  const L = st[st.length - 1].along;
  for (const s of [stationAt(st, 0), stationAt(st, L)]) box(sink, DamPart.face, s, -0.5, 0.5, -3, toe + 2, foot, top + 1);
  for (let i = 1; i < st.length; i++) {
    const [a, b] = [st[i - 1], st[i]];
    const face = (s: Station, d: number, y: number) => at(s, d + 0.1, y + 0.1);
    flowQuad(sink, FlowPart.fall, [face(a, toe, foot), face(b, toe, foot), face(b, 0.6, top), face(a, 0.6, top)], [[a.along, drop * 1.3, 1], [b.along, drop * 1.3, 1], [b.along, 0, 0.6], [a.along, 0, 0.6]]);
    // 堰面接到下游水面的位置起，泡沫往下游 9 m 漸淡
    const hit = 0.6 + Math.max(0, top - tail) * 0.8;
    flowQuad(sink, FlowPart.foam, [at(a, hit + 9, tail), at(b, hit + 9, tail), at(b, hit - 0.5, tail), at(a, hit - 0.5, tail)], [[a.along, 9, 0], [b.along, 9, 0], [b.along, 0, 1], [a.along, 0, 1]]);
  }
}
