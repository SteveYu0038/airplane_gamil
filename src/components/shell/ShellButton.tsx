import type { ButtonHTMLAttributes, ReactNode } from 'react';

// 主選單與暫停選單共用的按鈕。遊戲在這些畫面都是暫停狀態，因此保留鍵盤焦點（Tab、Enter 可操作）。

interface ShellButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  icon?: ReactNode;
  label: string;
  /** 第二行說明 */
  detail?: string;
  tone?: 'primary' | 'normal' | 'quiet';
}

const TONE = {
  primary: 'bg-emerald-400 hover:bg-emerald-300 text-[#04161b] border-emerald-300',
  normal: 'bg-[#06181e]/90 hover:bg-[#0b2a33] text-emerald-50 border-emerald-400/45 hover:border-cyan-300/70',
  quiet: 'bg-transparent hover:bg-emerald-950/70 text-emerald-200 border-transparent hover:border-emerald-400/35',
} as const;

export function ShellButton({ icon, label, detail, tone = 'normal', className = '', ...rest }: ShellButtonProps) {
  return (
    <button
      type="button"
      className={`flex w-full items-center gap-3 border px-4 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-50 disabled:cursor-default ${
        tone === 'quiet' ? 'py-1.5' : 'py-2.5'
      } ${TONE[tone]} ${className}`}
      {...rest}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      <span className="min-w-0">
        <span className={`block leading-tight ${tone === 'quiet' ? 'text-[13px]' : 'text-[15px] font-bold'}`}>{label}</span>
        {detail && (
          <span className={`mt-0.5 block text-xs leading-snug ${tone === 'primary' ? 'text-[#04161b]/80' : 'text-emerald-200/80'}`}>{detail}</span>
        )}
      </span>
    </button>
  );
}
