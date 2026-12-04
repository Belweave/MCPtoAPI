import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { CheckIcon, CodePanel, CopyIcon, Logo, Wordmark, useCopy } from '@/components/brand';
import { TryForm, type TryResult } from '@/components/demo-island';
import { gitConfig } from '@/lib/shared';

export const githubUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;
export const appUrl = '/app';

const navLinks = [
  { label: 'Docs', href: '/docs' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'GitHub', href: githubUrl },
] as const;

function NavLinks({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Main" className={`flex items-center gap-7 ${className}`}>
      {navLinks.map((link) => (
        <a key={link.label} href={link.href} className="mta-focus text-[16px] font-semibold text-mta-fg hover:underline hover:underline-offset-4">
          {link.label}
        </a>
      ))}
      <a href={appUrl} className="mta-focus bg-mta-fg px-4 py-[9px] text-[16px] font-semibold text-mta-accent">
        Sign in
      </a>
    </nav>
  );
}

/** Top bar for pages without the yellow hero panel, and for the homepage below the desktop breakpoint. */
function TopBar({ className = '' }: { className?: string }) {
  return (
    <header className={`flex items-center justify-between gap-6 px-4 pt-6 pb-4 sm:px-8 lg:px-[72px] lg:pt-8 ${className}`}>
      <Link to="/" aria-label="MCPtoAPI home" className="mta-focus">
        <Logo />
      </Link>
      <NavLinks className="max-sm:[&>a:nth-child(2)]:hidden max-sm:[&>a:nth-child(3)]:hidden max-sm:gap-5" />
    </header>
  );
}

function Footer() {
  return (
    <footer className="flex flex-col gap-8 px-4 py-14 sm:flex-row sm:items-end sm:justify-between sm:px-8 lg:px-[72px]">
      <Wordmark className="text-[40px] leading-[40px]" />
      <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-3 text-[16px] font-medium text-mta-muted">
        <a className="mta-focus hover:text-mta-fg" href="/docs">Docs</a>
        <a className="mta-focus hover:text-mta-fg" href="/pricing">Pricing</a>
        <a className="mta-focus hover:text-mta-fg" href={githubUrl}>GitHub</a>
        <a className="mta-focus hover:text-mta-fg" href="/llms.txt">llms.txt</a>
        <span>A Belweave product</span>
      </nav>
    </footer>
  );
}

function SectionLabel({ children, tone = 'light' }: { children: string; tone?: 'light' | 'dark' }) {
  return <p className={`mta-label ${tone === 'light' ? 'text-mta-muted' : 'text-mta-panel-muted'}`}>{children}</p>;
}

function Hero({ onResult }: { onResult: (result: TryResult | undefined) => void }) {
  return (
    <section className="flex flex-col lg:flex-row">
      <TopBar className="lg:hidden" />
      <div className="flex flex-1 flex-col gap-6 px-4 pt-8 pb-12 sm:px-8 lg:gap-24 lg:px-[72px] lg:pt-8 lg:pb-[72px]">
        <Link to="/" aria-label="MCPtoAPI home" className="mta-focus hidden w-fit lg:block">
          <Logo />
        </Link>
        <div className="flex flex-col gap-7">
          <h1 className="mta-display text-[clamp(60px,10vw,146px)] leading-[0.89] text-mta-fg">
            Turn any
            <br />
            MCP server
            <br />
            into an API.
          </h1>
          <p className="max-w-[800px] text-[18px] leading-7 font-medium text-mta-muted lg:text-[20px] lg:leading-[30px]">
            Paste a server URL. Get REST, OpenAPI and typed SDKs in seconds.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-10 bg-mta-accent px-4 pt-8 pb-10 sm:px-8 lg:w-[488px] lg:shrink-0 lg:justify-between lg:gap-14 lg:px-10 lg:pb-[72px]">
        <NavLinks className="hidden justify-end lg:flex" />
        <div className="flex items-end justify-between">
          <p className="mta-display text-[56px] leading-[50px] tracking-normal text-mta-fg lg:text-[64px] lg:leading-[56px]">
            Start
            <br />
            here
          </p>
          <svg viewBox="0 0 72 84" className="h-[70px] w-[60px] lg:h-[84px] lg:w-[72px]" aria-hidden focusable="false">
            <polygon points="26,0 46,0 46,46 70,46 36,84 2,46 26,46" fill="#111111" />
          </svg>
        </div>
        <TryForm onResult={onResult} />
      </div>
    </section>
  );
}

const str = (text: string) => <span className="text-mta-accent">{text}</span>;

function exampleRequest(result: TryResult | undefined) {
  if (result === undefined) {
    const url = 'https://acme.mcptoapi.com/v1/deepwiki/read_wiki_structure';
    const body = '{"repoName": "Effect-TS/effect"}';
    return {
      text: `curl ${url} \\\n  -H "Authorization: Bearer $MCPTOAPI_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${body}'`,
      view: (
        <>
          curl {url} \{'\n'}
          {'  '}-H {str('"Authorization: Bearer $MCPTOAPI_KEY"')} \{'\n'}
          {'  '}-H {str('"Content-Type: application/json"')} \{'\n'}
          {'  '}-d {str(`'${body}'`)}
        </>
      ),
    };
  }
  const url = `${result.baseUrl}/v1/${result.server}/${result.firstTool ?? ''}`;
  return {
    text: `curl ${url} \\\n  -H "Authorization: Bearer ${result.apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{}'`,
    view: (
      <>
        curl {url} \{'\n'}
        {'  '}-H {str(`"Authorization: Bearer ${result.apiKey}"`)} \{'\n'}
        {'  '}-H {str('"Content-Type: application/json"')} \{'\n'}
        {'  '}-d {str("'{}'")}
      </>
    ),
  };
}

const exampleResponse = `{
  "result": "Available pages for Effect-TS/effect:
    1 Introduction to Effect
    1.1 Monorepo Structure and Build System
    ..."
}`;

function YouGet({ result }: { result: TryResult | undefined }) {
  const request = exampleRequest(result);
  return (
    <section aria-labelledby="you-get" className="flex flex-col gap-8 pt-14 lg:flex-row lg:gap-10 lg:pt-[72px]">
      <div className="flex flex-col gap-4 px-4 sm:px-8 lg:w-[380px] lg:shrink-0 lg:pl-[72px] lg:pr-0">
        <SectionLabel>01 / You get</SectionLabel>
        <h2 id="you-get" className="mta-display text-[44px] leading-[42px] text-mta-fg">
          A real API.
          <br />
          One key.
        </h2>
        <p className="max-w-[340px] text-[16px] leading-[26px] text-mta-muted">
          Every tool becomes an endpoint. Docs, OpenAPI and SDKs included.
        </p>
      </div>
      <div className="min-w-0 flex-1 bg-mta-panel">
        <CodePanel label={result ? 'Your API' : 'Request'} copy={request.text}>
          {request.view}
        </CodePanel>
        {result === undefined && (
          <div className="border-t border-[#2a2a2d]">
            <CodePanel label="Response" right={<span className="mta-label text-mta-accent">200 OK</span>}>
              {exampleResponse}
            </CodePanel>
          </div>
        )}
      </div>
    </section>
  );
}

const steps = [
  { n: '1', title: 'Paste a server', note: 'Any MCP URL, old or new protocol.' },
  { n: '2', title: 'Get an API', note: 'Docs, key, OpenAPI, SDKs.' },
  { n: '3', title: 'It stays in sync', note: 'Server changes become new versions.' },
] as const;

const stairs = ['lg:w-[62%] lg:pl-0', 'lg:w-[81%] lg:pl-[17%]', 'lg:w-full lg:pl-[34%]'] as const;

function How() {
  return (
    <section aria-labelledby="how" className="px-4 pt-20 pb-20 sm:px-8 lg:px-[72px] lg:pt-24 lg:pb-28">
      <SectionLabel>02 / How</SectionLabel>
      <h2 id="how" className="sr-only">How it works</h2>
      <ol className="mt-8 flex flex-col">
        {steps.map((step, index) => (
          <li key={step.n} className={`flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b-2 border-mta-fg py-6 sm:flex-nowrap sm:gap-6 ${stairs[index]}`}>
            <span className="mta-display text-[56px] leading-[52px] tracking-normal text-mta-fg sm:text-[72px] sm:leading-[64px]">{step.n}</span>
            <span className="mta-display text-[30px] leading-[34px] tracking-[0.02em] whitespace-nowrap text-mta-fg sm:text-[34px] sm:leading-[36px]">{step.title}</span>
            <span className="basis-full text-[16px] leading-6 text-mta-muted sm:basis-auto">{step.note}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function CommandChip({ command }: { command: string }) {
  const [copied, copy] = useCopy();
  return (
    <button
      type="button"
      onClick={() => void copy(command)}
      className="mta-focus-dark group flex max-w-full items-center gap-3 border border-[#3a3a3e] px-3 py-2 text-left text-[15px] text-mta-panel-fg hover:border-mta-accent"
      aria-label={`Copy: ${command}`}
    >
      <code className="truncate">{command}</code>
      <span className="shrink-0 text-mta-panel-muted group-hover:text-mta-accent">
        {copied ? <CheckIcon className="h-3.5 w-4" /> : <CopyIcon className="size-4" />}
      </span>
    </button>
  );
}

function Where() {
  const rows = [
    { name: 'Cloud', what: 'We host it. Free to start.', action: <a href={appUrl} className="mta-focus-dark text-[16px] font-bold text-mta-panel-fg underline underline-offset-4 hover:text-mta-accent">Sign in</a> },
    { name: 'Self-host', what: 'One Docker image. Keys stay yours.', action: <CommandChip command="docker run -p 3000:3000 ghcr.io/belweave/mcptoapi" /> },
    { name: 'Local', what: 'Point it at a server on your laptop.', action: <CommandChip command="npx mcptoapi http://localhost:3001/mcp" /> },
  ];
  return (
    <section aria-labelledby="where" className="bg-mta-panel px-4 py-14 sm:px-8 lg:px-[72px] lg:py-16">
      <div className="flex flex-col-reverse items-start gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <h2 id="where" className="mta-display text-[48px] leading-[46px] text-mta-accent lg:text-[64px] lg:leading-[60px]">
          Run it anywhere
        </h2>
        <SectionLabel tone="dark">03 / Where</SectionLabel>
      </div>
      <ul className="mt-8">
        {rows.map((row) => (
          <li key={row.name} className="grid gap-3 border-t border-[#2a2a2d] py-6 lg:grid-cols-[200px_1fr_auto] lg:items-center lg:gap-8">
            <span className="mta-label text-[16px] text-mta-accent">{row.name}</span>
            <span className="text-[17px] text-mta-panel-fg">{row.what}</span>
            <span className="min-w-0">{row.action}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MarketingPage() {
  const [result, setResult] = useState<TryResult | undefined>(undefined);
  return (
    <div className="mta-site flex-1 bg-mta-bg font-sans text-mta-fg">
      <main>
        <Hero onResult={setResult} />
        <YouGet result={result} />
        <How />
        <Where />
      </main>
      <Footer />
    </div>
  );
}

const plans = [
  {
    name: 'Try',
    price: '$0',
    note: 'No signup',
    items: ['Any public MCP server', 'REST, OpenAPI and docs', 'Key lasts 24 hours'],
    cta: { label: 'Make an API', href: '/' },
  },
  {
    name: 'Cloud',
    price: '$0',
    note: 'Free during beta',
    items: ['Permanent projects and keys', 'Servers behind OAuth', 'Versioned snapshots and webhooks'],
    cta: { label: 'Sign in', href: appUrl },
    featured: true,
  },
  {
    name: 'Self-host',
    price: 'MIT',
    note: 'Free forever',
    items: ['One Docker image', 'SQLite or Postgres', 'Your keys never leave'],
    cta: { label: 'Read the guide', href: '/docs/self-host' },
  },
] as const;

export function PricingPage() {
  return (
    <div className="mta-site flex-1 bg-mta-bg font-sans text-mta-fg">
      <TopBar />
      <main className="px-4 pt-12 pb-20 sm:px-8 lg:px-[72px] lg:pt-20">
        <h1 className="mta-display text-[clamp(56px,8vw,112px)] leading-[0.9]">
          Free while
          <br />
          in beta.
        </h1>
        <div className="mt-12 grid gap-0 border-2 border-mta-fg lg:grid-cols-3">
          {plans.map((plan) => {
            const featured = 'featured' in plan && plan.featured;
            return (
              <div
                key={plan.name}
                className={`flex flex-col gap-6 p-8 not-last:border-b-2 not-last:border-mta-fg lg:not-last:border-r-2 lg:not-last:border-b-0 ${featured ? 'bg-mta-accent' : ''}`}
              >
                <p className="mta-label">{plan.name}</p>
                <div>
                  <p className="mta-display text-[72px] leading-[64px] tracking-normal">{plan.price}</p>
                  <p className="mt-2 text-[16px] font-medium text-mta-fg">{plan.note}</p>
                </div>
                <ul className="flex flex-1 flex-col gap-3 text-[16px] leading-6">
                  {plan.items.map((item) => (
                    <li key={item} className="flex gap-3">
                      <CheckIcon className="mt-1 h-3.5 w-4 shrink-0" />
                      {item}
                    </li>
                  ))}
                </ul>
                <a
                  href={plan.cta.href}
                  className="mta-focus bg-mta-fg px-5 py-4 text-center text-[16px] font-bold tracking-[0.04em] text-mta-accent uppercase"
                >
                  {plan.cta.label}
                </a>
              </div>
            );
          })}
        </div>
      </main>
      <Footer />
    </div>
  );
}
