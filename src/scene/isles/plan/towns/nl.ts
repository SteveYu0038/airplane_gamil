import { NL_TOWN, type P2 } from '../../../../sim/isles/sites';
import { Species } from '../../../vegetation/vegetationRules';
import { arc, DEG, facing, Line, polar, type Town } from '../town';

const TOP = 1.8;
const BED = -7;
const HOUSES = { nl_step: 1, nl_step2: 1, nl_bell: 1, nl_bell2: 1, nl_neck: 0.9, nl_neck2: 1, nl_spout: 0.5 };
/** 每棟磚牆與灰泥的深淺（乘在牆面原色上，只取接近中性的色） */
const PAINT = [0xffffff, 0xf3e9da, 0xe4d8cb, 0xd6c9bd, 0xfff0d8, 0xc9c0ba];

/** 運河城：港池中的環狀街區、放射水道與拱橋；沿運河的風車與農莊 */
export function* planNL(t: Town): Generator<void> {
  const c = NL_TOWN.c;
  const elm = () => ({ species: Species.Broadleaf, h: t.between(7, 10.5) });
  t.yardTree = () => ({ species: Species.Broadleaf, h: t.between(4.5, 7) });
  yield;

  // 中央廣場：過磅屋面向港口
  const [, core] = NL_TOWN.rings[0];
  t.slab(arc(c, core, 0, 360, 6).slice(0, -1), TOP, BED, 'cobble', 'brick');
  // 環狀街區：以兩條放射水道與港口開口切成三段
  const mouth = NL_TOWN.mouth;
  const cuts = [180 + mouth, 305, 419, 540 - mouth];
  const blocks: Array<{ r0: number; r1: number; a0: number; a1: number }> = [];
  for (const [r0, r1] of NL_TOWN.rings.slice(1)) {
    for (let i = 0; i < 3; i++) {
      const gap = (r: number, k: number) => (k === 0 || k === 3 ? 0 : (Math.asin(5.5 / r) / DEG));
      const outer = arc(c, r1, cuts[i] + gap(r1, i), cuts[i + 1] - gap(r1, i + 1), 7);
      const inner = arc(c, r0, cuts[i] + gap(r0, i), cuts[i + 1] - gap(r0, i + 1), 7);
      t.slab([...outer, ...inner.reverse()], TOP, BED, 'lawn', 'brick');
      blocks.push({ r0, r1, a0: cuts[i] + gap(r0, i) + (i ? 0.6 : 2), a1: cuts[i + 1] - gap(r0, i + 1) - (i < 2 ? 0.6 : 2) });
    }
  }
  // 放射街道一路跨過三道水面到外岸
  const spokes = [238, 276, 330, 360, 390, 446, 484];
  const roads = spokes.map((az) => t.street([polar(c, az, 36), polar(c, az, core - 1), polar(c, az, 160), polar(c, az, az === 360 ? 330 : 300)], 5, { curve: false }));
  roads.forEach((r) => t.cross(r, 5, { skin: 'brick', arch: 0.075 }));
  const court = t.street(arc(c, 38, 222, 498, 6), 5, { curve: false });
  // 街區：內外兩側的河岸街
  const quays: Line[] = [];
  for (const b of blocks) {
    quays.push(t.street(arc(c, b.r0 + 4.3, b.a0, b.a1, 6), 4.8, { curve: false }));
    quays.push(t.street(arc(c, b.r1 - 4.3, b.a0, b.a1, 6), 4.8, { curve: false }));
  }
  // 外岸的環街：跨過兩條運河
  const shore = t.street(arc(c, 284, 226, 494, 8), 6, { curve: false });
  t.cross(shore, 6, { skin: 'plank', arch: 0.02 });
  const outer = t.street(arc(c, 284 + 62, 296 - 60, 296, 8), 5, { curve: false });
  const outerE = t.street(arc(c, 284 + 62, 424, 424 + 62, 8), 5, { curve: false });
  const north = t.street(arc(c, 284 + 58, 316, 408, 8), 5, { curve: false });
  yield;

  t.put('nl_weigh', c[0], c[1] - 8, 0, { y: TOP });
  t.row(court, 5, { mix: HOUSES, side: -1, setback: 0.7, run: [4, 7], breakM: 4, tints: PAINT });
  quays.forEach((q, i) => {
    t.row(q, 4.8, { mix: HOUSES, side: i % 2 ? 1 : -1, setback: 0.6, run: [5, 10], breakM: 4.5, tints: PAINT });
    t.avenue(q, 17, 3.35, elm, { side: i % 2 ? -1 : 1, from: 6 });
    t.along(q, 'lamp', 34, 3.2, { from: 14 });
  });
  // 街區中庭的庭園
  for (const b of blocks) {
    const mid = new Line(arc(c, (b.r0 + b.r1) / 2, b.a0 + 3, b.a1 - 3, 6));
    t.avenue(mid, 11, 2.4, () => ({ species: Species.Broadleaf, h: t.between(5, 8.5) }));
    t.fenceAlong(mid, 0, 'hedge', 1.4, 0.8, 'hedge', { min: 10 });
  }
  t.row(shore, 6, { mix: HOUSES, side: 1, setback: 1.2, run: [3, 7], breakM: 9, tints: PAINT, floor: 0.9 });
  t.row(shore, 6, { mix: HOUSES, side: -1, setback: 1.2, run: [4, 8], breakM: 8, yard: 13, fence: 'hedge', tints: PAINT });
  for (const l of [outer, outerE, north]) t.row(l, 5, { mix: HOUSES, setback: 1.6, run: [2, 5], breakM: 10, yard: 14, fence: 'hedge', tints: PAINT });
  t.lamps(shore, 6, 30);
  t.lamps(court, 5, 22);
  roads.forEach((r) => t.lamps(r, 5, 40));
  yield;

  // 廣場上的起司市集與攤車
  for (let i = 0; i < 9; i++) {
    const p = polar(c, 180 + (i - 4) * 9, 27 + (i % 2) * 5);
    t.tryPut(i % 3 ? 'nl_cheese' : 'cart', p[0], p[1], (i - 4) * 0.12, { onLane: true, y: TOP });
  }
  // 廣場外圈的樹列、長椅與路燈；港口側留空給船隻起卸
  for (let az = -108; az <= 108; az += 12) {
    const [x, z] = polar(c, az, 53);
    if (!spokes.some((k) => Math.abs(((k - az + 540) % 360) - 180) < 7)) t.trees.push({ x, z, y: TOP, ...elm() });
  }
  for (const az of [-120, -84, -54, -18, 18, 54, 84, 120]) t.tryPut('lamp', ...polar(c, az, 47), facing(0, 1), { onLane: true, y: TOP });
  for (const az of [-100, -64, -40, 40, 64, 100]) t.tryPut('bench', ...polar(c, az, 49.5), -az * DEG + Math.PI, { onLane: true, y: TOP });
  for (const az of [150, 165, 195, 210]) t.tryPut('bench', ...polar(c, az, 57), facing(0, 1), { onLane: true, y: TOP });
  yield;

  // 港口：開口兩岸的棧橋、倉庫與船
  const west = t.street([[104, 1712], [100, 1790], [112, 1880], [96, 1990]], 6);
  const east = t.street([[424, 1712], [428, 1790], [416, 1880], [432, 1990]], 6);
  for (const [l, side] of [[west, -1], [east, 1]] as Array<[Line, 1 | -1]>) {
    t.row(l, 6, { mix: { nl_spout: 1.2, nl_neck: 1, nl_step: 0.8 }, side, setback: 1.5, run: [2, 4], breakM: 9, tints: PAINT, floor: 0.7 });
    t.row(l, 6, { mix: { nl_spout: 1, nl_bell: 1 }, side: side === 1 ? -1 : 1, setback: 1.5, run: [2, 3], breakM: 12, yard: 12, fence: 'hedge', tints: PAINT });
    t.lamps(l, 6, 28);
    t.along(l, 'crates', 21, 6.2, { alternate: true, floor: 0.5 });
  }
  for (const z of [1745, 1800, 1858, 1925]) {
    t.deck([[150, z], [192, z]], 3.2, 1.3, { rail: 0 });
    t.deck([[376, z], [336, z]], 3.2, 1.3, { rail: 0 });
    for (const [x, s] of [[183, 1], [345, -1]]) for (const k of [-1, 1]) t.boat(k * s > 0 ? 'fishing' : 'sailboat', x, z + k * 4.4, (s * Math.PI) / 2, t.any(PAINT));
  }
  // 環狀水道與港池裡的船：沿岸停靠
  for (const [r, n] of [[69, 16], [137, 26], [213, 30], [225, 16]] as const) {
    for (let i = 0; i < n; i++) {
      const az = (i / n) * 360 + t.between(-4, 4);
      const [x, z] = polar(c, az, r + t.any([-3.2, 3.2]));
      t.boat(t.any(['rowboat', 'rowboat', 'fishing', 'sailboat']), x, z, (90 - az + 90) * DEG, t.any([0x35607c, 0x8c3a2c, 0xe6e0d2, 0x4c7a5a, 0xd0a040]));
    }
  }
  t.fleet(['sailboat', 'fishing'], [264, 1760], [70, 120], 7, () => t.between(-0.4, 0.4), PAINT);
  t.near('lighthouse', 72, 2060, 0.4, 40, { floor: 0.8 });
  yield;

  // 運河旁的風車與農莊
  const dyke = (pts: readonly P2[], off: number, side: 1 | -1) => {
    const line = new Line(new Line(pts).offset(off * side));
    return t.street(line.pts, 4, { kind: 'track' });
  };
  const nw = dyke(NL_TOWN.canal, 74, 1);
  const nwb = dyke(NL_TOWN.canal, 78, -1);
  const ne = dyke(NL_TOWN.canal2, 76, -1);
  const neb = dyke(NL_TOWN.canal2, 76, 1);
  const wind = facing(-0.8, 0.6);
  const mills = (l: Line, side: number, from: number, step: number, part: string) => {
    for (let s = from; s < l.len - 60; s += step) {
      const q = l.at(s);
      t.near(part, q.x - q.tz * side * 16, q.z + q.tx * side * 16, wind + t.between(-0.15, 0.15), 24, { floor: 0.9, bare: true });
    }
  };
  mills(nw, -1, 260, 190, 'nl_mill');
  mills(nwb, 1, 420, 230, 'nl_mill2');
  mills(ne, 1, 380, 260, 'nl_mill2');
  const farms = (l: Line, side: 1 | -1, from: number) => t.row(l, 4, { mix: { nl_farm: 1 }, side, from, setback: 9, gap: [70, 130], yard: 34, fence: 'hedge', tints: [0xffffff, 0xe4d8cb] });
  farms(nw, 1, 330);
  farms(nwb, -1, 300);
  farms(ne, -1, 260);
  farms(neb, 1, 320);
  for (const l of [nw, nwb, ne, neb]) t.avenue(l, 26, 4.4, () => ({ species: Species.Broadleaf, h: t.between(8, 12) }), { from: 180, side: l === nw || l === neb ? 1 : -1 });
  // 往機場的聯外道路
  t.street([polar(c, 360, 336), [262, 1000], [200, 700], [40, 380], [-20, 60], [-60, -180]], 7);
}
