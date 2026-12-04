import { createFileRoute } from '@tanstack/react-router';
import { MarketingPage } from '@/components/marketing';
import { faqJsonLd, organizationJsonLd, pageHead, softwareApplicationJsonLd, websiteJsonLd } from '@/lib/seo';

export const Route = createFileRoute('/')({
  head: () =>
    pageHead({
      title: 'MCPtoAPI — Any MCP server. Every API.',
      description:
        'Compile any MCP server into REST + OpenAPI 3.1, GraphQL, typed SDKs, webhooks and SSE. Not a proxy: a deterministic compiler.',
      path: '/',
      jsonLd: [organizationJsonLd(), websiteJsonLd(), softwareApplicationJsonLd(), faqJsonLd()],
    }),
  component: MarketingPage,
});
