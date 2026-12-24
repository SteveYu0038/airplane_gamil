import { getWorldBaseUrl } from '../../sim/terrainData';
import type { TileManifest } from '../tiles/tileFeed';

/**
 * 用地範圍的資料（第六輪補修二十四）：校園、醫院、工業區、公園、墓園、高爾夫球場、球場與跑道等。
 * 由 tools/world/build_zones_v01.py 產生，每 20 km 一塊，靠近才下載。
 * 範圍為 OpenStreetMap（ODbL-1.0）的衍生；地面圖樣由著色器繪製，不代表實際配置。
 */
export const ZONE_DIR = 'zones/v01/';

/** 種類，與建置腳本一致；數字小的先畫。apron（大型建物周圍的鋪面）由執行期加入 */
export const ZoneKind = {
  campus: 1, hospital: 2, industrial: 3, park: 4, grass: 5, cemetery: 6, golf: 7, theme: 8, bare: 9, driving: 10, stadium: 11, plaza: 12,
  fairway: 13, green: 14, bunker: 15, tee: 16, water: 17, range: 18, field: 19, baseball: 20, track: 21, court: 22, tennis: 23, sand: 24, play: 25, apron: 26,
  // 主題島聚落（執行期由 isles/plan 配置；param 整數部分為主題、小數第一位為樣式）
  isleEdge: 27, isleStreet: 28, islePlaza: 29, isleGarden: 30, isleYard: 31, isleLawn: 32, isleTrack: 33,
} as const;

/** 沒有樹木的用地：球場、跑道、水池與鋪面 */
export const isOpenZone = (kind: number): boolean => kind >= ZoneKind.driving || kind === ZoneKind.bare;

export interface Zone {
  kind: number;
  /** 0～1：建物占地比例；高爾夫球場為 1 時由著色器產生示意的球道 */
  param: number;
  seed: number;
  /** 範圍的外框中心，rings 相對於此點 */
  x: number;
  z: number;
  /** 局部座標：原點、x 軸方向與長寬。棒球場的原點為本壘、x 軸指向中外野 */
  fx: number;
  fz: number;
  angle: number;
  w: number;
  d: number;
  /** 第一個為外環，其餘為挖空處；x、z 交錯 */
  rings: Float32Array[];
}

export function parseZones(buf: ArrayBuffer): Zone[] {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'ZN01') throw new Error(`用地資料格式不符：${magic}`);
  const out: Zone[] = [];
  let o = 8;
  for (let i = dv.getUint32(4, true); i > 0; i--) {
    const [kind, nRing, param, unit] = [0, 1, 2, 3].map((k) => dv.getUint8(o + k));
    const [x, z, fx, fz] = [4, 8, 12, 16].map((k) => dv.getFloat32(o + k, true));
    const [angle, w, d, seed] = [20, 22, 24, 26].map((k) => dv.getUint16(o + k, true));
    o += 28;
    const sizes = Array.from({ length: nRing }, (_, k) => dv.getUint16(o + k * 2, true));
    o += nRing * 2 + (nRing % 2) * 2;
    const rings = sizes.map((n) => {
      const r = Float32Array.from({ length: n * 2 }, (_, k) => dv.getInt16(o + k * 2, true) / unit);
      o += n * 4;
      return r;
    });
    out.push({ kind, param: param / 255, seed: seed / 65536, x, z, fx, fz, angle: (angle / 65536) * Math.PI * 2, w: w / 10, d: d / 10, rings });
  }
  return paintInfields(out);
}

/** 跑道中間的大片球場在圖資中常沒有標示項目，會被當成硬地球場：改為草地球場 */
function paintInfields(zones: Zone[]): Zone[] {
  const tracks = zones.filter((z) => z.kind === ZoneKind.track);
  for (const z of zones) {
    if (z.kind !== ZoneKind.court || z.w <= 30) continue;
    if (tracks.some((t) => {
      const [dx, dz, c, s] = [z.fx - t.fx, z.fz - t.fz, Math.cos(t.angle), Math.sin(t.angle)];
      return Math.abs(dx * c + dz * s) < t.w * 0.3 && Math.abs(dz * c - dx * s) < t.d * 0.3;
    })) z.kind = ZoneKind.field;
  }
  return zones;
}

async function get(path: string): Promise<Response> {
  const base = getWorldBaseUrl();
  if (base === null) throw new Error('世界資料尚未載入');
  const r = await fetch(`${base}${ZONE_DIR}${path}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

export const loadZoneManifest = (): Promise<TileManifest> => get('manifest.json').then((r) => r.json());
export const loadZoneTile = (ix: number, iz: number): Promise<Zone[]> => get(`z_${ix}_${iz}.bin`).then(async (r) => parseZones(await r.arrayBuffer()));
