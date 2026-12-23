import { HarborKind, forEachEdge, nearSolid, type HarborHead, type HarborSolid } from './harborData';

/**
 * 人工岸線的立體結構（純函式，可單元測試）：堤頂、岸壁、胸牆、消波塊護坡、碼頭車擋與路燈、堤頭燈塔與消波塊的擺放。
 * 斷面依一般沉箱堤與拋石護坡的比例推估，是遊戲設定，不是實測值。
 */

/** 部位代碼，與 harborMaterial.ts 的著色器一致 */
export const Part = { deck: 0, wall: 1, rubble: 2, parapet: 3, pier: 4, quay: 5, red: 6, green: 7, lantern: 8, foam: 9, berth: 10, curb: 11, steel: 12, poolWhite: 13, poolWarm: 14 } as const;

/** 岸壁往水下延伸的深度（m）：海面近岸略透明，牆腳要埋在看不到的深度 */
const FOOT_Y = -5;
/** 護坡：起點低於堤頂、坡腳深度與水平寬度（m） */
const RUBBLE_DROP_M = 0.9;
const RUBBLE_FOOT_Y = -2.4;

export interface HarborSink {
  /** 相對於原點的座標 */
  pos: number[];
  normal: number[];
  /** 部位代碼、沿線距離（m）、離頂面或離堤緣的距離（m） */
  info: number[];
  index: number[];
}

export const createHarborSink = (): HarborSink => ({ pos: [], normal: [], info: [], index: [] });

type P3 = readonly [number, number, number];

/** 四邊形 a→b→c→d（由外側看為逆時針）；uv 為各頂點的沿線距離與第二座標 */
function quad(s: HarborSink, part: number, a: P3, b: P3, c: P3, d: P3, uv: readonly number[]): void {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(nx, ny, nz) || 1;
  [nx, ny, nz] = [nx / l, ny / l, nz / l];
  const base = s.pos.length / 3;
  [a, b, c, d].forEach((p, i) => {
    s.pos.push(p[0], p[1], p[2]);
    s.normal.push(nx, ny, nz);
    s.info.push(part, uv[i * 2], uv[i * 2 + 1]);
  });
  s.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** 沿外側斜接的單位偏移：兩邊法線的平分方向，轉角太尖時限制長度 */
function miter(v: ArrayLike<number>, p: number, i: number, q: number): [number, number] {
  const n = (a: number, b: number): [number, number] => {
    const [dx, dz] = [v[b * 2] - v[a * 2], v[b * 2 + 1] - v[a * 2 + 1]];
    const l = Math.hypot(dx, dz) || 1;
    return [dz / l, -dx / l];
  };
  const [ax, az] = n(p, i);
  const [bx, bz] = n(i, q);
  const [mx, mz] = [ax + bx, az + bz];
  const m2 = mx * mx + mz * mz;
  // |m|² ＝ 2(1＋cosθ)；偏移長度 1/cos(θ/2) 限制在 1.8 倍以內
  if (m2 < 1e-6) return [bx, bz];
  const k = Math.min(2 / m2, 1.8 / Math.sqrt(m2));
  return [mx * k, mz * k];
}

/** 平均寬度（m）：胸牆厚度不能超過堤寬的一部分 */
export function meanWidth(s: HarborSolid): number {
  let area = 0;
  let len = 0;
  forEachEdge(s, (i, j) => {
    const v = s.verts;
    area += v[i * 2] * v[j * 2 + 1] - v[j * 2] * v[i * 2 + 1];
    len += Math.hypot(v[j * 2] - v[i * 2], v[j * 2 + 1] - v[i * 2 + 1]);
  });
  return Math.abs(area) / Math.max(len, 1);
}

/** 向海側護坡的水平寬度與胸牆尺寸（m） */
export function sectionOf(s: HarborSolid): { rubble: number; parapetH: number; parapetW: number; unit: number } {
  return { rubble: s.big ? 9 : 6, parapetH: s.big ? 1.7 : 1.0, parapetW: Math.min(s.big ? 1.6 : 1.0, meanWidth(s) * 0.35), unit: s.big ? 2.9 : 2.1 };
}

/** exposed 的靠船側代碼，與車擋的內縮、寬度、高度（m） */
const BERTH = 2;
const CURB_IN_M = 0.3;
const CURB_W_M = 0.3;
const CURB_H_M = 0.25;

/** 碎浪帶：由護坡水線往內、往外的寬度與離水面高度（m） */
const FOAM_IN_M = 1.2;
const FOAM_OUT_M = 6;
const FOAM_Y = 0.12;

/** 一座結構的網格，追加到 sink；碎浪帶追加到 foam（半透明，分開繪製）；(ox, oz) 為原點 */
export function emitSolid(sink: HarborSink, foam: HarborSink, s: HarborSolid, ox: number, oz: number): void {
  const v = s.verts;
  const top = s.crown;
  const base = sink.pos.length / 3;
  const part = s.kind === HarborKind.breakwater ? Part.deck : s.kind === HarborKind.pier ? Part.pier : Part.quay;
  for (let i = 0; i < v.length; i += 2) {
    sink.pos.push(v[i] - ox, top, v[i + 1] - oz);
    sink.normal.push(0, 1, 0);
    sink.info.push(part, 0, 0);
  }
  // 頂面朝上：依各三角形的繞向調整
  for (let i = 0; i < s.index.length; i += 3) {
    const [a, b, c] = [s.index[i], s.index[i + 1], s.index[i + 2]];
    const up = (v[b * 2] - v[a * 2]) * (v[c * 2 + 1] - v[a * 2 + 1]) - (v[b * 2 + 1] - v[a * 2 + 1]) * (v[c * 2] - v[a * 2]) < 0;
    sink.index.push(base + a, base + (up ? b : c), base + (up ? c : b));
  }
  const sec = sectionOf(s);
  let along = 0;
  let ring = -1;
  forEachEdge(s, (i, j, p, q) => {
    if (i < ring) along = 0;
    ring = i;
    const [ax, az, bx, bz] = [v[i * 2] - ox, v[i * 2 + 1] - oz, v[j * 2] - ox, v[j * 2 + 1] - oz];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) return;
    const [s0, s1] = [along, along + len];
    along = s1;
    const sea = s.exposed[i] === 1;
    const berth = s.exposed[i] === BERTH;
    const wallTop = sea ? top + sec.parapetH : top;
    quad(sink, berth ? Part.berth : Part.wall, [bx, FOOT_Y, bz], [ax, FOOT_Y, az], [ax, wallTop, az], [bx, wallTop, bz], [s1, wallTop - FOOT_Y, s0, wallTop - FOOT_Y, s0, 0, s1, 0]);
    if (berth) {
      const at = (m: readonly [number, number], x: number, z: number, d: number, y: number): P3 => [x - m[0] * d, y, z - m[1] * d];
      const [ca, cb] = [s.exposed[p] === BERTH ? miter(v, p, i, j) : ([(bz - az) / len, -(bx - ax) / len] as const), s.exposed[j] === BERTH ? miter(v, i, j, q) : ([(bz - az) / len, -(bx - ax) / len] as const)];
      const [c0, c1, cy] = [CURB_IN_M, CURB_IN_M + CURB_W_M, top + CURB_H_M];
      quad(sink, Part.curb, at(cb, bx, bz, c0, top), at(ca, ax, az, c0, top), at(ca, ax, az, c0, cy), at(cb, bx, bz, c0, cy), [s1, 1, s0, 1, s0, 1, s1, 1]);
      quad(sink, Part.curb, at(ca, ax, az, c0, cy), at(ca, ax, az, c1, cy), at(cb, bx, bz, c1, cy), at(cb, bx, bz, c0, cy), [s0, 0, s0, 0, s1, 0, s1, 0]);
      quad(sink, Part.curb, at(ca, ax, az, c1, top), at(cb, bx, bz, c1, top), at(cb, bx, bz, c1, cy), at(ca, ax, az, c1, cy), [s0, 1, s1, 1, s1, 1, s0, 1]);
    }
    if (!sea) return;
    const [ma, mb] = [miter(v, p, i, j), miter(v, i, j, q)];
    const before = s.exposed[p] === 1;
    const after = s.exposed[j] === 1;
    const [nx, nz] = [(bz - az) / len, -(bx - ax) / len];
    // 相鄰的邊也向海時才斜接，否則垂直於本邊收頭
    const oa: readonly [number, number] = before ? ma : [nx, nz];
    const ob: readonly [number, number] = after ? mb : [nx, nz];
    // 胸牆：外面與岸壁同一平面（上面已併入），這裡補牆頂、內面與兩端
    const w = sec.parapetW;
    const ia: P3 = [ax - oa[0] * w, wallTop, az - oa[1] * w];
    const ib: P3 = [bx - ob[0] * w, wallTop, bz - ob[1] * w];
    quad(sink, Part.parapet, [ax, wallTop, az], ia, ib, [bx, wallTop, bz], [s0, 0, s0, w, s1, w, s1, 0]);
    quad(sink, Part.parapet, [ia[0], top, ia[2]], [ib[0], top, ib[2]], ib, ia, [s0, sec.parapetH, s1, sec.parapetH, s1, 0, s0, 0]);
    if (!before) quad(sink, Part.parapet, [ax, top, az], [ia[0], top, ia[2]], ia, [ax, wallTop, az], [s0, 1, s0, 1, s0, 0, s0, 0]);
    if (!after) quad(sink, Part.parapet, [ib[0], top, ib[2]], [bx, top, bz], [bx, wallTop, bz], ib, [s1, 1, s1, 1, s1, 0, s1, 0]);
    // 護坡：消波塊下方的底，遠處單獨代表整片消波塊
    const y0 = top - RUBBLE_DROP_M;
    const r = sec.rubble;
    const fa: P3 = [ax + oa[0] * r, RUBBLE_FOOT_Y, az + oa[1] * r];
    const fb: P3 = [bx + ob[0] * r, RUBBLE_FOOT_Y, bz + ob[1] * r];
    quad(sink, Part.rubble, [bx, y0, bz], fb, fa, [ax, y0, az], [s1, 0, s1, r, s0, r, s0, 0]);
    // 碎浪：info 的第三個值由內緣 0 到外緣 1
    const line = (y0 / (y0 - RUBBLE_FOOT_Y)) * r;
    const at = (o: readonly [number, number], x: number, z: number, d: number): P3 => [x + o[0] * d, FOAM_Y, z + o[1] * d];
    quad(foam, Part.foam, at(ob, bx, bz, line - FOAM_IN_M), at(ob, bx, bz, line + FOAM_OUT_M), at(oa, ax, az, line + FOAM_OUT_M), at(oa, ax, az, line - FOAM_IN_M), [s1, 0, s1, 1, s0, 1, s0, 0]);
    if (!before) quad(sink, Part.rubble, fa, [ax, RUBBLE_FOOT_Y, az], [ax, y0, az], [ax, y0, az], [s0, r, s0, 0, s0, 0, s0, 0]);
    if (!after) quad(sink, Part.rubble, [bx, RUBBLE_FOOT_Y, bz], fb, [bx, y0, bz], [bx, y0, bz], [s1, 0, s1, r, s1, 0, s1, 0]);
  });
}

/** 碼頭路燈：間距、離靠船側的距離與燈桿高度（m，遊戲設定） */
const LAMP_STEP_M = 45;
const LAMP_IN_M = 7;
export const LAMP_H_M = 11;

export interface QuayLamp {
  x: number;
  z: number;
  /** 指向水面的單位向量 */
  nx: number;
  nz: number;
  /** 暖色鈉燈（其餘為白光） */
  warm: boolean;
}

/** 沿靠船側每 LAMP_STEP_M 一盞；碼頭面太窄放不下時略過 */
export function quayLamps(s: HarborSolid): QuayLamp[] {
  const out: QuayLamp[] = [];
  const v = s.verts;
  let left = LAMP_STEP_M / 2;
  forEachEdge(s, (i, j) => {
    if (s.exposed[i] !== BERTH) return;
    const [ax, az, dx, dz] = [v[i * 2], v[i * 2 + 1], v[j * 2] - v[i * 2], v[j * 2 + 1] - v[i * 2 + 1]];
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) return;
    const [nx, nz] = [dz / len, -dx / len];
    for (; left < len; left += LAMP_STEP_M) {
      const t = left / len;
      const [x, z] = [ax + dx * t - nx * LAMP_IN_M, az + dz * t - nz * LAMP_IN_M];
      if (nearSolid(s, x, z, 0) && nearSolid(s, x - nx * 1.5, z - nz * 1.5, 0) && out.every((l) => Math.hypot(l.x - x, l.z - z) > LAMP_STEP_M * 0.6)) {
        // 新舊燈具混用：三成為暖色（遊戲設定）
        out.push({ x, z, nx, nz, warm: Math.abs(Math.sin(x * 12.9 + z * 78.2)) < 0.3 });
      }
    }
    left -= len;
  });
  return out;
}

/** 燈桿與兩側燈具 */
export function emitLamp(sink: HarborSink, l: QuayLamp, ground: number, ox: number, oz: number): void {
  const [cx, cz] = [l.x - ox, l.z - oz];
  const top = ground + LAMP_H_M;
  for (let k = 0; k < 4; k++) {
    const at = (a: number, r: number, y: number): P3 => [cx + Math.cos((a * Math.PI) / 2) * r, y, cz + Math.sin((a * Math.PI) / 2) * r];
    quad(sink, Part.steel, at(k + 1, 0.16, ground), at(k, 0.16, ground), at(k, 0.09, top), at(k + 1, 0.09, top), [0, 0, 0, 0, 0, 0, 0, 0]);
  }
  // 橫桿與燈具合成一片扁盒：上面、兩側與發亮的底面
  const [hw, hl, y0, y1] = [0.17, 1.5, top - 0.12, top + 0.06];
  const p = (a: number, b: number, y: number): P3 => [cx + l.nx * a - l.nz * b, y, cz + l.nz * a + l.nx * b];
  quad(sink, Part.steel, p(-hl, -hw, y1), p(-hl, hw, y1), p(hl, hw, y1), p(hl, -hw, y1), [0, 0, 0, 0, 0, 0, 0, 0]);
  quad(sink, Part.lantern, p(-hl, hw, y0), p(-hl, -hw, y0), p(hl, -hw, y0), p(hl, hw, y0), [0, 0, 0, 0, 0, 0, 0, 0]);
  quad(sink, Part.steel, p(hl, hw, y0), p(-hl, hw, y0), p(-hl, hw, y1), p(hl, hw, y1), [0, 0, 0, 0, 0, 0, 0, 0]);
  quad(sink, Part.steel, p(-hl, -hw, y0), p(hl, -hw, y0), p(hl, -hw, y1), p(-hl, -hw, y1), [0, 0, 0, 0, 0, 0, 0, 0]);
}

/** 路燈照在鋪面上的範圍：半徑、離鋪面的高度（m） */
export const POOL_R_M = 24;
const POOL_LIFT_M = 0.06;

/**
 * 路燈的地面光斑：平貼在碼頭面上的四邊形，第二、三個屬性為沿岸與離岸的距離，亮度由著色器計算。
 * 向海側止於車擋，沿岸兩側遇到碼頭面盡頭就截短，燈光才不會浮在水面上。
 */
export function emitPool(sink: HarborSink, l: QuayLamp, s: HarborSolid, ox: number, oz: number): void {
  const reach = (dir: number): number => {
    let r = 0;
    for (; r < POOL_R_M; r += 3) if (!nearSolid(s, l.x - l.nz * dir * (r + 3) + l.nx * 5, l.z + l.nx * dir * (r + 3) + l.nz * 5, 0.5)) break;
    return dir * r;
  };
  const [a0, a1, b0, b1] = [reach(-1), reach(1), -POOL_R_M, LAMP_IN_M - 0.6];
  const p = (a: number, b: number): P3 => [l.x - ox - l.nz * a + l.nx * b, s.crown + POOL_LIFT_M, l.z - oz + l.nx * a + l.nz * b];
  quad(sink, l.warm ? Part.poolWarm : Part.poolWhite, p(a1, b0), p(a1, b1), p(a0, b1), p(a0, b0), [a1, b0, a1, b1, a0, b1, a0, b0]);
}

/** 堤頭燈塔的光源高出堤頂多少（m）。主要港口的塔高約 11～21 m、漁港多為 5～9 m 燈杆，取中間值 */
export const headLight = (big: boolean): number => (big ? 12.9 : 7.4);

/** 堤頭燈塔：基座、塔身、平台與燈籠 */
export function emitHead(sink: HarborSink, h: HarborHead, crown: number, big: boolean, ox: number, oz: number): void {
  const [cx, cz] = [h.x - ox, h.z - oz];
  const body = h.color === 1 ? Part.green : Part.red;
  const drum = (part: number, y0: number, y1: number, r0: number, r1: number, cap: boolean, n = 12) => {
    const at = (k: number, r: number, y: number): P3 => [cx + Math.cos((k / n) * Math.PI * 2) * r, y, cz + Math.sin((k / n) * Math.PI * 2) * r];
    for (let k = 0; k < n; k++) {
      quad(sink, part, at(k + 1, r0, y0), at(k, r0, y0), at(k, r1, y1), at(k + 1, r1, y1), [0, y1 - y0, 0, y1 - y0, 0, 0, 0, 0]);
      if (cap) quad(sink, part, at(k + 1, r1, y1), at(k, r1, y1), [cx, y1, cz], [cx, y1, cz], [0, 0, 0, 0, 0, 0, 0, 0]);
    }
  };
  // 塔身高度與半徑；燈籠上下為平台與圓錐頂
  const [tall, r] = big ? [11.2, 1.7] : [5.7, 1.2];
  const top = crown + 0.7 + tall;
  drum(Part.deck, crown - 0.5, crown + 0.7, r + 1.05, r + 1.05, true);
  drum(body, crown + 0.7, top, r, r * 0.72, false);
  drum(body, top, top + 0.35, r * 1.18, r * 1.18, true);
  drum(Part.lantern, top + 0.35, top + 1.8, r * 0.52, r * 0.52, false, 8);
  drum(body, top + 1.8, top + 2.7, r * 0.68, 0.08, true, 8);
}

export interface ArmorChunk {
  cx: number;
  cz: number;
  /** 每 16 個一組的矩陣（欄優先），平移相對於 (cx, 0, cz) */
  matrices: Float32Array;
}

/** 消波塊每多少公尺分成一個區塊，各自依距離選擇精細度 */
const ARMOR_CHUNK_M = 40;

/** 可重現的亂數（mulberry32） */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 四元數（x, y, z, w）、等比縮放與平移組成矩陣，追加到 out */
function pushMatrix(out: number[], x: number, y: number, z: number, w: number, k: number, tx: number, ty: number, tz: number): void {
  out.push(
    (1 - 2 * (y * y + z * z)) * k, 2 * (x * y + z * w) * k, 2 * (x * z - y * w) * k, 0,
    2 * (x * y - z * w) * k, (1 - 2 * (x * x + z * z)) * k, 2 * (y * z + x * w) * k, 0,
    2 * (x * z + y * w) * k, 2 * (y * z - x * w) * k, (1 - 2 * (x * x + y * y)) * k, 0,
    tx, ty, tz, 1
  );
}

/** 消波塊：沿向海側的護坡交錯堆疊，依沿線距離切成小區塊 */
export function placeArmor(s: HarborSolid): ArmorChunk[] {
  const out: ArmorChunk[] = [];
  const v = s.verts;
  const { rubble, unit } = sectionOf(s);
  const y0 = s.crown - RUBBLE_DROP_M;
  forEachEdge(s, (i, j, p, q) => {
    if (s.exposed[i] !== 1) return;
    const [ax, az, bx, bz] = [v[i * 2], v[i * 2 + 1], v[j * 2], v[j * 2 + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.5) return;
    const flat: [number, number] = [(bz - az) / len, -(bx - ax) / len];
    const ma = s.exposed[p] === 1 ? miter(v, p, i, j) : flat;
    const mb = s.exposed[j] === 1 ? miter(v, i, j, q) : flat;
    const rand = rng(Math.round(ax * 7.3) ^ Math.round(az * 131.7));
    const cells = Array.from({ length: Math.ceil(len / ARMOR_CHUNK_M) }, () => [] as number[]);
    const centre = (c: number): [number, number] => [ax + ((bx - ax) * (c + 0.5)) / cells.length, az + ((bz - az) * (c + 0.5)) / cells.length];
    const gap = unit * 0.76;
    const rows = Math.ceil((rubble - unit * 0.3) / (unit * 0.68));
    for (let r = 0; r < rows; r++) {
      const off = unit * 0.45 + r * unit * 0.68;
      const y = y0 + ((RUBBLE_FOOT_Y - y0) * off) / rubble + unit * 0.12;
      if (y < -unit * 0.75) break;
      // 外側較長：依該排實際長度決定個數，轉角才不會太疏
      const [px, pz] = [ax + ma[0] * off, az + ma[1] * off];
      const [qx, qz] = [bx + mb[0] * off, bz + mb[1] * off];
      const n = Math.max(1, Math.round(Math.hypot(qx - px, qz - pz) / gap));
      for (let k = 0; k < n; k++) {
        const t = (k + (r % 2 ? 0.75 : 0.25) + (rand() - 0.5) * 0.3) / n;
        const size = unit * (0.92 + rand() * 0.16);
        // 均勻分布的隨機旋轉（Shoemake 1992）
        const [u1, u2, u3] = [rand(), rand() * Math.PI * 2, rand() * Math.PI * 2];
        const [sa, sb] = [Math.sqrt(1 - u1), Math.sqrt(u1)];
        const c = Math.max(0, Math.min(cells.length - 1, Math.floor(t * cells.length)));
        const [cx, cz] = centre(c);
        const jitter = () => (rand() - 0.5) * unit * 0.25;
        pushMatrix(cells[c], sa * Math.sin(u2), sa * Math.cos(u2), sb * Math.sin(u3), sb * Math.cos(u3), size, px + (qx - px) * t - cx + jitter(), y + (rand() - 0.4) * unit * 0.3, pz + (qz - pz) * t - cz + jitter());
      }
    }
    cells.forEach((data, c) => {
      const [cx, cz] = centre(c);
      if (data.length) out.push({ cx, cz, matrices: new Float32Array(data) });
    });
  });
  return out;
}

/** 消波塊（四腳）外形：四支錐形腳由中心指向正四面體頂點；總高約為 1。sides 為每支腳的邊數，cap 為腳端是否為平面（否則收成尖端，給遠處用）；shade 為明暗（0＝四腳交會的凹處） */
export function armorGeometry(sides: number, cap: boolean): { pos: Float32Array; normal: Float32Array; shade: Float32Array; index: Uint16Array } {
  const pos: number[] = [];
  const nor: number[] = [];
  const shade: number[] = [];
  const index: number[] = [];
  const legs: P3[] = [[0, 1, 0], [0.942809, -1 / 3, 0], [-0.471405, -1 / 3, 0.816497], [-0.471405, -1 / 3, -0.816497]];
  const [reach, rIn, rOut] = cap ? [0.58, 0.2, 0.125] : [0.66, 0.22, 0];
  for (const d of legs) {
    const ref: P3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let u: [number, number, number] = [d[1] * ref[2] - d[2] * ref[1], d[2] * ref[0] - d[0] * ref[2], d[0] * ref[1] - d[1] * ref[0]];
    const l = Math.hypot(...u);
    u = [u[0] / l, u[1] / l, u[2] / l];
    const w: P3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    const base = pos.length / 3;
    for (let k = 0; k < sides; k++) {
      const [c, s] = [Math.cos((k / sides) * Math.PI * 2), Math.sin((k / sides) * Math.PI * 2)];
      const r: P3 = [u[0] * c + w[0] * s, u[1] * c + w[1] * s, u[2] * c + w[2] * s];
      for (const [at, rad] of [[0.02, rIn], [reach, rOut]]) {
        pos.push(d[0] * at + r[0] * rad, d[1] * at + r[1] * rad, d[2] * at + r[2] * rad);
        const n: P3 = [r[0] + d[0] * 0.13, r[1] + d[1] * 0.13, r[2] + d[2] * 0.13];
        const m = Math.hypot(...n);
        nor.push(n[0] / m, n[1] / m, n[2] / m);
        shade.push(at === reach ? 1 : 0);
      }
    }
    for (let k = 0; k < sides; k++) {
      const [a, b] = [base + k * 2, base + ((k + 1) % sides) * 2];
      index.push(a, b, a + 1);
      if (cap) index.push(b, b + 1, a + 1);
    }
    if (cap) {
      const top = pos.length / 3;
      for (let k = 0; k < sides; k++) {
        const e = (base + k * 2 + 1) * 3;
        pos.push(pos[e], pos[e + 1], pos[e + 2]);
        nor.push(d[0], d[1], d[2]);
        shade.push(1);
      }
      for (let k = 1; k + 1 < sides; k++) index.push(top, top + k, top + k + 1);
    }
  }
  return { pos: new Float32Array(pos), normal: new Float32Array(nor), shade: new Float32Array(shade), index: new Uint16Array(index) };
}
