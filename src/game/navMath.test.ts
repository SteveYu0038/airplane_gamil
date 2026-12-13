import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  bearingDeg,
  buildPois,
  cardinal8,
  distanceM,
  etaSeconds,
  formatBearing,
  formatDistance,
  formatDistanceShort,
  formatEta,
  nearestPoi,
  niceScaleBar,
  relativeBearingDeg,
  runwayDesignators,
  screenToWorld,
  TrackRecorder,
  worldToScreen,
  type MapView,
} from './navMath';
import type { WorldLayout } from '../sim/terrainData';

const layout = JSON.parse(
  readFileSync(new URL('../../public/world/world_layout_v02.json', import.meta.url), 'utf8'),
) as WorldLayout;

test('方位：+X 為東、−Z 為北，順時針計算', () => {
  assert.equal(bearingDeg(0, 0, 0, -100), 0);
  assert.equal(bearingDeg(0, 0, 100, 0), 90);
  assert.equal(bearingDeg(0, 0, 0, 100), 180);
  assert.equal(bearingDeg(0, 0, -100, 0), 270);
  assert.ok(Math.abs(bearingDeg(0, 0, 100, -100) - 45) < 1e-9);
  assert.equal(distanceM(0, 0, 3, 4), 5);
});

test('方位：主機場到松山機場約在東方、台北101 在東偏南', () => {
  const pois = buildPois(layout, layout.airports);
  const main = pois.find((p) => p.id === 'apt_main')!;
  const songshan = pois.find((p) => p.id === 'apt_songshan')!;
  const t101 = pois.find((p) => p.id === 'lm_taipei_101')!;
  const b1 = bearingDeg(main.x, main.z, songshan.x, songshan.z);
  assert.ok(b1 > 85 && b1 < 95, `主機場→松山 ${b1}`);
  assert.equal(cardinal8(b1), '東');
  const b2 = bearingDeg(songshan.x, songshan.z, t101.x, t101.z);
  assert.ok(b2 > 90 && b2 < 180, `松山→101 ${b2}`);
});

test('相對方位、八方位與格式', () => {
  assert.equal(relativeBearingDeg(10, 350), 20);
  assert.equal(relativeBearingDeg(350, 10), -20);
  assert.equal(relativeBearingDeg(190, 0), -170);
  assert.equal(cardinal8(0), '北');
  assert.equal(cardinal8(359), '北');
  assert.equal(cardinal8(44), '東北');
  assert.equal(cardinal8(225), '西南');
  assert.equal(formatBearing(7.4), '007°');
  assert.equal(formatBearing(0), '360°');
  assert.equal(formatBearing(-90), '270°');
  assert.equal(formatDistance(847), '850 m');
  assert.equal(formatDistance(18520), '18.5 km（10.0 NM）');
  assert.equal(formatDistanceShort(18520), '18.5 km');
  assert.equal(formatDistanceShort(120000), '120 km');
});

test('到達時間：地速過低不估算', () => {
  assert.equal(etaSeconds(10000, 10), null);
  const t = etaSeconds(1852 * 4, 240)!;
  assert.ok(Math.abs(t - 60) < 1e-6);
  assert.equal(formatEta(t), '01:00');
  assert.equal(formatEta(3725), '1:02:05');
  assert.equal(formatEta(null), '—');
});

test('跑道編號依航向計算', () => {
  assert.deepEqual(runwayDesignators(360), ['36', '18']);
  assert.deepEqual(runwayDesignators(96), ['10', '28']);
  assert.deepEqual(runwayDesignators(28), ['03', '21']);
});

test('興趣點：四座機場、地標與城市都有中文名稱', () => {
  const pois = buildPois(layout, layout.airports);
  const airports = pois.filter((p) => p.kind === 'airport');
  assert.deepEqual(airports.map((p) => p.name).sort(), ['主機場', '松山機場', '花蓮機場', '金門機場'].sort());
  assert.ok(pois.some((p) => p.kind === 'landmark' && p.name === '台北101'));
  assert.ok(pois.some((p) => p.kind === 'city' && p.name === '基隆'));
  assert.ok(pois.some((p) => p.kind === 'landmark' && p.name === '太武山'));
  assert.ok(pois.some((p) => p.kind === 'city' && p.name === '金城'));
  const yms = pois.find((p) => p.id === 'lm_yangmingshan')!;
  assert.equal(yms.shortName, '陽明山');
  // 未載入世界資料時仍有機場
  assert.equal(buildPois(null, layout.airports.slice(0, 1)).length, 1);
});

test('最近興趣點', () => {
  const pois = buildPois(layout, layout.airports);
  const n = nearestPoi(pois, 16000, 2000, 'airport')!;
  assert.equal(n.poi.id, 'apt_songshan');
  assert.equal(nearestPoi([], 0, 0), null);
});

test('航跡記錄：間距、上限抽稀與重置', () => {
  const t = new TrackRecorder(100, 50);
  assert.ok(t.push(0, 0));
  assert.ok(!t.push(50, 0), '未達最小間距不記錄');
  for (let i = 1; i <= 200; i++) t.push(i * 100, 0);
  assert.ok(t.length <= 50, `點數 ${t.length}`);
  const pts = t.points;
  assert.equal(pts[0], 0, '保留起點');
  assert.equal(pts[pts.length - 2], 20000, '保留最後一點');
  const v = t.version;
  t.push(20000, 9000); // 瞬間位移 > 5 km → 新航跡
  assert.equal(t.length, 1);
  assert.equal(t.version, v + 1);
  assert.ok(!t.push(NaN, 0));
});

test('地圖投影：航向朝上時，正前方在畫面正上方，且可逆', () => {
  const view: MapView = { centerX: 1000, centerZ: 2000, pxPerM: 0.01, upDeg: 90, originPx: 100, originPy: 100 };
  // 東方 1 km（= 正前方）→ 畫面正上方 10 px
  const [px, py] = worldToScreen(view, 2000, 2000);
  assert.ok(Math.abs(px - 100) < 1e-9 && Math.abs(py - 90) < 1e-9);
  // 北方 1 km（= 左方）→ 畫面左側
  const [qx, qy] = worldToScreen(view, 1000, 1000);
  assert.ok(Math.abs(qx - 90) < 1e-9 && Math.abs(qy - 100) < 1e-9);
  for (const up of [0, 37, 200]) {
    const v2 = { ...view, upDeg: up };
    const [sx, sy] = worldToScreen(v2, 1234, -567);
    const [wx, wz] = screenToWorld(v2, sx, sy);
    assert.ok(Math.abs(wx - 1234) < 1e-6 && Math.abs(wz + 567) < 1e-6);
  }
});

test('比例尺取 1／2／5 倍數', () => {
  const s = niceScaleBar(0.01, 120); // 最長 12 km
  assert.equal(s.meters, 10000);
  assert.equal(s.label, '10 km');
  assert.equal(niceScaleBar(1, 120).label, '100 m');
  assert.equal(niceScaleBar(0.01, 60).meters, 5000);
});
