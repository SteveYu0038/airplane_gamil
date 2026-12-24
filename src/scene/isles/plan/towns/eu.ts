import { EU_TOWN, type P2 } from '../../../../sim/isles/sites';
import { Species } from '../../../vegetation/vegetationRules';
import { DEG, facing, Line, type Town } from '../town';

const SHOPS = { eu_shop: 1, eu_house3: 1, eu_house: 0.9, eu_house2: 0.5 };
const HOMES = { eu_house: 1, eu_house2: 1, eu_house3: 0.7, eu_cottage: 0.6 };
/** 主街向東延伸到田野的長度 */
const l0 = (l: Line): number => l.len - 420;
const PAINT = [0xf2e7cf, 0xe8cfa2, 0xd9b48c, 0xdfe0cf, 0xe6b9a0, 0xc9d2c0, 0xf5efe2];

/** 古堡鎮：岩山城堡、鐘樓廣場、石橋與小港 */
export function* planEU(t: Town): Generator<void> {
  t.varied = true;
  const [sx, sz] = EU_TOWN.square;
  const oak = () => ({ species: Species.Broadleaf, h: t.between(6, 11) });
  const fruit = () => ({ species: Species.Broadleaf, h: t.between(3.4, 5) });
  t.yardTree = fruit;
  yield;

  // 岩山與登城道
  const [cx, cz] = EU_TOWN.castle;
  t.put('eu_castle', cx, cz, 0, { y: t.ground(cx, cz) + 0.3 });
  const [bx, bz, baz] = EU_TOWN.bridge;
  const along: P2 = [Math.sin(baz * DEG), -Math.cos(baz * DEG)];
  t.put('eu_bridge', bx, bz, facing(...along), { y: 0.9, bare: true });
  yield;

  // 主街：港口—廣場—北門，與石橋—廣場—東邊田野
  t.slab([[-40, 1012], [250, 1012], [250, 1050], [-40, 1050]], 2.6, -6, 'cobble', 'ashlar');
  const quay = t.street([[-36, 1020], [246, 1020]], 7, { curve: false, skin: 'cobble' });
  const south = t.street([[128, 1018], [126, 960], [133, 890], [sx, sz + 22]], 6.5, { skin: 'cobble' });
  const west = t.street([[bx + along[0] * 24, bz + along[1] * 24], [-250, 800], [-150, 806], [-40, 790], [sx - 30, sz + 6]], 6.5);
  const east = t.street([[sx + 30, sz + 2], [230, 768], [330, 742], [450, 700], [640, 640], [900, 560]], 6.5);
  const north = t.street([[sx + 18, sz - 22], [140, 690], [96, 600], [70, 520]], 6);
  const climb = t.street([[70, 520], [10, 492], [-110, 478], [-215, 462], [-262, 436], [-190, 420], [-108, 402], [-130, 372], [-188, 362]], 4.5);
  t.street([[bx - along[0] * 24, bz - along[1] * 24], [-420, 900], [-560, 960], [-820, 900], [-1100, 980]], 5, { kind: 'track' });
  // 環廣場的小巷
  const ring: P2[] = Array.from({ length: 22 }, (_, i) => {
    const a = (i / 21) * Math.PI * 2;
    const r = 1 + 0.07 * Math.sin(a * 3 + 1);
    return [sx + Math.cos(a) * 118 * r, sz + Math.sin(a) * 92 * r];
  });
  const inner = t.street(ring, 4);
  const outer = t.street([[-120, 960], [-150, 860], [-140, 720], [-60, 630], [60, 588], [190, 590], [300, 640], [352, 740], [340, 850], [280, 950], [220, 1012]], 4.5);
  const alleys = [
    t.street([[30, 700], [-10, 640], [-20, 560]], 3.6),
    t.street([[232, 720], [270, 660], [300, 560]], 3.6),
    t.street([[215, 850], [262, 900], [276, 950]], 3.6),
    t.street([[40, 845], [-20, 900], [-60, 1004]], 3.6),
  ];
  yield;

  t.plaza([[sx - 30, sz - 23], [sx + 30, sz - 23], [sx + 30, sz + 23], [sx - 30, sz + 23]], 0, 1);
  t.tryPut('eu_clock', sx - 6, sz - 32, 0, { bare: true });
  t.tryPut('eu_well', sx - 14, sz + 8, 0, { onLane: true });
  for (let i = 0; i < 10; i++) t.tryPut('eu_stall', sx - 22 + (i % 5) * 9.5 + (i > 4 ? 3 : 0), sz + (i > 4 ? 15 : -6), i > 4 ? Math.PI : 0, { onLane: true, tint: t.any([0xc8452f, 0x3f6f9c, 0xe3c060, 0x4d8a5a]) });
  // 廣場四邊的店屋
  for (const [a, b] of [[[sx - 30, sz + 24], [sx + 30, sz + 24]], [[sx + 31, sz + 24], [sx + 31, sz - 24]], [[sx - 31, sz - 24], [sx - 31, sz + 24]], [[sx + 30, sz - 24], [sx - 30, sz - 24]]] as Array<[P2, P2]>) t.row(new Line([a, b]), 0, { mix: SHOPS, side: -1, setback: 0.6, tints: PAINT });
  for (const l of [south, west, east]) t.row(l, 6.5, { mix: SHOPS, setback: 0.7, gap: [0.05, 0.25], run: [4, 8], breakM: 5, yard: 11, fence: 'wall', tints: PAINT, to: l === east ? l.len - 230 : 0, from: l === west ? 50 : 0 });
  t.row(east, 6.5, { mix: HOMES, setback: 2.5, gap: [4, 16], yard: 15, fence: 'hedge', tints: PAINT, from: 236, to: l0(east) });
  t.row(quay, 7, { mix: SHOPS, side: -1, setback: 1, gap: [0.1, 0.5], run: [3, 6], breakM: 6, tints: PAINT });
  t.row(north, 6, { mix: HOMES, setback: 0.8, gap: [0.1, 1], run: [3, 6], breakM: 6, yard: 12, fence: 'hedge', tints: PAINT });
  t.row(inner, 4, { mix: HOMES, setback: 0.7, gap: [0.1, 1.5], run: [3, 6], breakM: 5, yard: 9, fence: 'wall', tints: PAINT });
  t.row(outer, 4.5, { mix: { ...HOMES, eu_cottage: 1.2 }, setback: 1.6, gap: [1.5, 8], yard: 15, fence: 'hedge', tints: PAINT });
  for (const l of alleys) t.row(l, 3.6, { mix: HOMES, setback: 0.8, gap: [0.6, 4], yard: 11, fence: 'hedge', tints: PAINT });
  for (const l of [south, west, north, quay]) t.lamps(l, 6.5, 27);
  t.lamps(inner, 4, 36);
  t.lamps(east, 6.5, 36);
  t.lamps(climb, 4.5, 44);
  t.fenceAlong(climb, 3, 'wall', 1, 0.5, 'rubble', { from: 30 });
  yield;

  // 港口
  for (const x of [0, 62, 122, 186]) {
    t.deck([[x, 1049], [x, 1084]], 3.2, 1.5, { bottom: -7 });
    for (const z of [1060, 1076]) for (const s of [-1, 1]) t.boat(t.any(['fishing', 'fishing', 'sailboat']), x + s * 4.4, z, 0, t.any([0x35607c, 0x8c3a2c, 0xe6e0d2, 0x4c7a5a]));
  }
  // 碼頭倉庫朝海，前方堆貨與吊臂
  const wharf = new Line([[-34, 1047], [246, 1047]]);
  t.row(wharf, 8, { mix: { eu_barn: 1, eu_house2: 0.6, eu_shop: 0.5 }, side: -1, setback: 0, gap: [0.4, 1.4], run: [2, 3], breakM: 26, back: true, tints: PAINT });
  t.along(wharf, 'crane', 58, 3, { from: 30, turn: 0 });
  t.along(wharf, 'crates', 13, -4.6, { from: 6 });
  t.along(quay, 'crates', 21, 5.6, { alternate: true, from: 9 });
  t.along(quay, 'bollard', 11, 29, {});
  t.fleet(['sailboat', 'fishing', 'rowboat'], [110, 1180], [150, 60], 9, () => t.between(-1, 1), PAINT, 2);
  t.near('lighthouse', 330, 1190, -0.6, 60, { step: 5 });
  yield;

  // 田野：農莊、乾草堆與行道樹
  const lanes = [
    east,
    t.street([[340, 850], [470, 900], [640, 880], [820, 960], [1000, 940]], 4.5, { kind: 'track' }),
    t.street([[300, 560], [330, 420], [300, 240], [380, 60], [360, -160]], 4.5, { kind: 'track' }),
  ];
  for (const l of lanes) {
    t.row(l, 5, { mix: { eu_barn: 1, eu_cottage: 1.5 }, setback: 7, gap: [36, 90], from: l === east ? 330 : 50, yard: 20, fence: 'hedge', tints: PAINT });
    t.avenue(l, 24, 5.4, oak, { from: l === east ? 260 : 24 });
    t.along(l, 'eu_hay', 46, 14, { alternate: true, from: 70 });
  }
  // 街廓內部：菜圃、果園與牧草地
  t.plots([[-126, 960], [-156, 860], [-146, 720], [-64, 626], [60, 584], [192, 586], [304, 636], [358, 740], [346, 854], [284, 954], [222, 1010], [-30, 1010]], 2400, { sizes: [[34, 22], [26, 18], [22, 15], [15, 12], [11, 8.5]], tree: fruit, fences: ['hedge', 'hedge', 'fence', 'wall'], shed: 'eu_shed' });
  // 街區內院的果樹、果園
  for (const [x, z, a, b] of [[-60, 720, 60, 45], [-70, 870, 50, 45], [60, 640, 50, 30], [215, 640, 50, 40], [290, 830, 30, 60], [60, 930, 40, 50], [190, 950, 30, 40], [0, 780, 30, 30]]) t.grove([x, z], [a, b], 26, () => (t.rnd() < 0.6 ? fruit() : oak()));
  for (let i = 0; i < 7; i++) for (let j = 0; j < 6; j++) t.plant(400 + i * 9, 770 + j * 9 + (i % 2) * 2, fruit());
  t.avenue(climb, 21, 5, oak, { from: 20 });
}
