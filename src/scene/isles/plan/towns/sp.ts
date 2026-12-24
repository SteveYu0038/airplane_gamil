import { SP_TOWN, type P2 } from '../../../../sim/isles/sites';
import { Species } from '../../../vegetation/vegetationRules';
import { GROUND, arc, facing, Line, type Town } from '../town';

const HUTS = { sp_hut: 1, sp_fale: 0.7, sp_family: 0.9 };
const SHOPS = { sp_store: 1, sp_hut: 0.6, sp_family: 0.4 };
const PAINT = [0x4f9a94, 0xd8785a, 0xe3b75a, 0xd9d2bf, 0x7a9fc0];
const BOATS = [0xe8e2d4, 0x2f8a8a, 0xd05a38, 0xe0b040];

/** 環礁村：沙洲上的茅屋聚落與潟湖裡沿弧形棧橋排列的水上屋 */
export function* planSP(t: Town): Generator<void> {
  const coco = () => ({ species: Species.Coconut, h: t.between(7, 13) });
  t.yardTree = coco;
  yield;

  const spine = t.street([[-1486, -330], [-1492, -210], [-1484, -100], [-1490, 10], [-1482, 120], [-1492, 230], [-1500, 350], [-1540, 480]], 4.5);
  const west = t.street([[-1484, -100], [-1548, -70], [-1556, 20], [-1552, 120], [-1482, 170]], 3.6);
  const [px, pz] = SP_TOWN.piers;
  const cross = t.street([[-1660, 36], [-1556, 34], [-1490, 40], [-1420, 40], [-1398, 40]], 4);
  t.plaza([[-1474, 18], [-1424, 18], [-1424, 62], [-1474, 62]], 0, 0);
  t.near('sp_hall', -1524, 62, Math.PI / 2, 40, { step: 2 });
  t.row(west, 3.6, { mix: HUTS, tints: PAINT, setback: 2.6, gap: [4, 13] });
  t.row(spine, 4.5, { mix: HUTS, tints: PAINT, setback: 3.4, gap: [4, 9], run: [2, 4], breakM: 34, from: 60, to: 60 });
  t.row(cross, 4, { mix: SHOPS, tints: PAINT, setback: 3, gap: [6, 14], from: 30 });
  t.near('sp_tower', -1432, -60, Math.PI / 2, 24);
  yield;

  // 棧橋：由沙灘伸進潟湖，兩側弧形展開
  const DECK_Y = 1.7;
  const trunk = t.deck([[-1400, 40], [-1370, 40], [-1330, 40], [px - 40, pz], [px, pz], [px + 46, pz]], 3.6, DECK_Y, { rail: 0, bottom: -12 });
  const north = t.deck(arc([px - 10, pz - 122], 122, 180, 20, 7), 3, DECK_Y, { rail: 0, bottom: -12 });
  const south = t.deck(arc([px - 10, pz + 122], 122, 0, 160, 7), 3, DECK_Y, { rail: 0, bottom: -12 });
  const far = t.deck(arc([px - 60, pz], 210, 62, 118, 7), 3, DECK_Y, { rail: 0, bottom: -12 });
  const tail = t.deck(arc([px - 60, pz], 268, 70, 110, 7), 3, DECK_Y, { rail: 0, bottom: -12 });
  t.deck([[px + 46, pz], [px + 208, pz]], 3, DECK_Y, { rail: 0, bottom: -12 });
  const VILLAS = { sp_villa: 1, sp_villa2: 1, sp_villa3: 0.7 };
  for (const l of [north, south, far, tail]) t.row(l, 3, { mix: VILLAS, back: true, setback: 0.2, gap: [3.5, 6], from: 16, y: DECK_Y, tints: [0xffffff, 0xe6d8c0] });
  t.along(trunk, 'sp_deck', 60, 7, { y: DECK_Y, onLane: true, from: 104 });
  for (const l of [trunk, north, south, far, tail]) t.along(l, 'sp_torch', 11, 1.4, { y: DECK_Y, onLane: true, alternate: true });
  yield;

  // 沙灘
  const beach = new Line([[-1408, -300], [-1398, -200], [-1396, -80], [-1396, 0], [-1398, 90], [-1402, 180], [-1408, 260]]);
  t.along(beach, 'sp_umbrella', 13, 5, { from: 10, floor: 0.5 });
  t.along(beach, 'sp_torch', 19, 9, { floor: 0.6 });
  t.along(beach, 'sp_canoe', 43, -3, { floor: 0.1, from: 22, turn: Math.PI });
  t.lamps(spine, 4.5, 22, 'sp_torch');
  t.lamps(west, 3.6, 24, 'sp_torch');
  t.lamps(cross, 4, 20, 'sp_torch');
  t.fleet(['sp_canoe', 'sp_canoe_sail', 'sp_canoe_sail'], [-1290, -170], [90, 90], 8, () => t.between(-3, 3), BOATS, 0.5);
  t.fleet(['sailboat', 'sp_canoe_sail', 'sp_canoe'], [-1270, 260], [110, 90], 8, () => t.between(-3, 3), BOATS, 0.5);
  t.fleet(['sailboat', 'sailboat', 'fishing'], [-850, 40], [240, 420], 12, () => t.between(-3, 3), BOATS, 3);
  yield;

  // 椰林：沿路與沙灘後緣
  t.avenue(spine, 9, 5.5, coco);
  t.avenue(beach, 12, 22, coco, { side: 1 });
  t.avenue(west, 10, 5, coco);
  t.grove([-1560, 60], [110, 330], 150, coco);
  // 芋田菜圃
  for (const [x, z] of [[-1590, -30], [-1590, 0], [-1592, 80], [-1590, 110], [-1586, 150]] as P2[]) if (t.free(x, z, 0, 20, 24)) { t.block(x, z, 0, 20, 24); t.rect(GROUND.garden, x, z, facing(0, 1), 20, 24); }
}
