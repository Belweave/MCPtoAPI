import { createFileRoute } from '@tanstack/react-router';
import { MarketingPage } from '@/components/marketing';
import { organizationJsonLd, pageHead, softwareApplicationJsonLd, websiteJsonLd } from '@/lib/seo';

export const Route = createFileRoute('/_marketing/')({
  head: () =>
    pageHead({
      title: 'MCPtoAPI: turn any MCP server into an API',
      description: 'Paste an MCP server URL. Get a REST API with OpenAPI, docs and typed SDKs in seconds.',
      path: '/',
      jsonLd: [organizationJsonLd(), websiteJsonLd(), softwareApplicationJsonLd()],
    }),
  component: MarketingPage,
});
