import { createMiddleware, createCsrfMiddleware, createStart } from '@tanstack/react-start';
import { isMarkdownPreferred } from 'fumadocs-core/negotiation';
import { redirect } from '@tanstack/react-router';
import { docsRoute } from '@/lib/shared';
import { isSiteIndexable } from '@/lib/seo';

const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
});

const llmMiddleware = createMiddleware().server(({ next, request }) => {
  const url = new URL(request.url);

  if (
    url.pathname.startsWith(docsRoute) &&
    !/\.(md|txt)$/u.test(url.pathname) &&
    isMarkdownPreferred(request)
  ) {
    url.pathname += '.md';
    throw redirect({ href: url.href, headers: { Vary: 'Accept' } });
  }

  return next();
});

const robotsMiddleware = createMiddleware().server(async ({ next }) => {
  const result = await next();
  if (!isSiteIndexable()) result.response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return result;
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware, llmMiddleware, robotsMiddleware],
}));
