import type { MissionGrade, MissionResult } from './missionTypes';

// 任務最佳紀錄（瀏覽器 localStorage）。無法存取儲存空間時（隱私模式等）只在本次遊戲中保留。

export const MISSION_RECORDS_STORAGE_KEY = 'airplane-gamil.missionRecords';
const RECORDS_VERSION = 1;

export interface MissionRecord {
  bestScore: number;
  bestGrade: MissionGrade;
  /** 最佳得分那一次的用時（秒） */
  bestTimeSec: number;
  completions: number;
  /** 由檢查點重試後完成的次數（含在 completions 內），不列入最佳成績 */
  retryCompletions: number;
  attempts: number;
}

/** 有正式成績（至少一次未使用檢查點的完成）時回傳該紀錄，否則為 null */
export function recordWithBest(r: MissionRecord | undefined): MissionRecord | null {
  return r !== undefined && r.completions > r.retryCompletions ? r : null;
}

export type MissionRecords = Record<string, MissionRecord>;

const GRADES: readonly MissionGrade[] = ['S', 'A', 'B', 'C', 'D'];

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** 驗證並清理讀到的資料（欄位錯誤的紀錄直接略過） */
export function sanitizeRecords(raw: unknown): MissionRecords {
  const out: MissionRecords = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, r] of Object.entries(raw as Record<string, unknown>)) {
    if (!r || typeof r !== 'object') continue;
    const rec = r as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    const bestScore = num(rec.bestScore);
    const bestTimeSec = num(rec.bestTimeSec);
    const completions = num(rec.completions);
    const retryCompletions = num(rec.retryCompletions) ?? 0; // 舊紀錄沒有此欄位
    const attempts = num(rec.attempts);
    const bestGrade = GRADES.includes(rec.bestGrade as MissionGrade) ? (rec.bestGrade as MissionGrade) : null;
    if (bestScore === null || bestTimeSec === null || completions === null || attempts === null || !bestGrade) continue;
    out[id] = { bestScore: Math.min(100, bestScore), bestGrade, bestTimeSec, completions, retryCompletions: Math.min(completions, retryCompletions), attempts };
  }
  return out;
}

let memory: MissionRecords | null = null;

export function loadMissionRecords(): MissionRecords {
  if (memory) return { ...memory };
  const s = storage();
  let records: MissionRecords = {};
  try {
    const text = s?.getItem(MISSION_RECORDS_STORAGE_KEY);
    if (text) {
      const parsed = JSON.parse(text) as { version?: number; records?: unknown };
      if (parsed?.version === RECORDS_VERSION) records = sanitizeRecords(parsed.records);
    }
  } catch {
    records = {};
  }
  memory = records;
  return { ...records };
}

/** 合併一次任務結果；回傳更新後的紀錄與是否刷新最佳成績 */
export function mergeMissionResult(
  records: MissionRecords,
  result: MissionResult,
): { records: MissionRecords; isNewBest: boolean } {
  const prev = records[result.missionId];
  const next: MissionRecord = prev
    ? { ...prev, attempts: prev.attempts + 1 }
    : { bestScore: 0, bestGrade: 'D', bestTimeSec: 0, completions: 0, retryCompletions: 0, attempts: 1 };
  const best = recordWithBest(prev);
  let isNewBest = false;
  if (result.success) {
    next.completions += 1;
    if (result.retries > 0) {
      next.retryCompletions += 1;
    } else if (!best || result.score > best.bestScore) {
      isNewBest = true;
      next.bestScore = result.score;
      next.bestGrade = result.grade;
      next.bestTimeSec = Math.round(result.elapsedSec);
    }
  }
  return { records: { ...records, [result.missionId]: next }, isNewBest };
}

export function saveMissionResult(result: MissionResult): { records: MissionRecords; isNewBest: boolean } {
  const merged = mergeMissionResult(loadMissionRecords(), result);
  memory = merged.records;
  try {
    storage()?.setItem(MISSION_RECORDS_STORAGE_KEY, JSON.stringify({ version: RECORDS_VERSION, records: merged.records }));
  } catch {
    // 儲存失敗時保留在記憶體
  }
  return merged;
}
