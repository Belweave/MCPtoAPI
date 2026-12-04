import { Link } from '@tanstack/react-router';
import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { ArrowRight, Braces, Container, ShieldCheck, TerminalSquare } from 'lucide-react';
import { DemoIsland } from '@/components/demo-island';
import { IrDiagram } from '@/components/ir-diagram';
import { baseOptions } from '@/lib/layout.shared';
import { faqItems } from '@/lib/seo';

const facets = [
  ['0', 'Universal', 'tools', 'POST endpoints and GraphQL fields'],
  ['1', 'Common', 'structured output · annotations · resources · templates · prompts · completions', 'typed JSON, REST verbs, resource GETs, prompt endpoints'],
  ['2', 'Interactive', 'interactions · tasks · progress', '202 input_required, task polling, SSE progress'],
  ['3', 'Extensions', 'MCP Apps UI · Skills · Events', 'hosted UI, skill endpoints, webhooks and event streams'],
  ['4', 'Lenses', 'server-specific adapters', 'Executor meta-tools become first-class API endpoints'],
] as const;

const compileExample = `POST /v1/try
{
  "url": "https://mcp.example.com"
}

# compile once, then call every tool as an API
POST /v1/acme-github/issues.create
Authorization: Bearer mta_live_…
Idempotency-Key: 9f1c…

{
  "title": "Ship the API",
  "body": "Created from REST."
}`;

export function MarketingPage() {
  return (
    <HomeLayout {...baseOptions()}>
      <main>
        <section className="mta-grid relative overflow-hidden border-b border-fd-border">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 lg:grid-cols-[1.05fr_0.95fr] lg:py-28">
            <div className="flex flex-col justify-center">
              <p className="mb-4 w-fit rounded-full border border-fd-border px-3 py-1 font-mono text-xs text-fd-muted-foreground">
                not a proxy · a compiler
              </p>
              <h1 className="max-w-3xl text-5xl font-semibold tracking-[-0.04em] sm:text-7xl">
                Any MCP server. <span className="text-fd-primary">Every API.</span>
              </h1>
              <p className="mt-6 max-w-2xl text-lg leading-8 text-fd-muted-foreground">
                MCPtoAPI compiles MCP servers into REST + OpenAPI 3.1, GraphQL, typed SDKs, webhooks and SSE. The
                capability snapshot is lossless, immutable and ready for humans and agents.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link
                  to="/docs/$"
                  params={{ _splat: 'quickstart' }}
                  className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-5 py-3 text-sm font-semibold text-fd-primary-foreground"
                >
                  Read the quickstart <ArrowRight size={16} aria-hidden />
                </Link>
                <a
                  href="https://github.com/Belweave/MCPtoAPI"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border px-5 py-3 text-sm font-semibold"
                >
                  MIT open source
                </a>
              </div>
            </div>
            <div className="mta-terminal-shadow rounded-2xl border border-fd-border bg-neutral-950 p-5 text-neutral-100">
              <div className="mb-4 flex items-center gap-2 border-b border-white/10 pb-3">
                <span className="h-3 w-3 rounded-full bg-red-400" />
                <span className="h-3 w-3 rounded-full bg-yellow-400" />
                <span className="h-3 w-3 rounded-full bg-green-400" />
                <span className="ml-2 font-mono text-xs text-neutral-400">paste-url → live-api</span>
              </div>
              <DemoIsland />
              <pre className="mt-5 overflow-auto rounded-xl bg-black/70 p-4 font-mono text-xs leading-6 text-neutral-300">
                <code>{compileExample}</code>
              </pre>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="mx-auto max-w-6xl px-6 py-20">
          <div className="max-w-3xl">
            <p className="font-mono text-sm text-fd-primary">01 · compile, do not translate forever</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">A lossless IR between MCP and every API surface.</h2>
            <p className="mt-5 text-lg leading-8 text-fd-muted-foreground">
              MCPtoAPI records what a server advertised — including extension payloads, <code>_meta</code> and JSON
              Schemas — in a content-addressed Capability IR. Surfaces derive from that record. They never guess a
              capability the server did not advertise.
            </p>
          </div>
          <div className="mt-10">
            <IrDiagram />
          </div>
        </section>

        <section className="border-y border-fd-border bg-fd-card/50">
          <div className="mx-auto max-w-6xl px-6 py-20">
            <p className="font-mono text-sm text-fd-primary">02 · facets and tiers</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">Every feature lights up only when advertised.</h2>
            <div className="mt-10 overflow-x-auto rounded-xl border border-fd-border">
              <table className="w-full min-w-[820px] border-collapse bg-fd-background text-left text-sm">
                <caption className="sr-only">MCP capability tiers and their API surface projections</caption>
                <thead className="bg-fd-card font-mono text-xs uppercase tracking-wide text-fd-muted-foreground">
                  <tr>
                    <th scope="col" className="border-b border-fd-border px-4 py-3">Tier</th>
                    <th scope="col" className="border-b border-fd-border px-4 py-3">Name</th>
                    <th scope="col" className="border-b border-fd-border px-4 py-3">Advertised facets</th>
                    <th scope="col" className="border-b border-fd-border px-4 py-3">Surface projection</th>
                  </tr>
                </thead>
                <tbody>
                  {facets.map(([tier, name, capability, projection]) => (
                    <tr key={tier} className="align-top">
                      <th scope="row" className="border-b border-fd-border px-4 py-4 font-mono text-fd-primary">{tier}</th>
                      <td className="border-b border-fd-border px-4 py-4 font-semibold">{name}</td>
                      <td className="border-b border-fd-border px-4 py-4 text-fd-muted-foreground">{capability}</td>
                      <td className="border-b border-fd-border px-4 py-4">{projection}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-12 px-6 py-20 lg:grid-cols-2">
          <div>
            <p className="font-mono text-sm text-fd-primary">03 · Executor as a full REST platform</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">Meta-tools become first-class endpoints.</h2>
            <p className="mt-5 text-lg leading-8 text-fd-muted-foreground">
              The Executor lens expands <code>search</code>, <code>describe</code> and <code>call</code> into one REST
              endpoint per underlying app tool. <code>app://</code>, <code>skill://</code> and <code>ui://</code> become
              resource surfaces, while code mode stays guarded behind an explicit API-key scope.
            </p>
            <ul className="mt-8 space-y-4 text-fd-muted-foreground">
              <li className="flex gap-3"><Braces className="mt-1 shrink-0 text-fd-primary" size={18} /><span><strong className="text-fd-foreground">Endpoint expansion:</strong> every discovered app action gets its own typed route.</span></li>
              <li className="flex gap-3"><TerminalSquare className="mt-1 shrink-0 text-fd-primary" size={18} /><span><strong className="text-fd-foreground">Agent-ready:</strong> OpenAPI, llms.txt, skills and .d.ts output give code-writing agents deterministic contracts.</span></li>
              <li className="flex gap-3"><ShieldCheck className="mt-1 shrink-0 text-fd-primary" size={18} /><span><strong className="text-fd-foreground">Guarded execution:</strong> code mode is off by default and constrained by lens policy.</span></li>
            </ul>
          </div>
          <div className="rounded-2xl border border-fd-border bg-neutral-950 p-6 font-mono text-sm leading-7 text-neutral-200">
            <p className="text-neutral-500"># instead of one opaque meta-tool</p>
            <p>POST /executor/call</p>
            <p className="mt-5 text-neutral-500"># compile the real shape</p>
            <p className="text-green-300">GET /v1/executor/linear/issues</p>
            <p className="text-green-300">POST /v1/executor/github/repos.create</p>
            <p className="text-green-300">GET /v1/executor/sentry/events/{'{id}'}</p>
            <p className="mt-5 text-neutral-500"># with the same gateway semantics</p>
            <p>202 input_required · SSE · idempotency · problem+json</p>
          </div>
        </section>

        <section className="border-y border-fd-border bg-fd-card/50">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 lg:grid-cols-[0.85fr_1.15fr]">
            <div>
              <p className="font-mono text-sm text-fd-primary">04 · own the runtime</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">Hosted on Workers. Self-host anywhere.</h2>
              <p className="mt-5 text-lg leading-8 text-fd-muted-foreground">
                The hosted control plane runs on Cloudflare Workers. The same packages ship as one MIT-licensed Docker
                image with SQLite by default, Postgres as an opt-in and an in-process job runner.
              </p>
            </div>
            <div className="rounded-2xl border border-fd-border bg-fd-background p-6">
              <div className="flex items-center gap-3 font-mono text-sm text-fd-muted-foreground"><Container size={18} /> ghcr.io/belweave/mcptoapi</div>
              <pre className="mt-5 overflow-auto rounded-xl bg-neutral-950 p-4 font-mono text-sm leading-7 text-neutral-200">
                <code>{`docker run -p 3000:3000 \\
  -e MCPTOAPI_ROOT_KEY=… \\
  ghcr.io/belweave/mcptoapi

mcptoapi deploy mcptoapi.config.ts`}</code>
              </pre>
              <p className="mt-4 text-sm text-fd-muted-foreground">
                Symmetric-only vault cryptography, scoped opaque API keys, and no RSA or classical ECC in MCPtoAPI's own
                cryptographic envelope.
              </p>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-4xl px-6 py-20">
          <p className="font-mono text-sm text-fd-primary">05 · questions</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">Frequently asked questions</h2>
          <div className="mt-10 divide-y divide-fd-border rounded-2xl border border-fd-border">
            {faqItems.map((item) => (
              <details key={item.question} className="group p-6 open:bg-fd-card/50">
                <summary className="cursor-pointer list-none text-lg font-semibold marker:hidden">
                  {item.question}
                  <span className="float-right font-mono text-fd-primary transition group-open:rotate-45">+</span>
                </summary>
                <p className="mt-4 leading-7 text-fd-muted-foreground">{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
    </HomeLayout>
  );
}

export function PricingPage() {
  return (
    <HomeLayout {...baseOptions()}>
      <main className="mx-auto max-w-4xl px-6 py-24 text-center">
        <p className="font-mono text-sm text-fd-primary">pricing</p>
        <h1 className="mt-4 text-5xl font-semibold tracking-tight sm:text-7xl">Free during beta.</h1>
        <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-fd-muted-foreground">
          MCPtoAPI is open source under MIT. Hosted usage is free while the beta hardens the compiler, gateway and
          control plane. Usage limits protect the shared preview; self-hosting has no hosted usage limits.
        </p>
        <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-fd-border bg-fd-card p-8 text-left">
          <div className="flex items-baseline justify-between">
            <h2 className="text-2xl font-semibold">Beta</h2>
            <p className="font-mono text-3xl">$0</p>
          </div>
          <ul className="mt-6 space-y-3 text-fd-muted-foreground">
            <li>REST + OpenAPI 3.1, GraphQL, SDK and agent-doc compilation</li>
            <li>Hosted gateway preview with fair-use rate limits</li>
            <li>Immutable snapshots and semver changelogs</li>
            <li>MIT self-hosting, today and always</li>
          </ul>
          <Link
            to="/docs/$"
            params={{ _splat: 'quickstart' }}
            className="mt-8 inline-flex rounded-lg bg-fd-primary px-5 py-3 text-sm font-semibold text-fd-primary-foreground"
          >
            Start with the quickstart
          </Link>
        </div>
      </main>
    </HomeLayout>
  );
}
