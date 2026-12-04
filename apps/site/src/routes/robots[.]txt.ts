import { createFileRoute } from '@tanstack/react-router';
import { buildRobotsTxt, isSiteIndexable } from '@/lib/seo';

export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: () =>
        new Response(buildRobotsTxt(isSiteIndexable()), {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    },
  },
});
