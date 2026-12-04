import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  IrDiagram,
  MarketingPage,
  breadcrumbJsonLd,
  buildRobotsTxt,
  buildSitemapXml,
  coreDocsPagePaths,
  faqJsonLd,
  marketingPagePaths,
  organizationJsonLd,
  pageHead,
  pageHeaders,
  softwareApplicationJsonLd,
  techArticleJsonLd,
} from '@mcptoapi/site';

const siteDir = decodeURIComponent(new URL('..', import.meta.url).pathname);

function readDist(dist: 'client' | 'server') {
  const root = join(siteDir, 'dist', dist);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.js') || path.endsWith('.css') || path.endsWith('.html')) files.push(path);
    }
  };
  walk(root);
  return files.map((file) => readFileSync(file, 'utf8')).join('\n');
}

function ldObjects(head: ReturnType<typeof pageHead>) {
  return (head.meta as unknown as Record<string, unknown>[])
    .filter((item) => 'script:ld+json' in item)
    .map((item) => JSON.parse(JSON.stringify(item['script:ld+json'])) as Record<string, unknown>);
}

describe('site SEO, AEO and AI surfaces', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [join(siteDir, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: siteDir, stdio: 'pipe' });
  }, 180_000);

  it('sends noindex headers, meta and robots directives by default', () => {
    expect(pageHeaders(false)['X-Robots-Tag']).toBe('noindex, nofollow');
    const head = pageHead({ title: 'MCPtoAPI', description: 'Compiler', path: '/', indexable: false });
    expect(head.meta).toContainEqual({ name: 'robots', content: 'noindex, nofollow' });
    expect(buildRobotsTxt(false)).toContain('User-agent: *\nDisallow: /');
  });

  it('allows search and answer engines without allowing training when indexable', () => {
    expect(pageHeaders(true)).toEqual({});
    const robots = buildRobotsTxt(true);
    for (const agent of ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended']) {
      expect(robots).toContain(`User-agent: ${agent}\nAllow: /`);
    }
    expect(robots).toContain('Content-Signal: search=yes, ai-input=yes, ai-train=no');
    expect(robots).toContain('Sitemap: https://mcptoapi.com/sitemap.xml');
  });

  it('server-renders semantic marketing content and valid JSON-LD', () => {
    expect(MarketingPage).toBeTypeOf('function');
    const html = renderToStaticMarkup(React.createElement(IrDiagram));
    expect(html).toContain('<figure');
    expect(html).toContain('Capability IR');
    expect(html).toContain('deterministic gateway');

    const objects = [organizationJsonLd(), softwareApplicationJsonLd(), faqJsonLd()].map((value) =>
      JSON.parse(JSON.stringify(value)) as { '@type': string },
    );
    expect(objects.map((value) => value['@type'])).toEqual(['Organization', 'SoftwareApplication', 'FAQPage']);
  });

  it('emits canonical URLs plus valid TechArticle and BreadcrumbList JSON-LD for docs', () => {
    const path = '/docs/quickstart';
    const head = pageHead({
      title: 'Quickstart — MCPtoAPI Docs',
      description: 'Paste an MCP server URL, compile it and make the first API call.',
      path,
      type: 'article',
      jsonLd: [
        techArticleJsonLd({ title: 'Quickstart', description: 'Quickstart', path, modified: '2026-12-04' }),
        breadcrumbJsonLd([
          { name: 'MCPtoAPI', path: '/' },
          { name: 'Docs', path: '/docs' },
          { name: 'Quickstart', path },
        ]),
      ],
      indexable: false,
    });
    expect(head.links).toContainEqual({ rel: 'canonical', href: 'https://mcptoapi.com/docs/quickstart' });
    const types = ldObjects(head).map((value) => value['@type']);
    expect(types).toEqual(['TechArticle', 'BreadcrumbList']);
  });

  it('builds a sitemap containing every marketing and core docs page with lastmod', () => {
    const entries = [...marketingPagePaths, ...coreDocsPagePaths].map((path) => ({ path, lastmod: '2026-12-04' }));
    const xml = buildSitemapXml(entries);
    for (const path of entries.map((entry) => entry.path)) {
      expect(xml).toContain(`<loc>https://mcptoapi.com${path}</loc>`);
    }
    expect(xml.match(/<lastmod>2026-12-04<\/lastmod>/gu)?.length).toBe(entries.length);
  });

  it('links Sign in from the marketing navigation to the sign-in path', () => {
    const server = readDist('server');
    expect(server).toContain('Sign in');
    expect(server).toContain('/sign-in');
  });

  it('build output wires llms, markdown, search, OpenAPI and prelaunch routes', () => {
    const server = readDist('server');
    expect(server).toContain('llms-full.txt');
    expect(server).toContain('text/markdown');
    expect(server).toContain('The product flow is deliberately small');
    expect(server).toContain('application/schema+json');
    expect(server).toContain('api-reference');
    expect(server).toContain('GPTBot');
    expect(server).toContain('noindex, nofollow');
  });
});
