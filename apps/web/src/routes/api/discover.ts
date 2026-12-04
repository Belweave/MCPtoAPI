import { createFileRoute } from '@tanstack/react-router';
import { Effect } from 'effect';
import { McpUpstream, McpUpstreamLive } from '@mcptoapi/connector';
import { controlBaseRejection, normalizeControlBase } from '@/lib/control';
import { upstreamUrlRejection } from '@/lib/upstream-policy';

const loopbackHost = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/iu;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

const messageOf = (error: unknown) => {
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    if (typeof record.reason === 'string') return record.reason;
    if (typeof record.message === 'string') return record.message;
  }
  return 'Discovery failed';
};

const validateAdminToken = async (request: Request, controlBase: unknown): Promise<boolean> => {
  const authorization = request.headers.get('authorization');
  if (authorization === null || authorization.trim() === '') return false;
  const origin = new URL(request.url).origin;
  const configured = typeof process === 'undefined' ? undefined : process.env.CONTROL_API_URL;
  const selected = configured === undefined || configured.trim() === ''
    ? typeof controlBase === 'string' && controlBase.trim() !== '' ? normalizeControlBase(controlBase) : `${origin}/api`
    : configured.replace(/\/+$/u, '');
  if (controlBaseRejection(selected) !== undefined) return false;
  const base = selected.startsWith('/') ? `${origin}${selected}` : selected;
  const response = await fetch(`${base}/orgs`, {
    headers: { authorization },
  }).catch(() => null);
  return response?.ok === true;
};

export const Route = createFileRoute('/api/discover')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body: unknown = await request.json().catch(() => undefined);
        const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
        if (!(await validateAdminToken(request, record.controlBase))) return json({ error: 'Missing or invalid bearer token' }, 401);
        const raw = record.url;
        const allowLoopback = loopbackHost.test(new URL(request.url).hostname);
        const rejection = upstreamUrlRejection(raw, { allowLoopback });
        if (rejection !== undefined) return json({ error: rejection }, 400);
        try {
          const snapshot = await Effect.runPromise(
            Effect.gen(function* () {
              const upstream = yield* McpUpstream;
              return yield* upstream.discover({ url: raw as string });
            }).pipe(Effect.provide(McpUpstreamLive)),
          );
          return json(snapshot, 201);
        } catch (error) {
          return json({ error: messageOf(error) }, 502);
        }
      },
    },
  },
});
