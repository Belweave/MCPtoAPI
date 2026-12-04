import { createGetUrl } from 'fumadocs-core/source';

export const appName = 'MCPtoAPI';
export const docsRoute = '/docs';
export const docsImageRoute = '/og/docs';
export const defaultSiteUrl = 'https://mcptoapi.com';

export const gitConfig = {
  user: 'Belweave',
  repo: 'MCPtoAPI',
  branch: 'main',
};

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string | undefined }) {
  const segments = [...page.slugs, 'image.webp'];
  return { segments, url: getImageUrl(segments, page.locale) };
}
