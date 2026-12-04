import { useState } from 'react';

type DemoState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; body: TryResult }
  | { status: 'error'; message: string };

interface TryResult {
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

const exampleServer = 'https://mcp.deepwiki.com/mcp';

const curlFor = (result: TryResult): string =>
  result.firstTool === undefined
    ? `curl ${result.openapi}`
    : `curl -X POST ${result.baseUrl}/v1/${result.server}/${result.firstTool} \\\n  -H "Authorization: Bearer ${result.apiKey}" \\\n  -H "content-type: application/json" \\\n  -d '{}'`;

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

  async function compile(target: string) {
    if (!target.trim()) return;
    setState({ status: 'loading' });
    try {
      const response = await fetch(`${base}/v1/try`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: target.trim() }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setState({
          status: 'error',
          message:
            typeof body === 'object' && body && 'title' in body
              ? `${String(body.title)}${'detail' in body && body.detail ? `: ${String(body.detail)}` : ''}`
              : `HTTP ${response.status}`,
        });
        return;
      }
      setState({ status: 'success', body: body as TryResult });
    } catch (error) {
      setState({ status: 'error', message: error instanceof Error ? error.message : 'Network request failed' });
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void compile(url);
  }

  function tryExample() {
    setUrl(exampleServer);
    void compile(exampleServer);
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
        {state.status === 'idle' && (
          <p className="text-fd-muted-foreground">
            Paste a public MCP server URL, or{' '}
            <button type="button" onClick={tryExample} className="font-medium text-fd-primary underline underline-offset-4">
              try DeepWiki's
            </button>
            .
          </p>
        )}
        {state.status === 'success' && <TryResultCard result={state.body} />}
      </div>
    </div>
  );
}

function TryResultCard({ result }: { result: TryResult }) {
  const counts = [
    `${result.tools} tool${result.tools === 1 ? '' : 's'}`,
    result.resources > 0 ? `${result.resources} resources` : undefined,
    result.prompts > 0 ? `${result.prompts} prompts` : undefined,
  ].filter(Boolean);
  return (
    <div className="space-y-3 rounded-xl border border-fd-border bg-fd-card p-4">
      <p>
        <strong className="font-semibold">{result.server}</strong> is now a REST API with {counts.join(', ')}. This
        project and key expire at {new Date(result.expiresAt).toLocaleString()}.
      </p>
      <dl className="grid gap-2 font-mono text-xs sm:grid-cols-[8rem_1fr]">
        <dt className="text-fd-muted-foreground">Base URL</dt>
        <dd className="break-all">{result.baseUrl}</dd>
        <dt className="text-fd-muted-foreground">API key</dt>
        <dd className="break-all">{result.apiKey}</dd>
      </dl>
      <p className="text-xs text-fd-muted-foreground">The key is shown once. Copy it now.</p>
      <div className="flex flex-wrap gap-3 text-sm font-medium">
        <a className="text-fd-primary underline underline-offset-4" href={result.docs} target="_blank" rel="noreferrer">
          Interactive docs
        </a>
        <a className="text-fd-primary underline underline-offset-4" href={result.openapi} target="_blank" rel="noreferrer">
          OpenAPI 3.1
        </a>
      </div>
      <pre className="overflow-auto rounded-lg bg-black p-3 text-xs text-green-300">{curlFor(result)}</pre>
    </div>
  );
}
