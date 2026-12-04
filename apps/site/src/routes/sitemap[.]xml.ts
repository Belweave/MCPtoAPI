import { createFileRoute } from '@tanstack/react-router';
import { buildSitemapXml, type SitemapEntry } from '@/lib/seo';
import { source } from '@/lib/source';

declare const __SITE_BUILD_DATE__: string;

const marketing: SitemapEntry[] = [
  { path: '/', lastmod: __SITE_BUILD_DATE__, changefreq: 'weekly', priority: '1.0' },
  { path: '/pricing', lastmod: __SITE_BUILD_DATE__, changefreq: 'monthly', priority: '0.6' },
];

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: () => {
        const docs = source.getPages().map((page) => {
          const data = page.data as { lastModified?: Date };
          return {
            path: page.url,
            lastmod: data.lastModified ?? __SITE_BUILD_DATE__,
            changefreq: 'weekly' as const,
            priority: page.url === '/docs' ? '0.9' : '0.7',
          };
        });
        return new Response(buildSitemapXml([...marketing, ...docs]), {
          headers: { 'content-type': 'application/xml; charset=utf-8' },
        });
      },
    },
  },
});
