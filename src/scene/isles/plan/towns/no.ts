import type { P2 } from '../../../../sim/isles/sites';
import { BIRCH, SPRUCE } from '../../isleFlora';
import { Species } from '../../../vegetation/vegetationRules';
import { facing, Line, type Town } from '../town';

const HOMES = { no_red: 1, no_ochre: 1, no_white: 0.9, no_blue: 0.8, no_green: 0.8 };
const WHARF = { no_wharf: 1, no_wharf2: 1, no_wharf3: 1 };
const RED = [0xa8382a, 0xb4472f, 0xc98a34, 0xe9e4d6, 0x8f2f27, 0xd7a94a];
const BOATS = [0xe8e2d4, 0x35607c, 0xa8382a, 0x4c7a5a];

/** 峽灣漁村：臨水倉屋、彩色木屋、長屋與草皮屋頂的農莊 */
export function* planNO(t: Town): Generator<void> {
  t.varied = true;
  const birch = () => ({ species: Species.Broadleaf, h: t.between(4, 7), tint: t.any(BIRCH) });
  const spruce = () => ({ species: Species.Conifer, h: t.between(6, 11), tint: SPRUCE });
  t.yardTree = birch;
  yield;

  const main: P2[] = [[1500, -1058], [1420, -1040], [1350, -1008], [1292, -962], [1246, -908], [1202, -862], [1160, -806], [1112, -778], [1050, -762], [980, -720], [920, -660]];
  const street = t.street(main, 6);
  const upper = t.street([[1420, -1040], [1372, -1066], [1300, -1030], [1236, -972], [1184, -918], [1130, -856], [1070, -812], [1050, -762]], 4.5);
  const top = t.street([[1300, -1030], [1244, -1052], [1170, -996], [1110, -930], [1056, -872], [1070, -812]], 4);
  const links = [
    t.street([[1246, -908], [1184, -918], [1110, -930]], 4),
    t.street([[1292, -962], [1236, -972], [1170, -996]], 4),
    t.street([[1160, -806], [1130, -856], [1056, -872]], 4),
  ];
  yield;

  // 長屋與村中廣場
  t.plaza([[1196, -944], [1222, -924], [1204, -900], [1178, -920]], -0.65, 0);
  t.near('no_hall', 1098, -962, facing(0.76, 0.65), 40, { step: 4 });
  yield;

  // 臨水倉屋：背街面海，前方木造步道
  const shore = new Line([[1080, -660], [1150, -690], [1200, -740], [1250, -800], [1300, -850], [1360, -910], [1440, -960]]);
  const wharves = t.waterfront(shore, -1, 130, 2.1, 7.5, { mix: WHARF, gap: [0.4, 1.6], tints: RED, from: 30, to: 20 });
  const walk = wharves.map((w): P2 => [w.x + Math.sin(w.yaw) * 11.9, w.z + Math.cos(w.yaw) * 11.9]);
  for (let i = 0; i < walk.length; i += 9) {
    const part = walk.slice(i, i + 10);
    if (part.length > 1) t.deck(part, 3.2, 1.7, { bottom: -8 });
  }
  wharves.forEach((w, i) => {
    if (i % 4 !== 1) return;
    const at = (d: number, u = 0): P2 => [w.x + Math.sin(w.yaw) * d + Math.cos(w.yaw) * u, w.z + Math.cos(w.yaw) * d - Math.sin(w.yaw) * u];
    t.deck([at(13), at(38)], 3, 1.6, { bottom: -10 });
    for (const [d, u] of [[21, 4.2], [21, -4.2], [34, 4.2], [34, -4.2]]) t.boat(t.any(['fishing', 'fishing', 'rowboat', 'sailboat']), ...at(d, u), w.yaw, t.any(BOATS), 1.2);
  });
  yield;

  // 木屋：沿三條街往坡上排
  t.row(street, 6, { mix: { ...HOMES, no_store: 0.4 }, setback: 1.6, gap: [1.5, 6], yard: 11, fence: 'fence', step: 4 });
  for (const l of [upper, top, ...links]) t.row(l, 4.5, { mix: HOMES, setback: 2, gap: [2.5, 9], yard: 13, fence: 'fence', step: 4.5 });
  t.lamps(street, 6, 30);
  t.lamps(upper, 4.5, 36);
  t.lamps(top, 4, 40);
  for (const l of [street, upper, top]) t.along(l, 'no_woodpile', 37, 4.6, { alternate: true, floor: 1.2 });
  yield;

  // 村外：船屋、曬魚架
  const south = t.street([[920, -660], [850, -600], [760, -560], [640, -520]], 4.5, { kind: 'track' });
  const nshore = t.street([[1500, -1058], [1570, -1110], [1650, -1190], [1760, -1290]], 4.5, { kind: 'track' });
  const water = new Line([[1100, -640], [1000, -590], [900, -520], [800, -470]]);
  t.waterfront(water, 1, 160, 1.6, 6, { mix: { no_boat: 1 }, gap: [5, 14], tints: RED });
  for (const [x, z] of [[1430, -1075], [1455, -1090], [1480, -1100], [1505, -1112], [960, -690], [940, -705], [905, -640], [885, -655]] as P2[]) t.near('no_rack', x, z, facing(0.7, 0.7), 26, { step: 3 });
  for (const l of [south, nshore]) {
    t.row(l, 4.5, { mix: { no_store: 1, no_red: 0.7, no_turf: 1 }, setback: 6, gap: [18, 45], yard: 16, fence: 'fence', step: 5 });
    t.avenue(l, 27, 6, birch);
  }
  yield;

  // 坡上的草皮屋頂農莊與牧場石牆
  const farm = t.street([[1170, -996], [1200, -1090], [1300, -1150], [1420, -1180], [1540, -1260]], 4, { kind: 'track' });
  const farm2 = t.street([[1056, -872], [980, -850], [900, -800], [820, -760], [740, -760]], 4, { kind: 'track' });
  for (const l of [farm, farm2]) {
    t.row(l, 4, { mix: { no_turf: 1.6, no_store: 0.8, no_ochre: 0.4 }, setback: 6, gap: [16, 44], yard: 16, fence: 'wall', step: 6 });
    t.fenceAlong(l, 4.2, 'fence', 1.1, 0.12, 'plank', { min: 10 });
    t.fenceAlong(l, -4.2, 'wall', 1, 0.7, 'rubble', { min: 12 });
    t.avenue(l, 23, 7.5, () => (t.rnd() < 0.5 ? birch() : spruce()));
  }
  t.fleet(['fishing', 'sailboat', 'rowboat'], [1330, -760], [150, 60], 9, () => t.between(-3, 3), BOATS, 5);
  t.near('lighthouse', 1640, -1160, 0.8, 60, { step: 6 });
}
