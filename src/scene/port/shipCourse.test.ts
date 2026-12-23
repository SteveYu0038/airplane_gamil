import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { HARBOR_FILE, isNearHarborWork, parseHarbors, setHarborData } from '../harbor/harborData';
import { SHIP_HANDLING, SHIP_SPEC } from '../seaScenery';
import { advanceShip, isCourseClear, isOpenWater, isRouteClear, isShipWater, type ShipMotion } from './shipCourse';

const raw = readFileSync(`public/world/${HARBOR_FILE}`);
const harbors = parseHarbors(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);

const withWorld = (fn: () => void) => {
  setWorldDataForTesting(loadWorldFixture());
  setHarborData(harbors);
  try {
    fn();
  } finally {
    setHarborData(null);
    setWorldDataForTesting(null);
  }
};

/** 可重現的亂數 */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('航線檢查不會越過十餘公尺寬的防波堤', () =>
  withWorld(() => {
    const h = SHIP_HANDLING.fishing;
    let crossed = 0;
    for (const s of harbors.solids) {
      const x = (s.minX + s.maxX) / 2;
      const z = (s.minZ + s.maxZ) / 2;
      if (!isNearHarborWork(x, z, 0)) continue;
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        // 由結構外 100 m 朝結構中心航行，一定要判定受阻
        if (isCourseClear(x - Math.sin(a) * 100, z + Math.cos(a) * 100, a, h.lookM, h)) crossed++;
      }
    }
    assert.equal(crossed, 0);
  }));

test('船隻在港口外航行 1 小時，船身不碰到人工岸線也不擱淺', () =>
  withWorld(() => {
    const rand = rng(7);
    const big = harbors.solids.filter((s) => s.big);
    const report: string[] = [];
    let sailed = 0;
    for (const kind of ['container', 'ferry', 'fishing'] as const) {
      const h = SHIP_HANDLING[kind];
      const speed = { container: 10, ferry: 11, fishing: 0.6 }[kind];
      for (let n = 0, tries = 0; n < 24 && tries < 4000; tries++) {
        const near = big[Math.floor(rand() * big.length)];
        const r = kind === 'fishing' ? 600 : 5000;
        const s: ShipMotion = { x: near.minX + (rand() - 0.5) * 2 * r, z: near.minZ + (rand() - 0.5) * 2 * r, heading: rand() * Math.PI * 2, course: 0, speed, hold: false, probeT: 0 };
        s.course = s.heading;
        if (!isShipWater(s.x, s.z, { depth: h.berthDepth, clearM: h.clearM })) continue;
        n++;
        let hit = '';
        const [x0, z0] = [s.x, s.z];
        for (let t = 0; t < 3600 && !hit; t += 0.5) {
          advanceShip(s, h, 0.5);
          if (t % 5 !== 0) continue;
          // 以船身半長檢查：不論船艏朝哪個方向都碰不到
          if (isNearHarborWork(s.x, s.z, SHIP_SPEC[kind].length / 2)) hit = '碰到人工岸線';
          else if (!isOpenWater(s.x, s.z, 0.5)) hit = '擱淺';
        }
        if (Math.hypot(s.x - x0, s.z - z0) > 100) sailed++;
        if (hit) report.push(`${kind} ${s.x.toFixed(0)},${s.z.toFixed(0)} ${hit}`);
      }
    }
    assert.deepEqual(report, []);
    assert.ok(sailed > 40, `只有 ${sailed} 艘真的在移動`);
  }));

test('轉向途中的圓弧也要檢查：轉完後的直線暢通、但弧線會切過結構時不採用', () => {
  setWorldDataForTesting(null);
  // 平坦深海中的一座南北向防波堤：船在西側朝東，轉向北方的圓弧會掃到堤身
  const wall = new Float64Array([300, -900, 320, -900, 320, 900, 300, 900]);
  setHarborData({ heads: [], solids: [{ kind: 0, big: true, crown: 5, verts: wall, rings: new Uint16Array([4]), index: new Uint16Array(6), exposed: new Uint8Array(4), minX: 300, minZ: -900, maxX: 320, maxZ: 900 }] });
  const h = { ...SHIP_HANDLING.container, depth: -Infinity };
  try {
    assert.equal(isCourseClear(0, 0, 0, h.lookM, h), true, '直線向北暢通');
    assert.equal(isRouteClear(0, 0, Math.PI / 2, 0, 10, h), false, '由朝東轉向北方會切過防波堤');
    const s: ShipMotion = { x: 0, z: 0, heading: Math.PI / 2, course: Math.PI / 2, speed: 10, hold: false, probeT: 0 };
    let moved = 0;
    for (let t = 0; t < 1200; t += 0.5) {
      const [x, z] = [s.x, s.z];
      advanceShip(s, h, 0.5);
      moved += Math.hypot(s.x - x, s.z - z);
      assert.ok(!isNearHarborWork(s.x, s.z, 110), `第 ${t} 秒船身碰到防波堤`);
    }
    assert.ok(moved > 5000, `應能原地轉向後離開，只移動 ${moved.toFixed(0)} m`);
  } finally {
    setHarborData(null);
  }
});

test('轉向以固定速率進行，四面不通時停船', () =>
  withWorld(() => {
    const h = SHIP_HANDLING.container;
    // 台灣海峽中央：四面都通
    const s: ShipMotion = { x: -60000, z: 60000, heading: 0, course: Math.PI / 2, speed: 10, hold: false, probeT: 0 };
    advanceShip(s, h, 1);
    assert.ok(!s.hold && s.heading > 0 && s.heading <= h.turnRate + 1e-9);
    const stuck = { ...s, probeT: 0 };
    advanceShip(stuck, { ...h, depth: 9999 }, 1);
    assert.ok(stuck.hold && stuck.x === s.x && stuck.z === s.z && stuck.heading === s.heading);
  }));
