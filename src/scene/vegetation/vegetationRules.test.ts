import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDCOVER } from '../../sim/terrainData';
import {
  SPECIES_COUNT,
  Species,
  TREE_FLOOR_M,
  TROPIC_Z,
  VERTICAL_SCALE,
  WIND_LEAN_ROT,
  classifyPixel,
  hash2,
  heightFactor,
  packRgb,
  pickScrub,
  pickSpecies,
  scrubDensity,
  townTreeDensity,
  treeDensity,
  treeFloor,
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
  // 本島沿海有大片高 0.6 公尺的低窪地：依分類長樹，海岸與離島仍為潮間帶以上
  assert.ok(treeDensity(site({ elevation: 0.6, floor: treeFloor(LANDCOVER.forest, true) })) > 0);
  assert.equal(treeFloor(LANDCOVER.forest, false), TREE_FLOOR_M);
  assert.equal(treeFloor(LANDCOVER.coastal, true), TREE_FLOOR_M);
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
    const n = new Array(SPECIES_COUNT).fill(0);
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

test('海岸低地：影像看得到樹冠處才長樹，以木麻黃為主，近海多林投與風剪樹', () => {
  const coast = (o: Partial<SiteSample>) => site({ cover: LANDCOVER.coastal, elevation: 4, slope: 0.01, ...o });
  assert.ok(treeDensity(coast({ veg: 1, canopy: 1 })) > 0.6);
  assert.ok(treeDensity(coast({ veg: 1, canopy: 0 })) < 0.15);
  assert.equal(treeDensity(coast({ veg: 0, canopy: 1 })), 0);
  const share = (o: Partial<SiteSample>) => {
    const n = new Array(SPECIES_COUNT).fill(0);
    for (let i = 0; i < 4000; i++) n[pickSpecies(coast(o), (i + 0.5) / 4000)] += 1 / 4000;
    return n;
  };
  // 樣區株數：木麻黃約 58%、林投約 11%（來源見 docs/coastal-trees-r6f.md）
  const inland = share({ elevation: 8 });
  const front = share({ elevation: 2 });
  for (const n of [inland, front]) {
    const cas = n[Species.Casuarina] + n[Species.CasuarinaWind];
    assert.ok(cas > 0.45 && cas < 0.66, `木麻黃 ${cas}`);
    assert.equal(n[Species.Conifer], 0);
  }
  assert.ok(front[Species.Pandanus] > inland[Species.Pandanus] + 0.05 && front[Species.CasuarinaWind] > inland[Species.CasuarinaWind] + 0.05);
  assert.equal(share({ z: 0 })[Species.Coconut], 0);
  assert.ok(share({ z: TROPIC_Z + 30000 })[Species.Coconut] > 0.05);
  // 海岸的闊葉樹比內陸矮
  assert.ok(heightFactor(coast({}), 0.5, Species.Broadleaf) < heightFactor(site({}), 0.5, Species.Broadleaf) * 0.7);
});

test('離島：澎湖樹木稀疏低矮、金門略減；不出現高山針葉樹、檳榔、竹', () => {
  const farm = site({ cover: LANDCOVER.farmland, elevation: 20, z: TROPIC_Z + 40000 });
  const d = (dryland: number) => treeDensity({ ...farm, dryland });
  assert.ok(d(1) < d(0) * 0.3, `澎湖 ${d(1)}／本島 ${d(0)}`);
  assert.ok(d(0.5) > d(1) && d(0.5) <= d(0));
  assert.ok(heightFactor({ ...farm, dryland: 1 }, 0.5) < heightFactor(farm, 0.5) * 0.6);
  for (const dryland of [0.5, 1]) {
    for (let i = 0; i < 100; i++) {
      const s = pickSpecies({ ...farm, dryland }, i / 100);
      assert.ok(![Species.Conifer, Species.Palm, Species.Bamboo].includes(s), `${dryland}：${s}`);
      if (dryland === 1) assert.notEqual(s, Species.Casuarina, '澎湖的木麻黃都是風剪樹');
    }
  }
});

test('風剪樹：模型的下風側（+X）轉到西南，即東北季風的下風處', () => {
  // 與著色器的 vegRot 相同：(1, 0, 0) → (cos, 0, −sin)
  assert.ok(Math.cos(WIND_LEAN_ROT) < -0.5, '朝西');
  assert.ok(-Math.sin(WIND_LEAN_ROT) > 0.5, '朝南');
});

test('灌草叢：只長在低處平緩的海岸草地與荒地，草被越多越密', () => {
  const at = (s: Partial<SiteSample>, grass = 1) => scrubDensity(site(s), grass);
  const coast = { cover: LANDCOVER.coastal, elevation: 6 };
  assert.ok(at(coast) > 0.3 && at(coast) < 0.6);
  assert.ok(at(coast, 0) < 0.05, '裸土上只零星生長');
  const waste = { cover: LANDCOVER.forest, elevation: 12, bare: 0.6 };
  assert.ok(at(waste) > 0.3);
  assert.equal(at({ ...waste, bare: 0 }), 0, '影像是林地處不種');
  assert.equal(at({ ...waste, bare: undefined }), 0);
  assert.equal(at({ ...waste, elevation: 400 }), 0);
  assert.equal(at({ ...waste, slope: 0.8 }), 0);
  assert.equal(at({ ...coast, elevation: 1 }), 0, '潮間帶不種');
  for (const cover of [LANDCOVER.farmland, LANDCOVER.urban, LANDCOVER.beach, LANDCOVER.airport, LANDCOVER.sea]) assert.equal(at({ cover, elevation: 6 }), 0);
  // 迎風的前緣高草較多
  const share = (e: number) => Array.from({ length: 200 }, (_, i) => pickScrub(site({ cover: LANDCOVER.coastal, elevation: e }), i / 200)).filter((v) => v === Species.Grass).length;
  assert.ok(share(2) > share(12) && share(12) > 60);
});
