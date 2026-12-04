import { createFileRoute } from '@tanstack/react-router';
import { ogImage } from '@/lib/og';

export const Route = createFileRoute('/og/default.webp')({
  server: {
    handlers: {
      GET: ({ request }) => ogImage({ request, title: ['Turn any', 'MCP server', 'into an API.'] }),
    },
  },
});
