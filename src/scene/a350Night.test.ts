import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exteriorLightState, type LightPhaseInput } from './exteriorLights';
import { cabinLightLevel } from './airbusModel';

const phase = (over: Partial<LightPhaseInput> = {}): LightPhaseInput => ({
  onGround: true,
  onRunway: false,
  groundSpeedKnots: 0,
  throttle: 0,
  gearProgress: 1,
  altitudeFeet: 0,
  ...over,
});

test('尾翼標誌燈與機翼檢查燈只在黃昏／夜間開啟；檢查燈在地面移動或 10,000 ft 以下', () => {
  assert.equal(exteriorLightState(phase()).logo, false);
  assert.equal(exteriorLightState(phase({ night: true })).logo, true);
  assert.equal(exteriorLightState(phase({ night: true })).wing, false, '停機不開檢查燈');
  assert.equal(exteriorLightState(phase({ night: true, groundSpeedKnots: 12 })).wing, true);
  assert.equal(exteriorLightState(phase({ night: true, onGround: false, altitudeFeet: 6000 })).wing, true);
  assert.equal(exteriorLightState(phase({ night: true, onGround: false, altitudeFeet: 15000 })).wing, false);
  assert.equal(exteriorLightState(phase({ groundSpeedKnots: 12 })).wing, false, '白天不開');
});

test('客艙燈：夜間起飛滾行與進場調暗，巡航與停機全亮', () => {
  assert.equal(cabinLightLevel(true, 0, 1, 0), 1);
  assert.ok(cabinLightLevel(true, 0, 1, 0.9) < 0.5);
  assert.ok(cabinLightLevel(false, 3000, 1, 0.4) < 0.5);
  assert.equal(cabinLightLevel(false, 35000, 0, 0.7), 1);
});

test('A350-1000 v03 含 F5 燈光掛點，座艙面板材質有夜間發光貼圖', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as {
    nodes: { name?: string }[];
    materials: { name?: string; emissiveTexture?: unknown; emissiveFactor?: number[] }[];
  };
  const names = new Set(json.nodes.map((n) => n.name));
  for (const n of ['FX_SLX_Logo_L', 'FX_SLX_Logo_R', 'FX_SLX_WingInsp_L', 'FX_SLX_WingInsp_R', 'FX_SLX_Landing_L', 'FX_SLX_Landing_R']) {
    assert.ok(names.has(n), `缺少 ${n}`);
  }
  for (const n of ['SLX_A350_TailLogo_L', 'SLX_A350_Cabin_Windows', 'SLX_A350_Vertical_Tail']) assert.ok(names.has(n), `缺少 ${n}`);
  const panel = json.materials.find((m) => m.name === 'M_SLX_Cockpit_v05');
  assert.ok(panel?.emissiveTexture, '座艙面板材質缺 emissiveTexture');
});
