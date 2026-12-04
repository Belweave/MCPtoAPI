import { Atom } from 'effect/reactivity';
import { defaultControlBase, type DashboardSession } from './control';

export type SessionState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly session: DashboardSession | null };

export const sessionStateAtom = Atom.make<SessionState>({ status: 'loading' }).pipe(Atom.keepAlive);

/** Kept in sessionStorage: the admin token lives only as long as the tab, never across browser restarts. */
export const dashboardSessionKey = 'mcptoapi.dashboard.session.v1';

export const readStoredSession = (storage: Pick<Storage, 'getItem'>): DashboardSession | null => {
  const raw = storage.getItem(dashboardSessionKey);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.token !== 'string' || record.token.trim() === '') return null;
    return {
      token: record.token,
      controlBase: typeof record.controlBase === 'string' && record.controlBase.trim() !== ''
        ? record.controlBase
        : defaultControlBase,
    };
  } catch {
    return null;
  }
};

export const writeStoredSession = (storage: Pick<Storage, 'setItem' | 'removeItem'>, session: DashboardSession | null) => {
  if (session === null) storage.removeItem(dashboardSessionKey);
  else storage.setItem(dashboardSessionKey, JSON.stringify(session));
};
