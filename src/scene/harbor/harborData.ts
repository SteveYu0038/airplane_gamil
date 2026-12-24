/**
 * 人工岸線資料（第六輪補修七、八）：防波堤、突堤與碼頭面的平面、向海側與靠船側標記、堤頭燈塔。
 * 由 tools/world/build_harbors_v03.py 產生（OpenStreetMap 衍生資料）；座標為世界公尺。
 */

export const HARBOR_FILE = 'harbors_v03.bin';

export const HarborKind = { breakwater: 0, pier: 1, quay: 2 } as const;

export interface HarborSolid {
  kind: number;
  /** 面向外海的主要防波堤：堤頂較高、胸牆與消波塊較大 */
  big: boolean;
  /** 頂面海拔（m） */
  crown: number;
  /** x0, z0, …；依環排列，外環在前。沿環前進時水面在右手邊（法線＝(dz, −dx)） */
  verts: Float64Array;
  /** 各環結束的頂點索引（不含） */
  rings: Uint16Array;
  index: Uint16Array;
  /** 第 i 邊（頂點 i 到同一環的下一點）：0 一般、1 向海側（消波塊與胸牆）、2 碼頭面的靠船側（護舷與車擋） */
  exposed: Uint8Array;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface HarborHead {
  x: number;
  z: number;
  /** 0 紅、1 綠（IALA 海上浮標制度 B 區：進港時右側紅、左側綠） */
  color: number;
}

export interface HarborData {
  solids: HarborSolid[];
  heads: HarborHead[];
}

const UNIT_M = 0.2;

export function parseHarbors(buf: ArrayBuffer): HarborData {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'HB01') throw new Error(`人工岸線資料格式不符：${magic}`);
  const nSolid = dv.getUint32(4, true);
  const nHead = dv.getUint32(8, true);
  let o = 12;
  const solids: HarborSolid[] = [];
  for (let s = 0; s < nSolid; s++) {
    const kind = dv.getUint8(o);
    const big = (dv.getUint8(o + 1) & 1) !== 0;
    const nv = dv.getUint16(o + 2, true);
    const nr = dv.getUint16(o + 4, true);
    const crown = dv.getUint16(o + 6, true) / 100;
    const ni = dv.getUint32(o + 8, true);
    const ox = dv.getFloat32(o + 12, true);
    const oz = dv.getFloat32(o + 16, true);
    o += 20;
    const verts = new Float64Array(nv * 2);
    const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (let i = 0; i < nv; i++, o += 4) {
      const x = (verts[i * 2] = ox + dv.getInt16(o, true) * UNIT_M);
      const z = (verts[i * 2 + 1] = oz + dv.getInt16(o + 2, true) * UNIT_M);
      box.minX = Math.min(box.minX, x);
      box.maxX = Math.max(box.maxX, x);
      box.minZ = Math.min(box.minZ, z);
      box.maxZ = Math.max(box.maxZ, z);
    }
    const rings = new Uint16Array(nr);
    for (let i = 0; i < nr; i++, o += 2) rings[i] = dv.getUint16(o, true);
    const index = new Uint16Array(ni);
    for (let i = 0; i < ni; i++, o += 2) index[i] = dv.getUint16(o, true);
    const exposed = new Uint8Array(buf.slice(o, o + nv));
    o += nv;
    o += (4 - ((o - 12) % 4)) % 4;
    solids.push({ kind, big, crown, verts, rings, index, exposed, ...box });
  }
  const heads: HarborHead[] = [];
  for (let i = 0; i < nHead; i++, o += 12) heads.push({ x: dv.getFloat32(o, true), z: dv.getFloat32(o + 4, true), color: dv.getUint32(o + 8, true) });
  return { solids, heads };
}

/** 逐環走訪各邊：回呼收到這一邊兩端的頂點索引，以及前一邊起點與後一邊終點（算斜接用） */
export function forEachEdge(s: HarborSolid, visit: (i: number, j: number, prev: number, next: number) => void): void {
  let a = 0;
  for (const b of s.rings) {
    const n = b - a;
    for (let k = 0; k < n; k++) visit(a + k, a + ((k + 1) % n), a + ((k + n - 1) % n), a + ((k + 2) % n));
    a = b;
  }
}

/** (x, z) 是否在結構內或離外緣 margin 公尺以內 */
export function nearSolid(s: HarborSolid, x: number, z: number, margin: number): boolean {
  if (x < s.minX - margin || x > s.maxX + margin || z < s.minZ - margin || z > s.maxZ + margin) return false;
  let inside = false;
  let near = Infinity;
  const v = s.verts;
  forEachEdge(s, (i, j) => {
    const [ax, az, bx, bz] = [v[i * 2], v[i * 2 + 1], v[j * 2], v[j * 2 + 1]];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    near = Math.min(near, (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2);
  });
  return inside || near <= margin * margin;
}

let loaded: HarborData | null = null;

/** 由 HarborSystem 在下載完成後登記；測試也可直接注入 */
export function setHarborData(data: HarborData | null): void {
  loaded = data;
}

/** (x, z) 是否碰到人工岸線（含 margin 外擴）；資料尚未下載時一律為 false。供船隻避讓與擺設檢查使用 */
export function isNearHarborWork(x: number, z: number, margin = 0): boolean {
  return loaded !== null && loaded.solids.some((s) => nearSolid(s, x, z, margin));
}
