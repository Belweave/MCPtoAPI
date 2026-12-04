import { createFileRoute } from '@tanstack/react-router';
import { ogImage } from '@/lib/og';
import { source } from '@/lib/source';

export const Route = createFileRoute('/og/docs/$')({
  server: {
    handlers: {
      GET: ({ params, request }) => {
        const slugs = (params._splat?.split('/') ?? []).filter((value) => value.length > 0).slice(0, -1);
        const page = source.getPage(slugs);
        if (!page) return new Response(undefined, { status: 404 });
        return ogImage({ request, label: 'Docs', title: page.data.title ?? 'MCPtoAPI docs', ...(page.data.description ? { description: page.data.description } : {}) });
      },
    },
  },
});
