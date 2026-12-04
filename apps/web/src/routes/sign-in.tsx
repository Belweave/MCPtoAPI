import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useAtom } from '@effect/atom-react';
import { useState } from 'react';
import { listOrgs, normalizeControlBase } from '@/lib/control';
import { sessionStateAtom, writeStoredSession } from '@/lib/session';
import { SignInView } from '@/components/sign-in';

export const Route = createFileRoute('/sign-in')({
  component: SignInRoute,
});

function SignInRoute() {
  const navigate = useNavigate();
  const [, setSessionState] = useAtom(sessionStateAtom);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <SignInView
      pending={pending}
      error={error}
      onSignIn={({ controlBase, token }) => {
        const session = { controlBase: normalizeControlBase(controlBase), token: token.trim() };
        setPending(true);
        setError(null);
        listOrgs(session)
          .then(() => {
            writeStoredSession(window.sessionStorage, session);
            setSessionState({ status: 'ready', session });
            void navigate({ to: '/app' });
          })
          .catch((cause: unknown) => {
            setError(cause instanceof Error ? cause.message : 'Sign-in failed');
          })
          .finally(() => setPending(false));
      }}
    />
  );
}
