import { createFileRoute } from '@tanstack/react-router';
import { PricingPage } from '@/components/marketing';
import { organizationJsonLd, pageHead } from '@/lib/seo';

export const Route = createFileRoute('/pricing')({
  head: () =>
    pageHead({
      title: 'Pricing — MCPtoAPI',
      description: 'MCPtoAPI is free during beta and MIT-licensed for self-hosting.',
      path: '/pricing',
      jsonLd: organizationJsonLd(),
    }),
  component: PricingPage,
});
