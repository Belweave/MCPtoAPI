import { useState, type FormEvent } from 'react';
import { defaultControlBase } from '../lib/control';
import { Button, ErrorNotice, Field, Input, Logo } from './brand';

export interface SignInCredentials {
  readonly controlBase: string;
  readonly token: string;
}

export function SignInView({
  onSignIn,
  error,
  pending = false,
}: {
  readonly onSignIn?: (credentials: SignInCredentials) => void;
  readonly error?: string | null;
  readonly pending?: boolean;
}) {
  const [controlBase, setControlBase] = useState(defaultControlBase);
  const [token, setToken] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSignIn?.({ controlBase, token });
  };

  return (
    <main className="mta-grid-bg grid min-h-screen place-items-center bg-bg px-5 py-10 text-fg">
      <section className="grid w-full max-w-5xl overflow-hidden border-2 border-fg bg-white lg:grid-cols-[0.92fr_1.08fr]">
        <div className="mta-panel-grid relative flex min-h-[360px] flex-col justify-between bg-panel p-8 text-panel-fg lg:min-h-[560px]">
          <Logo inverse />
          <div>
            <p className="mta-label mb-4 text-accent">dashboard access</p>
            <h1 className="mta-display max-w-md text-6xl leading-[0.9] sm:text-7xl">Any MCP server. Every API.</h1>
            <p className="mt-6 max-w-md text-[16px] leading-7 text-panel-muted">
              Sign in to compile servers, manage projects and mint scoped API keys.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-px border border-panel-fg/15 bg-panel-fg/15 text-center" aria-hidden="true">
            {['REST', 'GraphQL', 'SSE'].map((item) => (
              <span key={item} className="bg-panel px-3 py-3 text-[13px] font-semibold uppercase tracking-[0.04em] text-panel-muted">{item}</span>
            ))}
          </div>
        </div>

        <form onSubmit={submit} className="flex flex-col justify-center gap-6 p-6 sm:p-10 lg:p-14">
          <div>
            <p className="mta-label text-muted">sign in</p>
            <h2 className="mta-display mt-2 text-5xl leading-none">Control plane</h2>
          </div>
          {error == null ? null : <ErrorNotice>{error}</ErrorNotice>}
          <Field label="Control API" hint="Use /api when the dashboard and server share one origin.">
            <Input
              name="controlBase"
              value={controlBase}
              onChange={(event) => setControlBase(event.currentTarget.value)}
              autoComplete="url"
              spellCheck={false}
              required
            />
          </Field>
          <Field label="Admin token" hint="The bootstrap bearer token for this MCPtoAPI server.">
            <Input
              name="token"
              value={token}
              onChange={(event) => setToken(event.currentTarget.value)}
              type="password"
              autoComplete="current-password"
              spellCheck={false}
              required
            />
          </Field>
          <Button type="submit" disabled={pending} className="w-full sm:w-fit">
            {pending ? 'Checking token' : 'Sign in'}
          </Button>
          <p className="max-w-md text-sm leading-6 text-muted">
            The token is checked against the public management API before the dashboard opens.
          </p>
        </form>
      </section>
    </main>
  );
}
