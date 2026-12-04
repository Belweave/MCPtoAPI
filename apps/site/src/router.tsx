import { createRouter as createTanStackRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { NotFound } from '@/components/not-found';

export function getRouter() {
  return createTanStackRouter({
    routeTree,
    // Hovering or focusing a link fetches the next route's code and data, so most navigations render at once.
    defaultPreload: 'intent',
    defaultPreloadDelay: 40,
    // Loader data stays fresh for a minute; docs pages also cache their own MDX chunks.
    defaultStaleTime: 60_000,
    // Show pending UI only when a navigation is actually slow, then hold it long enough not to flash.
    defaultPendingMs: 400,
    defaultPendingMinMs: 300,
    defaultViewTransition: true,
    scrollRestoration: true,
    defaultStructuralSharing: true,
    defaultNotFoundComponent: NotFound,
  });
}
