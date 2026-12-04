import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';

export function Logo({ inverse = false }: { readonly inverse?: boolean }) {
  return (
    <span className="inline-flex items-center gap-3" aria-label="MCPtoAPI">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] bg-accent" aria-hidden="true">
        <svg viewBox="0 0 120 112" className="h-6 w-6 text-fg" fill="currentColor">
          <polygon points="0,38 62,38 62,0 120,56 62,112 62,74 0,74" />
        </svg>
      </span>
      <span className={`mta-display text-[30px] leading-none ${inverse ? 'text-panel-fg' : 'text-fg'}`}>
        MCP<span className={`font-medium tracking-normal normal-case ${inverse ? 'text-panel-muted' : 'text-muted'}`}>to</span>API
      </span>
    </span>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'panel' | 'danger';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'border-fg bg-fg text-accent hover:bg-black',
  secondary: 'border-fg bg-transparent text-fg hover:bg-fg hover:text-accent',
  panel: 'border-panel-fg/30 bg-panel text-panel-fg hover:border-accent hover:text-accent',
  danger: 'border-red-700 bg-transparent text-red-700 hover:bg-red-700 hover:text-white',
};

export function Button({
  variant = 'primary',
  className = '',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { readonly variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-11 items-center justify-center border-2 px-4 py-2 text-[14px] font-semibold uppercase tracking-[0.04em] transition disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`min-h-11 w-full border-2 border-fg bg-white px-3 py-2 text-[16px] text-fg placeholder:text-muted/60 disabled:opacity-50 ${className}`}
      {...props}
    />
  );
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className="min-h-11 border-2 border-fg bg-white px-3 py-2 text-[14px] font-semibold uppercase tracking-[0.04em] text-fg"
      {...props}
    />
  );
}

export function Field({ label, children, hint }: { readonly label: string; readonly children: ReactNode; readonly hint?: string }) {
  return (
    <label className="grid gap-2">
      <span className="mta-label text-fg">{label}</span>
      {children}
      {hint === undefined ? null : <span className="text-sm leading-6 text-muted">{hint}</span>}
    </label>
  );
}

export function CopyButton({ value, label = 'Copy', className = '' }: { readonly value: string; readonly label?: string; readonly className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={`border-2 border-panel-fg/25 px-3 py-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-panel-fg transition hover:border-accent hover:text-accent ${className}`}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function CodeBlock({ code, label = 'Copy code' }: { readonly code: string; readonly label?: string }) {
  return (
    <figure className="border border-panel bg-panel text-panel-fg">
      <figcaption className="flex items-center justify-between border-b border-panel-fg/10 px-4 py-2">
        <span className="mta-label text-panel-muted">terminal</span>
        <CopyButton value={code} label={label} />
      </figcaption>
      <pre className="overflow-x-auto p-4 text-[14px] leading-7"><code>{code}</code></pre>
    </figure>
  );
}

export function ErrorNotice({ children }: { readonly children: ReactNode }) {
  return (
    <div role="alert" className="border-2 border-red-700 bg-white px-4 py-3 text-[15px] font-semibold text-red-700">
      {children}
    </div>
  );
}
