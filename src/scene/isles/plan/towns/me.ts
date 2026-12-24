import { ME_TOWN, type P2 } from '../../../../sim/isles/sites';
import { Species } from '../../../vegetation/vegetationRules';
import { facing, Line, type Town } from '../town';

const HOMES = { me_house: 0.85, me_house2: 0.8, me_house3: 0.7, me_house4: 0.6, me_wind: 0.4, me_vault: 0.75, me_awning: 0.75, me_tower: 0.45 };
const BOATS = [0xe8dcc0, 0x7a5a3a, 0x35607c, 0xa8563a];
/** 每棟土牆的深淺（乘在牆面原色上，只取接近中性的色） */
const EARTH = [0xffffff, 0xf4ead9, 0xe8dcc8, 0xfaf3e6, 0xdccfbb];

/** 沙海城：城牆老城、圓頂大廳、商隊驛站、綠洲與營帳 */
export function* planME(t: Town): Generator<void> {
  const palm = () => ({ species: Species.Palm, h: t.between(6, 11) });
  t.varied = true;
  t.yardTree = palm;
  const [cx, cz] = ME_TOWN.c;
  const [hw, hd] = ME_TOWN.half;
  const [x0, x1, z0, z1] = [cx - hw, cx + hw, cz - hd, cz + hd];
  yield;

  // 城門與聯外道路
  const [gx, gz] = [cx, cz - 10];
  const coast = t.street([[gx, z1 - 14], [gx, z1 + 10], [gx - 4, z1 + 50], [gx, z1 + 82]], 9, { curve: false });
  const west = t.street([[x0 + 16, gz], [x0 - 20, gz], [x0 - 110, gz - 30], [-60, 520], [-190, 430], [-280, 380]], 6);
  const north = t.street([[gx - 60, z0 + 14], [gx - 60, z0 - 20], [gx - 90, z0 - 160], [gx - 60, z0 - 330], [gx - 140, z0 - 560]], 6);
  const east = t.street([[x1 - 16, gz + 30], [x1 + 20, gz + 30], [x1 + 140, gz + 10], [x1 + 330, gz - 60]], 6);
  // 廳前廣場與主街
  const [ax, az] = [ME_TOWN.hall[0], ME_TOWN.hall[1] - 16];
  t.plaza([[ax - 46, az + 42], [ax + 46, az + 42], [ax + 46, z1 - 14], [ax - 46, z1 - 14]], 0, 1);
  const lanes = [
    t.street([[x0 + 16, gz], [x0 + 80, gz - 6], [x0 + 150, gz - 26], [gx - 40, gz - 40], [gx + 60, gz - 44], [x1 - 90, gz - 6], [x1 - 40, gz + 20], [x1 - 16, gz + 30]], 6.5),
    t.street([[gx - 60, z0 + 14], [gx - 64, z0 + 50], [gx - 40, gz - 40]], 5.5),
    t.street([[x0 + 14, z0 + 16], [x1 - 14, z0 + 16]], 3.6, { curve: false }),
    t.street([[x1 - 14, z0 + 16], [x1 - 14, z1 - 14]], 3.6, { curve: false }),
    t.street([[x0 + 14, z1 - 14], [ax - 46, z1 - 14]], 3.6, { curve: false }),
    t.street([[ax + 46, z1 - 14], [x1 - 14, z1 - 14]], 3.6, { curve: false }),
    t.street([[x0 + 14, z0 + 16], [x0 + 14, z1 - 14]], 3.6, { curve: false }),
    t.street([[x0 + 14, z0 + 56], [x0 + 90, z0 + 60], [gx - 64, z0 + 50], [gx + 40, z0 + 58], [x1 - 80, z0 + 54], [x1 - 14, z0 + 60]], 3.8),
    t.street([[x0 + 14, z0 + 100], [x0 + 80, z0 + 104], [x0 + 136, z0 + 98]], 3.4),
    t.street([[gx + 60, gz - 44], [gx + 70, z0 + 58]], 3.8),
    t.street([[x1 - 80, z0 + 54], [x1 - 90, gz - 6], [x1 - 84, gz + 60], [x1 - 92, z1 - 14]], 3.8),
    t.street([[x0 + 80, z0 + 58], [x0 + 80, gz - 6], [x0 + 86, gz + 70], [x0 + 80, z1 - 14]], 3.8),
    t.street([[x0 + 14, gz + 62], [x0 + 86, gz + 66], [ax - 62, gz + 58]], 3.4),
    t.street([[x0 + 80, gz + 30], [x0 + 140, gz + 26], [ax - 44, gz + 20]], 3.4),
    t.street([[x0 + 142, gz - 24], [x0 + 140, gz + 26], [x0 + 146, gz + 58]], 3.2),
    t.street([[ax + 42, gz + 18], [x1 - 140, gz + 26], [x1 - 88, gz + 24]], 3.4),
    t.street([[x1 - 142, gz - 28], [x1 - 140, gz + 26], [x1 - 136, gz + 62]], 3.2),
    t.street([[x0 + 140, z0 + 58], [x0 + 142, gz - 24]], 3.2),
    t.street([[ax + 62, gz + 66], [x1 - 84, gz + 60], [x1 - 14, gz + 78]], 3.4),
  ];
  yield;

  // 城牆：雉堞與方形敵樓，在四座城門處斷開
  const H = 7.5;
  const T = 2.6;
  const side = (a: P2, b: P2, gate: P2) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [ux, uz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const g = (gate[0] - a[0]) * ux + (gate[1] - a[1]) * uz;
    for (const [s0, s1] of [[0, g - 7.4], [g + 7.4, l]]) {
      const n = Math.max(1, Math.round((s1 - s0) / 25));
      t.fence(Array.from({ length: n + 1 }, (_, i): P2 => [a[0] + ux * (s0 + ((s1 - s0) * i) / n), a[1] + uz * (s0 + ((s1 - s0) * i) / n)]), 'wall', H, T, 'adobe', { crenel: true });
      t.block(a[0] + (ux * (s0 + s1)) / 2, a[1] + (uz * (s0 + s1)) / 2, facing(-uz, ux), s1 - s0, T);
      for (let i = 0; i <= n; i += 2) {
        const [qx, qz] = [a[0] + ux * (s0 + ((s1 - s0) * i) / n), a[1] + uz * (s0 + ((s1 - s0) * i) / n)];
        if (Math.abs(s0 + ((s1 - s0) * i) / n - g) < 12) continue;
        t.works.push({ kind: 'plinth', x: qx, z: qz, yaw: Math.atan2(-uz, ux), w: 5.6, d: 5.6, top: t.ground(qx, qz) + H + 2.4, bottom: t.ground(qx, qz) - 2, skin: 'adobe' });
      }
    }
    t.put('me_gate', gate[0], gate[1], facing(uz, -ux), { bare: true });
  };
  side([x0, z1], [x1, z1], [gx, z1]);
  side([x1, z1], [x1, z0], [x1, gz + 30]);
  side([x1, z0], [x0, z0], [gx - 60, z0]);
  side([x0, z0], [x0, z1], [x0, gz]);
  yield;

  t.put('me_hall', ax, az, 0, { bare: true });
  t.near('me_khan', x1 - 48, gz + 104, Math.PI, 40, { step: 2 });
  t.near('me_khan', gx + 28, z0 + 100, 0, 40);
  // 市集棚：跨在主街上
  for (let s = 70; s < lanes[0].len - 60; s += 12.4) {
    const q = lanes[0].at(s);
    if (Math.abs(q.x - gx) < 26) continue;
    t.tryPut('me_souk', q.x, q.z, facing(q.tx, q.tz), { onLane: true, pad: -0.2, tint: t.any([0xffffff, 0xd9a05a, 0xb8563a, 0x4f7f8c]) });
  }
  for (const l of lanes) t.row(l, 3.8, { mix: HOMES, setback: 0.4, gap: [0.05, 0.6], run: [3, 7], breakM: 3, tints: EARTH });
  // 巷弄後方：補滿土屋，只留零星棗椰園子
  const spot = () => ({ x: t.between(x0 + 12, x1 - 12), z: t.between(z0 + 12, z1 - 12), yaw: Math.floor(t.rnd() * 4) * (Math.PI / 2) + t.between(-0.08, 0.08) });
  const near = (x: number, z: number) => Math.abs(x - ax) < 60 && z > az - 62;
  t.infill({ me_house: 0.65, me_house2: 0.6, me_house3: 0.5, me_house4: 0.8, me_wind: 0.3, me_vault: 0.7, me_awning: 0.65, me_tower: 0.4 }, 5200, () => {
    let s = spot();
    while (near(s.x, s.z)) s = spot();
    return s;
  }, { tints: EARTH, pad: 0.25 });
  for (let i = 0; i < 260; i++) {
    const s = spot();
    if (!near(s.x, s.z)) t.plant(s.x, s.z, palm());
  }
  for (const l of lanes) t.along(l, 'me_jars', 29, 1.6, { alternate: true, onLane: true });
  t.lamps(lanes[0], 6.5, 21, 'me_lamp');
  for (const l of lanes.slice(1)) t.lamps(l, 3.6, 40, 'me_lamp');
  // 廣場：兩側市集棚、陶罐攤與棗椰列，中央留給主街
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) t.tryPut('me_souk', ax + s * 25, az + 54 + k * 13.6, 0, { onLane: true, pad: 0.1, tint: t.any([0xffffff, 0xd9a05a, 0xb8563a, 0x4f7f8c]) });
    for (let k = 0; k < 9; k++) {
      t.tryPut('me_jars', ax + s * t.between(33, 36), az + 50 + k * 6.6, t.between(-3, 3), { onLane: true, pad: 0.1 });
      if (k % 2 === 0) for (const x of [12.5, 41]) t.trees.push({ ...palm(), x: ax + s * x, z: az + 49 + k * 6.8 });
    }
  }
  yield;

  // 港口
  t.slab([[gx - 130, 896], [gx + 130, 900], [gx + 130, 938], [gx - 130, 934]], 2.4, -7, 'ashlar', 'ashlar');
  const quay = t.street([[gx - 126, 910], [gx + 126, 914]], 7, { curve: false, skin: 'sand' });
  t.row(quay, 7, { mix: { me_house: 1, me_house4: 0.7, me_house3: 0.6, me_vault: 0.8, me_awning: 0.7 }, side: -1, setback: 5, gap: [1, 9], tints: EARTH, floor: 1 });
  for (const x of [-100, -44, 44, 100]) {
    t.deck([[gx + x, 935], [gx + x, 976]], 3.4, 1.5, { bottom: -8 });
    for (const s of [-1, 1]) for (const z of [951, 967]) t.boat(t.any(['fishing', 'sailboat', 'sailboat']), gx + x + s * 4.6, z, 0, t.any(BOATS));
  }
  // 碼頭貨棧與城外的商街
  t.row(new Line([[gx - 126, 931], [gx + 126, 935]]), 8, { mix: { me_house: 0.7, me_house4: 0.6, me_house2: 0.6, me_vault: 0.8 }, side: -1, setback: 0, gap: [0.4, 2], run: [2, 4], breakM: 24, back: true, tints: EARTH });
  const outer = [t.street([[gx - 150, 872], [gx - 60, 868], [gx - 6, 868]], 5), t.street([[gx + 6, 868], [gx + 70, 870], [gx + 170, 874]], 5)];
  for (const l of outer) {
    t.row(l, 5, { mix: { me_house: 0.8, me_house2: 0.8, me_house4: 0.6, me_house3: 0.6, me_wind: 0.2, me_vault: 0.7, me_awning: 0.7, me_tower: 0.4 }, setback: 0.8, gap: [0.2, 3], run: [2, 5], breakM: 11, tints: EARTH });
    t.avenue(l, 17, 3.6, palm);
    t.lamps(l, 5, 28, 'me_lamp');
  }
  t.along(quay, 'crates', 14, 5.4, { alternate: true });
  t.along(quay, 'me_jars', 23, 4.8, { alternate: true, from: 6 });
  t.fleet(['sailboat', 'fishing'], [gx, 1120], [220, 80], 9, () => t.between(-3, 3), BOATS, 3);
  t.lamps(coast, 9, 16, 'me_lamp');
  t.lamps(quay, 7, 22, 'me_lamp');
  t.avenue(coast, 12, 6.6, palm, { from: 28 });
  t.near('lighthouse', 640, 960, -0.4, 60);
  yield;

  // 綠洲：菜圃間的農舍、土牆與椰棗林
  const [ox, oz] = ME_TOWN.oasis;
  const loop: P2[] = Array.from({ length: 19 }, (_, i) => {
    const a = (i / 18) * Math.PI * 2;
    return [ox + Math.cos(a) * 118, oz + Math.sin(a) * 96];
  });
  const oasis = t.street(loop, 4, { kind: 'track' });
  t.row(oasis, 4, { mix: { me_house4: 0.9, me_house: 1, me_house3: 0.6, me_wind: 0.2, me_vault: 0.8, me_awning: 0.6 }, setback: 3, gap: [8, 26], yard: 16, fence: 'wall', tints: EARTH });
  t.fenceAlong(oasis, 3, 'wall', 1.6, 0.5, 'adobe', { min: 8 });
  t.fenceAlong(oasis, -3, 'wall', 1.6, 0.5, 'adobe', { min: 8 });
  t.avenue(oasis, 11, 5.4, palm);
  t.lamps(oasis, 4, 44, 'me_lamp');
  // 商隊營帳
  for (const [mx, mz, n] of [[-70, 610, 7], [130, 300, 6], [760, 560, 6]] as const) for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.3;
    t.near('me_tent', mx + Math.cos(a) * 24, mz + Math.sin(a) * 24, facing(-Math.cos(a), -Math.sin(a)), 10, { step: 3, tint: t.any([0xffffff, 0xe8d0a8, 0xc9a070]) });
  }
  for (const [x, z] of [[-60, 40], [60, 40], [-110, 110], [-190, 30]] as const) t.grove([gx + x, gz + z], [30, 30], 7, palm);
  for (const l of [west, north, east]) {
    t.avenue(l, 17, 5, palm, { from: 40, to: l === west ? 0 : 120 });
    t.lamps(l, 6, 34, 'me_lamp');
    t.row(l, 6, { mix: { me_house4: 0.7, me_house: 1, me_house3: 0.5, me_vault: 0.6 }, setback: 6, gap: [14, 40], from: 36, to: 60, yard: 14, fence: 'wall', tints: EARTH });
  }
  yield;

}
