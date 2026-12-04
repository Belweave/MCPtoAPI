import { useEffect, useRef, useState } from 'react';

/** The brand arrow. One polygon, drawn on a 120 x 112 grid, shared by the logo, the icon and the favicon. */
export const arrowPoints = '0,38 62,38 62,0 120,56 62,112 62,74 0,74';

export function ArrowMark({ className, fill = 'currentColor' }: { className?: string; fill?: string }) {
  return (
    <svg viewBox="0 0 120 112" className={className} aria-hidden focusable="false">
      <polygon points={arrowPoints} fill={fill} />
    </svg>
  );
}

/** Nav lockup: the yellow arrow tile plus the one-line wordmark. */
export function Logo({ tone = 'light' }: { tone?: Tone }) {
  return (
    <span className="inline-flex items-center gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[7px] bg-mta-accent">
        <ArrowMark className="h-[22px] w-6" fill="#111111" />
      </span>
      <Wordmark tone={tone} />
    </span>
  );
}

type Tone = 'light' | 'dark' | 'auto';

const toneClass = { light: 'text-mta-fg', dark: 'text-mta-panel-fg', auto: 'text-mta-fg dark:text-mta-panel-fg' } as const;
const toneMuted = { light: 'text-mta-muted', dark: 'text-mta-panel-muted', auto: 'text-mta-muted dark:text-mta-panel-muted' } as const;

export function Wordmark({ tone = 'light', className = 'text-[30px] leading-[30px]' }: { tone?: Tone; className?: string }) {
  return (
    <span
      className={`mta-display ${className} tracking-[-0.02em] ${toneClass[tone]}`}
    >
      MCP
      <span className={`font-medium lowercase ${toneMuted[tone]}`} style={{ fontStretch: '62.5%' }}>
        to
      </span>
      API
    </span>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

/** Returns [copied, copy]. `copied` stays true for a moment after a successful copy. */
export function useCopy(ms = 2400) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (text: string) => {
    if (!(await copyText(text))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), ms);
  };
  return [copied, copy] as const;
}

export function CopyIcon({ className = 'size-[18px]', stroke = 'currentColor' }: { className?: string; stroke?: string }) {
  return (
    <svg viewBox="0 0 18 18" className={className} aria-hidden focusable="false">
      <rect x="5" y="5" width="12" height="12" fill="none" stroke={stroke} strokeWidth="2" />
      <path d="M13 1H1v12" fill="none" stroke={stroke} strokeWidth="2" />
    </svg>
  );
}

export function CheckIcon({ className = 'size-[18px]', fill = 'currentColor' }: { className?: string; fill?: string }) {
  return (
    <svg viewBox="0 0 20 16" className={className} aria-hidden focusable="false">
      <polygon points="0,8 3,5 7,9 17,0 20,3 7,15" fill={fill} />
    </svg>
  );
}

/** Small copy button for dark code panels. */
export function PanelCopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, copy] = useCopy();
  return (
    <button
      type="button"
      onClick={() => void copy(text)}
      className="mta-focus-dark inline-flex shrink-0 items-center gap-2 border border-[#3a3a3e] px-3 py-1.5 text-[14px] font-semibold text-mta-panel-fg transition-colors hover:border-mta-accent hover:text-mta-accent"
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
}

/** A dark code panel with a header row and a working copy button. */
export function CodePanel({
  label,
  copy,
  right,
  children,
}: {
  label: string;
  copy?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex min-h-14 items-center justify-between gap-4 border-b border-[#2a2a2d] px-6 py-3">
        <span className="mta-label text-mta-panel-muted">{label}</span>
        {copy !== undefined ? <PanelCopyButton text={copy} /> : right}
      </div>
      <pre className="overflow-x-auto px-6 py-6 text-[15px] leading-[26px] text-mta-panel-fg">
        <code>{children}</code>
      </pre>
    </div>
  );
}
