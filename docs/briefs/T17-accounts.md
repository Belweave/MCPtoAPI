# T17: Accounts and sign-in (`@mcptoapi/auth`)

Stage S6 · Depends on: T10, T11, T13 · Budget: about 150K tokens

## Goal
Real accounts on the self-host server and in the dashboard, built so every sign-in method in ADR-0017 is a config flag
away. The cloud wiring is T18; this brief makes the package and proves it on self-host.

## Read first
AGENTS.md, ADR-0009, ADR-0010 (identity-protocol amendment), ADR-0011, ADR-0012, ADR-0017, `packages/control`
(auth.ts, http.ts, stores.ts), `apps/server/src/app.ts` and `device.ts`, `apps/web/src/routes/sign-in.tsx`.

## Deliverables
- `packages/auth`: a typed `AuthConfig` → Better Auth instance factory. Pin the latest stable `better-auth`,
  `@better-auth/sso` and `@better-auth/passkey` that are at least 24h old (exact versions; say why in the PR).
  On: GitHub, Google, `emailOTP`, passkey, organization (owner/admin/member, invitations). Wired off: email+password,
  magicLink, twoFactor, sso (domain verification on), scim, admin. Secret from HKDF(root key, `mcptoapi/auth/v1`).
- A `Mailer` port in `@mcptoapi/ports` with an AgentMail adapter (cloud) and an SMTP adapter (self-host), plus a
  loopback test double. Email-code and invite emails are plain, branded text.
- Control-plane `Authn` that accepts a Better Auth session, a device token, or (self-host) the admin token, and resolves
  the caller's org memberships and role. Every management route is scoped to the caller's orgs.
- Sign-up creates a personal org (owner) and claims try projects created from the same browser in the last 24h.
- Dashboard: sign-in page with GitHub, Google, email code and passkey; org switcher from real memberships; a `/device`
  page that approves a CLI device code for the signed-in user (replacing the curl step).
- Self-host: Better Auth tables in the existing SQLite/Postgres via migrations; the admin token keeps working.

## Acceptance
HTTP journeys on the self-host server with a loopback mail double and fixture OAuth server: email-code sign-up →
personal org → claim a try project → approve `mcptoapi login` at `/device`. A member of org A gets 404 on org B
(break: drop org scoping). A config test flips each wired-off plugin on and proves its routes mount. Breaks are proven.
