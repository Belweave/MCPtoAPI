import { Link } from '@tanstack/react-router';

export function NotFound() {
  return (
    <main className="mta-site mta-gutter flex flex-1 flex-col items-start gap-6 bg-mta-bg pt-[calc(var(--mta-header-h)+64px)] pb-24 text-mta-fg">
      <p className="mta-label text-mta-muted">404</p>
      <h1 className="mta-display text-[clamp(56px,8vw,112px)] leading-[0.9]">Not found.</h1>
      <p className="text-[18px] text-mta-muted">That page does not exist, or it moved.</p>
      <div className="flex gap-3">
        <Link to="/" className="mta-focus bg-mta-fg px-5 py-4 text-[16px] font-bold tracking-[0.04em] text-mta-accent uppercase">
          Home
        </Link>
        <Link to="/docs" className="mta-focus border-2 border-mta-fg px-5 py-[14px] text-[16px] font-bold tracking-[0.04em] uppercase">
          Docs
        </Link>
      </div>
    </main>
  );
}
