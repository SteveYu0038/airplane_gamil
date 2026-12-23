import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ambientZoneWeights,
  AUDIO_BUSES,
  BUS_TRIM_DB,
  busGain,
  cabinGain,
  dbToGain,
  DEFAULT_AUDIO_VOLUMES,
  engineLayerMix,
  engineLoudness,
  musicDuck,
  parseVolumes,
  rollingGain,
  SPEECH_DUCK_DB,
  speechSynthesisVolume,
  touchdownIntensity,
  windCenterHz,
  windGain,
  type SoundZone,
} from './audioMath';
import { parseSettings } from '../game/settings';

test('音軌：共 7 個，預設音量都在 0..1', () => {
  assert.equal(AUDIO_BUSES.length, 7);
  for (const bus of AUDIO_BUSES) {
    assert.ok(DEFAULT_AUDIO_VOLUMES[bus] >= 0 && DEFAULT_AUDIO_VOLUMES[bus] <= 1, bus);
  }
});

test('音量讀取：超出範圍夾住、非數字回預設、靜音只影響總音軌', () => {
  const v = parseVolumes({ master: 1.7, engine: -0.2, music: 'x', ui: Number.NaN, radio: 0.33 });
  assert.equal(v.master, 1);
  assert.equal(v.engine, 0);
  assert.equal(v.music, DEFAULT_AUDIO_VOLUMES.music);
  assert.equal(v.ui, DEFAULT_AUDIO_VOLUMES.ui);
  assert.equal(v.radio, 0.33);
  assert.equal(busGain(v, 'master', true), 0);
  assert.ok(Math.abs(busGain(v, 'radio', true) - 0.33 * dbToGain(BUS_TRIM_DB.radio)) < 1e-9);
  assert.deepEqual(parseVolumes(null), { ...DEFAULT_AUDIO_VOLUMES });
});

test('設定保存：音量欄位損毀時回到預設，其他欄位不受影響', () => {
  const s = parseSettings({ cameraMode: 'cockpit', volumes: 'broken' });
  assert.equal(s.cameraMode, 'cockpit');
  assert.deepEqual(s.volumes, { ...DEFAULT_AUDIO_VOLUMES });
  const t = parseSettings({ volumes: { engine: 0.4 } });
  assert.equal(t.volumes.engine, 0.4);
  assert.equal(t.volumes.master, DEFAULT_AUDIO_VOLUMES.master);
});

test('引擎聲：慢車到起飛推力三層等功率交叉淡化，連續無斷點', () => {
  let prev = engineLayerMix(0);
  assert.ok(Math.abs(prev.idle - 1) < 1e-9 && prev.takeoff === 0, '慢車時只有慢車層');
  const top = engineLayerMix(1);
  assert.ok(Math.abs(top.takeoff - 1) < 1e-9 && top.idle === 0, '起飛推力時只有轟鳴層');
  for (let i = 1; i <= 1000; i++) {
    const x = i / 1000;
    const m = engineLayerMix(x);
    const power = m.idle ** 2 + m.mid ** 2 + m.takeoff ** 2;
    assert.ok(Math.abs(power - 1) < 1e-9, `x=${x} 等功率 ${power}`);
    // 推力每變 0.1%，各層音量變化都很小（無跳變）
    for (const k of ['idle', 'mid', 'takeoff', 'whine'] as const) {
      assert.ok(Math.abs(m[k] - prev[k]) < 0.01, `x=${x} ${k} 跳變`);
    }
    assert.ok(m.fanHz > prev.fanHz && m.roarCutoffHz > prev.roarCutoffHz, '音調隨推力上升');
    assert.ok(engineLoudness(x) >= engineLoudness(x - 0.001), '響度隨推力不減');
    prev = m;
  }
});

test('引擎聲：超出 0..1 的輸入會被夾住', () => {
  assert.deepEqual(engineLayerMix(-1), engineLayerMix(0));
  assert.deepEqual(engineLayerMix(2), engineLayerMix(1));
});

test('接地聲：下沉率越大越響，任何接地都有聲音，上限為 1', () => {
  assert.ok(touchdownIntensity(0) > 0);
  assert.ok(touchdownIntensity(150) < touchdownIntensity(400));
  assert.ok(touchdownIntensity(400) < touchdownIntensity(900));
  assert.equal(touchdownIntensity(5000), 1);
});

test('風切與滾行：空速越快風聲越大；離地後沒有滾行聲', () => {
  assert.equal(windGain(0), 0);
  assert.ok(windGain(100) < windGain(200));
  assert.equal(windGain(400), 1);
  assert.equal(rollingGain(30, false), 0);
  assert.ok(rollingGain(10, true) < rollingGain(30, true));
});

test('背景音樂：引擎大聲時略為壓低，但仍聽得到', () => {
  assert.equal(musicDuck(0), 1);
  assert.ok(musicDuck(1) < 1 && musicDuck(1) > 0.5);
});

test('人聲優先：預設音量下語音給到最大；有人聲時引擎、環境與音樂都壓低', () => {
  assert.equal(speechSynthesisVolume(DEFAULT_AUDIO_VOLUMES, false), 1);
  assert.equal(speechSynthesisVolume(DEFAULT_AUDIO_VOLUMES, true), 0);
  const half = speechSynthesisVolume({ master: 0.8, radio: 0.4 }, false);
  assert.ok(half > 0.4 && half < 0.6, `滑桿減半時音量約減半：${half}`);
  assert.equal(speechSynthesisVolume({ master: 0.8, radio: 0 }, false), 0);
  assert.ok(SPEECH_DUCK_DB.world <= -6 && SPEECH_DUCK_DB.music <= -6);
});

test('人聲清晰度：引擎轟鳴與風切的主要頻率留在 1 kHz 以下', () => {
  assert.ok(engineLayerMix(1).roarCutoffHz <= 1000);
  assert.ok(windCenterHz(350) <= 1000);
  // 起飛推力與慢車的響度差控制在 8 dB 內，不靠音量表現推力
  assert.ok(20 * Math.log10(engineLoudness(1) / engineLoudness(0)) < 8);
  assert.ok(cabinGain(true) < cabinGain(false));
});

test('環境音區域：區域內有聲、邊緣淡出、高空聽不到', () => {
  const zones: SoundZone[] = [
    { id: 'airport_main', type: 'airport', x: 0, z: 0, radius_m: 1000 },
    { id: 'city_0', type: 'city', x: 5000, z: 0, radius_m: 2000 },
  ];
  assert.equal(ambientZoneWeights(zones, 0, 0, 0).airport, 1);
  const edge = ambientZoneWeights(zones, 850, 0, 0).airport ?? 0;
  assert.ok(edge > 0 && edge < 1, `邊緣 ${edge}`);
  assert.equal(ambientZoneWeights(zones, 2000, 0, 0).airport ?? 0, 0);
  assert.equal(ambientZoneWeights(zones, 5000, 0, 0).city, 1);
  assert.deepEqual(ambientZoneWeights(zones, 0, 0, 2000), {});
  assert.deepEqual(ambientZoneWeights([], 0, 0, 0), {});
});
