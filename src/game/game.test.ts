import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from './eventBus';
import { PerfMonitor, percentile } from './perfMonitor';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, loadSettings, parseSettings, saveSettings } from './settings';

type TestEvent = { type: 'a'; n: number } | { type: 'b' };

test('事件匯流排：依種類分派、取消訂閱、onAny 收到全部', () => {
  const bus = new EventBus<TestEvent>();
  const got: number[] = [];
  const all: string[] = [];
  const off = bus.on('a', (e) => got.push(e.n));
  bus.onAny((e) => all.push(e.type));
  bus.emit({ type: 'a', n: 1 });
  bus.emit({ type: 'b' });
  off();
  bus.emit({ type: 'a', n: 2 });
  assert.deepEqual(got, [1]);
  assert.deepEqual(all, ['a', 'b', 'a']);
});

test('事件匯流排：單一處理函式拋例外不影響其他訂閱者', () => {
  const bus = new EventBus<TestEvent>();
  const got: string[] = [];
  const warn = console.warn;
  console.warn = () => {};
  try {
    bus.on('b', () => {
      throw new Error('測試例外');
    });
    bus.on('b', () => got.push('second'));
    bus.emit({ type: 'b' });
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(got, ['second']);
});

/** 記憶體版 Storage，模擬 localStorage */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

test('設定：保存後可讀回相同內容', () => {
  const storage = memoryStorage();
  const settings = { ...DEFAULT_SETTINGS, cameraMode: 'cockpit' as const, timeOfDay: 'dusk' as const, audioMuted: true };
  assert.equal(saveSettings(settings, storage), true);
  assert.deepEqual(loadSettings(storage), settings);
});

test('設定：無資料、JSON 損毀、儲存空間不可用時回到預設值', () => {
  assert.deepEqual(loadSettings(memoryStorage()), DEFAULT_SETTINGS);
  assert.deepEqual(loadSettings(memoryStorage({ [SETTINGS_STORAGE_KEY]: '{壞掉' })), DEFAULT_SETTINGS);
  assert.deepEqual(loadSettings(null), DEFAULT_SETTINGS);
  const throwing = {
    getItem: () => {
      throw new Error('SecurityError');
    },
  };
  assert.deepEqual(loadSettings(throwing), DEFAULT_SETTINGS);
  const full = {
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(saveSettings(DEFAULT_SETTINGS, full), false);
});

test('設定：不合法的欄位個別回到預設，合法欄位保留', () => {
  const parsed = parseSettings({
    cameraMode: 'drone',
    timeOfDay: 'dusk',
    quality: 3,
    mouseFlight: 'yes',
    audioMuted: true,
    aircraftId: 'light_trainer',
    pilotMode: 'autopilot',
    flightAssist: false,
  });
  assert.equal(parsed.cameraMode, DEFAULT_SETTINGS.cameraMode);
  assert.equal(parsed.timeOfDay, 'dusk');
  assert.equal(parsed.quality, DEFAULT_SETTINGS.quality);
  assert.equal(parsed.mouseFlight, DEFAULT_SETTINGS.mouseFlight);
  assert.equal(parsed.audioMuted, true);
  assert.equal(parsed.aircraftId, 'light_trainer');
  assert.equal(parsed.pilotMode, 'autopilot');
  assert.equal(parsed.flightAssist, false);

  const invalidNew = parseSettings({ aircraftId: 'spaceship', pilotMode: 'ai', flightAssist: 'nope' });
  assert.equal(invalidNew.aircraftId, DEFAULT_SETTINGS.aircraftId);
  assert.equal(invalidNew.pilotMode, 'manual');
  assert.equal(invalidNew.flightAssist, true);
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
});

test('效能統計：百分位數與平均幀率', () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 100], 95), 100);

  const mon = new PerfMonitor(4);
  for (const ms of [10, 10, 20, 20, 40]) mon.record(ms, 1, 2);
  const s = mon.stats();
  // 容量 4：最舊的 10 ms 已被擠出，剩 10、20、20、40
  assert.equal(s.samples, 4);
  assert.equal(s.frameMsAvg, 22.5);
  assert.ok(Math.abs(s.fps - 1000 / 22.5) < 1e-9);
  assert.equal(s.frameMsP95, 40);
  assert.equal(s.physicsMsAvg, 1);
  assert.equal(s.physicsStepsAvg, 2);
  mon.reset();
  assert.equal(mon.stats().samples, 0);
});

test('設定：畫質「極致」（ultra）可保存與讀回，舊存檔的三種畫質照常可讀', () => {
  assert.equal(parseSettings({ quality: 'ultra' }).quality, 'ultra');
  for (const q of ['high', 'medium', 'low'] as const) assert.equal(parseSettings({ quality: q }).quality, q);
  assert.equal(parseSettings({ quality: 'extreme' }).quality, DEFAULT_SETTINGS.quality);
});
