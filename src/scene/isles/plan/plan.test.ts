import test from 'node:test';
import assert from 'node:assert/strict';
import type { IsleTheme } from '../../../sim/isles/sites';
import { getAirports, getIslands, isInAirportSite, setWorldDataForTesting, type WorldIsland } from '../../../sim/terrainData';
import { loadWorldFixture } from '../../../sim/worldFixture';
import { ALL_PARTS, ISLE_KITS } from '../kit';
import { Build } from '../kit/build';
import { drawWork, workCell } from '../works';
import { meshGround } from './ground';
import { planTown } from './index';
import { GROUND, type PlanItem, type TownPlan } from './town';

// 主題島聚落的配置規則（第七輪第六批）：完整度、屋型比例、不懸空、不壓路、不重疊

const fx = loadWorldFixture();
setWorldDataForTesting(fx);
const ground = meshGround();
const isles: { info: WorldIsland; theme: IsleTheme; plan: TownPlan }[] = getIslands().map((info) => ({ info, theme: info.theme as IsleTheme, plan: planTown(info.theme as IsleTheme, info.x, info.z) }));
const part = (i: PlanItem) => ALL_PARTS[i.part];
const houses = (p: TownPlan) => p.items.filter((i) => part(i).house);
const BOATS = /^(fishing|sailboat|rowboat|sp_canoe|sp_canoe_sail|sea_longtail|sea_market|no_boat)$/;
const each = (name: string, fn: (i: (typeof isles)[number]) => void) => {
  for (const i of isles) test(`${name}：${i.info.name}（${i.theme}）`, () => fn(i));
};

interface Box {
  x: number;
  z: number;
  ux: number;
  uz: number;
  hw: number;
  hd: number;
}
const boxOf = (i: PlanItem, shrink = 0.05): Box => ({ x: i.x, z: i.z, ux: Math.cos(i.yaw), uz: -Math.sin(i.yaw), hw: part(i).w / 2 - shrink, hd: part(i).d / 2 - shrink });
/** 分離軸：兩個有方向的矩形是否重疊 */
function hit(a: Box, b: Box): boolean {
  const axes = [[a.ux, a.uz], [-a.uz, a.ux], [b.ux, b.uz], [-b.uz, b.ux]];
  const r = (o: Box, x: number, z: number) => o.hw * Math.abs(o.ux * x + o.uz * z) + o.hd * Math.abs(-o.uz * x + o.ux * z);
  return axes.every(([x, z]) => Math.abs((b.x - a.x) * x + (b.z - a.z) * z) < r(a, x, z) + r(b, x, z));
}
const corners = (i: PlanItem): [number, number][] => {
  const b = boxOf(i);
  return [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]].map(([u, v]) => [b.x + b.ux * b.hw * u - b.uz * b.hd * v, b.z + b.uz * b.hw * u + b.ux * b.hd * v]);
};

each('棟數、屋型與單一屋型比例', ({ plan }) => {
  const h = houses(plan);
  const n = new Map<string, number>();
  for (const i of h) n.set(i.part, (n.get(i.part) ?? 0) + 1);
  assert.ok(h.length >= 40, `${h.length} 棟`);
  assert.ok(n.size >= 6, `${n.size} 種屋型`);
  const [top, k] = [...n].sort((a, b) => b[1] - a[1])[0];
  assert.ok(k / h.length <= 0.3, `${top} 占 ${((k / h.length) * 100).toFixed(1)}%`);
});

each('聚落完整度 12 項', ({ plan, theme, info }) => {
  const has = (re: RegExp, n: number) => plan.items.filter((i) => re.test(i.part)).length >= n;
  const zone = (k: number, n: number) => plan.zones.filter((z) => z.kind === k).length >= n;
  const lamps = plan.items.reduce((s, i) => s + (part(i).lamps?.length ?? 0), 0);
  // 聯外道路：街道延伸到離聚落中心 700 m 以外
  const c = houses(plan).reduce((s, i, _, l) => [s[0] + i.x / l.length, s[1] + i.z / l.length], [0, 0]);
  const reach = Math.max(...plan.lanes.map((l) => Math.hypot(l.ax - c[0], l.az - c[1])));
  const list: Record<string, boolean> = {
    街道: zone(GROUND.street, 30),
    廣場: zone(GROUND.plaza, 1) || plan.works.some((w) => w.kind === 'slab'),
    主建築: has(/^(nl_town|nl_hall|nl_weigh|gr_dome|eu_castle|jp_pagoda|no_church|no_hall|no_stave|sp_hall|sea_spires|me_hall)/, 1),
    水岸設施: plan.works.some((w) => w.kind === 'deck' || w.kind === 'slab'),
    棟數: houses(plan).length >= 40,
    屋型: new Set(houses(plan).map((i) => i.part)).size >= 6,
    圍牆或庭園: plan.works.some((w) => w.kind === 'wall' || w.kind === 'hedge' || w.kind === 'fence') || zone(GROUND.garden, 4),
    街道小件: plan.items.filter((i) => !part(i).house && !BOATS.test(i.part)).length >= 40,
    農園: zone(GROUND.garden, 4),
    路燈: lamps >= 25,
    船隻: plan.items.filter((i) => BOATS.test(i.part)).length >= 8,
    聯外道路: reach > 700,
  };
  const miss = Object.keys(list).filter((k) => !list[k]);
  assert.ok(miss.length <= 1, `${info.name} ${theme} 缺少：${miss.join('、')}`);
});

each('房屋彼此不重疊、不壓街道', ({ plan }) => {
  const h = houses(plan).filter((i) => i.part !== 'me_souk');
  const boxes = h.map((i) => boxOf(i));
  const bad: string[] = [];
  for (let i = 0; i < h.length; i++) {
    for (let j = i + 1; j < h.length; j++) {
      if (Math.abs(h[i].x - h[j].x) + Math.abs(h[i].z - h[j].z) < 140 && hit(boxes[i], boxes[j])) bad.push(`${h[i].part}×${h[j].part} @${h[i].x.toFixed(0)},${h[i].z.toFixed(0)}`);
    }
    for (const l of plan.lanes) {
      if (l.kind === 'open') continue;
      const len = Math.hypot(l.bx - l.ax, l.bz - l.az) || 1;
      const lane: Box = { x: (l.ax + l.bx) / 2, z: (l.az + l.bz) / 2, ux: (l.bx - l.ax) / len, uz: (l.bz - l.az) / len, hw: len / 2, hd: l.half - (l.kind === 'deck' ? 0.9 : 0.2) };
      if (Math.abs(h[i].x - lane.x) + Math.abs(h[i].z - lane.z) < 90 + len && hit(boxes[i], lane)) bad.push(`${h[i].part} 壓路 @${h[i].x.toFixed(0)},${h[i].z.toFixed(0)}`);
    }
  }
  assert.equal(bad.length, 0, `${bad.length} 處：${bad.slice(0, 5).join('；')}`);
});

each('建物不懸空、不沉入地面、不在機場範圍', ({ plan, info }) => {
  const foot = new Map<string, number>();
  const footOf = (k: string) => {
    let y = foot.get(k);
    if (y === undefined) {
      const b = new Build(2);
      ALL_PARTS[k].draw(b);
      y = Infinity;
      for (let i = 1; i < b.mesh.pos.length; i += 3) y = Math.min(y, b.mesh.pos[i]);
      foot.set(k, y);
    }
    return y;
  };
  const plinth = plan.works.filter((w) => w.kind === 'plinth');
  const slabs = plan.works.filter((w) => w.kind === 'slab');
  const bad: string[] = [];
  for (const i of plan.items) {
    if (BOATS.test(i.part)) continue;
    const at = `${i.part} @${i.x.toFixed(0)},${i.z.toFixed(0)}`;
    if (isInAirportSite(info.x + i.x, info.z + i.z, 10)) bad.push(`${at} 在機場範圍`);
    if (!part(i).house) continue;
    const g = corners(i).map(([x, z]) => ground(info.x + x, info.z + z));
    const lo = Math.min(...g);
    if (i.y - Math.max(...g) < -4) bad.push(`${at} 埋入 ${(Math.max(...g) - i.y).toFixed(1)} m`);
    if (lo >= i.y + footOf(i.part) - 0.05) continue;
    if (plinth.some((w) => Math.abs(w.x - i.x) + Math.abs(w.z - i.z) < 0.1 && w.bottom <= lo)) continue;
    // 站在平台上：平台頂面與房屋地面同高
    if (slabs.some((w) => Math.abs(w.top - i.y) < 0.3)) continue;
    // 水上屋的樁：水深超過樁長時樁腳在水面下看不見
    if (lo < 0 && i.y + footOf(i.part) < -1) continue;
    bad.push(`${at} 懸空 ${(i.y + footOf(i.part) - lo).toFixed(1)} m`);
  }
  assert.equal(bad.length, 0, `${bad.length} 處：${bad.slice(0, 6).join('；')}`);
});

test('跑道延長線兩側 200 m、3 km 內沒有聚落建物', () => {
  for (const { info, plan } of isles) {
    const apt = getAirports().find((a) => a.id === info.airport);
    if (!apt) continue;
    const h = (apt.heading_deg * Math.PI) / 180;
    for (const i of houses(plan)) {
      const [dx, dz] = [info.x + i.x - apt.x, info.z + i.z - apt.z];
      const [u, v] = [dx * Math.sin(h) - dz * Math.cos(h), dx * Math.cos(h) + dz * Math.sin(h)];
      assert.ok(Math.abs(v) > 200 || Math.abs(u) > apt.length_m / 2 + 3000, `${info.name} ${i.part} 在進場路徑 (${u.toFixed(0)}, ${v.toFixed(0)})`);
    }
  }
});

test('細節分級：整座聚落的第 1、2 級面數不超過第 0 級的 50%、15%', () => {
  const memo = new Map<string, number[]>();
  const tris = (k: string) => {
    let n = memo.get(k);
    if (!n) memo.set(k, (n = [0, 1, 2].map((lod) => {
      const b = new Build(lod as 0 | 1 | 2);
      ALL_PARTS[k].draw(b);
      return b.triangles;
    })));
    return n;
  };
  for (const { info, theme, plan } of isles) {
    const n = [0, 1, 2].map((lod) => {
      const b = new Build(lod as 0 | 1 | 2);
      for (const w of plan.works) drawWork(b, w, (x, z) => ground(info.x + x, info.z + z), theme);
      assert.ok(b.mesh.pos.every(Number.isFinite), `${info.name} 出現無效座標`);
      return b.triangles + plan.items.reduce((s, i) => s + tris(i.part)[lod], 0);
    });
    const text = `${info.name} ${n.join('/')}（${((n[1] / n[0]) * 100).toFixed(0)}%、${((n[2] / n[0]) * 100).toFixed(0)}%）`;
    if (process.env.SHOW) console.log(text);
    assert.ok(n[1] <= n[0] * 0.5 && n[2] <= n[0] * 0.15, text);
    assert.ok(new Set(plan.works.map(workCell)).size < 90, `${info.name} 分格過多`);
  }
});

test('房屋的塗裝色都有對應的塗裝面（tints 不會落空）', () => {
  const painted = (name: string) => {
    const b = new Build(0);
    ALL_PARTS[name].draw(b);
    return b.mesh.surf.some((v, i) => i % 4 === 3 && v > 127);
  };
  const used = new Map<string, Set<number>>();
  for (const { plan } of isles) for (const i of houses(plan)) if (i.tint !== undefined) used.set(i.part, (used.get(i.part) ?? new Set()).add(i.tint));
  assert.ok(used.size >= 15);
  const idle = [...used].filter(([k, v]) => v.size > 1 && !painted(k)).map(([k]) => k);
  assert.deepEqual(idle, []);
});

test('30 公尺內最近的四棟很少同型', () => {
  // 金塔島的水上屋與高腳屋各只有 3 種造型
  const limit: Partial<Record<IsleTheme, number>> = { GR: 0.09, JP: 0.09, ME: 0.09, EU: 0.12, NO: 0.12, SEA: 0.17 };
  for (const { theme, plan } of isles) {
    const max = limit[theme];
    if (max === undefined) continue;
    const h = houses(plan);
    let [same, all] = [0, 0];
    for (const a of h) {
      const near = h.map((b) => ({ b, d: Math.hypot(a.x - b.x, a.z - b.z) })).filter((q) => q.b !== a && q.d < 30).sort((p, q) => p.d - q.d).slice(0, 4);
      all += near.length;
      same += near.filter((q) => q.b.part === a.part).length;
    }
    assert.ok(same / all <= max, `${theme} ${((same / all) * 100).toFixed(1)}%`);
  }
});

test('零件：名稱都存在、旋轉件有對應零件', () => {
  for (const kit of Object.values(ISLE_KITS)) for (const p of Object.values(kit)) if (p.spin) assert.ok(kit[p.spin.part]);
  for (const { theme, plan } of isles) for (const i of plan.items) assert.ok(ISLE_KITS[theme][i.part], `${theme} ${i.part}`);
});
