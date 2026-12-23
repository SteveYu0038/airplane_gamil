import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeFlightTelemetry, createInitialAircraftState } from '../sim/flightPhysics';
import { A320_DISPLAY_LAYOUT, A350_DISPLAY_LAYOUT, REFRESH_SEC } from './cockpitDisplays';
import { WIDE_H, WIDE_W, drawEwd, drawNdWide, drawOis, drawPfdWide, drawSd } from './cockpitDisplaysWide';

function glbNodeNames(path: string): Set<string> {
  const buf = readFileSync(path);
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as { nodes: { name?: string }[] };
  return new Set(json.nodes.map((n) => n.name ?? ''));
}

for (const [label, file, layout] of [
  ['A320neo', 'public/models/airbus_a320neo.glb', A320_DISPLAY_LAYOUT],
  ['A350-1000', 'public/models/airbus_a350_1000.glb', A350_DISPLAY_LAYOUT],
] as const) {
  test(`${label} 版面中的螢幕網格都存在於模型`, () => {
    const names = glbNodeNames(file);
    for (const [name] of layout.screens) assert.ok(names.has(name), `缺少 ${name}`);
  });
}

test('A350 版面為 4:3 寬版畫布，主飛行畫面更新最頻繁', () => {
  assert.equal(A350_DISPLAY_LAYOUT.width / A350_DISPLAY_LAYOUT.height, 4 / 3);
  assert.equal(A350_DISPLAY_LAYOUT.width, WIDE_W);
  assert.equal(A350_DISPLAY_LAYOUT.height, WIDE_H);
  for (const k of ['nd', 'ewd', 'sd', 'ois'] as const) assert.ok(REFRESH_SEC.pfd <= REFRESH_SEC[k]);
});

/** 記錄繪製呼叫的假畫布：任何方法都可呼叫，屬性可讀寫 */
function recordingContext() {
  const calls: string[] = [];
  const texts: string[] = [];
  const store: Record<string, unknown> = {};
  const ctx = new Proxy(store, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return (...args: unknown[]) => {
        calls.push(prop);
        if (prop === 'fillText') texts.push(String(args[0]));
        for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${prop} 收到非有限數值`);
      };
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, texts };
}

test('寬版畫面在地面停機與空中失速狀態都能繪製，且顯示關鍵資訊', () => {
  const state = createInitialAircraftState();
  const ground = computeFlightTelemetry(state, () => 0);
  const air = { ...ground, onGround: false, airspeedKnots: 128, altitudeFeet: 3500, rollDeg: 25, pitchDeg: 8, stallWarning: true, gearProgress: 0, verticalSpeedFpm: -1200 };
  for (const t of [ground, air]) {
    const pfd = recordingContext();
    drawPfdWide(pfd.ctx, t, state);
    assert.ok(pfd.texts.includes(String(Math.round(t.airspeedKnots))), '主飛行畫面應顯示空速');
    const nd = recordingContext();
    drawNdWide(nd.ctx, t, state);
    assert.ok(nd.texts.some((s) => s.startsWith('GS ')));
    const ewd = recordingContext();
    drawEwd(ewd.ctx, t, state);
    assert.ok(ewd.texts.includes(t.n1Pct.toFixed(1)));
    const sd = recordingContext();
    drawSd(sd.ctx, t, state);
    assert.ok(sd.texts.includes('WHEEL'));
  }
  const pfd = recordingContext();
  drawPfdWide(pfd.ctx, air, state);
  assert.ok(pfd.texts.includes('STALL'));
});

test('資訊螢幕：風分量、下降剖面與落地紀錄依遙測換算', () => {
  const state = createInitialAircraftState();
  const base = computeFlightTelemetry(state, () => 0);
  const draw = (t: typeof base) => {
    const c = recordingContext();
    drawOis(c.ctx, t, state);
    return c.texts;
  };
  // 機頭 360、風 090/20：純右側風
  const cross = draw({ ...base, headingDeg: 0, windFromDeg: 90, windSpeedKt: 20, onGround: true, lastTouchdownFpm: null });
  assert.ok(cross.includes('R 20 KT'), '右側風 20 節');
  assert.ok(cross.includes('ON GROUND'));
  assert.ok(cross.includes('---'), '尚未落地時不顯示數值');
  // 機頭 010、風 350/30：頂風約 28 節、左側風約 10 節（跨越正北）
  const north = draw({ ...base, headingDeg: 10, windFromDeg: 350, windSpeedKt: 30 });
  assert.ok(north.includes('HEADWIND') && north.includes('28 KT') && north.includes('L 10 KT'));
  // 順風
  assert.ok(draw({ ...base, headingDeg: 180, windFromDeg: 0, windSpeedKt: 12 }).includes('TAILWIND'));
  // 離地 3,184 ft 的 3° 下滑距離約 10.0 海里；地速 140 節約需每分鐘下降 740 ft
  const air = draw({ ...base, onGround: false, aglFeet: 3184, groundSpeedKnots: 140, lastTouchdownFpm: -320, hardLanding: false });
  assert.ok(air.includes('10.0 NM') && air.includes('V/S -740'), air.join('｜'));
  assert.ok(air.includes('320') && !air.includes('HARD'));
});
