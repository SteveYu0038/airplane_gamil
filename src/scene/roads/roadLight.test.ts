import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDCOVER } from '../../sim/terrainData';
import { DARK_LIT, DARK_SPARSE, DarkGrid, hasLamps, lampHeight, lampPeriod, lampWhite, roadDark } from './roadLight';
import { DARK_PACK, RoadKind, buildRibbon, type RibbonSink } from './roadTiles';

const RECT = { minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 };
const grid = (cover: (x: number, z: number) => number) => new DarkGrid(RECT, cover);

test('照明分區：市區與港區全線設燈、農地稀疏、山林不設燈，海面不列入平均', () => {
  const at = (c: number) => grid(() => c).at(500, 500);
  for (const c of [LANDCOVER.urban, LANDCOVER.port, LANDCOVER.airport]) assert.ok(at(c) < DARK_LIT);
  const farm = at(LANDCOVER.farmland);
  assert.ok(farm >= DARK_LIT && farm < DARK_SPARSE);
  assert.ok(at(LANDCOVER.forest) >= DARK_SPARSE && at(LANDCOVER.alpine) >= DARK_SPARSE);
  assert.equal(at(LANDCOVER.sea), 0, '跨海橋梁全線設燈');
  const shore = grid((x) => (x < 500 ? LANDCOVER.sea : LANDCOVER.forest));
  assert.equal(shore.at(480, 500), 1, '海邊的山路不會因為鄰近海面而變亮');
});

test('照明分區：在市區邊緣逐漸改變，範圍外取邊緣值', () => {
  const g = grid((x) => (x < 500 ? LANDCOVER.urban : LANDCOVER.forest));
  const v = [400, 475, 525, 600].map((x) => g.at(x, 500));
  assert.equal(v[0], 0);
  assert.equal(v[3], 1);
  assert.ok(v[0] < v[1] && v[1] < v[2] && v[2] < v[3], String(v));
  assert.equal(g.at(-300, 500), 0);
  assert.equal(g.at(5000, 500), 1);
});

test('國道與產業道路只在市區設燈，機場巡場道路不設燈', () => {
  const farm = grid(() => LANDCOVER.farmland);
  const town = grid(() => LANDCOVER.urban);
  assert.ok(roadDark(RoadKind.secondary, false, farm, 500, 500) < DARK_SPARSE);
  assert.ok(roadDark(RoadKind.motorway, false, farm, 500, 500) >= DARK_SPARSE);
  assert.ok(roadDark(RoadKind.minor, false, farm, 500, 500) >= DARK_SPARSE);
  assert.equal(roadDark(RoadKind.motorway, false, town, 500, 500), 0);
  assert.equal(roadDark(RoadKind.minor, true, town, 500, 500), 1);
});

test('燈具規格：快速道路較高且間距較大；鐵路與河川沒有路燈', () => {
  assert.ok(lampPeriod(RoadKind.trunk) > lampPeriod(RoadKind.primary));
  assert.ok(lampHeight(RoadKind.motorway) > lampHeight(RoadKind.primary) && lampHeight(RoadKind.primary) > lampHeight(RoadKind.residential));
  assert.deepEqual([RoadKind.motorway, RoadKind.minor, RoadKind.rail, RoadKind.river].map(hasLamps), [true, true, false, false]);
});

test('光色：同一帶同類道路相同，全區冷暖混合，巷道偏白較多', () => {
  assert.equal(lampWhite(RoadKind.primary, 100, 100), lampWhite(RoadKind.secondary, 1500, 1500));
  const share = (kind: number) => {
    let n = 0;
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) n += lampWhite(kind, i * 1600 + 10, j * 1600 + 10);
    return n / 1600;
  };
  const [main, lane] = [share(RoadKind.primary), share(RoadKind.residential)];
  assert.ok(main > 0.28 && main < 0.42, String(main));
  assert.ok(lane > 0.53 && lane < 0.67, String(lane));
  assert.equal(share(RoadKind.motorway), 1);
});

test('帶狀網格：明暗寫入類別代碼的小數部分，四捨五入仍可取回類別', () => {
  const sink: RibbonSink = { pos: [], uv: [], kindW: [], index: [] };
  buildRibbon(sink, [0, 0, 100, 0], 8, RoadKind.secondary, 25, () => 0, { dark: (x) => x / 100, white: 1 });
  const n = sink.kindW.length / 2;
  for (let i = 0; i < n; i++) {
    const code = sink.kindW[i * 2];
    assert.equal(Math.round(code), RoadKind.secondary);
    assert.ok(Math.abs((code - RoadKind.secondary) / DARK_PACK - sink.pos[i * 3] / 100) < 1e-6);
    assert.equal(sink.kindW[i * 2 + 1], 1);
  }
  const water: RibbonSink = { pos: [], uv: [], kindW: [], index: [] };
  buildRibbon(water, [0, 0, 100, 0], 8, RoadKind.river, 25, () => 0);
  assert.ok(water.kindW.every((v, i) => v === (i % 2 ? 0 : RoadKind.river)));
});
