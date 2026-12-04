import { Link, useRouterState } from '@tanstack/react-router';
import { Logo } from '@/components/brand';
import { gitConfig } from '@/lib/shared';

export const githubUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;
/** The dashboard is a separate app, so it is a document navigation, not a router link. */
export const appUrl = '/sign-in';

/**
 * One header for every page, rendered once by the root route so it never remounts: the logo and nav sit at the
 * same pixels on the homepage, pricing and docs. Its height is `--mta-header-h`, which pages and the docs layout
 * offset against. Over marketing pages it floats (the homepage's yellow panel runs up behind the nav); in the docs
 * it sticks, so the sidebar and table of contents tuck under it.
 */
export function SiteHeader() {
  const inDocs = useRouterState({ select: (state) => state.location.pathname.startsWith('/docs') });
  const loading = useRouterState({ select: (state) => state.isLoading });

  return (
    <header
      data-docs={inDocs}
      className={`mta-header inset-x-0 top-0 z-40 h-(--mta-header-h) ${
        inDocs ? 'sticky border-b border-fd-border bg-fd-background/90 backdrop-blur-sm' : 'absolute'
      }`}
    >
      <div className="mta-gutter flex h-full items-center justify-between gap-6">
        <Link to="/" aria-label="MCPtoAPI home" className="mta-focus shrink-0">
          <Logo tone="auto" />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-5 sm:gap-7">
          <HeaderLink to="/docs" label="Docs" />
          <HeaderLink to="/pricing" label="Pricing" className="max-sm:hidden" />
          <a href={githubUrl} className={`${linkClass} max-sm:hidden`}>
            GitHub
          </a>
          <a
            href={appUrl}
            className="mta-focus bg-mta-fg px-4 py-[9px] text-[16px] font-semibold text-mta-accent dark:bg-mta-accent dark:text-mta-fg"
          >
            Sign in
          </a>
        </nav>
      </div>
      <div
        aria-hidden
        className={`absolute bottom-0 left-0 h-[3px] bg-mta-fg transition-[width,opacity] ease-out dark:bg-mta-accent ${
          loading ? 'w-2/3 opacity-100 duration-[1200ms]' : 'w-full opacity-0 duration-300'
        }`}
      />
    </header>
  );
}

const linkClass =
  'mta-focus text-[16px] font-semibold text-mta-fg underline-offset-[6px] decoration-2 hover:underline dark:text-mta-panel-fg';

function HeaderLink({ to, label, className = '' }: { to: '/docs' | '/pricing'; label: string; className?: string }) {
  return (
    <Link
      to={to}
      className={`${linkClass} ${className}`}
      activeProps={{ className: 'underline', 'aria-current': 'page' }}
      activeOptions={{ includeSearch: false }}
    >
      {label}
    </Link>
  );
}
