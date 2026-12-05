import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blendConditions,
  ceilingFeet,
  CLEAR_VISIBILITY_M,
  describeWeather,
  DYNAMIC_DWELL_S,
  effectiveWind,
  fogDensityForVisibility,
  formatVisibility,
  IN_CLOUD_VISIBILITY_M,
  layerPosition,
  parseWeatherMode,
  precipitationAt,
  PRESET_CONDITIONS,
  skyOvercast,
  visibilityAt,
  visibilityForFogDensity,
  WEATHER_PRESETS,
  WEATHER_TRANSITIONS,
  WeatherDirector,
  type WeatherCondition,
  type WeatherPreset,
  type WeatherStatus,
} from './weather';
import { CALM_WEATHER } from './wind';
import { createInitialAircraftState, FIXED_TIME_STEP, FLAP_PROFILES, setWeather, stepFlightPhysics, type FlightControlInput } from './flightPhysics';
import { parseSettings } from '../game/settings';
import { rainGain, thunderCutoffHz, thunderDelaySeconds, thunderGain } from '../audio/WeatherSounds';

const KT = 0.514444;

/** 以固定步長推進天候導演，回傳所有閃電與型態變化 */
function runDirector(d: WeatherDirector, seconds: number, dt = 0.1) {
  const strikes: number[] = [];
  const changes: Array<{ from: WeatherPreset; to: WeatherPreset }> = [];
  for (let t = 0; t < seconds; t += dt) {
    const r = d.update(dt);
    if (r.changed) changes.push(r.changed);
    for (const s of r.strikes) strikes.push(s.distanceM);
  }
  return { strikes, changes };
}

test('天候型態：參數合理（雲頂高於雲底、能見度與比例在範圍內），轉移表只指向其他既有型態', () => {
  for (const p of WEATHER_PRESETS) {
    const c = PRESET_CONDITIONS[p];
    assert.ok(c.layerTopM > c.layerBaseM, p);
    assert.ok(c.visibilityM >= 100 && c.visibilityM <= CLEAR_VISIBILITY_M, p);
    for (const k of ['cumulusCover', 'highCover', 'layerCover', 'precipitation', 'lightning'] as const) {
      assert.ok(c[k] >= 0 && c[k] <= 1, `${p}.${k}`);
    }
    const next = Object.keys(WEATHER_TRANSITIONS[p]) as WeatherPreset[];
    assert.ok(next.length > 0 && next.every((n) => n !== p && WEATHER_PRESETS.includes(n)), p);
  }
  // 依 WMO 定義霧的能見度低於 1 km；雷雨伴隨閃電與降雨
  assert.ok(PRESET_CONDITIONS.fog.visibilityM < 1000);
  assert.ok(PRESET_CONDITIONS.thunderstorm.lightning > 0 && PRESET_CONDITIONS.thunderstorm.precipitation > 0);
});

test('能見度換算（Koschmieder 2% 對比門檻）：在能見度距離處 FogExp2 剩餘對比為 2%', () => {
  for (const v of [200, 1000, 5000, 60000]) {
    const rho = fogDensityForVisibility(v);
    assert.ok(Math.abs(Math.exp(-((rho * v) ** 2)) - 0.02) < 1e-5, `${v} m`);
    assert.ok(Math.abs(visibilityForFogDensity(rho) - v) < 1e-6);
  }
  // 原白天調色盤的霧密度約相當於 60 km 能見度
  assert.ok(Math.abs(visibilityForFogDensity(0.000033) - CLEAR_VISIBILITY_M) < 1000);
});

test('層雲：雲下看到地面能見度與降雨、雲中約 60 m、穿出雲頂後晴空且沒有雨', () => {
  const rain = PRESET_CONDITIONS.rain;
  assert.ok(Math.abs(visibilityAt(rain, 100) - rain.visibilityM) < 1);
  assert.ok(visibilityAt(rain, (rain.layerBaseM + rain.layerTopM) / 2) <= IN_CLOUD_VISIBILITY_M + 1);
  assert.ok(visibilityAt(rain, rain.layerTopM + 300) > 50000);
  assert.equal(precipitationAt(rain, 100), rain.precipitation);
  assert.equal(precipitationAt(rain, rain.layerTopM + 300), 0);
  assert.ok(skyOvercast(rain, 100) > 0.9 && skyOvercast(rain, rain.layerTopM + 300) < 0.2);
  const mid = layerPosition(rain, 900);
  assert.ok(mid.inCloud > 0.99 && mid.below < 0.01 && mid.above < 0.01);
  // 濃霧：地面 500 m，爬升到霧頂上方即恢復晴空
  const fog = PRESET_CONDITIONS.fog;
  assert.ok(visibilityAt(fog, 5) < 120, '霧層之中');
  assert.ok(visibilityAt(fog, 400) > 50000, '霧頂上方');
  // 晴天沒有層雲：各高度能見度一致
  const clear = PRESET_CONDITIONS.clear;
  assert.ok(Math.abs(visibilityAt(clear, 1000) - clear.visibilityM) < 1);
});

test('型態內插：端點等於原型態，能見度以對數內插（中點為幾何平均）', () => {
  const a = PRESET_CONDITIONS.clear;
  const b = PRESET_CONDITIONS.fog;
  const out = { ...a } as WeatherCondition;
  assert.deepEqual(blendConditions(a, b, 0, out), { ...a });
  assert.deepEqual(blendConditions(a, b, 1, { ...a }), { ...b });
  blendConditions(a, b, 0.5, out);
  assert.ok(Math.abs(out.visibilityM - Math.sqrt(a.visibilityM * b.visibilityM)) < 1e-6);
  assert.ok(Math.abs(out.layerCover - 0.5) < 1e-9);
});

test('手動切換型態：約 6 秒平滑過渡，過程中能見度單調下降，結束後等於目標型態', () => {
  const d = new WeatherDirector(7);
  d.setMode('clear', true);
  d.setMode('rain');
  let prev = Infinity;
  for (let i = 0; i < 58; i++) {
    d.update(0.1);
    assert.ok(d.condition.visibilityM <= prev + 1e-6);
    prev = d.condition.visibilityM;
  }
  assert.ok(d.transition < 1);
  d.update(0.3);
  assert.equal(d.transition, 1);
  assert.deepEqual({ ...d.condition }, { ...PRESET_CONDITIONS.rain });
  // 過渡中途改變目標：從畫面上的狀態接續，不會跳回前一型態
  d.setMode('fog');
  d.update(3);
  const midVis = d.condition.visibilityM;
  d.setMode('clear');
  d.update(0.05);
  assert.ok(Math.abs(d.condition.visibilityM - midVis) / midVis < 0.05, '改變目標時能見度不應跳變');
});

test('動態天候：同一種子可重現，只依轉移表演變，維持時間落在設定範圍', () => {
  const a = new WeatherDirector(42);
  const b = new WeatherDirector(42);
  a.setMode('dynamic', true);
  b.setMode('dynamic', true);
  const ra = runDirector(a, 3600, 0.5);
  const rb = runDirector(b, 3600, 0.5);
  assert.deepEqual(ra.changes, rb.changes);
  assert.deepEqual(ra.strikes, rb.strikes);
  assert.ok(ra.changes.length >= 3600 / (DYNAMIC_DWELL_S[1] + 80) - 1, `一小時只變化 ${ra.changes.length} 次`);
  for (const { from, to } of ra.changes) assert.ok(WEATHER_TRANSITIONS[from][to]! > 0, `${from}→${to}`);
  // 固定型態不會自行改變
  const fixed = new WeatherDirector(42);
  fixed.setMode('overcast', true);
  assert.equal(runDirector(fixed, 1200, 0.5).changes.length, 0);
  assert.equal(fixed.veerDeg, 0);
});

test('跑道濕度：下雨約 1 分鐘內全濕，雨停後緩慢變乾', () => {
  const d = new WeatherDirector(1);
  d.setMode('clear', true);
  assert.equal(d.runwayWetness, 0);
  d.setMode('rain');
  runDirector(d, 60);
  assert.ok(d.runwayWetness > 0.95, `濕度 ${d.runwayWetness}`);
  d.setMode('clear');
  runDirector(d, 120);
  assert.ok(d.runwayWetness > 0.5 && d.runwayWetness < 0.8, `雨停 2 分鐘後濕度 ${d.runwayWetness}`);
  // 啟動時直接設定雨天：跑道已濕
  const w = new WeatherDirector(1);
  w.setMode('thunderstorm', true);
  assert.equal(w.runwayWetness, 1);
});

test('閃電：只在雷雨出現，平均約每 8 秒一次，距離 1.2～11.2 km', () => {
  const storm = new WeatherDirector(9);
  storm.setMode('thunderstorm', true);
  const { strikes } = runDirector(storm, 800);
  assert.ok(strikes.length > 70 && strikes.length < 140, `800 秒 ${strikes.length} 次`);
  assert.ok(strikes.every((m) => m >= 1200 && m <= 11200));
  const clear = new WeatherDirector(9);
  clear.setMode('clear', true);
  assert.equal(runDirector(clear, 800).strikes.length, 0);
});

test('實際風：玩家設定為基準，疊加附加風、取較大的陣風與亂流，並帶入跑道濕度', () => {
  const user = { ...CALM_WEATHER, windFromDeg: 350, windSpeedKt: 10, gustKt: 5, turbulence: 'light' as const };
  const eff = effectiveWind(user, PRESET_CONDITIONS.thunderstorm, 20, 0.8);
  assert.equal(eff.windFromDeg, 10);
  assert.equal(eff.windSpeedKt, 10 + PRESET_CONDITIONS.thunderstorm.windAddKt);
  assert.equal(eff.gustKt, PRESET_CONDITIONS.thunderstorm.gustKt);
  assert.equal(eff.turbulence, 'moderate');
  assert.equal(eff.runwayWetness, 0.8);
  const calm = effectiveWind(user, PRESET_CONDITIONS.clear, 0, 0);
  assert.equal(calm.windSpeedKt, 10);
  assert.equal(calm.turbulence, 'light');
});

test('天候描述：晴朗回傳 null；雨天包含型態、能見度、雲幕與跑道濕滑', () => {
  const status = (preset: WeatherPreset, extra: Partial<WeatherStatus> = {}): WeatherStatus => ({
    mode: preset,
    preset,
    previous: preset,
    transition: 1,
    visibilityM: PRESET_CONDITIONS[preset].visibilityM,
    ceilingFt: ceilingFeet(PRESET_CONDITIONS[preset]),
    runwayWetness: 0,
    precipitation: PRESET_CONDITIONS[preset].precipitation,
    ...extra,
  });
  assert.equal(describeWeather(status('clear')), null);
  assert.equal(describeWeather(status('rain', { runwayWetness: 1 })), '降雨，能見度 4 公里，雲幕 1,600 呎，跑道濕滑');
  assert.equal(describeWeather(status('fog')), '濃霧，能見度 500 公尺');
  assert.match(describeWeather(status('rain', { previous: 'overcast', transition: 0.4 }))!, /^陰天轉降雨/);
  assert.equal(formatVisibility(2500), '2.5 公里');
  assert.equal(formatVisibility(60000), '10 公里以上');
  assert.equal(ceilingFeet(PRESET_CONDITIONS.cloudy), null, '無層雲時沒有雲幕');
});

test('設定：天候模式與夜間時段可保存，損毀時回到預設', () => {
  const s = parseSettings({ timeOfDay: 'night', weatherMode: 'dynamic' });
  assert.equal(s.timeOfDay, 'night');
  assert.equal(s.weatherMode, 'dynamic');
  const bad = parseSettings({ timeOfDay: 'noon', weatherMode: 'snow' });
  assert.equal(bad.timeOfDay, 'day');
  assert.equal(bad.weatherMode, 'clear');
  assert.equal(parseWeatherMode('thunderstorm'), 'thunderstorm');
  assert.equal(parseWeatherMode(42, 'fog'), 'fog');
});

test('濕跑道：最大煞車由 100 kt 煞停的距離比乾跑道長，且不墜毀', () => {
  const stop = (wet: number) => {
    const s = createInitialAircraftState();
    const input: FlightControlInput = { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false };
    for (let i = 0; i < 120; i++) stepFlightPhysics(s, input, FIXED_TIME_STEP);
    s.parkingBrake = false;
    s.flaps = 3;
    s.controls.flapDeg = FLAP_PROFILES[3].deflectionDeg;
    setWeather(s, { ...CALM_WEATHER, runwayWetness: wet }, true);
    s.velocity.set(0, 0, -100 * KT);
    const z0 = s.position.z;
    input.brake = true;
    for (let i = 0; i < 90 / FIXED_TIME_STEP && Math.hypot(s.velocity.x, s.velocity.z) > 0.3; i++) {
      stepFlightPhysics(s, input, FIXED_TIME_STEP);
    }
    return { dist: z0 - s.position.z, crashed: s.crashed };
  };
  const dry = stop(0);
  const wet = stop(1);
  assert.equal(dry.crashed, false);
  assert.equal(wet.crashed, false);
  assert.ok(wet.dist > dry.dist * 1.3, `濕 ${wet.dist.toFixed(0)} m／乾 ${dry.dist.toFixed(0)} m`);
});

test('雷雨音效：雷聲依聲速延遲，遠雷較小聲且只剩低頻；雨聲隨降雨與空速增加', () => {
  assert.ok(Math.abs(thunderDelaySeconds(3430) - 10) < 1e-9);
  assert.ok(thunderGain(1500) > thunderGain(8000));
  assert.ok(thunderCutoffHz(1500) > thunderCutoffHz(8000));
  assert.equal(rainGain(0, 200), 0);
  assert.ok(rainGain(1, 250) > rainGain(1, 0) && rainGain(1, 0) > rainGain(0.3, 0));
});
