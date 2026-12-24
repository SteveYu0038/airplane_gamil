import { getWorldBaseUrl } from '../../sim/terrainData';

/**
 * 太陽光電場與陸上風機的資料（public/world/energy_v01.bin，由 tools/world/build_energy_v01.py 產生）。
 * 位置與範圍取自 OpenStreetMap；光電板排列與風機尺寸為推估值。
 */
export const ENERGY_FILE = 'energy_v01.bin';

export interface SolarField {
  /** 原點（場地形心，世界座標） */
  x: number;
  z: number;
  /** 水面高度；NaN＝貼地 */
  level: number;
  /** 板面朝向偏離正南的角度（弧度，東為正） */
  bearing: number;
  floating: boolean;
  /** 相對原點的 x, z, …；第一環為外圍，其餘為挖空 */
  rings: Float32Array[];
}

export interface Turbine {
  x: number;
  z: number;
  /** TURBINE_CLASSES 的索引 */
  kind: number;
}

export interface EnergySet {
  fields: SolarField[];
  turbines: Turbine[];
}

export function parseEnergy(buf: ArrayBuffer): EnergySet {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'EN01') throw new Error(`光電場資料格式不符：${magic}`);
  const [n, m] = [dv.getUint32(4, true), dv.getUint32(8, true)];
  let o = 12;
  const fields: SolarField[] = [];
  for (let i = 0; i < n; i++) {
    const [x, z, level] = [dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)];
    const [deg, floating, count] = [dv.getInt8(o + 12), dv.getUint8(o + 13) > 0, dv.getUint8(o + 14)];
    o += 16;
    const rings: Float32Array[] = [];
    for (let r = 0; r < count; r++) {
      const k = dv.getUint16(o, true);
      o += 2;
      rings.push(Float32Array.from({ length: k * 2 }, (_, j) => dv.getInt16(o + j * 2, true) * 0.25));
      o += k * 4;
    }
    fields.push({ x, z, level, bearing: (deg * Math.PI) / 180, floating, rings });
  }
  const turbines: Turbine[] = [];
  for (let i = 0; i < m; i++, o += 12) turbines.push({ x: dv.getFloat32(o, true), z: dv.getFloat32(o + 4, true), kind: dv.getUint8(o + 8) });
  return { fields, turbines };
}

let promise: Promise<EnergySet | null> | null = null;
let promiseBase: string | null = null;

/** 讀不到時沒有光電場與風機，其他場景照常；下次呼叫再試 */
export function loadEnergy(): Promise<EnergySet | null> {
  const base = getWorldBaseUrl();
  if (base === null) return Promise.resolve(null);
  if (promise && promiseBase === base) return promise;
  promiseBase = base;
  promise = fetch(`${base}${ENERGY_FILE}`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(parseEnergy)
    .catch(() => {
      promise = null;
      return null;
    });
  return promise;
}
