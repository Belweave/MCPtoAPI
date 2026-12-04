import { createFileRoute, Outlet } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { useFumadocsLoader } from 'fumadocs-core/source/client';
import { docsOptions } from '@/lib/layout.shared';
import { source } from '@/lib/source';

/** The sidebar tree, fetched once per session: it only changes on deploy. */
const loadPageTree = createServerFn({ method: 'GET' }).handler(async () => ({
  pageTree: await source.serializePageTree(source.getPageTree()),
}));

export const Route = createFileRoute('/docs')({
  loader: () => loadPageTree(),
  staleTime: Number.POSITIVE_INFINITY,
  shouldReload: false,
  component: DocsShell,
});

function DocsShell() {
  const { pageTree } = useFumadocsLoader(Route.useLoaderData());
  return (
    <div className="mta-docs flex flex-1 flex-col">
      <DocsLayout {...docsOptions()} tree={pageTree}>
        <Outlet />
      </DocsLayout>
    </div>
  );
}
