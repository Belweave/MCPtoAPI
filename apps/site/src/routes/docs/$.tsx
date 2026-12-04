import { createFileRoute, notFound } from '@tanstack/react-router';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { createServerFn } from '@tanstack/react-start';
import { docs } from '@/lib/collections';
import { source } from '@/lib/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  EditOnGitHub,
  MarkdownCopyButton,
  PageLastUpdate,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { baseOptions } from '@/lib/layout.shared';
import { getPageImageUrl, gitConfig } from '@/lib/shared';
import { useFumadocsLoader, type SerializedPageTree } from 'fumadocs-core/source/client';
import { Suspense, use } from 'react';
import { useMDXComponents } from '@/components/mdx';
import { OpenAPIPage } from '@/components/api-page';
import type { OpenAPIPageProps } from 'fumadocs-openapi/ui';
import { breadcrumbJsonLd, pageHead, techArticleJsonLd } from '@/lib/seo';

export const Route = createFileRoute('/docs/$')({
  component: Page,
  loader: async ({ params }) => {
    const slugs = params._splat?.split('/') ?? [];
    const data = await serverLoader({ data: slugs });
    if (data.type === 'docs') await docs.getPage(data.path)?.preload();
    return data;
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const path = loaderData.type === 'docs' ? loaderData.url : loaderData.url;
    const crumbs = [
      { name: 'MCPtoAPI', path: '/' },
      { name: 'Docs', path: '/docs' },
      ...(path === '/docs' ? [] : [{ name: loaderData.title, path }]),
    ];
    return pageHead({
      title: `${loaderData.title} | MCPtoAPI Docs`,
      description: loaderData.description ?? 'MCPtoAPI documentation for compiling MCP servers into APIs.',
      path,
      type: 'article',
      image: loaderData.imageUrl,
      jsonLd: [
        techArticleJsonLd({
          title: loaderData.title,
          description: loaderData.description,
          path,
          ...(('lastModified' in loaderData && loaderData.lastModified) ? { modified: loaderData.lastModified } : {}),
        }),
        breadcrumbJsonLd(crumbs),
      ],
    });
  },
});

type DocsLoaderResult =
  | {
      type: 'docs';
      path: string;
      url: string;
      title: string;
      description?: string;
      markdownUrl: string;
      imageUrl: string;
      lastModified?: string;
      pageTree: SerializedPageTree;
    }
  | {
      type: 'openapi';
      url: string;
      title: string;
      description?: string;
      props: OpenAPIPageProps;
      imageUrl: string;
      pageTree: SerializedPageTree;
    };

const serverLoader = createServerFn({
  method: 'GET',
})
  .validator((slugs: string[]) => slugs)
  .handler(async ({ data: slugs }): Promise<DocsLoaderResult> => {
    const page = source.getPage(slugs);
    if (!page) throw notFound();

    const pageTree = await source.serializePageTree(source.getPageTree());
    const imageUrl = getPageImageUrl(page).url;
    if ((page as { type?: string }).type === 'openapi') {
      const data = page.data as {
        title: string;
        description?: string;
        getOpenAPIPageProps: () => OpenAPIPageProps;
      };
      return {
        type: 'openapi',
        url: page.url,
        title: data.title,
        ...(data.description ? { description: data.description } : {}),
        props: data.getOpenAPIPageProps(),
        imageUrl,
        pageTree,
      };
    }

    const data = page.data as {
      title?: string;
      description?: string;
      lastModified?: Date;
    };
    return {
      type: 'docs',
      path: page.path,
      url: page.url,
      title: data.title ?? 'MCPtoAPI Docs',
      ...(data.description ? { description: data.description } : {}),
      markdownUrl: `${page.url}.md`,
      imageUrl,
      ...(data.lastModified ? { lastModified: data.lastModified.toISOString() } : {}),
      pageTree,
    };
  });

function Content({ path, markdownUrl, lastModified }: { path: string; markdownUrl: string; lastModified?: string }) {
  const page = docs.getPage(path);
  if (!page) throw new Error(`unknown page: ${path}`);

  const { toc } = use(page.load());
  const MDX = page.body;
  const githubUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/apps/site/content/docs/${encodeURI(path)}`;

  return (
    <DocsPage toc={toc}>
      <DocsTitle>{page.title}</DocsTitle>
      <DocsDescription>{page.description}</DocsDescription>
      <div className="-mt-4 flex flex-row flex-wrap items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover markdownUrl={markdownUrl} githubUrl={githubUrl} />
        <EditOnGitHub href={githubUrl} />
      </div>
      <DocsBody>
        <MDX components={useMDXComponents()} />
      </DocsBody>
      {lastModified ? <PageLastUpdate date={new Date(lastModified)} /> : null}
    </DocsPage>
  );
}

function Page() {
  const data = useFumadocsLoader(Route.useLoaderData()) as unknown as DocsLoaderResult;

  return (
    <DocsLayout {...baseOptions()} tree={data.pageTree as never}>
      {data.type === 'openapi' ? (
        <DocsPage full>
          <DocsTitle>{data.title}</DocsTitle>
          {data.description ? <DocsDescription>{data.description}</DocsDescription> : null}
          <DocsBody>
            <OpenAPIPage {...data.props} />
          </DocsBody>
        </DocsPage>
      ) : (
        <Suspense>
          <Content
            path={data.path}
            markdownUrl={data.markdownUrl}
            {...(data.lastModified ? { lastModified: data.lastModified } : {})}
          />
        </Suspense>
      )}
    </DocsLayout>
  );
}
