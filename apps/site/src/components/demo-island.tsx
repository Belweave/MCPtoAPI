import { useState } from 'react';

type DemoState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; body: unknown }
  | { status: 'error'; message: string };

const apiBase = (): string | undefined => {
  const value = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_API_BASE;
  return value?.replace(/\/$/u, '');
};

export function DemoIsland() {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<DemoState>({ status: 'idle' });
  const base = apiBase();

  if (!base) {
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-left text-sm text-amber-900 dark:text-amber-100">
        <strong className="font-semibold">Demo backend coming online.</strong> The compiler API is not configured for
        this deployment yet, so this demo intentionally does not invent a result.
      </div>
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!url.trim()) return;
    setState({ status: 'loading' });
    try {
      const response = await fetch(`${base}/v1/try`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setState({
          status: 'error',
          message: typeof body === 'object' && body && 'title' in body ? String(body.title) : `HTTP ${response.status}`,
        });
        return;
      }
      setState({ status: 'success', body });
    } catch (error) {
      setState({ status: 'error', message: error instanceof Error ? error.message : 'Network request failed' });
    }
  }

  return (
    <div className="text-left">
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
        <label htmlFor="mcp-url" className="sr-only">
          MCP server URL
        </label>
        <input
          id="mcp-url"
          type="url"
          required
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://mcp.example.com"
          className="min-w-0 flex-1 rounded-lg border border-fd-border bg-fd-background px-4 py-3 font-mono text-sm outline-none ring-fd-primary transition focus:ring-2"
        />
        <button
          type="submit"
          disabled={state.status === 'loading'}
          className="rounded-lg bg-fd-primary px-5 py-3 text-sm font-semibold text-fd-primary-foreground transition hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
        >
          {state.status === 'loading' ? 'Compiling…' : 'Compile it'}
        </button>
      </form>
      <div aria-live="polite" className="mt-3 min-h-6 text-sm">
        {state.status === 'error' && <p className="text-red-600 dark:text-red-400">{state.message}</p>}
        {state.status === 'success' && (
          <pre className="max-h-64 overflow-auto rounded-lg bg-black p-3 text-xs text-green-300">
            {JSON.stringify(state.body, null, 2)}
          </pre>
        )}
      </div>
    </div>
  );
}
