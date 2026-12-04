import { createFileRoute } from '@tanstack/react-router';
import { irJsonSchema } from '@mcptoapi/ir';

export const Route = createFileRoute('/ir/v0')({
  server: {
    handlers: {
      GET: () =>
        new Response(JSON.stringify(irJsonSchema(), null, 2), {
          headers: {
            'content-type': 'application/schema+json; charset=utf-8',
            'cache-control': 'public, max-age=3600',
          },
        }),
    },
  },
});
