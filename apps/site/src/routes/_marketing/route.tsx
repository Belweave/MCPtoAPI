import { createFileRoute, Outlet } from '@tanstack/react-router';
import { Footer } from '@/components/marketing';

/** Pathless layout for marketing pages: a light page under the floating header, and one footer. */
export const Route = createFileRoute('/_marketing')({
  component: MarketingLayout,
});

function MarketingLayout() {
  return (
    <div className="mta-site flex flex-1 flex-col bg-mta-bg font-sans text-mta-fg">
      <div className="mta-page flex-1">
        <Outlet />
      </div>
      <Footer />
    </div>
  );
}
