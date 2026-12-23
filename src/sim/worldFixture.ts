// 測試用：從 public/world/ 讀取 world_v03（總覽網格、全部分塊）與附加區域（金門），供 setWorldDataForTesting 使用。
// 只在 Node 測試環境使用（相依 node:fs），遊戲執行時不會載入本檔。
import { readFileSync } from 'node:fs';
import { decodeRegion, decodeTile, type WorldLayout } from './terrainData';

export function loadWorldFixture() {
  const base = new URL('../../public/world/', import.meta.url);
  const layout = JSON.parse(readFileSync(new URL('world_layout_v10.json', base), 'utf8')) as WorldLayout;
  const buf = (file: string) => {
    const b = readFileSync(new URL(file, base));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  };
  const ter = layout.terrain!;
  const ovBuf = buf(ter.overview.file);
  const n = ter.overview.cols * ter.overview.rows;
  const raw = new Uint16Array(ovBuf, 0, n);
  const heights = new Float32Array(n);
  for (let i = 0; i < n; i++) heights[i] = raw[i] / 10 - 100;
  const overview = { heights, cover: new Uint8Array(ovBuf, n * 2, n) };
  const tiles = new Map(
    ter.tiles.available.map((key) => [key, decodeTile(ter.tiles, key, buf(`${ter.tiles.path}t_${key}.bin`))] as const)
  );
  const regions = (layout.regions ?? []).map((info) =>
    decodeRegion(info, new Uint16Array(buf(info.height_file)), new Uint8Array(buf(info.landcover_file)))
  );
  return { layout, overview, tiles, regions };
}
