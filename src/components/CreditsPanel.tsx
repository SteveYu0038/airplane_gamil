import React from 'react';
import { X } from 'lucide-react';
import { CREDITS, IN_HOUSE_NOTES, THIRD_PARTY_NOTICES_URL } from '../game/credits';

interface CreditsPanelProps {
  onClose: () => void;
}

/** 素材致謝頁：列出外部素材與開源程式庫的作者與授權 */
export const CreditsPanel: React.FC<CreditsPanelProps> = ({ onClose }) => {
  const categories = Array.from(new Set(CREDITS.map((c) => c.category)));
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-label="素材致謝"
      data-testid="credits-panel"
      onClick={onClose}
    >
      <div
        className="w-[min(520px,calc(100vw-32px))] max-h-[80vh] overflow-y-auto p-5 bg-[#06181e]/96 border border-emerald-400/50 text-emerald-100 text-xs space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-cyan-200 tracking-wide">素材致謝</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉素材致謝"
            className="p-1 border border-emerald-500/40 hover:bg-emerald-950/70 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <section className="space-y-1.5">
          <h3 className="text-[11px] font-medium text-emerald-300/90">聲音</h3>
          <ul className="list-disc pl-4 space-y-1 text-emerald-100/85 leading-relaxed">
            {IN_HOUSE_NOTES.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </section>

        {categories.map((cat) => (
          <section key={cat} className="space-y-1.5">
            <h3 className="text-[11px] font-medium text-emerald-300/90">{cat}</h3>
            <ul className="space-y-1">
              {CREDITS.filter((c) => c.category === cat).map((c) => (
                <li key={c.title} className="flex flex-wrap items-baseline gap-x-2 text-emerald-100/85">
                  {c.url ? (
                    <a href={c.url} target="_blank" rel="noreferrer" className="text-cyan-300 hover:underline">
                      {c.title}
                    </a>
                  ) : (
                    <span className="text-cyan-300">{c.title}</span>
                  )}
                  <span>{c.notice ?? `© ${c.author}`}</span>
                  <span className="font-telemetry text-emerald-400/80">{c.license}</span>
                  {c.note && <span className="text-emerald-300/70">（{c.note}）</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}

        <section className="space-y-1.5">
          <h3 className="text-[11px] font-medium text-emerald-300/90">第三方授權聲明</h3>
          <p className="text-emerald-100/85 leading-relaxed">
            打包進遊戲的開源程式庫授權全文，見{' '}
            <a
              href={THIRD_PARTY_NOTICES_URL}
              target="_blank"
              rel="noreferrer"
              className="text-cyan-300 hover:underline"
              data-testid="third-party-notices-link"
            >
              第三方授權聲明（THIRD_PARTY_NOTICES）
            </a>
            。
          </p>
        </section>
      </div>
    </div>
  );
};
