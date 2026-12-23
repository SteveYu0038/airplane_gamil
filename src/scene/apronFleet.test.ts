import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readGlbPoints } from './glbTestPoints';
import { AIRPORT_SITES } from '../sim/terrainData';
import { aircraftLevel, FLEET_LOD, FLEET_URLS, gseLevel } from './apronFleet';
import { GSE_KINDS, GSE_SMALL, planTurnaround, standPhase, type GseItem, type StandService } from './apronLayout';
import { FLEET_ATLAS, PARKED_LIVERIES } from './apronLivery';
import { planParkedAircraft, REGIONAL_AIRPORTS, type ParkedStand } from './airportSite';

// 停放客機與地勤設備（第五輪第二批）：GLB 節點、圖集版面、塗裝、機位作業配置
interface Gltf {
  nodes: Array<{ name?: string; mesh?: number; extras?: Record<string, unknown> }>;
  meshes: Array<{ primitives: Array<{ indices: number }> }>;
  accessors: Array<{ count: number; min?: number[]; max?: number[] }>;
}
function glb(url: string): Gltf {
  const buf = readFileSync(new URL(`../../public${url}`, import.meta.url));
  return JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
}
const faces = (g: Gltf, name: string) => {
  const n = g.nodes.find((x) => x.name === name);
  assert.ok(n?.mesh !== undefined, `缺少節點 ${name}`);
  return g.meshes[n.mesh].primitives.reduce((a, p) => a + g.accessors[p.indices].count / 3, 0);
};
const siteExtras = (id: string) => glb(id === 'main' ? '/models/airport_kit.glb' : `/models/airport_${id}.glb`).nodes.find((n) => n.name === `APT_Site_${id}`)!.extras!;
const airports = ['main', ...Object.keys(REGIONAL_AIRPORTS)];

test('停放客機 GLB：兩型各有近景與中景，中景不超過近景的四分之一，附塗裝所需尺寸', () => {
  const g = glb(FLEET_URLS[0]);
  for (const k of ['N', 'W']) {
    const near = faces(g, `ACFT_${k}_LOD0`);
    const mid = faces(g, `ACFT_${k}_LOD1`);
    assert.ok(near > 20000 && near < 45000, `${k} 近景 ${near}`);
    assert.ok(mid < near / 4, `${k} 中景 ${mid}`);
    const d = JSON.parse(String(g.nodes.find((n) => n.name === `ACFT_${k}_LOD0`)!.extras!.dims));
    assert.ok(d.length > 30 && d.radius > 1.5 && d.fin.length === 4 && d.fin[0] < d.fin[1] && d.fin[2] < d.fin[3]);
  }
});

test('停放廣體客機：機鼻與可駕駛的 A350 一樣圓鈍，機尾有排氣口', async () => {
  const read = await readGlbPoints(`public${FLEET_URLS[0]}`);
  const p = read('ACFT_W_LOD0');
  const half = Math.max(...p.filter((v) => v[2] < 0.3).map((v) => Math.abs(v[0])));
  assert.ok(half > 0.95, `距機鼻 0.3 m 處半寬 ${half.toFixed(2)} m（v01 為 0.82 m）`);
  // 管口環：機尾最後 5 cm、靠近中線的頂點應排成半徑約 0.17 m 的圓，而不是簡化後的碎片
  const cone = p.filter((v) => Math.abs(v[0]) < 0.3 && v[1] > 4 && v[1] < 8 && v[2] > 60);
  const end = Math.max(...cone.map((v) => v[2]));
  const lip = cone.filter((v) => v[2] > end - 0.05);
  const cy = (Math.min(...lip.map((v) => v[1])) + Math.max(...lip.map((v) => v[1]))) / 2;
  const angles = new Set(lip.filter((v) => Math.hypot(v[0], v[1] - cy) > 0.13).map((v) => Math.round((Math.atan2(v[1] - cy, v[0]) * 12) / Math.PI)));
  assert.ok(angles.size >= 24, `管口分段 ${angles.size}`);
});

test('地勤設備 GLB：程式用到的種類都有兩層', () => {
  const g = glb(FLEET_URLS[1]);
  for (const k of GSE_KINDS) assert.ok(faces(g, `GSE_${k}_LOD1`) < faces(g, `GSE_${k}_LOD0`), k);
});

test('圖集版面：著色器與 Blender 腳本的 RECT 相同', () => {
  const py = readFileSync(new URL('../../tools/blender/apron_fleet_atlas.py', import.meta.url), 'utf8');
  for (const key of ['fus', 'fin', 'nac', 'wl'] as const) {
    const m = py.match(new RegExp(`'${key}': \\((\\d+), (\\d+), (\\d+), (\\d+)\\)`));
    assert.deepEqual(m?.slice(1).map(Number), [...FLEET_ATLAS[key]], key);
  }
});

test('塗裝：八種各不相同，每種都會用到，相鄰機位不會整排同一家', () => {
  assert.equal(PARKED_LIVERIES.length, 8);
  assert.equal(new Set(PARKED_LIVERIES.map((l) => l.primary)).size, 8);
  const used = planParkedAircraft(JSON.parse(String(siteExtras('main').stands))).map((p) => p.livery);
  assert.equal(new Set(used).size, 8);
  let run = 1;
  let longest = 1;
  used.forEach((l, i) => (longest = Math.max(longest, (run = i && used[i - 1] === l ? run + 1 : 1))));
  assert.ok(longest <= 3, `連續 ${longest} 架同塗裝`);
});

test('分層距離：依畫質縮放，由近到遠單調', () => {
  assert.equal(aircraftLevel(100, 6500), 0);
  assert.equal(aircraftLevel(1000, 6500), 1);
  assert.equal(aircraftLevel(3000, 6500), 2);
  assert.equal(aircraftLevel(200, 2500), 1);
  assert.equal(gseLevel(100, 6500, false), 0);
  assert.equal(gseLevel(1000, 6500, false), 1);
  assert.equal(gseLevel(1000, 6500, true), -1);
  assert.ok(FLEET_LOD.gse[1] < FLEET_LOD.aircraft[1]);
});

/** 把設備位置換回機位座標：s＝距機鼻往後、t＝往右舷為正 */
function local([x, y, bearing]: ParkedStand, it: GseItem): { s: number; t: number; turn: number } {
  const b = (bearing * Math.PI) / 180;
  const dx = it.cross - x;
  const dy = it.along - y;
  return { s: -(dx * Math.sin(b) + dy * Math.cos(b)), t: dx * Math.cos(b) - dy * Math.sin(b), turn: (((it.bearing - bearing) % 360) + 540) % 360 - 180 };
}
/** 各設備的平面範圍（半寬、半長；公尺），略小於實際外形 */
const HALF: Partial<Record<GseItem['kind'], [number, number]>> = {
  tug: [1.3, 3.1], belt: [0.9, 3.9], tractor: [0.6, 1.4], cart: [0.75, 1.6], dolly: [0.8, 1.7], loader: [1.4, 4.2], catering: [1.2, 4.0], cateringW: [1.2, 4.0],
  fuel: [1.2, 5.1], hydrant: [1.1, 3.2], gpu: [0.8, 1.5], stairs: [1.0, 4.0], stairsW: [1.0, 4.0], bus: [1.45, 6.5], van: [0.9, 2.2],
};

test('機位作業配置：結果固定；設備不重疊、不壓到機身與發動機，餐勤與貨運在右舷、登機梯在左舷', () => {
  const seen = new Set<string>();
  for (const type of ['N', 'W'] as const)
    for (const service of ['b', 's', 'r', 'n'] as StandService[])
      for (let seed = 0; seed < 120; seed++) {
        const stand: ParkedStand = [500, -200, seed * 37, type];
        const items = planTurnaround(stand, service, seed);
        assert.deepEqual(items, planTurnaround(stand, service, seed));
        const tag = `${type}${service}${seed}(${standPhase(seed)})`;
        const half = type === 'W' ? 34.5 : 20;
        const boxes = items.flatMap((it) => {
          seen.add(it.kind);
          const { s, t, turn } = local(stand, it);
          assert.ok(Math.abs(t) <= half, `${tag} ${it.kind} 超出機位 t=${t.toFixed(1)}`);
          if (service === 'n') assert.ok(it.kind === 'cone' || it.kind === 'chock', `${tag} 只停放的機位不應有 ${it.kind}`);
          if (/^(belt|loader|catering|cateringW|fuel|hydrant|dolly|cart)$/.test(it.kind)) assert.ok(t > 0, `${tag} ${it.kind} 應在右舷`);
          if (/^(stairs|stairsW|bus)$/.test(it.kind)) assert.ok(t < 0 && service !== 'b', `${tag} ${it.kind} 應在左舷且非空橋機位`);
          const h = HALF[it.kind];
          if (!h) return [];
          const side = Math.abs(Math.abs(turn) - 90) < 20;
          return [{ kind: it.kind, s, t, hs: side ? h[0] : h[1], ht: side ? h[1] : h[0] }];
        });
        const engine = type === 'W' ? [24.9, 31, 8.9, 12.4] : [14.9, 18, 4.7, 7.3];
        boxes.forEach((a, i) => {
          for (const b of boxes.slice(i + 1)) assert.ok(Math.abs(a.s - b.s) >= a.hs + b.hs || Math.abs(a.t - b.t) >= a.ht + b.ht, `${tag} ${a.kind} 與 ${b.kind} 重疊`);
          const m = Math.abs(a.t);
          assert.ok(a.s + a.hs < engine[0] || a.s - a.hs > engine[1] || m + a.ht < engine[2] || m - a.ht > engine[3], `${tag} ${a.kind} 壓到發動機`);
        });
      }
  assert.equal(seen.size, GSE_KINDS.length, `未用到：${GSE_KINDS.filter((k) => !seen.has(k))}`);
});

test('各機場：每個機位都有作業方式，設備都在場站矩形內，數量在合理範圍', () => {
  for (const id of airports) {
    const x = siteExtras(id);
    const stands = JSON.parse(String(x.stands)) as ParkedStand[];
    const service = String(x.service);
    assert.equal(service.length, stands.length, id);
    assert.match(service, /^[bsrn]+$/);
    const site = AIRPORT_SITES.find((s) => s.airport === id);
    const rect = x.rect ? (JSON.parse(String(x.rect)) as number[]) : [site!.cross[0], site!.along[0], site!.cross[1], site!.along[1]];
    const items = planParkedAircraft(stands).flatMap((p) => planTurnaround(p.stand, service[p.index] as StandService, p.index));
    assert.ok(items.length > 20 && items.length < 1000, `${id} ${items.length}`);
    for (const it of items) if (!GSE_SMALL.has(it.kind)) assert.ok(it.cross > rect[0] && it.cross < rect[2] && it.along > rect[1] && it.along < rect[3], `${id} ${it.kind} (${it.cross.toFixed(0)}, ${it.along.toFixed(0)})`);
  }
});
