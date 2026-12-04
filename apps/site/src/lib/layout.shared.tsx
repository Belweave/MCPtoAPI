import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { gitConfig } from './shared';

/**
 * Fumadocs options for the docs shell. The site header (rendered once by the root route) carries the logo and
 * the main nav, so the docs layout shows neither: no title, no duplicate links.
 */
export function docsOptions(): BaseLayoutProps {
  return {
    nav: { enabled: true },
    slots: { navTitle: NoTitle },
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
    links: [],
  };
}

function NoTitle() {
  return null;
}
