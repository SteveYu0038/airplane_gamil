// 車站（第六輪補修二十六）：資料、停靠位置、避讓、月台與大廳的網格
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { RAIL_BED, isRailway, parseRoadTile, type RoadLine } from '../roads/roadTiles';
import { approachRows } from '../../sim/approachLights';
import { parseTrains, TRAIN_SPECS } from './trainSchedule';
import { LegPath, type RailPoint } from './trainPath';
import { RailObstacles } from './mastPlan';
import { STATION_FILE, StationSites, parseStations, stationFootprints, type Station } from './stationData';
import { CLEAR_M, EdgePath, PLATFORM_H, StationPart, buildStation, toGeometry, type StationMesh } from './stationMesh';
import { boxOf, nearestRail, tracksIn, type Track } from './stationSystem';

const list = parseStations(JSON.parse(readFileSync(`public/world/${STATION_FILE}`, 'utf8')));
const RAIL = 20;
const GROUND = 8;
const railOf = (st: Station): number => (st.elevated ? RAIL : GROUND + 0.6);
const meshOf = (st: Station): StationMesh => buildStation(st, { rail: () => ({ x: st.x + 1e5, y: railOf(st), z: st.z }), ground: () => GROUND })!;
const of = (type: Station['type'], elevated: boolean): Station => list.find((s) => s.type === type && s.elevated === elevated && (elevated || type !== 's' || !!s.bridge))!;
const cases = [of('h', true), of('s', false), of('s', true), of('d', false), of('m', true), of('l', true), of('t', false)];

test('車站資料：數量、月台寬度與長度合理', () => {
  assert.ok(list.length > 400);
  assert.ok(list.filter((s) => s.type === 'h').length >= 9);
  for (const st of list) {
    assert.ok(st.platforms.length >= 1);
    assert.ok(st.radius < 420, `${st.id} 半徑 ${st.radius}`);
    if (st.hall) assert.equal(st.bays.length, st.hall.length / 4);
    for (const { pts } of st.platforms) {
      const path = new EdgePath(pts, new Float32Array(pts.length / 4));
      assert.ok(path.length > 14 && path.length < 260, `車站 ${st.id} 月台長 ${path.length}`);
      for (const s of path.stations) assert.ok(path.at(s).w > 1.2 && path.at(s).w < 16, `車站 ${st.id} 月台寬 ${path.at(s).w}`);
    }
  }
});

const DIR = 'public/world/roads/v07';
const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8')) as { origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
const cache = new Map<string, readonly RoadLine[]>();
const linesOf = (key: string): readonly RoadLine[] => {
  let v = cache.get(key);
  if (!v) {
    const [ix, iz] = key.split('_').map(Number);
    const m = manifest;
    const file = `${DIR}/r_${key}.bin`;
    v = existsSync(file) ? parseRoadTile(new Uint8Array(readFileSync(file)).buffer, m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m, m.unit_m).lines : [];
    cache.set(key, v);
  }
  return v;
};
const tileAt = (x: number, z: number): [number, number] => [Math.floor((x - manifest.origin_x) / manifest.tile_size_m), Math.floor((z - manifest.origin_z) / manifest.tile_size_m)];
/** 以實際的軌道資料建立車站 */
const onTracks = (st: Station): StationMesh | null => {
  const box = boxOf(st, 9);
  const [[x0, z0], [x1, z1]] = [tileAt(box.minX, box.minZ), tileAt(box.maxX, box.maxZ)];
  const tracks: Track[] = [];
  for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) tracks.push(...tracksIn(linesOf(`${ix}_${iz}`), box, st.elevated, () => () => railOf(st)));
  return buildStation(st, { rail: nearestRail(tracks), ground: () => GROUND });
};

test('每座車站都找得到軌道，月台邊緣貼齊畫面上的軌道', () => {
  let [edges, off] = [0, 0];
  for (const st of list) {
    const m = onTracks(st);
    assert.ok(m, `車站 ${st.id} 找不到軌道`);
    const box = boxOf(st, 9);
    const [[x0, z0], [x1, z1]] = [tileAt(box.minX, box.minZ), tileAt(box.maxX, box.maxZ)];
    const tracks: Track[] = [];
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) tracks.push(...tracksIn(linesOf(`${ix}_${iz}`), box, st.elevated, () => () => 0));
    const rail = nearestRail(tracks);
    const { position: p, aux } = m.base;
    for (let k = 0; k < p.length; k += 9) {
      if (aux[(k / 3) * 4 + 3] !== StationPart.paving) continue;
      for (const i of [k, k + 3, k + 6]) {
        // 只檢查軌道側的頂點（離邊 0 m）
        if (aux[(i / 3) * 4] !== 0) continue;
        const j = [k, k + 3, k + 6].find((q) => q !== i && aux[(q / 3) * 4] === 0);
        if (j === undefined) continue;
        const l = Math.hypot(p[j] - p[i], p[j + 2] - p[i + 2]) || 1;
        const r = rail(st.x + p[i], st.z + p[i + 2], (p[j] - p[i]) / l, (p[j + 2] - p[i + 2]) / l);
        edges++;
        if (!r || Math.hypot(r.x - st.x - p[i], r.z - st.z - p[i + 2]) < CLEAR_M[st.type] - 0.15) off++;
      }
    }
  }
  assert.ok(edges > 5000);
  assert.ok(off / edges < 0.02, `過近或找不到軌道 ${off}／${edges}`);
});

test('進場燈：圍界外的燈排不落在軌道上', () => {
  const layout = JSON.parse(readFileSync('public/world/world_layout_v18.json', 'utf8')) as { airports: Array<{ id: string; x: number; z: number; heading_deg: number; length_m: number }> };
  for (const a of layout.airports) {
    const t = (a.heading_deg * Math.PI) / 180;
    for (const end of [-1, 1]) {
      // 圍界內（跑道頭外約 390 m）的軌道不畫出來
      for (let k = 7; k <= approachRows(a.id, end); k++) {
        const along = end * (a.length_m / 2 + k * 60);
        const [x, z] = [a.x + Math.sin(t) * along, a.z - Math.cos(t) * along];
        for (const l of linesOf(tileAt(x, z).join('_'))) {
          if (!isRailway(l.kind) || l.bridge) continue;
          for (let i = 2; i < l.pts.length; i += 2) {
            const [ax, az, dx, dz] = [l.pts[i - 2], l.pts[i - 1], l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]];
            const f = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
            assert.ok(Math.hypot(x - ax - dx * f, z - az - dz * f) > 8, `${a.id} 第 ${k} 排`);
          }
        }
      }
    }
  }
});

test('列車停靠位置：旁邊有月台', () => {
  const edges: number[] = [];
  for (const st of list) for (const p of st.platforms) {
    const path = new EdgePath(p.pts, new Float32Array(p.pts.length / 4));
    for (let s = 0; s <= path.length; s += 2) {
      const f = path.at(s);
      edges.push(st.x + f.a[0], st.z + f.a[1]);
      if (p.island) edges.push(st.x + f.b[0], st.z + f.b[1]);
    }
  }
  const flat = { height: () => 0, width: () => 5, hidden: () => false };
  let [near, beside, total] = [0, 0, 0];
  for (const r of parseTrains(JSON.parse(readFileSync(`${DIR}/trains.json`, 'utf8')))) {
    for (const stop of r.stops) {
      const leg = r.legs.find((l) => stop >= l.from && stop <= l.from + l.length);
      if (!leg) continue;
      const p: RailPoint = { x: 0, y: 0, z: 0 };
      new LegPath(linesOf(leg.tile)[leg.line], leg, flat).read(leg.skip + stop - leg.from, p);
      let d = Infinity;
      for (let i = 0; i < edges.length; i += 2) d = Math.min(d, Math.hypot(edges[i] - p.x, edges[i + 1] - p.z));
      total++;
      if (d < 3.2) near++;
      if (d < 12) beside++;
    }
  }
  assert.ok(total > 500);
  // 其餘停在正線，與月台隔一股道（列車路線目前不走站內側線）
  assert.ok(near / total > 0.8, `緊鄰月台 ${near}／${total}`);
  assert.ok(beside / total > 0.98, `月台在旁 ${beside}／${total}`);
});

test('月台與軌道的間隙大於各車種車身的一半', () => {
  const wide = { h: 'highSpeed', s: 'express', d: 'diesel', m: 'metro', l: 'medium', t: 'tram' } as const;
  for (const [type, train] of Object.entries(wide)) assert.ok(CLEAR_M[type as Station['type']] > TRAIN_SPECS[train].width / 2 + 0.1);
});

test('車站網格：各車種都能建立，數值有限，月台面在軌面以上固定高度', () => {
  for (const st of cases) {
    const m = meshOf(st);
    for (const part of [m.base, m.detail]) {
      assert.equal(part.position.length % 9, 0);
      assert.equal(part.aux.length / 4, part.position.length / 3);
      assert.ok(part.position.every(Number.isFinite) && part.normal.every(Number.isFinite) && part.aux.every(Number.isFinite));
      for (let i = 0; i < part.normal.length; i += 3) assert.ok(Math.abs(Math.hypot(part.normal[i], part.normal[i + 1], part.normal[i + 2]) - 1) < 1e-3);
    }
    assert.ok(m.base.position.length / 9 < 4000, `${st.type} 三角面 ${m.base.position.length / 9}`);
    assert.ok(m.detail.position.length / 9 < 9000);
    let paving = 0;
    for (let i = 0; i < m.base.aux.length / 4; i++) {
      if (m.base.aux[i * 4 + 3] !== StationPart.paving) continue;
      paving++;
      assert.ok(Math.abs(m.base.position[i * 3 + 1] + m.y - railOf(st) - PLATFORM_H[st.type]) < 1e-3);
      assert.equal(m.base.normal[i * 3 + 1], 1);
    }
    assert.ok(paving > 0);
    const g = toGeometry(m.base);
    assert.ok(g.boundingSphere && Number.isFinite(g.boundingSphere.radius));
  }
});

test('車站網格：正面的繞行方向與法線一致（拱形屋頂的內插法線也在同一側）', () => {
  for (const st of cases) {
    const { position: p, normal: n } = meshOf(st).base;
    for (let i = 0; i < p.length; i += 9) {
      const [a, b] = [[p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]], [p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]]];
      const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const l = Math.hypot(c[0], c[1], c[2]);
      if (l < 1e-3) continue;
      assert.ok((c[0] * n[i] + c[1] * n[i + 1] + c[2] * n[i + 2]) / l > 0.7, `${st.type} 第 ${i / 9} 個三角形`);
    }
  }
});

test('高架車站：下方有道路的跨度不立柱、也不落地', () => {
  let roads = 0;
  for (const st of list.filter((s) => s.elevated && s.hall && s.platforms.length < 3)) {
    const hall = new EdgePath(st.hall!, new Float32Array(st.hall!.length / 4));
    const { base, y } = meshOf(st);
    const at = hall.stations;
    for (let i = 0; i + 1 < at.length; i++) {
      if (!(st.bays[i] & 4)) continue;
      // 兩端斷面不平行（來源的大廳邊線歪斜）時，沿線距離不準，不檢查
      const [p, q] = [hall.at(at[i]), hall.at(at[i + 1])];
      if (p.n[0] * q.n[0] + p.n[1] * q.n[1] < 0.998) continue;
      roads++;
      // 兩端的立柱以外（柱寬 1.5 m）
      for (let s = at[i] + 1.8; s < at[i + 1] - 1.8; s += 0.8) {
        const f = hall.at(s);
        for (let k = 0; k < base.position.length; k += 3) {
          const [dx, dz] = [base.position[k] - f.a[0], base.position[k + 2] - f.a[1]];
          const u = dx * f.n[0] + dz * f.n[1];
          const inside = Math.abs(dx * f.t[0] + dz * f.t[1]) < 0.4 && u > 0 && u < f.w;
          assert.ok(!inside || base.position[k + 1] + y > GROUND + 4.5, `車站 ${st.id} 第 ${i} 跨`);
        }
      }
    }
  }
  assert.ok(roads > 10);
});

test('避讓：房屋、樹木與電車線桿不進月台，月台外不受影響', () => {
  const st = of('s', false);
  const sites = new StationSites();
  assert.equal(sites.waiting, true);
  sites.setStations([st]);
  const { pts } = st.platforms[0];
  const f = new EdgePath(pts, new Float32Array(pts.length / 4)).at(60);
  const [x, z] = [st.x + (f.a[0] + f.b[0]) / 2, st.z + (f.a[1] + f.b[1]) / 2];
  assert.ok(sites.covers(x, z) && sites.onPlatform(x, z));
  assert.ok(sites.occupancy(x - 5, z - 5, x + 5, z + 5)!.length > 0);
  assert.equal(sites.covers(x + 900, z + 900), false);
  assert.equal(new RailObstacles([], (a, b) => sites.onPlatform(a, b)).blocked(x, z, 0, false), true);
  assert.equal(new RailObstacles([], (a, b) => sites.onPlatform(a, b)).blocked(x + 900, z + 900, 0, false), false);
  // 站房可以擋住樹木，但不算月台
  const house = stationFootprints(st).find((i) => i.ring);
  if (house) assert.ok(sites.covers(house.x, house.z));
});

test('軌面高度：取最近的平行軌道，交會的路線不算', () => {
  const kind = Number(Object.keys(RAIL_BED).find((k) => !RAIL_BED[Number(k)].offset));
  assert.ok(isRailway(kind));
  const track = (pts: number[], y: number): Track => {
    const [xs, zs] = [pts.filter((_, i) => i % 2 === 0), pts.filter((_, i) => i % 2)];
    return { ln: { kind, bridge: false, pts: Float32Array.from(pts) }, box: { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }, height: () => y };
  };
  const rail = nearestRail([track([0, 0, 100, 0], 5), track([0, 8, 100, 8], 6), track([50, -50, 50, 50], 30)]);
  assert.deepEqual(rail(50, 1.8, 1, 0), { x: 50, y: 5, z: 0 });
  assert.equal(rail(50, 6.4, -1, 0)?.y, 6);
  assert.equal(rail(50, 40, 1, 0), null);
});

test('雙線：取靠近的那一條軌道的中心', () => {
  const kind = Number(Object.keys(RAIL_BED).find((k) => RAIL_BED[Number(k)].offset > 0));
  const { offset } = RAIL_BED[kind];
  const pts = Float32Array.from([0, 0, 100, 0]);
  const rail = nearestRail([{ ln: { kind, bridge: false, pts }, box: { minX: 0, maxX: 100, minZ: 0, maxZ: 0 }, height: () => 5 }]);
  assert.ok(Math.abs(rail(30, offset + 1.6, 1, 0)!.z - offset) < 1e-6);
  assert.ok(Math.abs(rail(30, -offset - 1.6, 1, 0)!.z + offset) < 1e-6);
});
