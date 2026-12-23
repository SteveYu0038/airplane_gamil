import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Keyboard, X } from 'lucide-react';

interface KeyRow {
  keys: string;
  desc: string;
}

const KEY_MAPPINGS: KeyRow[] = [
  { keys: 'W / S', desc: '油門桿增加 / 減少（引擎轉速會延遲跟上）' },
  { keys: '↓ / ↑', desc: '拉桿 / 推桿（放手保持航跡）' },
  { keys: '← / →', desc: '滾轉率指令（放手保持坡度）' },
  { keys: 'A / D', desc: '方向舵 / 地面前輪轉向' },
  { keys: 'F / V', desc: '襟翼放下一段 / 收上一段' },
  { keys: 'G', desc: '收放起落架（輪上有重量時無法收起）' },
  { keys: '/', desc: '空中減速板展開 / 收回' },
  { keys: 'B', desc: '機輪煞車（按住；作用中的自動煞車會解除）' },
  { keys: 'Q', desc: '反推力（按住；僅地面且油門慢車，約 70 KT 以下建議放開）' },
  { keys: 'K', desc: '自動煞車 OFF / LO / MED / MAX（落地或中止起飛時作用）' },
  { keys: 'L', desc: '切換飛控律：正常律 / 直接律' },
  { keys: 'C', desc: '切換視角（追蹤 / 駕駛艙 / 繞機）' },
  { keys: 'T', desc: '塔台無線電選單（數字鍵選擇；航管等待複誦時 1～3 回應）；開啟語音指令時按住說話' },
  { keys: 'H', desc: '重複目前的「下一步」指引' },
  { keys: 'R', desc: '重置至出發跑道頭（任務中：重新開始任務）' },
  { keys: 'P', desc: '切換手動駕駛 / 自動駕駛模式（大幅壓推桿超過 0.35s 亦可接管）' },
  { keys: 'O', desc: '自動駕駛一鍵進場與降落' },
  { keys: 'I', desc: '開關手動飛行輔助（操作按鍵提示、3D 進場廊道與航向引導）' },
  { keys: 'Y', desc: '切換 AR 飛行指引：關閉／精簡／完整（飛行路徑向量、地平線、航點、跑道外框）' },
  { keys: '= / -', desc: '時間加速 1× → 2× → 4× / 調回（離地 3,000 呎以下、距目的地 25 公里內或失速警告時自動回 1×）' },
  { keys: 'Esc', desc: '暫停選單 / 關閉目前的面板（面板開啟時自動暫停）' },
  { keys: 'U', desc: '起飛前設定（機型、起飛地點、天候、時段、難度）' },
  { keys: 'J', desc: '飛行任務選單' },
  { keys: 'M', desc: '開關全景地圖（點選機場或地標設為目的地）' },
  { keys: 'N', desc: '小地圖切換北方朝上 / 航向朝上' },
];

const GAMEPAD_MAPPINGS: KeyRow[] = [
  { keys: '左搖桿', desc: '俯仰與滾轉' },
  { keys: '右搖桿 X / LB RB', desc: '方向舵' },
  { keys: 'RT / LT', desc: '油門增加 / 減少（地面慢車時 LT 壓深 = 反推力）' },
  { keys: '十字左', desc: '自動煞車檔位' },
  { keys: 'A', desc: '機輪煞車' },
  { keys: 'B', desc: '減速板' },
  { keys: 'X', desc: '起落架' },
  { keys: 'Y / 十字下 / 十字上', desc: '襟翼放下 / 放下 / 收上' },
  { keys: '飛行搖桿', desc: '桿 = 俯仰滾轉、扭轉 = 方向舵、油門軸 = 油門桿' },
];

/** 按鍵與手把對照表 */
const ControlsList: React.FC = () => (
  <>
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
    <p className="pt-1.5 mt-1 border-t border-emerald-500/20 text-[11px] font-semibold text-cyan-200/90">
      遊戲手把 / 飛行搖桿
    </p>
    {GAMEPAD_MAPPINGS.map((row) => (
      <div key={row.keys} className="flex items-center justify-between gap-2 leading-snug">
        <kbd className="px-1.5 py-0.5 bg-[#0a2630] border border-emerald-400/40 text-[11px] font-telemetry font-semibold text-cyan-200 whitespace-nowrap shrink-0">
          {row.keys}
        </kbd>
        <span className="text-emerald-100/90 text-right">{row.desc}</span>
      </div>
    ))}
    <p className="pt-1.5 mt-1 border-t border-emerald-500/20 text-[11px] text-emerald-300/75 leading-relaxed">
      插上手把後按任一鍵即可啟用。繞機視角可用滑鼠左鍵拖曳旋轉、滾輪縮放距離。駕駛艙視角按住滑鼠右鍵拖曳可轉頭環視（未開啟滑鼠飛行時左鍵亦可），放開後自動回正；滾輪調整視野寬窄。
    </p>
  </>
);

/** 主選單與暫停選單開啟的操作說明 */
export const ControlsHelpDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div
    className="fixed inset-0 z-40 flex items-center justify-center bg-[#030d12]/70 p-4 pointer-events-auto"
    role="dialog"
    aria-modal="true"
    aria-label="操作說明"
    data-testid="controls-dialog"
  >
    <div className="flex max-h-full w-full max-w-[560px] flex-col border border-emerald-400/50 bg-[#051419]/96 text-emerald-100 shadow-2xl">
      <header className="flex items-center justify-between border-b border-emerald-400/30 px-4 py-2.5">
        <h2 className="text-lg font-bold text-emerald-50">操作說明</h2>
        <button type="button" autoFocus onClick={onClose} aria-label="關閉操作說明" className="p-1.5 text-emerald-200 hover:text-white cursor-pointer">
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="space-y-1.5 overflow-y-auto p-4 text-xs">
        <ControlsList />
      </div>
    </div>
  </div>
);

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
          expanded ? 'w-[300px] max-h-[80vh] overflow-y-auto' : 'w-auto'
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
            <ControlsList />
          </div>
        )}
      </div>
    </aside>
  );
};
