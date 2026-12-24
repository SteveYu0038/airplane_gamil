import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlightTelemetry } from '../sim/flightPhysics';
import { computeFlightTelemetry, createInitialAircraftState } from '../sim/flightPhysics';
import { readGlbPoints, type Point } from './glbTestPoints';
import { FlightClock, clockText, drawAux, gearLight } from './cockpitAuxDisplay';
import { AMBER, GREEN, RED } from './displayDraw';

const flight = (over: Partial<FlightTelemetry> = {}): FlightTelemetry => ({ ...computeFlightTelemetry(createInitialAircraftState()), ...over });

test('起落架狀態燈：放下鎖定、移動中、收起', () => {
  assert.deepEqual([1, 0.98, 0.5, 0.03, 0.02, 0].map(gearLight), ['down', 'down', 'transit', 'transit', 'up', 'up']);
});

test('時鐘：時分秒格式；空中累計，連續起降不歸零，重新開始後歸零', () => {
  assert.deepEqual([0, 59.9, 61, 3725, -3].map(clockText), ['0:00:00', '0:00:59', '0:01:01', '1:02:05', '0:00:00']);
  const clock = new FlightClock();
  const ground = flight({ onGround: true, lastTouchdownFpm: null });
  const air = flight({ onGround: false, lastTouchdownFpm: null });
  assert.equal(clock.update(5, ground), 0);
  clock.update(10, air);
  assert.equal(clock.update(10, air), 20);
  clock.update(5, flight({ onGround: true, lastTouchdownFpm: -200 }));
  assert.equal(clock.update(10, flight({ onGround: false, lastTouchdownFpm: -200 })), 30, '觸地後再起飛繼續累計');
  clock.update(5, ground);
  assert.equal(clock.update(4, air), 4, '重新開始後歸零');
});

/** 記錄文字與填色的假畫布 */
function record(t: FlightTelemetry, now = new Date('2026-12-24T03:04:05Z')) {
  const texts = new Map<string, unknown>();
  const store: Record<string, unknown> = {};
  const lights: unknown[] = [];
  let greens = 0;
  const ctx = new Proxy(store, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return (...args: unknown[]) => {
        for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${prop} 收到非有限數值`);
        if (prop === 'fillText') texts.set(String(args[0]), target.fillStyle);
        if (prop === 'fillRect' && args[1] === 226) lights.push(target.fillStyle);
        if (prop === 'fill' && target.fillStyle === GREEN) greens++;
      };
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  drawAux(ctx as unknown as CanvasRenderingContext2D, t, 3725, now);
  return { texts, lights, greens: () => greens };
}

test('即時畫面：備用儀表數值、時鐘與三個起落架燈', () => {
  const down = record(flight({ airspeedKnots: 143.6, altitudeFeet: 2514, headingDeg: 359.8, gearProgress: 1 }));
  for (const s of ['144', '2520', 'HDG 000', '03:04:05', '1:02:05']) assert.ok(down.texts.has(s), `缺少 ${s}`);
  assert.equal(down.greens(), 3);
  assert.notEqual(down.texts.get('UNLK'), RED);
  const moving = record(flight({ gearProgress: 0.5 }));
  assert.equal(moving.greens(), 0);
  assert.equal(moving.texts.get('UNLK'), RED);
  const extreme = record(flight({ pitchDeg: 90, rollDeg: -180, airspeedKnots: 0, altitudeFeet: -50, gearProgress: 0 }));
  assert.equal(extreme.greens(), 0);
});

test('自動煞車燈：只亮所選檔位，作用中由琥珀轉綠', () => {
  const lit = (over: Partial<FlightTelemetry>) => record(flight(over)).lights.map((c) => (c === AMBER ? '琥珀' : c === GREEN ? '綠' : '暗'));
  assert.deepEqual(lit({ autobrake: 'off' }), ['暗', '暗', '暗']);
  assert.deepEqual(lit({ autobrake: 'med', autobrakeActive: false }), ['暗', '琥珀', '暗']);
  assert.deepEqual(lit({ autobrake: 'max', autobrakeActive: true }), ['暗', '暗', '綠']);
});

// 主儀表板平面（GLB 座標）：左上角與朝駕駛的法線；與 build_a350_v44.py 的 at() 相同
const ORIGIN = [-0.98, 5.33, -33];
const SLOPE = Math.hypot(0.135, 0.71);
const OUT = [0, 0.135 / SLOPE, 0.71 / SLOPE];
const height = (p: Point) => (p[1] - ORIGIN[1]) * OUT[1] + (p[2] - ORIGIN[2]) * OUT[2];

test('A350-1000 v44：起落架手柄全行程不碰面板，即時畫面凸出面板且不重疊', async () => {
  const load = await readGlbPoints('public/models/airbus_a350_1000.glb');
  // 手柄節點的原點在鉸鏈（世界座標 y 4.8037、z −32.8796）
  const lever = load('SLX_A350_Cockpit_GearLever');
  const tip = lever.filter((p) => Math.hypot(p[1], p[2]) > 0.06);
  assert.ok(tip.length > 100, '缺少輪形手柄');
  const mid = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    const turned = tip.map((p): Point => [p[0], 4.8037 + p[1] * Math.cos(a) - p[2] * Math.sin(a), -32.8796 + p[1] * Math.sin(a) + p[2] * Math.cos(a)]);
    for (const p of turned) assert.ok(height(p) > 0.006, `手柄 ${deg}° 離面板 ${(height(p) * 1000).toFixed(1)} mm`);
    return turned.reduce((s, p) => s + p[1], 0) / turned.length;
  };
  const heights = [0, -20, -40, -60].map(mid);
  assert.ok(heights[3] - heights[0] > 0.08, `收起時手柄應在上方：${heights.map((h) => h.toFixed(3)).join(' → ')}`);

  const screens = load('SLX_A350_Cockpit_AuxDisplays');
  for (const p of screens) assert.ok(height(p) > 0.003 && height(p) < 0.008, `畫面高度 ${height(p).toFixed(4)}`);
  for (const p of load('SLX_A350_Cockpit_LowerPanel')) assert.ok(height(p) > -0.001 && height(p) < 0.008, `面板高度 ${height(p).toFixed(4)}`);
});
