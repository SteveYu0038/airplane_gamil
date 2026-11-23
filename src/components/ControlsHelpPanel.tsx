import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Keyboard } from 'lucide-react';

interface KeyRow {
  keys: string;
  desc: string;
}

const KEY_MAPPINGS: KeyRow[] = [
  { keys: 'W / S', desc: '調整目標油門（N1% 平滑爬升）' },
  { keys: '↓ / ↑', desc: '拉桿仰頭 / 推桿俯衝' },
  { keys: '← / →', desc: '向左 / 向右滾轉' },
  { keys: 'A / D', desc: '方向舵偏航 / 地面前輪轉向' },
  { keys: 'F', desc: '切換襟翼（0 / 1 / 2 / FULL）' },
  { keys: 'G', desc: '收放起落架（離地後可收起）' },
  { keys: 'B', desc: '啟動機輪煞車（地面生效）' },
  { keys: 'C', desc: '切換攝影機視角' },
  { keys: 'R', desc: '重置客機至跑道 36 起點' },
];

export const ControlsHelpPanel: React.FC = () => {
  // Collapsed by default to keep HUD uncluttered and guarantee zero overlap on narrow viewports
  const [expanded, setExpanded] = useState(false);

  return (
    <aside
      className="fixed bottom-3 left-3 z-20 pointer-events-auto"
      aria-label="鍵盤操作說明"
    >
      <div
        className={`bg-[#06181e]/88 border border-emerald-400/45 text-emerald-100 shadow-lg ${
          expanded ? 'w-[264px]' : 'w-auto'
        }`}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-expanded={expanded}
          onClick={(e) => {
            e.currentTarget.blur();
            setExpanded((prev) => !prev);
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-semibold tracking-wide text-emerald-200 hover:bg-emerald-950/60 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className="flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
            <span>操作說明</span>
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
        </button>

        {expanded && (
          <div className="px-3 pb-3 pt-1.5 border-t border-emerald-500/25 space-y-1.5 text-xs">
            {KEY_MAPPINGS.map((row) => (
              <div
                key={row.keys}
                className="flex items-center justify-between gap-2 leading-snug"
              >
                <kbd className="px-1.5 py-0.5 bg-[#0a2630] border border-emerald-400/40 text-[11px] font-telemetry font-semibold text-cyan-200 whitespace-nowrap shrink-0">
                  {row.keys}
                </kbd>
                <span className="text-emerald-100/90 text-right">{row.desc}</span>
              </div>
            ))}
            <p className="pt-1.5 mt-1 border-t border-emerald-500/20 text-[11px] text-emerald-300/75 leading-relaxed">
              繞機視角可用滑鼠左鍵拖曳旋轉、滾輪縮放距離。
            </p>
          </div>
        )}
      </div>
    </aside>
  );
};
