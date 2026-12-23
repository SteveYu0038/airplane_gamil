import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ChevronUp, Circle, Flag, ListChecks, Navigation, Play, RotateCcw, Target, Trophy, X } from 'lucide-react';
import type { FlightEngine } from '../scene/FlightEngine';
import { AIRCRAFT_CATALOG, type BuiltInAircraftId } from '../sim/aircraftCatalog';
import { formatClock } from '../game/missions/missionRunner';
import { loadMissionRecords, recordWithBest, saveMissionResult, type MissionRecords } from '../game/missions/missionRecords';
import { nextTutorialMission, orderMissionsForMenu } from '../game/missions/missionCatalog';
import {
  DIFFICULTY_LABELS,
  type MissionDefinition,
  type MissionDifficulty,
  type MissionGrade,
  type MissionHudState,
  type MissionResult,
} from '../game/missions/missionTypes';

// 任務介面：任務選單（J）、進行中的任務面板（左上角）、結算畫面。
// 每 100 ms 向引擎讀取任務狀態快照；任務邏輯全部在 MissionRunner，這裡只負責顯示與按鈕。

export type MissionMenuKind = 'missions' | 'tutorial';

interface MissionLayerProps {
  engineRef: React.RefObject<FlightEngine | null>;
  /** 開啟中的選單；由遊戲外殼控制（開啟時暫停） */
  menu: MissionMenuKind | null;
  /** 是否在飛行畫面（主選單時不顯示任務面板） */
  inFlight: boolean;
  aircraftId: BuiltInAircraftId;
  busy: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onStartMission: (id: string, aircraftId: BuiltInAircraftId) => void;
}

/** 教學預設機型 */
const TUTORIAL_AIRCRAFT: BuiltInAircraftId = 'a320neo';

const POLL_MS = 100;
/** 提示文字在面板上停留的秒數 */
const PROMPT_VISIBLE_SEC = 8;

const DIFFICULTY_STYLES: Record<MissionDifficulty, string> = {
  intro: 'border-emerald-400/70 text-emerald-200',
  easy: 'border-cyan-400/70 text-cyan-200',
  medium: 'border-amber-400/70 text-amber-200',
  hard: 'border-rose-400/70 text-rose-200',
};

const GRADE_STYLES: Record<MissionGrade, string> = {
  S: 'text-fuchsia-300',
  A: 'text-emerald-300',
  B: 'text-cyan-300',
  C: 'text-amber-300',
  D: 'text-rose-300',
};

function formatDistance(m: number): string {
  if (m >= 10000) return `${(m / 1000).toFixed(0)} km`;
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m)} m`;
}

const fmtFt = (n: number) => Math.round(n).toLocaleString('en-US');

/** 按鈕點擊後移除焦點，避免空白鍵等飛行按鍵誤觸按鈕 */
function blurAfter(fn: () => void) {
  return (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    fn();
  };
}

export const MissionLayer: React.FC<MissionLayerProps> = ({ engineRef, menu, inFlight, aircraftId, busy, onOpenMenu, onCloseMenu, onStartMission }) => {
  const [hud, setHud] = useState<MissionHudState | null>(null);
  const [records, setRecords] = useState<MissionRecords>(() => loadMissionRecords());
  const [newBest, setNewBest] = useState(false);
  const savedResultRef = useRef<MissionResult | null>(null);

  const getCatalog = useCallback((id: BuiltInAircraftId) => engineRef.current?.getMissionCatalog(id) ?? [], [engineRef]);

  // 輪詢任務狀態；引擎建立後訂閱結算事件，在結果產生當下保存紀錄
  // （若只靠輪詢，結算後 100 ms 內按 R 重新開始會清掉結果而漏存）
  useEffect(() => {
    let subscribedEngine: FlightEngine | null = null;
    let unsubscribe: (() => void) | null = null;
    const persist = () => {
      const r = subscribedEngine?.missions.getResult();
      if (!r || savedResultRef.current === r) return;
      savedResultRef.current = r;
      const saved = saveMissionResult(r);
      setRecords(saved.records);
      setNewBest(saved.isNewBest);
    };
    let lastSig = '';
    const id = window.setInterval(() => {
      const engine = engineRef.current;
      if (!engine) return;
      if (engine !== subscribedEngine) {
        unsubscribe?.();
        subscribedEngine = engine;
        const offDone = engine.events.on('missionCompleted', persist);
        const offFail = engine.events.on('missionFailed', persist);
        unsubscribe = () => {
          offDone();
          offFail();
        };
      }
      const next = engine.missions.getHudState();
      const g = next.guidance;
      const p = next.prompt;
      const sig = `${next.status}|${next.missionId ?? ''}|${next.activeIndex}|${Math.floor(next.elapsedSec)}|${g?.label ?? ''}|${g ? Math.round(g.distanceM / 20) : -1}|${next.progress !== null ? Math.round(next.progress * 100) : -1}|${p?.text ?? ''}|${p ? Math.floor(p.ageSec) : -1}|${next.result?.score ?? -1}`;
      if (sig !== lastSig) {
        lastSig = sig;
        setHud(next);
      }
      document.body.dataset.mission = next.status === 'idle' ? 'none' : `${next.missionId}:${next.status}`;
    }, POLL_MS);
    return () => {
      window.clearInterval(id);
      unsubscribe?.();
      delete document.body.dataset.mission;
    };
  }, [engineRef]);

  const status = hud?.status ?? 'idle';
  const menuOpen = menu !== null;

  return (
    <>
      {inFlight && status === 'idle' && !menuOpen && (
        <button
          type="button"
          tabIndex={-1}
          onClick={blurAfter(onOpenMenu)}
          data-testid="mission-open"
          className="fixed top-[92px] left-3 z-20 pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 bg-[#1a0a1c]/85 border border-fuchsia-400/60 text-fuchsia-100 text-xs font-semibold tracking-wide hover:bg-fuchsia-950/70 cursor-pointer whitespace-nowrap"
        >
          <Flag className="w-3.5 h-3.5 text-fuchsia-300" />
          飛行任務
          <kbd className="ml-1 px-1 border border-fuchsia-400/50 text-[10px] font-telemetry text-fuchsia-200/90">J</kbd>
        </button>
      )}

      {inFlight && status === 'active' && hud && (
        <MissionTracker hud={hud} onAbort={() => engineRef.current?.abortMission()} onRestart={() => engineRef.current?.resetAircraft()} />
      )}

      {inFlight && status === 'completed' && hud?.result && !menuOpen && (
        <MissionResultPanel
          title={hud.title}
          result={hud.result}
          best={recordWithBest(records[hud.result.missionId])}
          newBest={newBest}
          onRetry={() => engineRef.current?.resetAircraft()}
          onMenu={onOpenMenu}
          onClose={() => engineRef.current?.clearMission()}
        />
      )}

      {menu && (
        <MissionMenu
          key={menu}
          kind={menu}
          getCatalog={getCatalog}
          currentAircraftId={aircraftId}
          records={records}
          activeId={status === 'active' ? (hud?.missionId ?? null) : null}
          busy={busy}
          onStart={(id, craft) => {
            setNewBest(false);
            onStartMission(id, craft);
          }}
          onClose={onCloseMenu}
        />
      )}
    </>
  );
};

// ---------------------------------------------------------------------------
// 進行中的任務面板
// ---------------------------------------------------------------------------

const MissionTracker: React.FC<{ hud: MissionHudState; onAbort: () => void; onRestart: () => void }> = ({ hud, onAbort, onRestart }) => {
  // 預設只顯示目前目標，避免遮住左側速度帶；可展開完整目標清單
  const [expanded, setExpanded] = useState(false);
  const g = hud.guidance;
  const prompt = hud.prompt && hud.prompt.ageSec < PROMPT_VISIBLE_SEC ? hud.prompt : null;
  const altColor =
    g?.altitudeStatus === 'low' || g?.altitudeStatus === 'high' ? 'text-amber-300' : g?.altitudeStatus === 'ok' ? 'text-emerald-300' : 'text-emerald-200/80';
  let altText = '';
  if (g?.minFt !== null && g?.minFt !== undefined && g.maxFt !== null) altText = `${fmtFt(g.minFt)}–${fmtFt(g.maxFt)} ft`;
  else if (g?.minFt !== null && g?.minFt !== undefined) altText = `≥ ${fmtFt(g.minFt)} ft`;
  else if (g?.maxFt !== null && g?.maxFt !== undefined) altText = `≤ ${fmtFt(g.maxFt)} ft`;
  const total = hud.objectives.length;
  const current = hud.objectives[hud.activeIndex];

  return (
    <aside
      className="fixed top-[92px] left-3 z-20 w-[248px] pointer-events-auto bg-[#12081a]/86 border border-fuchsia-400/55 text-fuchsia-50 shadow-lg"
      aria-label="任務進度"
      data-testid="mission-tracker"
    >
      <div className="flex items-center justify-between gap-2 px-2.5 py-1 border-b border-fuchsia-400/30">
        <div className="min-w-0">
          <div className="text-[10px] tracking-widest text-fuchsia-300/80 font-telemetry">
            MISSION · {formatClock(hud.elapsedSec)} · {Math.min(hud.activeIndex + 1, total)}/{total}
          </div>
          <div className="text-xs font-semibold truncate">{hud.title}</div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            tabIndex={-1}
            onClick={blurAfter(() => setExpanded((v) => !v))}
            title={expanded ? '只顯示目前目標' : '顯示全部目標'}
            aria-label={expanded ? '只顯示目前目標' : '顯示全部目標'}
            aria-expanded={expanded}
            className="p-1 border border-fuchsia-400/40 hover:bg-fuchsia-950/70 cursor-pointer"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ListChecks className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={blurAfter(onRestart)}
            title="重新開始（R）"
            aria-label="重新開始任務"
            className="p-1 border border-fuchsia-400/40 hover:bg-fuchsia-950/70 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={blurAfter(onAbort)}
            title="放棄任務"
            aria-label="放棄任務"
            className="p-1 border border-fuchsia-400/40 hover:bg-fuchsia-950/70 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {expanded ? (
        <ol className="px-2.5 py-1.5 space-y-0.5 text-[11px] leading-snug max-h-[40vh] overflow-y-auto">
          {hud.objectives.map((o, i) => (
            <li
              key={i}
              className={`flex items-start gap-1.5 ${
                o.state === 'done' ? 'text-fuchsia-200/45 line-through' : o.state === 'active' ? 'text-white font-semibold' : 'text-fuchsia-100/60'
              }`}
            >
              {o.state === 'done' ? (
                <CheckCircle2 className="w-3 h-3 mt-[2px] shrink-0 text-emerald-400/70" />
              ) : o.state === 'active' ? (
                <Target className="w-3 h-3 mt-[2px] shrink-0 text-fuchsia-300" />
              ) : (
                <Circle className="w-3 h-3 mt-[2px] shrink-0 text-fuchsia-300/40" />
              )}
              <span>{o.text}</span>
            </li>
          ))}
        </ol>
      ) : (
        current && (
          <div className="flex items-start gap-1.5 px-2.5 py-1 text-[11px] leading-snug text-white font-semibold" data-testid="mission-objective">
            <Target className="w-3 h-3 mt-[2px] shrink-0 text-fuchsia-300" />
            <span className="line-clamp-2">{current.text}</span>
          </div>
        )
      )}

      {g && (
        <div className="px-2.5 py-1 border-t border-fuchsia-400/30 text-[11px] font-telemetry" data-testid="mission-guidance">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 shrink-0 rounded-full border border-fuchsia-400/50 flex items-center justify-center">
              <Navigation
                className="w-5 h-5 text-fuchsia-300 transition-transform duration-100"
                style={{ transform: `rotate(${g.relativeBearingDeg - 45}deg)` }}
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-fuchsia-100 truncate font-sans font-semibold">{g.label}</div>
              <div className="text-fuchsia-200/90">
                {formatDistance(g.distanceM)} · BRG {String(Math.round(g.bearingDeg) % 360).padStart(3, '0')}°
                {g.etaSec !== null && <span className="text-fuchsia-200/60"> · {formatClock(g.etaSec)}</span>}
              </div>
              {altText && <div className={altColor}>ALT {altText}{g.altitudeStatus === 'low' ? ' ↑' : g.altitudeStatus === 'high' ? ' ↓' : ''}</div>}
            </div>
          </div>
          {hud.progress !== null && (
            <div className="mt-1.5 h-1.5 bg-fuchsia-950/80 border border-fuchsia-400/30" aria-label="環繞進度">
              <div className="h-full bg-fuchsia-400" style={{ width: `${Math.round(hud.progress * 100)}%` }} />
            </div>
          )}
        </div>
      )}

      {/* 保持目標（hold）沒有航點導引，進度條獨立顯示 */}
      {!g && hud.progress !== null && (
        <div className="px-2.5 py-1.5 border-t border-fuchsia-400/30" data-testid="mission-hold-progress">
          <div className="h-1.5 bg-fuchsia-950/80 border border-fuchsia-400/30" aria-label="保持進度">
            <div className="h-full bg-fuchsia-400" style={{ width: `${Math.round(hud.progress * 100)}%` }} />
          </div>
        </div>
      )}

      {prompt && (
        <div
          className={`px-2.5 py-1 border-t text-[11px] leading-snug line-clamp-2 ${
            prompt.priority === 'warning' ? 'border-amber-400/50 text-amber-100 bg-amber-950/40' : 'border-fuchsia-400/30 text-fuchsia-100/90'
          }`}
          role="status"
          data-testid="mission-prompt"
        >
          {prompt.text}
        </div>
      )}
    </aside>
  );
};

// ---------------------------------------------------------------------------
// 任務選單
// ---------------------------------------------------------------------------

const MissionMenu: React.FC<{
  kind: MissionMenuKind;
  getCatalog: (aircraftId: BuiltInAircraftId) => MissionDefinition[];
  currentAircraftId: BuiltInAircraftId;
  records: MissionRecords;
  activeId: string | null;
  busy: boolean;
  onStart: (id: string, aircraftId: BuiltInAircraftId) => void;
  onClose: () => void;
}> = ({ kind, getCatalog, currentAircraftId, records, activeId, busy, onStart, onClose }) => {
  const [aircraftId, setAircraftId] = useState<BuiltInAircraftId>(kind === 'tutorial' ? TUTORIAL_AIRCRAFT : currentAircraftId);
  // 新手教學排最前；尚未有進行中任務時預設選取下一課
  const catalog = useMemo(() => {
    const list = orderMissionsForMenu(getCatalog(aircraftId));
    return kind === 'tutorial' ? list.filter((m) => m.tutorialStep !== undefined) : list;
  }, [aircraftId, kind, getCatalog]);
  const nextLesson = useMemo(() => nextTutorialMission(catalog, (id) => records[id]?.completions ?? 0), [catalog, records]);
  const [selectedId, setSelectedId] = useState<string | null>(activeId ?? nextLesson?.id ?? catalog[0]?.id ?? null);
  const selected = catalog.find((m) => m.id === selectedId) ?? null;
  const title = kind === 'tutorial' ? '教學' : '飛行任務';

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="mission-menu"
      onClick={onClose}
    >
      <div
        className="w-[min(860px,calc(100vw-24px))] max-h-[88vh] flex flex-col bg-[#0c0712]/96 border border-fuchsia-400/50 text-fuchsia-50 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-fuchsia-400/30">
          <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-fuchsia-200">
            <Flag className="w-4 h-4" /> {title}
            <span className="text-[11px] font-normal text-fuchsia-200/75">
              {kind === 'tutorial' ? '依序練習起飛、操控、起落航線與進場' : '開始後飛機會移到任務起點'}
            </span>
          </h2>
          <button type="button" tabIndex={-1} onClick={onClose} aria-label="關閉任務選單" className="p-1 border border-fuchsia-400/40 hover:bg-fuchsia-950/70 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {catalog.length === 0 ? (
          <p className="p-6 text-sm text-fuchsia-100/80">目前沒有可用的任務（世界資料可能尚未載入）。</p>
        ) : (
          <div className="flex flex-col sm:flex-row min-h-0 flex-1">
            <ul className="sm:w-[46%] overflow-y-auto border-b sm:border-b-0 sm:border-r border-fuchsia-400/25 max-h-[34vh] sm:max-h-none">
              {catalog.map((m) => {
                const rec = records[m.id];
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setSelectedId(m.id)}
                      onDoubleClick={() => onStart(m.id, aircraftId)}
                      data-testid={`mission-item-${m.id}`}
                      className={`w-full text-left px-3.5 py-2.5 border-b border-fuchsia-400/15 cursor-pointer transition-colors ${
                        m.id === selectedId ? 'bg-fuchsia-900/35' : 'hover:bg-fuchsia-950/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold">{m.title}</span>
                        {recordWithBest(rec) ? (
                          <span className={`text-sm font-bold font-telemetry ${GRADE_STYLES[rec.bestGrade]}`}>{rec.bestGrade}</span>
                        ) : rec && rec.completions > 0 ? (
                          <span className="text-[11px] text-fuchsia-200/85">重試完成</span>
                        ) : (
                          <span className="text-[10px] text-fuchsia-200/40">未完成</span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px]">
                        {m.tutorialStep !== undefined && (
                          <span className="px-1.5 border border-cyan-400/60 text-cyan-200 bg-cyan-500/10" data-tutorial-step={m.tutorialStep}>
                            教學 {m.tutorialStep}
                          </span>
                        )}
                        <span className={`px-1.5 border ${DIFFICULTY_STYLES[m.difficulty]}`}>{DIFFICULTY_LABELS[m.difficulty]}</span>
                        <span className="text-fuchsia-200/60">約 {m.estMinutes} 分鐘</span>
                        {m.id === nextLesson?.id && m.id !== activeId && <span className="text-cyan-300">建議下一課</span>}
                        {m.id === activeId && <span className="text-fuchsia-300">進行中</span>}
                        {m.aircraftNote && (
                          <span className="px-1.5 border border-amber-400/60 text-amber-200" title={m.aircraftNote}>
                            機型提醒
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>

            {selected && (
              <div className="flex flex-1 min-h-0 flex-col">
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
                <div>
                  <h3 className="text-base font-semibold text-white">{selected.title}</h3>
                  <p className="mt-1 text-fuchsia-100/85 leading-relaxed">{selected.summary}</p>
                  {selected.aircraftNote && (
                    <p className="mt-1.5 px-2 py-1 border border-amber-400/60 bg-amber-500/10 text-amber-100" data-testid="mission-aircraft-note">
                      機型提醒：{selected.aircraftNote}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fuchsia-200/75">
                  <span>起點：{selected.start.label}</span>
                  <span>難度：{DIFFICULTY_LABELS[selected.difficulty]}</span>
                  {selected.parTimeSec && <span>標準時間：{formatClock(selected.parTimeSec)}</span>}
                  {recordWithBest(records[selected.id]) ? (
                    <span>
                      最佳：{records[selected.id].bestScore} 分（{records[selected.id].bestGrade}，{formatClock(records[selected.id].bestTimeSec)}）
                    </span>
                  ) : null}
                </div>
                <section>
                  <h4 className="text-[11px] font-medium text-fuchsia-300/90 mb-1">任務簡報</h4>
                  <ul className="list-disc pl-4 space-y-1 text-fuchsia-50/85 leading-relaxed">
                    {selected.briefing.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </section>
                <section>
                  <h4 className="text-[11px] font-medium text-fuchsia-300/90 mb-1">目標</h4>
                  <ol className="list-decimal pl-4 space-y-0.5 text-fuchsia-50/85">
                    {selected.objectives.map((o, i) => (
                      <li key={i}>{o.text}</li>
                    ))}
                  </ol>
                </section>
                <p className="text-[10px] text-fuchsia-200/55 leading-relaxed">
                  評分：飛行品質（超速、失速、機尾觸地、超過標準時間扣分）與落地品質（下沉率、接地點、中心線、姿態）。任務中按 R 重新開始。
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-fuchsia-400/25 px-4 py-3">
                <label className="flex items-center gap-2 text-xs text-fuchsia-100">
                  使用機型
                  <select
                    value={aircraftId}
                    onChange={(e) => setAircraftId(e.currentTarget.value as BuiltInAircraftId)}
                    data-testid="mission-aircraft"
                    className="border border-fuchsia-400/45 bg-[#12081a] px-2 py-1 text-fuchsia-50 cursor-pointer"
                  >
                    {AIRCRAFT_CATALOG.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.shortName}
                        {a.id === TUTORIAL_AIRCRAFT && kind === 'tutorial' ? '（建議）' : a.id === currentAircraftId ? '（目前）' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={blurAfter(() => onStart(selected.id, aircraftId))}
                  data-testid="mission-start"
                  className="flex items-center gap-1.5 px-5 py-2 bg-fuchsia-400 text-[#12081a] text-sm font-bold hover:bg-fuchsia-300 cursor-pointer disabled:opacity-60"
                >
                  <Play className="w-4 h-4" /> {busy ? '準備中…' : selected.id === activeId ? '重新開始任務' : kind === 'tutorial' ? '開始這一課' : '開始任務'}
                </button>
              </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 結算畫面
// ---------------------------------------------------------------------------

const MissionResultPanel: React.FC<{
  title: string;
  result: MissionResult;
  /** 正式成績；沒有時為 null */
  best: MissionRecords[string] | null;
  newBest: boolean;
  onRetry: () => void;
  onMenu: () => void;
  onClose: () => void;
}> = ({ title, result, best, newBest, onRetry, onMenu, onClose }) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/45 pointer-events-auto" role="dialog" aria-modal="true" aria-label="任務結算" data-testid="mission-result">
    <div className="w-[min(460px,calc(100vw-24px))] max-h-[88vh] overflow-y-auto bg-[#0c0712]/96 border border-fuchsia-400/50 text-fuchsia-50 shadow-2xl">
      <div className="px-4 py-3 border-b border-fuchsia-400/30">
        <div className="text-[10px] tracking-widest text-fuchsia-300/80">MISSION COMPLETE</div>
        <h2 className="text-base font-semibold">{title}</h2>
      </div>

      <div className="px-4 py-3 flex items-center gap-4 border-b border-fuchsia-400/20">
        <div className={`text-5xl font-bold font-telemetry ${GRADE_STYLES[result.grade]}`} data-testid="mission-grade">
          {result.grade}
        </div>
        <div className="text-xs space-y-0.5">
          <div className="text-lg font-semibold">
            {result.score} <span className="text-xs font-normal text-fuchsia-200/70">/ 100 分</span>
          </div>
          <div className="text-fuchsia-200/75">用時 {formatClock(result.elapsedSec)}</div>
          {result.retries > 0 && (
            <div className="text-amber-200" data-testid="mission-retried">
              由檢查點重試 {result.retries} 次，不列入最佳紀錄
            </div>
          )}
          {newBest && (
            <div className="flex items-center gap-1 text-amber-300">
              <Trophy className="w-3.5 h-3.5" /> 新紀錄！
            </div>
          )}
          {best && !newBest && (
            <div className="text-fuchsia-200/60">
              最佳 {best.bestScore} 分（{best.bestGrade}）
            </div>
          )}
        </div>
      </div>

      {result.landing && (
        <section className="px-4 py-2.5 border-b border-fuchsia-400/20 text-xs">
          <h3 className="flex items-center justify-between text-[11px] font-medium text-fuchsia-300/90 mb-1">
            <span>落地評分</span>
            <span className={`font-telemetry ${GRADE_STYLES[result.landing.grade]}`}>
              {result.landing.total} 分 · {result.landing.grade}
            </span>
          </h3>
          <table className="w-full text-[11px]">
            <tbody>
              {result.landing.items.map((it) => (
                <tr key={it.label} className="border-b border-fuchsia-400/10 last:border-0">
                  <td className="py-0.5 text-fuchsia-100/85">{it.label}</td>
                  <td className="py-0.5 text-fuchsia-200/70 font-telemetry">{it.value}</td>
                  <td className="py-0.5 text-right font-telemetry">{it.max > 0 ? `${it.points}/${it.max}` : it.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1.5 text-fuchsia-100/80 leading-relaxed">{result.landing.remark}</p>
        </section>
      )}

      <section className="px-4 py-2.5 border-b border-fuchsia-400/20 text-xs">
        <h3 className="flex items-center justify-between text-[11px] font-medium text-fuchsia-300/90 mb-1">
          <span>飛行品質</span>
          <span className="font-telemetry">{result.qualityScore} 分</span>
        </h3>
        {result.penalties.length === 0 ? (
          <p className="text-fuchsia-100/70">無違規紀錄。</p>
        ) : (
          <ul className="space-y-0.5 text-[11px]">
            {result.penalties.map((p, i) => (
              <li key={i} className="flex justify-between text-amber-100/85">
                <span>{p.label}</span>
                <span className="font-telemetry">−{p.points}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="px-4 py-3 flex flex-wrap gap-2">
        <button type="button" tabIndex={-1} onClick={blurAfter(onRetry)} data-testid="mission-retry" className="flex items-center gap-1.5 px-3 py-1.5 bg-fuchsia-500 text-[#12081a] text-xs font-semibold hover:bg-fuchsia-400 cursor-pointer">
          <RotateCcw className="w-3.5 h-3.5" /> 重新挑戰（R）
        </button>
        <button type="button" tabIndex={-1} onClick={blurAfter(onMenu)} className="flex items-center gap-1.5 px-3 py-1.5 border border-fuchsia-400/60 text-xs hover:bg-fuchsia-950/70 cursor-pointer">
          <Flag className="w-3.5 h-3.5" /> 選擇任務（J）
        </button>
        <button type="button" tabIndex={-1} onClick={blurAfter(onClose)} data-testid="mission-close" className="flex items-center gap-1.5 px-3 py-1.5 border border-fuchsia-400/40 text-xs text-fuchsia-100/80 hover:bg-fuchsia-950/70 cursor-pointer">
          自由飛行
        </button>
      </div>
    </div>
  </div>
);
