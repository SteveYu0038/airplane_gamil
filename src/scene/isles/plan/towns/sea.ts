import { SEA_TOWN, type P2 } from '../../../../sim/isles/sites';
import { Species } from '../../../vegetation/vegetationRules';
import { GROUND, facing, Line, smooth, type Town } from '../town';

const STILTS = { sea_stilt: 1, sea_stilt2: 0.8, sea_attap: 1 };
const WATER = { sea_water: 1, sea_water2: 1, sea_water3: 0.7 };
const BOATS = [0xffffff, 0xd05a38, 0x3a8a6a, 0xe0b040, 0x35607c];

/** 石林水鄉：護城河環繞的金頂宮殿、水道兩岸的高腳屋與水上市集 */
export function* planSEA(t: Town): Generator<void> {
  t.varied = true;
  const palm = () => (t.rnd() < 0.6 ? { species: Species.Coconut, h: t.between(7, 12) } : { species: Species.Palm, h: t.between(5, 8) });
  const broad = () => ({ species: Species.Broadleaf, h: t.between(6, 11) });
  t.yardTree = palm;
  yield;

  // 宮殿、內牆與四向橋
  const [px, pz] = SEA_TOWN.palace;
  t.put('sea_spires', px, pz, 0, { y: t.ground(px, pz) + 0.1, bare: true });
  t.rect(GROUND.plaza, px, pz, 0, 116, 116, 1);
  const wall = 60;
  for (const [a, b] of [[[-wall, wall], [-8, wall]], [[8, wall], [wall, wall]], [[wall, wall], [wall, 8]], [[wall, -8], [wall, -wall]], [[wall, -wall], [8, -wall]], [[-8, -wall], [-wall, -wall]], [[-wall, -wall], [-wall, -8]], [[-wall, 8], [-wall, wall]]] as Array<[P2, P2]>)
    t.fence([[px + a[0], pz + a[1]], [px + b[0], pz + b[1]]], 'wall', 2.6, 0.9, 'white', { crenel: true });
  const axisS = t.street([[px, pz + 40], [px, pz + 150], [px, pz + 206]], 9, { curve: false });
  const axisE = t.street([[px + 40, pz], [px + 150, pz], [px + 230, pz + 6], [px + 330, pz + 40], [-240, -560]], 6);
  t.cross(axisS, 9, { skin: 'ashlar', arch: 0.03 });
  t.cross(axisE, 6, { skin: 'ashlar', arch: 0.03 });
  yield;

  // 水道兩岸的街
  const river = new Line(smooth(SEA_TOWN.river));
  const north = t.street([[-850, -420], [-760, -440], [px, pz + 206], [-540, -452], [-450, -436], [-390, -418], [-300, -418], [-210, -412]], 5);
  const south = t.street([[-745, -215], [-690, -252], [-600, -272], [-490, -274], [-400, -252], [-300, -232], [-210, -222]], 5);
  const lane = t.street([[-600, -272], [-590, -200], [-520, -170], [-420, -160], [-340, -180], [-300, -232]], 4);
  const ferry = t.street([[-490, -446], [-486, -400], [-484, -330], [-490, -274]], 4.5);
  t.cross(ferry, 4.5, { skin: 'plank', arch: 0.09 });
  const ferry2 = t.street([[-300, -418], [-316, -340], [-330, -290], [-336, -240]], 4);
  t.cross(ferry2, 4, { skin: 'plank', arch: 0.09 });
  const upper = t.street([[-540, -452], [-500, -520], [-420, -540], [-330, -520], [-300, -418]], 4);
  yield;

  // 宮前廣場與長殿
  t.plaza([[px - 34, pz + 146], [px + 34, pz + 146], [px + 34, pz + 192], [px - 34, pz + 192]], 0, 1);
  t.near('sea_hall', px - 58, pz + 172, Math.PI / 2, 30);
  t.near('sea_hall', px + 58, pz + 172, -Math.PI / 2, 30);
  t.near('sea_sala', px - 24, pz + 160, 0, 16, { onLane: true });
  t.near('sea_sala', px + 24, pz + 160, 0, 16, { onLane: true });
  yield;

  // 臨水高腳屋：兩岸
  t.waterfront(river, 1, 70, 2.4, 9.5, { mix: WATER, gap: [0.8, 4], from: 160, to: 60 });
  t.waterfront(river, -1, 70, 2.4, 9.5, { mix: WATER, gap: [0.8, 4], from: 220, to: 60 });
  for (const l of [north, south]) t.row(l, 5, { mix: { ...STILTS, sea_sala: 0.15 }, setback: 1.6, gap: [1, 5], yard: 12, fence: 'fence' });
  for (const l of [lane, upper]) t.row(l, 4, { mix: STILTS, setback: 1.8, gap: [2, 8], yard: 14, fence: 'fence' });
  t.row(axisE, 6, { mix: STILTS, setback: 3, gap: [5, 14], from: 120, yard: 12, fence: 'hedge' });
  yield;

  // 水上市集與長尾船
  let k = 0;
  for (let i = 0; i < 260 && k < 34; i++) {
    const q = river.at(t.between(560, 900));
    const off = t.between(-13, 13);
    if (t.boat('sea_market', q.x - q.tz * off, q.z + q.tx * off, facing(q.tx, q.tz) + t.between(-0.5, 0.5), t.any(BOATS), 0.3)) k++;
  }
  for (let i = 0, n = 0; i < 160 && n < 16; i++) {
    const q = river.at(t.between(20, river.len - 20));
    const off = t.between(-9, 9);
    if (t.boat('sea_longtail', q.x - q.tz * off, q.z + q.tx * off, facing(q.tx, q.tz) + (t.rnd() < 0.5 ? Math.PI : 0), t.any(BOATS), 0.3)) n++;
  }
  t.fleet(['sea_longtail', 'fishing', 'sailboat'], [-1240, 200], [130, 90], 10, () => t.between(-3, 3), BOATS, 1.5);
  yield;

  for (const l of [north, south]) t.lamps(l, 5, 24, 'sea_lamp');
  for (const l of [lane, upper]) t.lamps(l, 4, 32, 'sea_lamp');
  t.lamps(axisS, 9, 16, 'sea_lamp');
  t.lamps(axisE, 6, 30, 'sea_lamp');
  t.avenue(axisS, 13, 6.4, palm);
  for (const l of [north, south, lane, upper]) t.avenue(l, 21, 5.4, () => (t.rnd() < 0.7 ? palm() : broad()));
  yield;

  // 果園與菜畦間的農路、穀倉
  const farm = t.street([[-240, -560], [-200, -680], [-260, -800], [-380, -860], [-460, -960]], 4.5, { kind: 'track' });
  const farm2 = t.street([[-420, -160], [-380, -60], [-250, 20], [-80, 60], [120, 20], [300, -80]], 4.5, { kind: 'track' });
  for (const l of [farm, farm2]) {
    t.row(l, 4.5, { mix: { sea_barn: 1.3, sea_attap: 1, sea_stilt: 0.8 }, setback: 6, gap: [20, 54], from: 30, yard: 16, fence: 'hedge' });
    t.avenue(l, 17, 5, palm);
  }
}
