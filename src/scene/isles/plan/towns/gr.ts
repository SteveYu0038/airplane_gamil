import { GR_TOWN, type P2 } from '../../../../sim/isles/sites';
import { CYPRESS, OLIVE } from '../../isleFlora';
import { Species } from '../../../vegetation/vegetationRules';
import { arc, DEG, facing, GROUND, Line, polar, type Town } from '../town';

const HOUSES = { gr_house: 0.8, gr_house2: 0.9, gr_house3: 0.45, gr_vault: 0.6, gr_stack: 0.8, gr_cell: 0.35, gr_twin: 0.8, gr_neo: 0.5, gr_court: 0.7 };
/** 多為白牆，少數刷成赭黃、粉紅與淡藍 */
const DOOR = [0xffffff, 0xffffff, 0xfbf7ee, 0xf6efe0, 0xf3ece2, 0xe8ecf0, 0xecc894, 0xe3b09a, 0xc9d6e2];
const BOATS = [0x2f6ea8, 0xf0ece0, 0xc8452f, 0x3a8a8a, 0xe6b23c];

/** 白色山城：沿等高線的階梯街、崖頂風車與藍頂、坡底舊港 */
export function* planGR(t: Town): Generator<void> {
  const c = GR_TOWN.bay;
  const olive = () => ({ species: Species.Broadleaf, h: t.between(2.6, 4), tint: t.any(OLIVE) });
  t.varied = true;
  t.yardTree = olive;
  yield;

  // 舊港：石砌碼頭與海濱步道
  t.slab([...arc(c, 776, -15, 13, 10), ...arc(c, 744, -15, 13, 10).reverse()], 2.1, -9, 'ashlar', 'ashlar');
  const front = t.street(arc(c, 769, -14.4, 12.4, 9), 7, { curve: false, skin: 'cobble' });
  // 直上直下的階梯街
  const steps = [-13, -6.5, 0.5, 7, 13].map((az, i) => t.street([772, 805, 840, 875, 910, 945, 980, 1016].map((r, j) => polar(c, az + Math.sin(j * 1.35 + i * 1.9) * 1.15 * (j && j < 7 ? 1 : 0), r)), 3.2));
  // 等高線街道：上下兩條相距 22 m、落差約 10 m
  const spans: P2[] = [[-15, 14], [-17, 15], [-19, 16], [-18, 18], [-20, 18], [-18, 16], [-17, 17], [-19, 15], [-16, 14], [-14, 15]];
  // 街道隨坡面起伏彎曲；相鄰兩條的彎曲相近，間距才夠排兩列房屋
  const wave = (k: number, az: number): number => 790 + k * 22 + Math.min(1, k / 2) * Math.min(1, (10 - k) / 2) * (8 * Math.sin(az * 0.36 + k * 0.28) + 3.5 * Math.sin(az * 0.95 + 1.7 + k * 0.4));
  const terraces = spans.map(([a, b], k) => t.street(Array.from({ length: Math.round((b - a) / 0.7) + 1 }, (_, i, n = Math.round((b - a) / 0.7)) => a + ((b - a) * i) / n).map((az) => polar(c, az, wave(k, az))), 3, { curve: false }));
  // 街道之間鋪上淺色石板與踏腳小徑，範圍跟著每層街道的兩端
  const rim = (k: 0 | 1): P2[] => spans.map((v, i) => polar(c, v[k] + (k ? -0.6 : 0.6), wave(i, v[k])));
  t.zone(GROUND.yard, [...rim(0), ...rim(1).reverse()], 0);
  const crest = t.street(arc(c, 1016, -21, 24, 9), 5, { curve: false });
  const back = t.street(arc(c, 1052, -15, 12, 9), 4, { curve: false });
  yield;

  // 崖頂：藍色圓頂與廣場
  const [dx, dz] = polar(c, -4, 1094);
  t.plaza([[dx - 24, dz + 4], [dx + 24, dz + 4], [dx + 24, dz + 34], [dx - 24, dz + 34]], 0, 1);
  t.near('gr_dome', dx, dz - 14, 0, 30, { step: 4 });
  t.row(terraces[0], 3, { mix: { gr_taverna: 1, gr_house2: 0.6, gr_house3: 0.6, gr_neo: 0.8 }, side: 1, back: true, setback: 0.4, gap: [0.6, 3], step: 6, bury: 2.8, floor: 1.4, tints: DOOR });
  // 散布在街巷間的藍頂小屋與鐘牆：先占位，房屋再圍著它們排
  for (const [az, r] of [[-11, 826], [-3.5, 868], [6, 846], [11.5, 900], [2, 934], [-9, 956], [-15.5, 890], [9, 980], [15, 948], [-4.5, 996]] as const) {
    const p = polar(c, az, r);
    t.near('gr_rotunda', p[0], p[1], -az * DEG + t.between(-0.3, 0.3), 16, { step: 6, bury: 3 });
  }
  for (const [az, r] of [[-9, 842], [4, 910], [10, 868], [-15, 930]] as const) {
    const p = polar(c, az, r);
    t.near('gr_bell', p[0], p[1], -az * DEG, 20, { step: 4, bury: 2 });
  }
  terraces.forEach((l, k) => {
    t.row(l, 3, { mix: HOUSES, side: -1, setback: 0.3, gap: [0.1, 0.8], run: [5, 11], breakM: 3.5, skew: 0.12, stagger: 1.2, step: 7, bury: 3.3, tints: DOOR, floor: 1.4 });
    // 下坡側：正面朝海，後半埋進坡裡
    t.row(l, 3, { mix: HOUSES, side: 1, back: true, setback: 0.3, gap: [0.1, 1], run: [4, 9], breakM: 4, skew: 0.12, stagger: 1, step: 7, bury: 3.3, tints: DOOR, floor: 1.4 });
    t.fenceAlong(l, 1.95, 'wall', 0.9, 0.4, 'white', { min: 5 });
    t.lamps(l, 3, 46);
    if (k % 2) t.along(l, 'planter', 23, 1.9, { alternate: false });
  });
  // 大屋之間補一室小屋，街巷才會密實而不成排
  t.infill({ gr_cell: 1, gr_house: 0.12, gr_vault: 0.14, gr_twin: 0.14, gr_stack: 0.12 }, 15000, () => {
    const [az, r] = [t.between(-18.5, 17), t.between(784, 1006)];
    const [x, z] = polar(c, az, r);
    return { x, z, yaw: -az * DEG + t.between(-0.35, 0.35) + (t.rnd() < 0.2 ? Math.PI / 2 : 0) };
  }, { step: 6, bury: 3, floor: 1.4, tints: DOOR });
  t.row(crest, 5, { mix: { ...HOUSES, gr_taverna: 0.4 }, side: -1, setback: 1, gap: [0.6, 5], run: [2, 5], breakM: 12, step: 4, tints: DOOR });
  t.row(back, 4, { mix: HOUSES, setback: 1, gap: [1, 9], run: [2, 4], breakM: 14, yard: 11, fence: 'wall', step: 4, tints: DOOR });
  t.fenceAlong(crest, 3.2, 'wall', 1, 0.5, 'white');
  t.lamps(crest, 5, 26);
  t.lamps(front, 7, 24);
  steps.forEach((l) => t.fenceAlong(l, 2.1, 'wall', 0.8, 0.35, 'white', { min: 3 }));
  // 風車列在崖頂東側的稜線
  for (let i = 0; i < 7; i++) {
    const p = polar(c, 15 + i * 2.9, 1046 + (i % 2) * 16);
    t.near('gr_mill', p[0], p[1], facing(-0.5, 0.86), 24, { step: 4, floor: 4 });
  }
  yield;

  // 碼頭上的酒館桌椅、漁網與船
  for (const [r, part, every] of [[762.5, 'gr_table', 5], [747.5, 'bollard', 9], [748.5, 'nets', 34]] as const) t.along(new Line(arc(c, r, -14, 12, 9)), part, every, 0, { onLane: true, from: 4 });
  for (const az of [-11, -5, 1.5, 7.5]) {
    const line = [polar(c, az, 745), polar(c, az, 700)];
    t.deck(line, 3.4, 1.4, { rail: 0, bottom: -9 });
    for (const r of [735, 720, 706]) for (const s of [-0.36, 0.36]) t.boat(t.any(['fishing', 'fishing', 'sailboat', 'rowboat']), ...polar(c, az + s, r), (180 - az) * DEG, t.any(BOATS));
  }
  t.fleet(['sailboat', 'sailboat', 'fishing'], [-1650, 1450], [330, 210], 16, () => t.between(-3, 3), BOATS, 3);
  t.near('lighthouse', GR_TOWN.isle[0], GR_TOWN.isle[1], 0.6, 60, { step: 5 });
  yield;

  // 高地：葡萄園小路、農舍、鴿塔與石牆
  const farm = t.street([polar(c, 11, 1052), [-1400, 700], [-1300, 520], [-1050, 420], [-820, 250], [-560, 60]], 5, { kind: 'track' });
  const west = t.street([polar(c, -14, 1052), [-1960, 760], [-2050, 560], [-1900, 340], [-1620, 260]], 4, { kind: 'track' });
  for (const l of [farm, west]) {
    t.row(l, 4, { mix: { gr_house: 1, gr_shed: 1.4, gr_dovecote: 1, gr_vault: 0.8 }, setback: 6, gap: [26, 70], from: 60, yard: 18, fence: 'wall', step: 4, tints: DOOR });
    t.fenceAlong(l, 4, 'wall', 1.1, 0.6, 'rubble', { from: 40, min: 14 });
    t.fenceAlong(l, -4, 'wall', 1.1, 0.6, 'rubble', { from: 70, min: 14 });
    t.avenue(l, 19, 6.5, olive, { from: 30 });
  }
  t.avenue(back, 21, 4.4, () => ({ species: Species.Conifer, h: t.between(6, 9), tint: CYPRESS }));
}
