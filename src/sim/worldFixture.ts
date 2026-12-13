// 測試用：從 public/world/ 讀取北台灣主網格與附加區域（金門），供 setWorldDataForTesting 使用。
// 只在 Node 測試環境使用（相依 node:fs），遊戲執行時不會載入本檔。
import { readFileSync } from 'node:fs';
import { decodeRegion, type WorldLayout } from './terrainData';

export function loadWorldFixture() {
  const base = new URL('../../public/world/', import.meta.url);
  const layout = JSON.parse(readFileSync(new URL('world_layout_v02.json', base), 'utf8')) as WorldLayout;
  const u16 = (file: string) => {
    const b = readFileSync(new URL(file, base));
    return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  const u8 = (file: string) => {
    const b = readFileSync(new URL(file, base));
    return new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  const raw = u16('world_height_v02.bin');
  const heights = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) heights[i] = raw[i] / 10 - 100;
  const cover = u8('world_landcover_v02.bin');
  const regions = (layout.regions ?? []).map((info) => decodeRegion(info, u16(info.height_file), u8(info.landcover_file)));
  return { layout, heights, cover, regions };
}
