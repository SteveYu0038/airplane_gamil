import { getWorldBaseUrl } from '../../sim/terrainData';
import { TOWER_SPECS } from './towerSpec';

/**
 * 輸電鐵塔與電力線的資料（public/world/power_v01.bin，由 tools/world/build_power_v01.py 產生）。
 * 路線與塔位取自 OpenStreetMap；塔型與塔高為推估值。
 */
export const POWER_FILE = 'power_v01.bin';
const TILE_M = 10000;
const UNIT_M = 0.5;

export const TOWER_FLAG = { tension: 1, marked: 2, flip: 4 } as const;

export interface PowerSet {
  count: number;
  /** 塔位 x, z, … */
  at: Float32Array;
  type: Uint8Array;
  /** 塔身加高量（m） */
  extra: Float32Array;
  /** 橫擔 +X 端的方向（弧度；x＝cos、z＝sin） */
  heading: Float32Array;
  flags: Uint8Array;
  /** 每一檔 4 個數：起塔、終塔、回線數、水平比例 × 2 */
  spans: Uint16Array;
}

export function parsePower(buf: ArrayBuffer): PowerSet {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'PW01') throw new Error(`電力線資料格式不符：${magic}`);
  const [tiles, count, lines] = [dv.getUint32(4, true), dv.getUint32(8, true), dv.getUint32(12, true)];
  const at = new Float32Array(count * 2);
  const type = new Uint8Array(count);
  const extra = new Float32Array(count);
  const heading = new Float32Array(count);
  const flags = new Uint8Array(count);
  let o = 16 + tiles * 8;
  let i = 0;
  for (let t = 0; t < tiles; t++) {
    const cx = (dv.getInt16(16 + t * 8, true) + 0.5) * TILE_M;
    const cz = (dv.getInt16(18 + t * 8, true) + 0.5) * TILE_M;
    for (const end = i + dv.getUint32(20 + t * 8, true); i < end; i++, o += 8) {
      at[i * 2] = cx + dv.getInt16(o, true) * UNIT_M;
      at[i * 2 + 1] = cz + dv.getInt16(o + 2, true) * UNIT_M;
      type[i] = Math.min(TOWER_SPECS.length - 1, dv.getUint8(o + 4));
      extra[i] = dv.getUint8(o + 5) * 0.25;
      flags[i] = dv.getUint8(o + 7);
      heading[i] = (dv.getUint8(o + 6) / 256) * Math.PI + (flags[i] & TOWER_FLAG.flip ? Math.PI : 0);
    }
  }
  const spans: number[] = [];
  for (let l = 0; l < lines; l++) {
    const n = dv.getUint16(o, true);
    const [circuits, scale] = [dv.getUint8(o + 2), dv.getUint8(o + 3)];
    for (let k = 0; k + 1 < n; k++) spans.push(dv.getUint16(o + 4 + k * 2, true), dv.getUint16(o + 6 + k * 2, true), circuits, scale);
    o += 4 + n * 2;
  }
  return { count, at, type, extra, heading, flags, spans: Uint16Array.from(spans) };
}

let promise: Promise<PowerSet | null> | null = null;
let promiseBase: string | null = null;

/** 讀不到時沒有電塔，其他場景照常；下次呼叫再試 */
export function loadPower(): Promise<PowerSet | null> {
  const base = getWorldBaseUrl();
  if (base === null) return Promise.resolve(null);
  if (promise && promiseBase === base) return promise;
  promiseBase = base;
  promise = fetch(`${base}${POWER_FILE}`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(parsePower)
    .catch(() => {
      promise = null;
      return null;
    });
  return promise;
}
