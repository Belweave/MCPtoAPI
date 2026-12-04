import { useState } from 'react';
import { buildAgentPrompt } from '@/lib/agent-prompt';
import { CheckIcon, CopyIcon, useCopy } from '@/components/brand';

export interface TryResult {
  readonly project: string;
  readonly server: string;
  readonly tools: number;
  readonly resources: number;
  readonly prompts: number;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly openapi: string;
  readonly docs: string;
  readonly expiresAt: string;
  readonly firstTool?: string;
}

type TryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; body: TryResult }
  | { status: 'error'; message: string };

export const exampleServer = 'https://mcp.deepwiki.com/mcp';

export const apiBase = (): string => {
  const value = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_API_BASE;
  return (value ?? 'https://api.mcptoapi.com').replace(/\/$/u, '');
};

function SolidArrow({ className, fill }: { className?: string; fill: string }) {
  return (
    <svg viewBox="0 0 22 18" className={className} aria-hidden focusable="false">
      <polygon points="0,6 12,6 12,0 22,9 12,18 12,12 0,12" fill={fill} />
    </svg>
  );
}

/** The paste box, the "make it an API" action and the agent prompt, on the yellow panel. */
export function TryForm({ onResult }: { onResult?: (result: TryResult | undefined) => void }) {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<TryState>({ status: 'idle' });
  const [promptCopied, copyPrompt] = useCopy(3200);
  const base = apiBase();

  async function compile(target: string) {
    if (!target.trim()) return;
    setState({ status: 'loading' });
    onResult?.(undefined);
    try {
      const response = await fetch(`${base}/v1/try`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: target.trim() }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const problem = typeof body === 'object' && body !== null ? (body as { title?: unknown; detail?: unknown }) : {};
        setState({
          status: 'error',
          message: problem.title
            ? `${String(problem.title)}.${problem.detail ? ` ${String(problem.detail)}` : ''}`
            : `The API answered ${response.status}.`,
        });
        return;
      }
      setState({ status: 'success', body: body as TryResult });
      onResult?.(body as TryResult);
    } catch {
      setState({ status: 'error', message: 'Could not reach MCPtoAPI. Check your connection and try again.' });
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void compile(url);
        }}
        className="flex flex-col gap-3"
      >
        <label htmlFor="mcp-url" className="sr-only">
          MCP server URL
        </label>
        <input
          id="mcp-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          required
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={exampleServer}
          className="mta-focus w-full border-2 border-mta-fg bg-mta-bg px-[18px] py-4 text-[16px] font-medium text-mta-fg placeholder:text-mta-muted"
        />
        <button
          type="submit"
          disabled={state.status === 'loading'}
          className="mta-focus group flex items-center justify-between bg-mta-fg px-[18px] py-5 text-left text-[17px] font-bold tracking-[0.04em] text-mta-accent disabled:cursor-wait"
        >
          {state.status === 'loading' ? 'MAKING YOUR API…' : 'MAKE IT AN API'}
          <SolidArrow className="h-[18px] w-[22px] transition-transform group-hover:translate-x-1" fill="#FFD400" />
        </button>
      </form>
      <button
        type="button"
        onClick={() => void copyPrompt(buildAgentPrompt({ url, apiBase: base }))}
        className={`mta-focus flex items-center justify-between gap-3 border-2 border-mta-fg px-[18px] py-4 text-left text-[16px] font-bold tracking-[0.04em] transition-colors ${
          promptCopied ? 'bg-mta-fg text-mta-accent' : 'text-mta-fg hover:bg-mta-fg hover:text-mta-accent'
        }`}
      >
        <span aria-live="polite">{promptCopied ? 'COPIED. PASTE IT INTO YOUR AGENT' : 'COPY PROMPT FOR YOUR AGENT'}</span>
        {promptCopied ? <CheckIcon className="h-4 w-5 shrink-0" /> : <CopyIcon className="size-[18px] shrink-0" />}
      </button>
      <div aria-live="polite" className="pt-1 text-[16px] leading-6 font-medium text-mta-fg">
        {state.status === 'error' && <p className="border-l-4 border-mta-fg pl-3 font-semibold">{state.message}</p>}
        {(state.status === 'idle' || state.status === 'loading') && (
          <p>
            No signup. Your API and key last 24 hours.{' '}
            {url === '' && state.status === 'idle' && (
              <button
                type="button"
                className="mta-focus font-bold underline decoration-2 underline-offset-4"
                onClick={() => {
                  setUrl(exampleServer);
                  void compile(exampleServer);
                }}
              >
                Try DeepWiki
              </button>
            )}
          </p>
        )}
        {state.status === 'success' && <TryResultCard result={state.body} />}
      </div>
    </div>
  );
}

function ResultRow({ label, value }: { label: string; value: string }) {
  const [copied, copy] = useCopy();
  return (
    <div className="flex items-start justify-between gap-3 border-t border-[#2a2a2d] py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="mta-label text-mta-panel-muted">{label}</p>
        <p className="mt-1 text-[15px] break-all text-mta-panel-fg">{value}</p>
      </div>
      <button
        type="button"
        onClick={() => void copy(value)}
        aria-label={`Copy ${label.toLowerCase()}`}
        className="mta-focus-dark mt-1 shrink-0 p-1 text-mta-panel-fg hover:text-mta-accent"
      >
        {copied ? <CheckIcon className="h-3.5 w-4" /> : <CopyIcon className="size-4" />}
      </button>
    </div>
  );
}

function TryResultCard({ result }: { result: TryResult }) {
  const tools = `${result.tools} tool${result.tools === 1 ? '' : 's'}`;
  return (
    <div className="bg-mta-panel p-5 text-mta-panel-fg">
      <p className="text-[16px] font-semibold">
        <span className="text-mta-accent">{result.server}</span> is live. {tools}.
      </p>
      <div className="mt-3">
        <ResultRow label="API key. Shown once" value={result.apiKey} />
        <ResultRow label="Base URL" value={result.baseUrl} />
      </div>
      <div className="mt-2 flex gap-5 text-[16px] font-bold">
        <a className="mta-focus-dark underline underline-offset-4 hover:text-mta-accent" href={result.docs} target="_blank" rel="noreferrer">
          Docs
        </a>
        <a className="mta-focus-dark underline underline-offset-4 hover:text-mta-accent" href={result.openapi} target="_blank" rel="noreferrer">
          OpenAPI
        </a>
      </div>
    </div>
  );
}
