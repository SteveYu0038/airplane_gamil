import { JP_TOWN, type P2 } from '../../../../sim/isles/sites';
import { BLOSSOM } from '../../isleFlora';
import { Species } from '../../../vegetation/vegetationRules';
import { facing, Line, type Town } from '../town';

const TOWN = { jp_machiya: 0.8, jp_machiya2: 0.8, jp_machiya3: 0.7, jp_kura: 0.45, jp_tsuma: 0.9, jp_nagaya: 0.8, jp_yagura: 0.6 };
const BOATS = [0xe8e2d4, 0x35607c, 0x5f7a52, 0x9c4a34];

/** 溫泉港町：格子狀町屋、櫻花溪岸、五重塔與臺地上的溫泉旅館 */
export function* planJP(t: Town): Generator<void> {
  const sakura = () => ({ species: Species.Broadleaf, h: t.between(5, 8), tint: t.any(BLOSSOM) });
  const pine = () => ({ species: Species.Pine, h: t.between(5, 8) });
  t.varied = true;
  t.yardTree = () => (t.rnd() < 0.4 ? sakura() : pine());
  yield;

  // 港邊：石砌碼頭與海濱大街
  t.slab([[-742, 922], [-478, 922], [-478, 958], [-742, 958]], 2.4, -6, 'ashlar', 'rubble');
  const bay = t.street([[-850, 880], [-770, 904], [-640, 908], [-500, 906], [-452, 900], [-370, 896], [-310, 930], [-268, 1010]], 6);
  t.cross(bay, 6, { skin: 'timber', arch: 0.06 });
  const avenue = t.street([[-600, 906], [-600, 840], [-602, 760], [-596, 640], [-560, 560]], 7);
  const ns = [-770, -710, -654, -544, -490].map((x, i) => t.street([[x, 905], [x + (i % 2 ? 3 : -3), 780], [x + 2, 625 + Math.abs(i - 2) * 14]], 4));
  const ew = [848, 786, 722, 660].map((z, i) => t.street([[-830 + i * 14, z - 2], [-700, z + 3], [-560, z], [-452 + i * 10, z - 3]], 4));
  // 溪岸櫻花道
  yield;

  const bankW = t.street([[-452, 896], [-432, 830], [-410, 770], [-360, 690], [-330, 625], [-300, 588]], 4);
  const bankE = t.street([[-356, 900], [-350, 830], [-330, 770], [-268, 700], [-250, 640], [-238, 590]], 4);
  const mid = t.street([[-425, 800], [-330, 790]], 4, { curve: false });
  t.cross(mid, 4, { skin: 'timber', arch: 0.12 });
  yield;

  // 溫泉臺地
  const [ox, oz] = JP_TOWN.onsen;
  t.street([[-300, 588], [-262, 575], [ox - 55, oz + 40], [ox - 20, oz + 22]], 4.5);
  t.street([[-238, 590], [ox - 55, oz + 40]], 4.5);
  t.plaza([[ox - 26, oz - 4], [ox + 26, oz - 4], [ox + 26, oz + 24], [ox - 26, oz + 24]], 0, 2);
  t.near('jp_gatehouse', ox - 40, oz + 34, facing(-0.8, 0.6), 14, { onLane: true, bare: true });
  t.near('jp_ryokan4', ox, oz - 18, 0, 20);
  t.near('jp_ryokan', ox + 42, oz + 4, -Math.PI / 2, 20);
  t.near('jp_ryokan2', ox - 40, oz - 8, Math.PI / 2, 20);
  t.near('jp_ryokan', ox + 6, oz + 44, Math.PI, 20);
  t.near('jp_ryokan2', ox + 46, oz + 40, facing(-0.7, -0.7), 24);
  for (const [x, z] of [[-34, -34], [34, -28], [58, 26], [-24, 62], [72, -10]]) t.near('jp_onsen', ox + x, oz + z, t.between(-3, 3), 20, { step: 3 });
  for (const [x, z] of [[14, 10], [-14, 14], [20, 18]]) t.tryPut('jp_garden', ox + x, oz + z, t.between(-1, 1), { onLane: true });
  yield;

  // 五重塔山丘：石階、燈籠列
  const [px, pz] = JP_TOWN.pagoda;
  t.plaza([[px - 17, pz - 14], [px + 17, pz - 14], [px + 17, pz + 24], [px - 17, pz + 24]], 0, 2);
  t.tryPut('jp_pagoda', px, pz - 3, 0, { onLane: true, step: 6, bare: true });
  t.near('jp_tea', px + 26, pz + 6, -Math.PI / 2, 20, { step: 5 });
  const stair = t.street([[-816, 846], [-838, 760], [-846, 680], [px + 2, pz + 24]], 3.4);
  t.along(stair, 'jp_lantern', 9, 2.4, { alternate: true, floor: 1 });
  t.near('jp_gatehouse', -824, 800, 0, 12, { onLane: true, bare: true });
  yield;

  // 町屋
  t.row(bay, 6, { mix: { ...TOWN, jp_ryokan2: 0.25 }, side: -1, setback: 0.8, gap: [0.1, 0.5], run: [4, 8], breakM: 5 });
  t.row(avenue, 7, { mix: { ...TOWN, jp_ryokan: 0.14, jp_ryokan2: 0.2 }, setback: 0.9, gap: [0.1, 0.6], run: [4, 7], breakM: 5, yard: 8 });
  for (const l of [...ew, ...ns]) t.row(l, 4, { mix: TOWN, setback: 0.7, gap: [0.1, 1.2], run: [3, 6], breakM: 5, yard: 9, fence: 'fence' });
  t.row(bankW, 4, { mix: { jp_machiya2: 1, jp_tea: 0.6, jp_ryokan2: 0.4, jp_machiya3: 0.6, jp_tsuma: 0.8, jp_yagura: 0.5 }, side: -1, setback: 1, gap: [0.6, 3] });
  t.row(bankW, 4, { mix: { jp_machiya: 0.8, jp_kura: 0.6, jp_machiya3: 0.7, jp_nagaya: 0.7 }, side: 1, setback: 1, gap: [0.6, 3] });
  t.row(bankE, 4, { mix: { jp_machiya: 0.8, jp_machiya2: 0.8, jp_kura: 0.6, jp_tsuma: 0.8 }, side: -1, setback: 1, gap: [0.6, 5], yard: 10, fence: 'fence' });
  for (const l of [bankW, bankE]) t.avenue(l, 9, 3.4, sakura);
  t.avenue(avenue, 15, 4.3, sakura);
  t.avenue(bay, 16, 4, sakura, { side: 1 });
  t.grove([-600, 760], [240, 130], 160, () => (t.rnd() < 0.35 ? sakura() : t.rnd() < 0.5 ? pine() : { species: Species.Broadleaf, h: t.between(4, 7) }));
  t.lamps(bay, 6, 26, 'jp_lamp');
  t.lamps(avenue, 7, 24, 'jp_lamp');
  for (const l of [...ew, bankW, bankE]) t.lamps(l, 4, 34, 'jp_lamp');
  yield;

  // 海上水門、防波堤與漁港
  t.put('jp_seagate', -604, 1064, 0, { y: 0.2 });
  t.slab([[-900, 1108], [-770, 1126], [-768, 1134], [-900, 1118]], 2.8, -7, 'ashlar', 'rubble');
  for (const x of [-712, -664, -540, -498]) {
    t.deck([[x, 957], [x, 988]], 3, 1.4, { bottom: -7 });
    for (const s of [-1, 1]) for (const z of [966, 981]) t.boat(t.any(['fishing', 'fishing', 'rowboat']), x + s * 4.2, z, 0, t.any(BOATS));
  }
  const quay = new Line([[-738, 940], [-482, 940]]);
  // 岸邊土藏與魚市
  t.row(new Line([[-738, 953], [-482, 953]]), 8, { mix: { jp_kura: 1, jp_machiya3: 0.5, jp_machiya: 0.4, jp_nagaya: 0.5 }, side: -1, setback: 0, gap: [0.6, 2], run: [2, 5], breakM: 22, back: true });
  t.along(new Line([[-738, 955], [-482, 955]]), 'crane', 86, 0, { from: 42 });
  t.along(quay, 'crates', 17, 11.5, { alternate: true });
  t.along(quay, 'nets', 29, 13, { from: 12 });
  t.fleet(['fishing', 'sailboat', 'rowboat'], [-560, 1150], [180, 50], 8, () => t.between(-3, 3), BOATS, 2);
  yield;

  // 田間的農家
  const field = t.street([[-268, 1010], [-180, 960], [-60, 900], [120, 850], [300, 700], [420, 480], [560, 300]], 5);
  const field2 = t.street([[-180, 960], [-120, 1080], [20, 1150], [180, 1120]], 4, { kind: 'track' });
  const field3 = t.street([[ox + 26, oz + 14], [-60, 560], [60, 640], [120, 850]], 4, { kind: 'track' });
  for (const l of [field, field2, field3]) {
    t.row(l, 5, { mix: { jp_minka: 1.6, jp_kura: 0.6, jp_machiya3: 0.5 }, setback: 5, gap: [16, 60], from: 30, yard: 15, fence: 'hedge' });
    t.avenue(l, 38, 5.5, () => (t.rnd() < 0.5 ? sakura() : pine()), { from: 30 });
    t.lamps(l, 5, 60, 'jp_lamp');
  }
}
