/**
 * 港區設施資料（第六輪補修九）：倉庫、樓房、油槽、筒倉、貨櫃堆、散裝貨堆與高桿燈。
 * 由 tools/world/build_port_yard_v03.py 產生（建物輪廓為 OpenStreetMap 與 CC BY 4.0 資料的衍生，堆場為推估）。
 */

export const YARD_FILE = 'port_yard_v03.bin';

export const YardKind = { shed: 0, block: 1, tank: 2, silo: 3, containers: 4, pile: 5, mast: 6, bund: 7 } as const;

export interface YardItem {
  /** YardKind；多邊形平屋頂建物為 -1 */
  kind: number;
  x: number;
  z: number;
  /** 地面海拔（m，占地範圍內的最低處） */
  y: number;
  /** 長（沿 angle 方向）、寬、高（m） */
  w: number;
  d: number;
  h: number;
  /** 長邊方向（弧度，由 +x 轉向 +z） */
  angle: number;
  /** 0–1 亂數：顏色與細節變化 */
  seed: number;
  /** 多邊形建物的輪廓（相對 x、z，逆時針由上往下看） */
  ring: Float32Array | null;
  /** 整地平台才有：各邊是否有圍牆 */
  walls?: Uint8Array;
  /** 傾斜的輸煤廊道：低端離地高度；坡地上的建物：下坡側地面低於 y 的距離（m） */
  low?: number;
}

export function parseYard(buf: ArrayBuffer): YardItem[] {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'PY01') throw new Error(`港區設施資料格式不符：${magic}`);
  const nRect = dv.getUint32(4, true);
  const nPoly = dv.getUint32(8, true);
  const out: YardItem[] = [];
  let o = 16;
  for (let i = 0; i < nRect; i++, o += 20) {
    out.push({
      x: dv.getFloat32(o, true),
      z: dv.getFloat32(o + 4, true),
      kind: dv.getUint8(o + 8),
      seed: dv.getUint8(o + 9) / 256,
      y: dv.getInt16(o + 10, true) / 100,
      w: dv.getUint16(o + 12, true) / 20,
      d: dv.getUint16(o + 14, true) / 20,
      h: dv.getUint16(o + 16, true) / 20,
      angle: (dv.getUint16(o + 18, true) / 65536) * Math.PI * 2,
      ring: null,
    });
  }
  for (let i = 0; i < nPoly; i++) {
    const n = dv.getUint8(o + 8);
    const ring = new Float32Array(n * 2);
    let r = 0;
    for (let k = 0; k < n * 2; k++) {
      ring[k] = dv.getInt16(o + 16 + k * 2, true) / 20;
      r = Math.max(r, Math.abs(ring[k]));
    }
    out.push({
      x: dv.getFloat32(o, true),
      z: dv.getFloat32(o + 4, true),
      kind: -1,
      seed: dv.getUint8(o + 9) / 256,
      y: dv.getInt16(o + 10, true) / 100,
      w: r * 2,
      d: r * 2,
      h: dv.getUint16(o + 12, true) / 20,
      angle: 0,
      ring,
    });
    o += 16 + n * 4;
  }
  return out;
}
