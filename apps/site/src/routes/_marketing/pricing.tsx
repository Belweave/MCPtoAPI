import { createFileRoute } from '@tanstack/react-router';
import { PricingPage } from '@/components/marketing';
import { organizationJsonLd, pageHead } from '@/lib/seo';

export const Route = createFileRoute('/_marketing/pricing')({
  head: () =>
    pageHead({
      title: 'Pricing | MCPtoAPI',
      description: 'MCPtoAPI Cloud is free during beta. Self-hosting is MIT licensed and free forever.',
      path: '/pricing',
      jsonLd: organizationJsonLd(),
    }),
  component: PricingPage,
});
