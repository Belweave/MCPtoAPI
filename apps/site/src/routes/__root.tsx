import { createRootRoute, HeadContent, Outlet, Scripts, useRouterState } from '@tanstack/react-router';
import * as React from 'react';
import appCss from '@/styles.css?url';
import { RootProvider } from 'fumadocs-ui/provider/tanstack';
import { PostHogAnalytics } from '@/components/posthog';
import { SiteHeader } from '@/components/site-header';
import { pageHeaders } from '@/lib/seo';

export const Route = createRootRoute({
  headers: () => pageHeaders(),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'theme-color', content: '#FFD400' },
    ],
    links: [
      { rel: 'preload', href: '/fonts/OpenMono-ExtraCondensedBlack.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
      { rel: 'preload', href: '/fonts/OpenMono-Medium.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
    ],
  }),
  component: RootComponent,
});

function RootComponent() {
  // Marketing pages are drawn for light only; the docs follow the reader's theme.
  const inDocs = useRouterState({ select: (state) => state.location.pathname.startsWith('/docs') });
  return (
    <html suppressHydrationWarning lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="flex min-h-screen flex-col">
        <RootProvider
          theme={inDocs ? {} : { forcedTheme: 'light' }}
          search={{
            options: {
              type: 'static',
            },
          }}
        >
          <SiteHeader />
          <Outlet />
        </RootProvider>
        <PostHogAnalytics />
        <Scripts />
      </body>
    </html>
  );
}
