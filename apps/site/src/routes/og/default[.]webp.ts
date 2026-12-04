import { createFileRoute } from '@tanstack/react-router';
import { generateOGImage } from 'fumadocs-ui/og/takumi';
import { appName } from '@/lib/shared';

export const Route = createFileRoute('/og/default.webp')({
  server: {
    handlers: {
      GET: () =>
        generateOGImage({
          title: 'Any MCP server. Every API.',
          description: 'Compile MCP servers into REST, GraphQL, SDKs, webhooks and SSE.',
          site: appName,
          format: 'webp',
        }),
    },
  },
});
