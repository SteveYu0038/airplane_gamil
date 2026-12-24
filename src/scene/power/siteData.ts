import type { YardItem } from '../harbor/yardData';

/**
 * 變電所的配置資料（public/world/power_sites_v02.bin，由 tools/world/build_power_sites_v02.py 產生）。
 * 範圍與建物輪廓取自公開圖資；開關場間隔、變壓器與高度為推估的示意配置。
 */
export const SITE_FILE = 'power_sites_v02.bin';

/** 設施種類；1（樓房）與 6（高桿燈）沿用 YardKind */
export const SiteKind = { block: 1, mast: 6, bay345: 20, bay161: 21, transformer: 22, hall: 23, pad: 24, road: 25 } as const;

/** 以實例繪製的設備種類 */
export const isEquipment = (kind: number): boolean => kind >= SiteKind.bay345 && kind <= SiteKind.transformer;

export interface SiteSet {
  /** 整地平台與圍牆：y 為頂面、h 為往下延伸的深度 */
  pads: YardItem[];
  /** 場內道路：y 為平台頂面 */
  roads: YardItem[];
  /** 建物、高桿燈與設備 */
  items: YardItem[];
}

export function parseSites(buf: ArrayBuffer): SiteSet {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'PS01') throw new Error(`變電所資料格式不符：${magic}`);
  const [nPad, nItem, nRoad] = [4, 8, 12].map((k) => dv.getUint32(k, true));
  let o = 16;
  /** 多邊形與其外框；座標相對於中心 */
  const ringAt = (from: number, n: number) => {
    const ring = Float32Array.from({ length: n * 2 }, (_, k) => dv.getInt16(from + k * 2, true) / 10);
    let [w, d] = [0, 0];
    for (let k = 0; k < n; k++) {
      w = Math.max(w, Math.abs(ring[k * 2]) * 2);
      d = Math.max(d, Math.abs(ring[k * 2 + 1]) * 2);
    }
    return { ring, w, d };
  };
  const pads: YardItem[] = [];
  for (let i = 0; i < nPad; i++) {
    const [x, z, y, h] = [0, 4, 8, 12].map((k) => dv.getFloat32(o + k, true));
    const [n, site] = [dv.getUint16(o + 16, true), dv.getUint16(o + 18, true)];
    o += 20;
    const { ring, w, d } = ringAt(o, n);
    o += n * 4;
    const walls = new Uint8Array(buf.slice(o, o + n));
    o += n + ((4 - (n % 4)) % 4);
    pads.push({ kind: SiteKind.pad, x, z, y, w, d, h, angle: 0, seed: (site * 0.618034) % 1, ring, walls });
  }
  const items: YardItem[] = [];
  for (let i = 0; i < nItem; i++, o += 24) {
    items.push({
      x: dv.getFloat32(o, true),
      z: dv.getFloat32(o + 4, true),
      y: dv.getFloat32(o + 8, true),
      kind: dv.getUint8(o + 12),
      seed: dv.getUint8(o + 13) / 256,
      angle: (dv.getUint16(o + 14, true) / 65536) * Math.PI * 2,
      w: dv.getUint16(o + 16, true) / 20,
      d: dv.getUint16(o + 18, true) / 20,
      h: dv.getUint16(o + 20, true) / 20,
      low: dv.getUint16(o + 22, true) / 20,
      ring: null,
    });
  }
  const roads: YardItem[] = [];
  const blocks: YardItem[] = [];
  for (let i = 0; i < nRoad; i++) {
    const [x, z, y] = [0, 4, 8].map((k) => dv.getFloat32(o + k, true));
    const [m, h] = [dv.getUint16(o + 12, true), dv.getUint16(o + 14, true) / 20];
    // 高度不為 0 者為多邊形建物（發電廠）：點數的高 8 位元是種類
    const n = h > 0 ? m & 255 : m;
    const it = { x, z, y, h, angle: 0, seed: (i * 0.618034) % 1, ...ringAt(o + 16, n) };
    if (h > 0) blocks.push({ kind: m >> 8 || -1, ...it });
    else roads.push({ kind: SiteKind.road, ...it });
    o += 16 + n * 4;
  }
  // 檔尾附加的資料（大型建物）：每個多邊形的亂數，以及坡地上下坡側的地面高差（1/8 m）
  if (blocks.length === nRoad && buf.byteLength - o >= nRoad * 2) {
    for (const it of blocks) {
      it.seed = dv.getUint8(o) / 256;
      it.low = dv.getUint8(o + 1) / 8;
      o += 2;
    }
  }
  items.push(...blocks);
  return { pads, roads, items };
}
