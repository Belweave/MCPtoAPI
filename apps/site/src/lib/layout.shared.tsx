import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { gitConfig } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="font-mono text-sm font-semibold tracking-tight">
          <span className="text-fd-primary">mcp</span>toapi
        </span>
      ),
    },
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
    links: [
      { text: 'Docs', url: '/docs' },
      { text: 'Pricing', url: '/pricing' },
      { text: 'Sign in', url: '/sign-in' },
    ],
  };
}
