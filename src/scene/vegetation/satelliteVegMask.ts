// V4 全島植被：把衛星影像降採樣成 CPU 端的植被度／樹冠度網格，供樹木散布查詢。
//
// - 只存 sRGB 顏色，查詢時才分類（植被度、樹冠度）。分塊影像（1024²，約 9.8 m／像素）降為 512²（約 19.5 m／像素）；總覽影像（約 100 m／像素）
//   降為一半，作為分塊影像尚未載入或「低」畫質不載分塊時的後備。
// - 只在影像解碼完成的回呼內讀一次像素；分塊影像釋放後網格仍保留，最多保留 MAX_TILES 張。

import { classifyPixel } from './vegetationRules';
import type { SatelliteFrame, SatelliteImage } from '../terrainSatellite';

interface MaskGrid {
  minX: number;
  minZ: number;
  w: number;
  h: number;
  /** 每像素世界尺寸 */
  sx: number;
  sz: number;
  /** sRGB 位元組（每像素 3 個） */
  rgb: Uint8Array;
  /** 0 = 總覽、1 = 區域、2 = 分塊 */
  level: number;
}

export interface MaskSample {
  veg: number;
  canopy: number;
  /** 影像顏色（sRGB 0～255，雙線性內插）：樹冠色調貼近影像，近遠景與地表一致 */
  r: number;
  g: number;
  b: number;
  level: number;
}

const TILE_PX = 512;
const MAX_TILES = 16;

type Canvas2D = { getContext(id: '2d', opts?: object): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null };

function makeCanvas(w: number, h: number): Canvas2D | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h) as unknown as Canvas2D;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return null;
}

export class SatelliteVegMask {
  private overview: MaskGrid | null = null;
  private readonly regions: MaskGrid[] = [];
  private readonly tiles = new Map<string, MaskGrid>();
  private readonly listeners: Array<(id: string, frame: NonNullable<SatelliteFrame>) => void> = [];

  /** 新影像可用時通知（植被系統據此重建該範圍的樹） */
  onUpdate(cb: (id: string, frame: NonNullable<SatelliteFrame>) => void): void {
    this.listeners.push(cb);
  }

  ingest(id: string, image: SatelliteImage, frame: NonNullable<SatelliteFrame>): void {
    const level = id === 'overview' ? 0 : id.startsWith('region:') ? 1 : 2;
    const srcW = (image as { width: number }).width;
    const srcH = (image as { height: number }).height;
    if (!srcW || !srcH) return;
    const w = level === 2 ? Math.min(TILE_PX, srcW) : Math.max(1, Math.round(srcW / 2));
    const h = level === 2 ? Math.min(TILE_PX, srcH) : Math.max(1, Math.round(srcH / 2));
    const canvas = makeCanvas(w, h);
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    let data: Uint8ClampedArray;
    try {
      ctx.drawImage(image as CanvasImageSource, 0, 0, w, h);
      data = ctx.getImageData(0, 0, w, h).data;
    } catch (err) {
      console.warn('[vegetation] 無法讀取衛星影像像素，該範圍改用地表分類', err);
      return;
    }
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      rgb[i * 3] = data[p];
      rgb[i * 3 + 1] = data[p + 1];
      rgb[i * 3 + 2] = data[p + 2];
    }
    const grid: MaskGrid = {
      minX: frame.min_x,
      minZ: frame.min_z,
      w,
      h,
      sx: (frame.max_x - frame.min_x) / w,
      sz: (frame.max_z - frame.min_z) / h,
      rgb,
      level,
    };
    if (level === 0) this.overview = grid;
    else if (level === 1) this.regions.push(grid);
    else {
      this.tiles.delete(id);
      this.tiles.set(id, grid);
      // 只保留最近的 MAX_TILES 張（Map 依插入順序，最舊的在最前）
      while (this.tiles.size > MAX_TILES) this.tiles.delete(this.tiles.keys().next().value as string);
    }
    for (const cb of this.listeners) cb(id, frame);
  }

  private static sampleGrid(g: MaskGrid, x: number, z: number): MaskSample | null {
    // 影像列 0 對應 min_z（uv1 = (z − min_z)/高度，貼圖 flipY = false）
    const fx = (x - g.minX) / g.sx - 0.5;
    const fz = (z - g.minZ) / g.sz - 0.5;
    if (fx < -0.5 || fz < -0.5 || fx > g.w - 0.5 || fz > g.h - 0.5) return null;
    const x0 = Math.max(0, Math.min(g.w - 2, Math.floor(fx)));
    const z0 = Math.max(0, Math.min(g.h - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - x0));
    const tz = Math.max(0, Math.min(1, fz - z0));
    const k = (z0 * g.w + x0) * 3;
    const kw = g.w * 3;
    const a = g.rgb;
    const bil = (o: number) =>
      (a[k + o] * (1 - tx) + a[k + 3 + o] * tx) * (1 - tz) + (a[k + kw + o] * (1 - tx) + a[k + kw + 3 + o] * tx) * tz;
    const r = bil(0);
    const gg = bil(1);
    const b = bil(2);
    const c = classifyPixel(Math.round(r), Math.round(gg), Math.round(b));
    return { veg: c.veg, canopy: c.canopy, r, g: gg, b, level: g.level };
  }

  /** 查詢 (x, z)：分塊 → 區域 → 總覽；都沒有時回傳 null */
  sample(x: number, z: number, tileKey: string | null): MaskSample | null {
    if (tileKey) {
      const t = this.tiles.get(tileKey);
      if (t) {
        const s = SatelliteVegMask.sampleGrid(t, x, z);
        if (s) return s;
      }
    }
    for (const r of this.regions) {
      const s = SatelliteVegMask.sampleGrid(r, x, z);
      if (s) return s;
    }
    return this.overview ? SatelliteVegMask.sampleGrid(this.overview, x, z) : null;
  }

  hasTile(key: string): boolean {
    return this.tiles.has(key);
  }
}
