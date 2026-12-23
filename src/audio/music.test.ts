import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import type { AudioMixer } from './AudioMixer';
import { MusicPlayer } from './MusicPlayer';
import { GAP_SECONDS, MOOD_PLAYLISTS, MUSIC_TRACKS, musicMood, nextTrack, shouldSwitch } from './musicDirector';

test('情境判斷：夜間優先，巡航高度有遲滯', () => {
  assert.equal(musicMood(false, 0, null), 'ground');
  assert.equal(musicMood(false, 5000, 'ground'), 'ground');
  assert.equal(musicMood(false, 6500, 'ground'), 'cruise');
  assert.equal(musicMood(false, 3000, 'cruise'), 'cruise');
  assert.equal(musicMood(false, 1000, 'cruise'), 'ground');
  assert.equal(musicMood(true, 0, 'ground'), 'night');
  assert.equal(musicMood(false, 0, 'night'), 'ground');
});

test('選曲：不連播同一首，載入失敗的曲子跳過，全部失敗回傳 null', () => {
  assert.equal(nextTrack('ground', null), 'departure');
  assert.equal(nextTrack('ground', 'departure'), 'cruise');
  assert.equal(nextTrack('cruise', 'departure'), 'cruise');
  assert.equal(nextTrack('night', null, new Set(['night'])), 'cruise');
  assert.equal(nextTrack('night', 'cruise', new Set(['night'])), 'cruise');
  assert.equal(nextTrack('ground', null, new Set(['departure', 'cruise'])), null);
});

test('只有日夜交替才中途換曲，且情境須穩定、曲子已播一段時間', () => {
  const base = { playingFor: 'ground', mood: 'night', moodAgeSec: 20, elapsedSec: 60, remainingSec: 60 } as const;
  assert.equal(shouldSwitch(base), true);
  assert.equal(shouldSwitch({ ...base, mood: 'cruise' }), false);
  assert.equal(shouldSwitch({ ...base, moodAgeSec: 2 }), false);
  assert.equal(shouldSwitch({ ...base, elapsedSec: 10 }), false);
  assert.equal(shouldSwitch({ ...base, remainingSec: 10 }), false);
});

test('曲目檔都存在，且單檔不超過規範的 3 MB', () => {
  for (const track of Object.values(MUSIC_TRACKS)) {
    assert.ok(fs.statSync(`public/${track.file}`).size < 3_000_000, track.file);
  }
  for (const list of Object.values(MOOD_PLAYLISTS)) assert.ok(new Set(list).size >= 2);
});

// 以假的 AudioContext 驗證播放流程（不發出聲音）
class FakeParam {
  value = 1;
  setTargetAtTime(v: number) { this.value = v; }
  setValueAtTime(v: number) { this.value = v; }
  linearRampToValueAtTime(v: number) { this.value = v; }
  cancelScheduledValues() {}
}
class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  detune = new FakeParam();
  delayTime = new FakeParam();
  type = '';
  buffer: { duration: number } | null = null;
  startedAt: number | null = null;
  stopped = false;
  onended: (() => void) | null = null;
  connect<T>(n: T): T { return n; }
  disconnect() {}
  start(at = 0) { this.startedAt = at; }
  stop() { this.stopped = true; }
}
class FakeContext {
  currentTime = 0;
  state = 'running';
  sources: FakeNode[] = [];
  createGain() { return new FakeNode(); }
  createDelay() { return new FakeNode(); }
  createBiquadFilter() { return new FakeNode(); }
  createOscillator() { return new FakeNode(); }
  createBufferSource() { const n = new FakeNode(); this.sources.push(n); return n; }
  async decodeAudioData() { return { duration: 120 }; }
}

function setup(load: (file: string) => Promise<ArrayBuffer>) {
  const ctx = new FakeContext();
  const mixer = { ctx, bus: () => new FakeNode() } as unknown as AudioMixer;
  return { ctx, player: new MusicPlayer(mixer, load) };
}

test('播放器：啟用後才下載，播完停頓再播下一首，關閉後停止', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const files: string[] = [];
  const { ctx, player } = setup(async (f) => { files.push(f); return new ArrayBuffer(8); });
  const step = async (sec: number) => {
    ctx.currentTime += sec;
    t.mock.timers.tick(500);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  await step(5);
  assert.deepEqual(files, [], '音樂關閉時不得下載');
  assert.equal(player.playStinger('complete'), false);

  player.setEnabled(true);
  await step(2);
  assert.equal(player.getNowPlaying(), 'departure');
  assert.deepEqual(files, ['audio/music/departure.mp3', 'audio/music/complete.mp3', 'audio/music/landing.mp3']);

  assert.equal(player.playStinger('landing'), true);
  assert.equal(player.playStinger('complete'), true);
  assert.equal(ctx.sources.length, 3);
  assert.equal(ctx.sources[1].stopped, true, '任務完成短曲取代落地短曲');

  ctx.currentTime += 200;
  ctx.sources[0].onended?.();
  assert.equal(player.getNowPlaying(), null);
  await step(1);
  assert.equal(player.getNowPlaying(), null, '曲間保留安靜時間');
  await step(GAP_SECONDS);
  assert.equal(player.getNowPlaying(), 'cruise');

  player.setEnabled(false);
  assert.equal(player.getNowPlaying(), null);
  assert.equal(ctx.sources[3].stopped, true);
  player.dispose();
});

test('播放器：入夜後中途換成夜航；全部載入失敗時退回即時合成', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const run = async (ctx: FakeContext, sec: number) => {
    ctx.currentTime += sec;
    t.mock.timers.tick(500);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const a = setup(async () => new ArrayBuffer(8));
  a.player.setEnabled(true);
  await run(a.ctx, 2);
  a.ctx.currentTime += 50;
  a.player.setMood('night');
  await run(a.ctx, 10);
  assert.equal(a.player.getNowPlaying(), null, '舊曲淡出中');
  await run(a.ctx, 6);
  assert.equal(a.player.getNowPlaying(), 'night');
  a.player.dispose();

  t.mock.method(console, 'info', () => {});
  const b = setup(async () => { throw new Error('離線'); });
  b.player.setEnabled(true);
  for (let i = 0; i < 4; i++) await run(b.ctx, 2);
  assert.equal(b.player.getNowPlaying(), 'generative');
  b.player.dispose();
});
