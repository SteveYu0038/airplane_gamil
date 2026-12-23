// 背景音樂編排（純計算，有單元測試）：依飛行情境挑曲、決定何時換曲。
// 曲目為本專案原創，樂譜與演奏程式見 tools/music/compose.py。

export type MusicTrackId = 'departure' | 'cruise' | 'night';
export type StingerId = 'complete' | 'landing';
export type MusicMood = 'ground' | 'cruise' | 'night';

export interface MusicTrackInfo {
  id: MusicTrackId | StingerId;
  title: string;
  file: string;
}

export const MUSIC_TRACKS: Readonly<Record<MusicTrackId | StingerId, MusicTrackInfo>> = Object.freeze({
  departure: { id: 'departure', title: '啟程', file: 'audio/music/departure.mp3' },
  cruise: { id: 'cruise', title: '雲海之上', file: 'audio/music/cruise.mp3' },
  night: { id: 'night', title: '夜航', file: 'audio/music/night.mp3' },
  complete: { id: 'complete', title: '任務完成', file: 'audio/music/complete.mp3' },
  landing: { id: 'landing', title: '順利落地', file: 'audio/music/landing.mp3' },
});

/** 各情境的曲目順序：第一首最貼近情境，其餘用來避免同一首連播 */
export const MOOD_PLAYLISTS: Readonly<Record<MusicMood, readonly MusicTrackId[]>> = Object.freeze({
  ground: ['departure', 'cruise'],
  cruise: ['cruise', 'departure'],
  night: ['night', 'cruise'],
});

/** 兩首之間的安靜時間（秒）：讓耳朵休息，也留出環境音與無線電 */
export const GAP_SECONDS = 14;
/** 情境改變而換曲時的短暫停頓（秒） */
export const SWITCH_GAP_SECONDS = 1.5;
/** 情境要持續這麼久才換曲，避免高度在門檻附近時反覆切換 */
export const MOOD_SETTLE_SECONDS = 8;
/** 目前曲子至少播這麼久才會因情境改變而中途換曲 */
export const MIN_PLAY_SECONDS = 45;
/** 剩不到這麼久就讓它自然播完 */
export const LET_FINISH_SECONDS = 25;

/** 起飛爬升到這個離地高度（英尺）後改用巡航曲；降到較低的門檻才算回到地面情境 */
const CRUISE_ENTER_AGL_FT = 6000;
const CRUISE_EXIT_AGL_FT = 1500;

/** 依燈光時段與離地高度判斷情境；previous 用來在兩個高度門檻之間維持原情境 */
export function musicMood(isNight: boolean, aglFeet: number, previous: MusicMood | null): MusicMood {
  if (isNight) return 'night';
  if (previous === 'cruise') return aglFeet < CRUISE_EXIT_AGL_FT ? 'ground' : 'cruise';
  return aglFeet > CRUISE_ENTER_AGL_FT ? 'cruise' : 'ground';
}

/** 挑下一首：依情境順序，避開剛播完的曲子與載入失敗的曲子；全部失敗時回傳 null */
export function nextTrack(
  mood: MusicMood,
  last: MusicTrackId | null,
  failed: ReadonlySet<string> = new Set(),
): MusicTrackId | null {
  const usable = MOOD_PLAYLISTS[mood].filter((id) => !failed.has(id));
  return usable.find((id) => id !== last) ?? usable[0] ?? null;
}

/** 情境改變後是否要中途換曲（日夜交替才中途換；地面與巡航之間等曲子自然播完） */
export function shouldSwitch(s: {
  playingFor: MusicMood;
  mood: MusicMood;
  moodAgeSec: number;
  elapsedSec: number;
  remainingSec: number;
}): boolean {
  if (s.playingFor === s.mood) return false;
  if ((s.playingFor === 'night') === (s.mood === 'night')) return false;
  return s.moodAgeSec >= MOOD_SETTLE_SECONDS && s.elapsedSec >= MIN_PLAY_SECONDS && s.remainingSec > LET_FINISH_SECONDS;
}
