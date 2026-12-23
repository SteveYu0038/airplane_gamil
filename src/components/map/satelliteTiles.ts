import { getSatelliteInfo, getTerrainTilesInfo, type SatelliteDomain } from '../../sim/terrainData';
import type { MapView } from '../../game/navMath';

// 機場周邊圖用的衛星影像：取圖面範圍內的 10 km 分塊（約 9.8 m／像素）或離島區域影像。
// 檔案與 3D 地形共用，瀏覽器快取命中時不會重複下載；虛構主題島沒有影像，只用分類底圖。

export type ImageFrame = Pick<SatelliteDomain, 'min_x' | 'min_z' | 'max_x' | 'max_z'>;
export interface MapImage {
  url: string;
  frame: ImageFrame;
  /** 外側沒有相鄰影像的邊（都在海上）；繪製時淡出，避免與底圖海色形成直線接縫 */
  open: { west: boolean; east: boolean; north: boolean; south: boolean };
}

const ALL_OPEN = { west: true, east: true, north: true, south: true };

const overlaps = (a: ImageFrame, b: ImageFrame) => a.min_x < b.max_x && a.max_x > b.min_x && a.min_z < b.max_z && a.max_z > b.min_z;

/** 圖面範圍內要疊的影像 */
export function satelliteImagesIn(rect: ImageFrame): MapImage[] {
  const info = getSatelliteInfo();
  const grid = getTerrainTilesInfo();
  if (!info || !grid) return [];
  const images: MapImage[] = [];
  for (const r of info.regions) if (overlaps(rect, r)) images.push({ url: info.baseUrl + r.file, frame: r, open: ALL_OPEN });
  const keys = new Set(info.tiles);
  for (const key of info.tiles) {
    const [ix, iz] = key.split('_').map(Number);
    const min_x = grid.origin_x + ix * grid.tile_size_m;
    const min_z = grid.origin_z + iz * grid.tile_size_m;
    const frame = { min_x, min_z, max_x: min_x + grid.tile_size_m, max_z: min_z + grid.tile_size_m };
    if (!overlaps(rect, frame)) continue;
    const open = {
      west: !keys.has(`${ix - 1}_${iz}`),
      east: !keys.has(`${ix + 1}_${iz}`),
      north: !keys.has(`${ix}_${iz - 1}`),
      south: !keys.has(`${ix}_${iz + 1}`),
    };
    images.push({ url: `${info.baseUrl}t_${key}.webp`, frame, open });
  }
  return images;
}

/** 北方朝上的圖面所涵蓋的世界範圍 */
export function viewFrame(view: MapView, w: number, h: number): ImageFrame {
  const min_x = view.centerX - view.originPx / view.pxPerM;
  const min_z = view.centerZ - view.originPy / view.pxPerM;
  return { min_x, min_z, max_x: min_x + w / view.pxPerM, max_z: min_z + h / view.pxPerM };
}

/** 保留最近用過的影像，切換機場時不必重新解碼 */
const CACHE_LIMIT = 16;
const cache = new Map<string, Promise<HTMLImageElement>>();

export function loadMapImage(url: string): Promise<HTMLImageElement> {
  const hit = cache.get(url);
  if (hit) {
    cache.delete(url);
    cache.set(url, hit);
    return hit;
  }
  const img = new Image();
  img.src = url;
  const pending = img.decode().then(() => img);
  pending.catch(() => cache.delete(url));
  cache.set(url, pending);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return pending;
}

/** 影像中沒有資料的海面底色；圖面先鋪這個顏色，影像外的海域才不會有明顯接縫 */
const SEA_FILL = 'rgb(38, 70, 84)';
/** 影像外緣淡出的寬度（公尺） */
const FEATHER_M = 2_500;

/** 依序疊上影像；rect 為畫布所涵蓋的世界範圍（北方朝上），w、h 為 CSS 像素 */
export function drawMapImages(ctx: CanvasRenderingContext2D, items: ReadonlyArray<{ image: HTMLImageElement; info: MapImage }>, rect: ImageFrame, w: number, h: number): void {
  const pxPerM = w / (rect.max_x - rect.min_x);
  const scale = ctx.canvas.width / w;
  const layer = document.createElement('canvas');
  layer.width = ctx.canvas.width;
  layer.height = ctx.canvas.height;
  const lc = layer.getContext('2d');
  if (!lc) return;
  lc.setTransform(scale, 0, 0, scale, 0, 0);
  lc.imageSmoothingQuality = 'high';
  const f = FEATHER_M * pxPerM;
  ctx.fillStyle = SEA_FILL;
  ctx.fillRect(0, 0, w, h);
  for (const { image, info } of items) {
    const x0 = (info.frame.min_x - rect.min_x) * pxPerM;
    const y0 = (info.frame.min_z - rect.min_z) * pxPerM;
    const x1 = (info.frame.max_x - rect.min_x) * pxPerM;
    const y1 = (info.frame.max_z - rect.min_z) * pxPerM;
    lc.globalCompositeOperation = 'source-over';
    lc.clearRect(0, 0, w, h);
    lc.drawImage(image, x0, y0, x1 - x0, y1 - y0);
    lc.globalCompositeOperation = 'destination-out';
    // 由外緣（完全透明）向內漸變到不透明
    const fade = (gx0: number, gy0: number, gx1: number, gy1: number, rx: number, ry: number, rw: number, rh: number) => {
      const g = lc.createLinearGradient(gx0, gy0, gx1, gy1);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lc.fillStyle = g;
      lc.fillRect(rx, ry, rw, rh);
    };
    if (info.open.west) fade(x0, 0, x0 + f, 0, x0 - 1, y0, f + 1, y1 - y0);
    if (info.open.east) fade(x1, 0, x1 - f, 0, x1 - f, y0, f + 1, y1 - y0);
    if (info.open.north) fade(0, y0, 0, y0 + f, x0, y0 - 1, x1 - x0, f + 1);
    if (info.open.south) fade(0, y1, 0, y1 - f, x0, y1 - f, x1 - x0, f + 1);
    ctx.drawImage(layer, 0, 0, w, h);
  }
}
