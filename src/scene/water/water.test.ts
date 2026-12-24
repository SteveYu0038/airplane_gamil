import test from 'node:test';
import assert from 'node:assert/strict';
import { CoastField, HEIGHT_MIN, HEIGHT_RANGE, SHORE_RANGE, encodeTexel, shoreDistance } from './coastField';
import { SWELL_FLOOR, WHITECAP_START_KT, coastTurbidity, estuaryTint, seaLookFromWind } from './seaState';

test('海況：無風時保留湧浪、沒有白浪；風越大海況與白浪越多', () => {
  const calm = seaLookFromWind(0, 0);
  assert.equal(calm.seaState, SWELL_FLOOR);
  assert.equal(calm.whitecap, 0);
  assert.equal(seaLookFromWind(WHITECAP_START_KT - 0.5, 0).whitecap, 0, '蒲福 2 級以下無白浪');
  let prev = seaLookFromWind(0, 0);
  for (let kt = 2; kt <= 40; kt += 2) {
    const cur = seaLookFromWind(kt, 0);
    assert.ok(cur.seaState >= prev.seaState && cur.whitecap >= prev.whitecap, `${kt} kt 應單調增加`);
    assert.ok(cur.seaState <= 1 && cur.whitecap <= 1);
    prev = cur;
  }
  assert.ok(seaLookFromWind(15, 0).whitecap > 0.2, '蒲福 4 級白浪頗多');
  assert.equal(seaLookFromWind(Number.NaN, Number.NaN).seaState, SWELL_FLOOR);
});

test('海況：浪往下風處前進（北風 → 往南 +Z、西風 → 往東 +X）', () => {
  const north = seaLookFromWind(10, 0);
  assert.ok(Math.abs(north.dirX) < 1e-9 && Math.abs(north.dirZ - 1) < 1e-9);
  const west = seaLookFromWind(10, 270);
  assert.ok(Math.abs(west.dirX - 1) < 1e-9 && Math.abs(west.dirZ) < 1e-9);
});

test('海岸場編碼：海平面 R = 0.75、水深與離岸距離各自夾在範圍內', () => {
  const [r0] = encodeTexel(0, 0);
  assert.equal(r0, Math.round(((0 - HEIGHT_MIN) / HEIGHT_RANGE) * 255));
  assert.deepEqual(encodeTexel(-100, 5000), [0, 255, 255, 255]);
  assert.deepEqual(encodeTexel(50, 0).slice(0, 3), [255, 0, 0]);
  assert.equal(encodeTexel(-24, SHORE_RANGE / 2)[1], 128);
});

test('離岸距離：直線海岸外的距離約等於格數 × 格寬（減半格）', () => {
  const n = 32;
  const cell = 10;
  const h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = x < 8 ? 5 : -10;
  const d = shoreDistance(h, n, cell);
  assert.equal(d[16 * n + 4], 0, '陸地為 0');
  assert.equal(d[16 * n + 8], 5, '岸邊第一格約半格');
  assert.equal(d[16 * n + 20], 125);
  const allSea = shoreDistance(new Float32Array(16).fill(-5), 4, cell);
  assert.ok(allSea.every((v) => v === Infinity));
});

test('海岸場：分幀建置完成才交換貼圖，相機移動超過門檻才重建', () => {
  const field = new CoastField({ size: 16, cellM: 10, recenterM: 50, sample: (x) => (x < 0 ? 3 : -8) });
  assert.equal(field.ready, false);
  field.update(0, 0, 0.016, 0);
  assert.equal(field.ready, false, '0 ms 預算時每幀只建一列');
  for (let i = 0; i < 20; i++) field.update(0, 0, 0.016, 0);
  assert.equal(field.ready, true);
  assert.equal(field.buildCount, 1);
  const tex = field.uniform.value;
  const data = tex.image.data as Uint8Array;
  // 左半為陸地（R 高、B = 0），右半為海（B > 0）
  assert.ok(data[(8 * 16 + 2) * 4] > 200 && data[(8 * 16 + 2) * 4 + 2] === 0);
  assert.ok(data[(8 * 16 + 14) * 4 + 2] > 0);
  field.update(30, 0, 0.016, Infinity);
  assert.equal(field.buildCount, 1, '移動 30 m 不重建');
  field.update(200, 0, 0.016, Infinity);
  assert.equal(field.buildCount, 2);
  assert.notEqual(field.uniform.value, tex, '雙緩衝交換');
  // 範圍外的地形變動不觸發重建
  field.markDirty({ minX: 5000, maxX: 6000, minZ: 0, maxZ: 10 });
  field.update(200, 0, 10, Infinity);
  assert.equal(field.buildCount, 2);
  field.markDirty({ minX: 150, maxX: 250, minZ: -10, maxZ: 10 });
  field.update(200, 0, 10, Infinity);
  assert.equal(field.buildCount, 3);
  field.dispose();
});

test('近岸混濁度：西部沿岸與淡水河口混濁，東岸、恆春與澎湖清澈', () => {
  const west = coastTurbidity(-54000, 115700); // 安平
  assert.ok(west > 0.7 && west <= 1, `安平 ${west}`);
  assert.ok(coastTurbidity(9700, -4600) > 0.7, '淡水河口');
  assert.ok(coastTurbidity(23500, 62500) < 0.25, '花蓮');
  assert.ok(coastTurbidity(-20000, 176000) < 0.25, '恆春');
  assert.equal(coastTurbidity(-81000, 87600), 0, '澎湖');
});

test('河口水色：本島河口與港灣偏河水色，離島、主題島與恆春維持海水色', () => {
  for (const [name, x, z] of [
    ['淡水河口', 9500, -4000],
    ['蘭陽溪口', 30000, 21300],
    ['高屏溪口', -41500, 145000],
    ['高雄港', -48500, 137500],
    ['基隆港', 25900, -2900],
    ['花蓮港', 20500, 62500],
  ] as const)
    assert.ok(estuaryTint(x, z) > 0.9, `${name} ${estuaryTint(x, z)}`);
  for (const [name, x, z] of [
    ['風車島', -62000, 30000],
    ['城堡島', -42000, 18000],
    ['櫻花島', -48000, 47000],
    ['峽灣島', 40000, -12000],
    ['尖塔島', -72000, 108000],
    ['沙丘島', -45000, 165000],
    ['澎湖', -81000, 87600],
    ['後壁湖', -24500, 172500],
  ] as const)
    assert.ok(estuaryTint(x, z) < 0.05, `${name} ${estuaryTint(x, z)}`);
});
