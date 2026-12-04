import { defaultSiteUrl } from './shared';

export type JsonLd = Record<string, unknown>;

export const organizationJsonLd = (): JsonLd => ({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'MCPtoAPI',
  url: defaultSiteUrl,
  logo: `${defaultSiteUrl}/icon.png`,
  sameAs: ['https://github.com/Belweave/MCPtoAPI'],
});

export const websiteJsonLd = (): JsonLd => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'MCPtoAPI',
  url: defaultSiteUrl,
  potentialAction: {
    '@type': 'SearchAction',
    target: `${defaultSiteUrl}/docs?q={search_term_string}`,
    'query-input': 'required name=search_term_string',
  },
});

export const softwareApplicationJsonLd = (): JsonLd => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'MCPtoAPI',
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'Cloudflare Workers, Node.js, Bun',
  url: defaultSiteUrl,
  description:
    'MCPtoAPI compiles any MCP server into REST and OpenAPI 3.1, GraphQL, typed SDKs, webhooks and SSE.',
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
    description: 'Free during beta',
  },
  license: 'https://opensource.org/licenses/MIT',
});

export const faqItems = [
  {
    question: 'Is MCPtoAPI a proxy?',
    answer:
      'No. MCPtoAPI is a compiler. It reads a server into a lossless Capability IR, compiles API surfaces from that snapshot, and serves them through a deterministic gateway.',
  },
  {
    question: 'Which API surfaces does MCPtoAPI compile?',
    answer:
      'REST with OpenAPI 3.1, GraphQL, typed SDKs, CLI and agent documentation are compiler surfaces. Webhooks and SSE are exposed for servers that advertise event or streaming capabilities.',
  },
  {
    question: 'Does the runtime call an LLM?',
    answer:
      'No. Model output is allowed only at design time, where it is pinned in snapshots and verified. The request path is deterministic.',
  },
  {
    question: 'Can I self-host MCPtoAPI?',
    answer:
      'Yes. MCPtoAPI is MIT-licensed open source and ships as one Docker image with SQLite by default and Postgres as an opt-in.',
  },
  {
    question: 'What happens when an upstream MCP server changes?',
    answer:
      'Snapshots are immutable and content-addressed. MCPtoAPI diffs snapshots, classifies additive changes as minor, and publishes a new major API version for breaking changes while keeping older versions alive where possible.',
  },
] as const;

export const faqJsonLd = (): JsonLd => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqItems.map((item) => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.answer,
    },
  })),
});

export const techArticleJsonLd = (input: {
  title: string;
  description?: string | undefined;
  path: string;
  modified?: Date | string;
}): JsonLd => ({
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  headline: input.title,
  description: input.description,
  url: absoluteUrl(input.path),
  dateModified: input.modified instanceof Date ? input.modified.toISOString() : input.modified,
  author: {
    '@type': 'Organization',
    name: 'MCPtoAPI',
    url: defaultSiteUrl,
  },
  publisher: {
    '@type': 'Organization',
    name: 'MCPtoAPI',
    url: defaultSiteUrl,
  },
});

export const breadcrumbJsonLd = (items: readonly { name: string; path: string }[]): JsonLd => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((item, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: item.name,
    item: absoluteUrl(item.path),
  })),
});

export function absoluteUrl(path: string, siteUrl = siteOrigin()): string {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${siteUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

export function siteOrigin(): string {
  const env = readEnv('SITE_URL');
  return (env && env.replace(/\/$/u, '')) || defaultSiteUrl;
}

export function isSiteIndexable(envValue = readEnv('SITE_INDEXABLE')): boolean {
  return envValue === '1';
}

function readEnv(name: string): string | undefined {
  const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  if (metaEnv?.[name] !== undefined) return metaEnv[name];
  return (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name];
}

export function robotsMeta(indexable = isSiteIndexable()): { name: 'robots'; content: string } {
  return {
    name: 'robots',
    content: indexable ? 'index, follow, max-image-preview:large' : 'noindex, nofollow',
  };
}

export function pageHead(input: {
  title: string;
  description: string;
  path: string;
  type?: 'website' | 'article';
  image?: string;
  jsonLd?: JsonLd | JsonLd[];
  indexable?: boolean;
}) {
  const indexable = input.indexable ?? isSiteIndexable();
  const canonical = absoluteUrl(input.path);
  const image = absoluteUrl(input.image ?? '/og/default.webp');
  const jsonLd = input.jsonLd ? (Array.isArray(input.jsonLd) ? input.jsonLd : [input.jsonLd]) : [];
  return {
    meta: [
      { title: input.title },
      { name: 'description', content: input.description },
      robotsMeta(indexable),
      { property: 'og:site_name', content: 'MCPtoAPI' },
      { property: 'og:type', content: input.type ?? 'website' },
      { property: 'og:title', content: input.title },
      { property: 'og:description', content: input.description },
      { property: 'og:url', content: canonical },
      { property: 'og:image', content: image },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: input.title },
      { name: 'twitter:description', content: input.description },
      { name: 'twitter:image', content: image },
      ...jsonLd.map((item) => ({ 'script:ld+json': item }) as never),
    ],
    links: [{ rel: 'canonical', href: canonical }],
  };
}

export function pageHeaders(indexable = isSiteIndexable()): Record<string, string> {
  return indexable ? {} : { 'X-Robots-Tag': 'noindex, nofollow' };
}

export function buildRobotsTxt(indexable = isSiteIndexable()): string {
  if (!indexable) {
    return [
      'User-agent: *',
      'Disallow: /',
      '',
      '# MCPtoAPI is in pre-launch. Set SITE_INDEXABLE=1 only when the site is ready to be indexed.',
      '',
    ].join('\n');
  }

  const aiCrawlers = [
    'GPTBot',
    'OAI-SearchBot',
    'ClaudeBot',
    'Claude-SearchBot',
    'PerplexityBot',
    'Google-Extended',
    'Applebot-Extended',
  ];
  return [
    ...aiCrawlers.flatMap((agent) => [`User-agent: ${agent}`, 'Allow: /', '']),
    'User-agent: *',
    'Content-Signal: search=yes, ai-input=yes, ai-train=no',
    'Allow: /',
    '',
    `Sitemap: ${absoluteUrl('/sitemap.xml')}`,
    '',
  ].join('\n');
}

export type SitemapEntry = {
  path: string;
  lastmod?: Date | string | undefined;
  changefreq?: 'weekly' | 'monthly';
  priority?: string;
};

const xmlEscape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function buildSitemapXml(entries: readonly SitemapEntry[], siteUrl = siteOrigin()): string {
  const body = entries
    .map((entry) => {
      const lastmod = entry.lastmod
        ? `\n    <lastmod>${xmlEscape(entry.lastmod instanceof Date ? entry.lastmod.toISOString().slice(0, 10) : entry.lastmod)}</lastmod>`
        : '';
      const changefreq = entry.changefreq ? `\n    <changefreq>${entry.changefreq}</changefreq>` : '';
      const priority = entry.priority ? `\n    <priority>${entry.priority}</priority>` : '';
      return `  <url>\n    <loc>${xmlEscape(absoluteUrl(entry.path, siteUrl))}</loc>${lastmod}${changefreq}${priority}\n  </url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
