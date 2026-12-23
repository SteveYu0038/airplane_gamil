// 海岸線（第六輪補修六）：海陸界線依實際岸線，近岸為連續的緩坡，不沿 50 m 格線呈階梯狀
import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDCOVER, getTerrainTilesInfo, sampleGroundCover, sampleLandcover, sampleTerrainHeight, setWorldDataForTesting } from './terrainData';
import { loadWorldFixture } from './worldFixture';
import { taiwanLonLatToGame } from '../scene/lighthouseSites';

const fx = loadWorldFixture();
const withWorld = (fn: () => void) => {
  setWorldDataForTesting(fx);
  try {
    fn();
  } finally {
    setWorldDataForTesting(null);
  }
};

/** 西南沿海海拔接近海平面的聚落（概略經緯度） */
const LOWLANDS: Array<[string, number, number]> = [
  ['雲林口湖', 120.185, 23.585],
  ['嘉義東石', 120.18, 23.478],
  ['嘉義布袋', 120.17, 23.378],
  ['臺南北門', 120.126, 23.268],
  ['臺南七股', 120.14, 23.14],
  ['屏東林邊', 120.515, 22.434],
];

test('西南沿海低地是陸地：聚落周圍 600 m 高於海面、地表不是海（其餘為流經的河道）', () =>
  withWorld(() => {
    for (const [name, lon, lat] of LOWLANDS) {
      const p = taiwanLonLatToGame(lon, lat);
      let land = 0;
      let n = 0;
      for (let dx = -600; dx <= 600; dx += 100) {
        for (let dz = -600; dz <= 600; dz += 100) {
          n++;
          if (sampleTerrainHeight(p.x + dx, p.z + dz) > 0.5 && sampleLandcover(p.x + dx, p.z + dz) !== LANDCOVER.sea) land++;
        }
      }
      assert.ok(land / n > 0.85, `${name} 陸地比例 ${((land / n) * 100).toFixed(0)}%`);
    }
  }));

test('離岸 3 km 以上的外海沒有殘留的淺灘或陸地', () =>
  withWorld(() => {
    for (const [lon, lat] of [[119.95, 23.45], [120.05, 22.5], [120.75, 24.95], [121.75, 24.0]]) {
      const p = taiwanLonLatToGame(lon, lat);
      assert.ok(sampleTerrainHeight(p.x, p.z) < -8, `(${lon}, ${lat}) 高度 ${sampleTerrainHeight(p.x, p.z).toFixed(1)} m`);
    }
  }));

test('平緩海岸的近岸海床是淺灘：緊鄰低岸的海面頂點不會直接降到深水', () =>
  withWorld(() => {
    const info = getTerrainTilesInfo()!;
    const sp = 50;
    let shore = 0;
    let deep = 0;
    // 由桃園到屏東的西部平原海岸（東部為陡岸，不在此列）
    for (let z = -5000; z < 150000; z += 600) {
      for (let x = info.origin_x; x < 5000; x += sp) {
        const a = sampleTerrainHeight(x, z);
        const b = sampleTerrainHeight(x + sp, z);
        if (a >= 0 || b < 0 || b > 3) continue;
        shore++;
        if (a < -8) deep++;
      }
    }
    assert.ok(shore > 150, `取樣到的岸線 ${shore} 處`);
    assert.ok(deep / shore < 0.12, `緊鄰岸線就超過 8 m 深 ${deep}／${shore}`);
  }));

test('主要港口的碼頭後方是港區鋪面：填平在 2 m 附近、不高於碼頭面太多', () =>
  withWorld(() => {
    // 碼頭後方的概略位置（經緯度）
    for (const [name, lon, lat] of [['臺中港', 120.5245, 24.2645], ['左營', 120.262, 22.7065], ['麥寮港', 120.177, 23.788], ['布袋港', 120.139, 23.38]] as Array<[string, number, number]>) {
      // 對齊 50 m 格點：岸邊兩格點之間的內插值會低於海面，不代表鋪面高度
      const q = taiwanLonLatToGame(lon, lat);
      const p = { x: Math.round(q.x / 50) * 50, z: Math.round(q.z / 50) * 50 };
      let port = 0;
      let flat = 0;
      for (let dx = -400; dx <= 400; dx += 50)
        for (let dz = -400; dz <= 400; dz += 50) {
          if (sampleLandcover(p.x + dx, p.z + dz) !== LANDCOVER.port) continue;
          port++;
          const h = sampleTerrainHeight(p.x + dx, p.z + dz);
          if (h > 0 && h < 8) flat++;
        }
      assert.ok(port > 15, `${name} 港區 ${port} 格`);
      assert.ok(flat / port > 0.95, `${name} 填平 ${flat}／${port}`);
    }
  }));

test('海岸帶由海往內陸依序為沙灘、海岸草地、農地', () =>
  withWorld(() => {
    const p = taiwanLonLatToGame(120.155, 23.46);
    const seen: number[] = [];
    for (let x = p.x - 6000; x <= p.x + 3000; x += 50) {
      const c = sampleGroundCover(x, p.z);
      if (seen[seen.length - 1] !== c) seen.push(c);
    }
    for (const c of [LANDCOVER.sea, LANDCOVER.beach, LANDCOVER.coastal, LANDCOVER.farmland]) assert.ok(seen.includes(c), `缺少分類 ${c}：${seen}`);
    assert.ok(seen.indexOf(LANDCOVER.beach) < seen.indexOf(LANDCOVER.farmland));
  }));
