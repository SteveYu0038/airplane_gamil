import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDCOVER } from '../../sim/terrainData';
import {
  Species,
  TROPIC_Z,
  VERTICAL_SCALE,
  classifyPixel,
  hash2,
  heightFactor,
  packRgb,
  pickSpecies,
  townTreeDensity,
  treeDensity,
  type SiteSample,
} from './vegetationRules';

const site = (o: Partial<SiteSample>): SiteSample => ({
  cover: LANDCOVER.forest,
  veg: 1,
  canopy: 1,
  elevation: 400 * VERTICAL_SCALE,
  slope: 0.3,
  z: 20000,
  ...o,
});

test('植被密度：都市、機場、沙灘、海面與海平面附近一律不長樹', () => {
  for (const cover of [LANDCOVER.urban, LANDCOVER.airport, LANDCOVER.beach, LANDCOVER.sea]) {
    assert.equal(treeDensity(site({ cover })), 0, `cover ${cover}`);
  }
  assert.equal(treeDensity(site({ elevation: 1 })), 0);
});

test('植被密度：茂密森林接近 1；影像不是綠色（崩塌、伐木、道路）時大幅降低', () => {
  const dense = treeDensity(site({}));
  assert.ok(dense > 0.95, `森林 ${dense}`);
  const bare = treeDensity(site({ veg: 0, canopy: 0 }));
  assert.ok(bare < 0.05, `非綠色 ${bare}`);
  // 沒有影像時仍依地表分類長樹
  assert.ok(treeDensity(site({ veg: -1, canopy: -1 })) > 0.5);
});

test('植被密度：農田只在影像看得到深色樹冠時長樹；稻田（綠但亮）幾乎沒有', () => {
  const paddy = treeDensity(site({ cover: LANDCOVER.farmland, veg: 1, canopy: 0 }));
  const orchard = treeDensity(site({ cover: LANDCOVER.farmland, veg: 1, canopy: 1 }));
  const road = treeDensity(site({ cover: LANDCOVER.farmland, veg: 0, canopy: 1 }));
  assert.ok(paddy < 0.05, `稻田 ${paddy}`);
  assert.ok(orchard > 0.6, `果園 ${orchard}`);
  assert.equal(road, 0);
});

test('植被密度：森林界線以上（實際海拔 3,700 m）不長樹，懸崖變稀', () => {
  assert.equal(treeDensity(site({ elevation: 3800 * VERTICAL_SCALE, cover: LANDCOVER.alpine })), 0);
  assert.ok(treeDensity(site({ slope: 2 })) < treeDensity(site({ slope: 0.3 })) * 0.4);
});

test('樹種：低海拔闊葉、2,500 m 以上針葉、南部低海拔農地以檳榔為主', () => {
  const count = (s: SiteSample) => {
    const n = [0, 0, 0, 0];
    for (let i = 0; i < 2000; i++) n[pickSpecies(s, (i + 0.5) / 2000)]++;
    return n;
  };
  const low = count(site({ elevation: 100 * VERTICAL_SCALE }));
  assert.ok(low[Species.Broadleaf] > 1600 && low[Species.Conifer] === 0);
  const high = count(site({ elevation: 2800 * VERTICAL_SCALE }));
  assert.equal(high[Species.Conifer], 2000);
  const south = count(site({ cover: LANDCOVER.farmland, elevation: 50 * VERTICAL_SCALE, z: TROPIC_Z + 30000 }));
  assert.ok(south[Species.Palm] > 1200, `南部檳榔 ${south[Species.Palm]}`);
  const north = count(site({ cover: LANDCOVER.farmland, elevation: 50 * VERTICAL_SCALE, z: 0 }));
  assert.equal(north[Species.Palm], 0);
});

test('樹高：接近森林界線時變矮', () => {
  assert.ok(heightFactor(site({ elevation: 3500 * VERTICAL_SCALE }), 0.5) < heightFactor(site({}), 0.5) * 0.75);
});

test('雜湊與顏色壓縮：結果固定、範圍正確、可還原', () => {
  assert.equal(hash2(12, -7, 3), hash2(12, -7, 3));
  assert.notEqual(hash2(12, -7, 3), hash2(12, -7, 4));
  for (let i = 0; i < 500; i++) {
    const h = hash2(i * 31, -i * 17, i);
    assert.ok(h >= 0 && h < 1);
  }
  const p = packRgb(18, 200, 255);
  assert.equal(Math.fround(p), p);
  assert.deepEqual([Math.floor(p / 65536), Math.floor(p / 256) % 256, p % 256], [18, 200, 255]);
});

test('衛星像素分類：山區深綠為樹冠、亮綠稻田植被高但樹冠低、灰色路面非植被', () => {
  const forest = classifyPixel(40, 75, 50);
  assert.ok(forest.veg > 0.8 && forest.canopy > 0.8, JSON.stringify(forest));
  const paddy = classifyPixel(110, 160, 70);
  assert.ok(paddy.veg > 0.8 && paddy.canopy < 0.2, JSON.stringify(paddy));
  const road = classifyPixel(150, 150, 150);
  assert.equal(road.veg, 0);
});

test('市街樹木：有公園與零星兩種密度，影像偏綠處較密，且不超過一成片森林', () => {
  let lo = 1;
  let hi = 0;
  for (let i = 0; i < 400; i++) {
    const d = townTreeDensity(i * 37, i * 53, 0);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
    assert.ok(townTreeDensity(i * 37, i * 53, 1) > d);
    assert.equal(townTreeDensity(i * 37, i * 53, -1), d);
  }
  assert.ok(lo < 0.1 && hi > 0.3 && hi < 0.7, `${lo}～${hi}`);
});

test('海岸低地：影像看得到樹冠處才長樹，以防風林的針葉樹形為主', () => {
  const coast = (o: Partial<SiteSample>) => site({ cover: LANDCOVER.coastal, elevation: 4, slope: 0.01, ...o });
  assert.ok(treeDensity(coast({ veg: 1, canopy: 1 })) > 0.6);
  assert.ok(treeDensity(coast({ veg: 1, canopy: 0 })) < 0.15);
  assert.equal(treeDensity(coast({ veg: 0, canopy: 1 })), 0);
  let conifer = 0;
  for (let i = 0; i < 400; i++) if (pickSpecies(coast({}), hash2(i, 7, 3)) === Species.Conifer) conifer++;
  assert.ok(conifer > 240 && conifer < 340, `針葉 ${conifer}／400`);
});

test('離島：澎湖樹木稀疏低矮、金門略減；樹種只有木麻黃（針葉樹形）與闊葉樹', () => {
  const farm = site({ cover: LANDCOVER.farmland, elevation: 20, z: TROPIC_Z + 40000 });
  const d = (dryland: number) => treeDensity({ ...farm, dryland });
  assert.ok(d(1) < d(0) * 0.3, `澎湖 ${d(1)}／本島 ${d(0)}`);
  assert.ok(d(0.5) > d(1) && d(0.5) <= d(0));
  assert.ok(heightFactor({ ...farm, dryland: 1 }, 0.5) < heightFactor(farm, 0.5) * 0.6);
  for (let i = 0; i < 50; i++) {
    const s = pickSpecies({ ...farm, dryland: 1 }, i / 50);
    assert.ok(s === Species.Conifer || s === Species.Broadleaf);
  }
});
