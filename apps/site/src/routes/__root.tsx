import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router';
import * as React from 'react';
import appCss from '@/styles.css?url';
import { RootProvider } from 'fumadocs-ui/provider/tanstack';
import { PostHogAnalytics } from '@/components/posthog';
import { pageHeaders } from '@/lib/seo';

export const Route = createRootRoute({
  headers: () => pageHeaders(),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'theme-color', content: '#0b0f14' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
    ],
  }),
  component: RootComponent,
});

function RootComponent() {
  return (
    <html suppressHydrationWarning lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="flex min-h-screen flex-col">
        <RootProvider
          search={{
            options: {
              type: 'static',
            },
          }}
        >
          <Outlet />
        </RootProvider>
        <PostHogAnalytics />
        <Scripts />
      </body>
    </html>
  );
}
