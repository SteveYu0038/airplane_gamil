import { getWorldBaseUrl } from '../../sim/terrainData';
import type { YardItem } from '../harbor/yardData';
import type { TileManifest } from '../tiles/tileFeed';

/**
 * 運動場館與校園設施的資料（第六輪補修三十）：看台、體育館、球場器材、圍網、校園圍牆與校門。
 * 由 tools/world/build_sports_v01.py 產生，每 20 km 一塊，靠近才下載。
 * 場館與球場範圍為 OpenStreetMap 與 CC BY 4.0 建物資料的衍生；高度、屋頂、照明與圍牆樣式為推估。
 */
export const SPORTS_DIR = 'sports/v01/';

/** 種類，與建置腳本一致 */
export const SportKind = {
  stand: 80, shell: 81, vault: 82, line: 83, gate: 84, podium: 85, steps: 86, score: 87, track: 88, soccer: 89, hoops: 90, tennis: 91, roofed: 92, baseball: 93, play: 94, tee: 95, flag: 96, mast: 97,
} as const;

/** 線狀設施的型式：校園圍牆、外野牆、本壘後方護網、球場圍網、練習場高網 */
export const LineStyle = { wall: 0, outfield: 1, backstop: 2, fence: 3, highnet: 4 } as const;

/** 旗標：有照明、夜間點亮、跑道中間另有球場（不放足球門） */
export const SportFlag = { lights: 1, lit: 2, noGoal: 4 } as const;

export interface SportItem extends YardItem {
  flags: number;
  /** 球場器材：地面沿 a、b 方向的坡度；y 為原點的高度 */
  tilt: readonly [number, number] | null;
  /**
   * 線狀設施與場館的點列（相對於 x、z）。
   * 看台：每 5 個一組，內緣 x、z、外緣 x、z、有無屋頂；圍牆：每 3 個一組，x、z、離 y 的高度；體育館：每 2 個一組的輪廓。
   */
  path: Float32Array | null;
  /** 線狀設施的型式；看台為 1 時首尾相接 */
  style: number;
}

/** 每點的數值個數 */
const STRIDE = { stand: 5, line: 3 } as const;

export function parseSports(buf: ArrayBuffer): SportItem[] {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'SP01') throw new Error(`運動場館資料格式不符：${magic}`);
  const out: SportItem[] = [];
  let o = 16;
  const head = () => ({ x: dv.getFloat32(o, true), z: dv.getFloat32(o + 4, true), y: dv.getFloat32(o + 8, true), kind: dv.getUint8(o + 12), seed: dv.getUint8(o + 13) / 256 });
  for (let i = dv.getUint32(4, true); i > 0; i--, o += 28) {
    const tilted = dv.getUint16(o + 26, true) > 0;
    const [e0, e1] = [dv.getInt16(o + 20, true), dv.getInt16(o + 22, true)];
    out.push({
      ...head(),
      angle: (dv.getUint16(o + 14, true) / 65536) * Math.PI * 2,
      w: dv.getUint16(o + 16, true) / 20,
      d: dv.getUint16(o + 18, true) / 20,
      h: tilted ? 0 : e0 / 20,
      low: tilted ? 0 : e1 / 20,
      tilt: tilted ? [e0 / 10000, e1 / 10000] : null,
      flags: dv.getUint16(o + 24, true),
      ring: null,
      path: null,
      style: 0,
    });
  }
  for (let i = dv.getUint32(8, true); i > 0; i--) {
    const h = head();
    const [n, high, low, flags, stride] = [14, 16, 18, 20, 22].map((k) => dv.getUint16(o + k, true));
    o += 24;
    const path = Float32Array.from({ length: n * stride }, (_, k) => dv.getInt16(o + k * 2, true) / (stride === STRIDE.stand && k % 5 === 4 ? 1 : 20));
    o += n * stride * 2;
    o += (4 - (o % 4)) % 4;
    const line = h.kind === SportKind.line;
    const ring = line ? null : h.kind === SportKind.stand ? standRing(path, (flags & 1) > 0) : path;
    let [w, d] = [0, 0];
    for (let k = 0; k < n; k++) {
      const at = (j: number) => Math.abs(path[k * stride + j]) * 2;
      w = Math.max(w, at(0), h.kind === SportKind.stand ? at(2) : 0);
      d = Math.max(d, at(1), h.kind === SportKind.stand ? at(3) : 0);
    }
    out.push({ ...h, w, d, h: high / 20, low: low / 20, angle: 0, tilt: null, flags: line ? 0 : flags & ~1, ring, path, style: line ? flags : flags & 1 });
  }
  return out;
}

/** 看台占地的輪廓：內緣走一圈再沿外緣走回；環形看台的接縫重疊，不影響內外判斷 */
function standRing(path: Float32Array, closed: boolean): Float32Array {
  const n = path.length / 5;
  const out: number[] = [];
  const put = (i: number, j: number) => out.push(path[(i % n) * 5 + j], path[(i % n) * 5 + j + 1]);
  const last = closed ? n : n - 1;
  for (let i = 0; i <= last; i++) put(i, 0);
  for (let i = last; i >= 0; i--) put(i, 2);
  return Float32Array.from(out);
}

async function get(path: string): Promise<Response> {
  const base = getWorldBaseUrl();
  if (base === null) throw new Error('世界資料尚未載入');
  const r = await fetch(`${base}${SPORTS_DIR}${path}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

export const loadSportsManifest = (): Promise<TileManifest> => get('manifest.json').then((r) => r.json());
export const loadSportsTile = (ix: number, iz: number): Promise<SportItem[]> => get(`s_${ix}_${iz}.bin`).then(async (r) => parseSports(await r.arrayBuffer()));
