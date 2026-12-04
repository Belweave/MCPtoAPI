# ADR-0017: Accounts and authentication with Better Auth

- Status: accepted
- Date: 2026-12-04

## Context
The beta needs real accounts: sign-in to the dashboard, orgs with roles, claiming 24h try projects, and approving CLI
device logins in the UI instead of with curl. We want email/password, social OAuth, enterprise SSO (OIDC and SAML),
SCIM, passkeys, 2FA and passwordless email codes to be a config flag away, without paying WorkOS-style vendors.
Better Auth ships every one of these as first-party plugins (`better-auth/plugins`, `@better-auth/sso`,
`@better-auth/passkey`), runs on Workers with a native D1 dialect, and on SQLite/Postgres for self-host.

## Decision
- **One package, both hosts.** `@mcptoapi/auth` builds the Better Auth instance from a typed config. Cloud stores auth
  tables in a D1 database per stage (`mcptoapi-<stage>-auth`) next to the gateway Worker. Self-host stores them in its
  existing SQLite/Postgres. The self-host admin token stays as break-glass access and for first-run bootstrap.
- **On at launch:** GitHub and Google OAuth, email one-time codes (`emailOTP`, also used for invites and verification),
  and passkeys (`@better-auth/passkey`, add after first sign-in or sign in directly).
- **Wired but off** (one flag each, plugins installed and migrated): email + password, magic link, 2FA (TOTP, email OTP,
  backup codes, trusted devices), enterprise SSO (`@better-auth/sso`, OIDC + SAML 2.0, DNS domain verification on,
  enabled per org by an `sso` flag that an admin sets now and a plan sets later), SCIM, admin plugin.
- **Orgs:** the organization plugin with owner, admin and member roles and invitations. Every new user gets a personal
  org (owner). Try projects the user created from the same browser in the last 24h are claimed into it.
- **Email:** a `Mailer` port in `@mcptoapi/ports`. Cloud uses AgentMail (sending from an inbox on the mcptoapi.com domain).
  Self-host uses SMTP. Nightmail and the McpToolAdapter follow ADR-0012.
- **Secrets:** the Better Auth secret derives from the vault root key with HKDF-SHA-384 under
  `mcptoapi/auth/v1`, so there is no new secret to manage. Session tokens and API keys stay opaque and hashed (ADR-0010).
- **Sessions are for humans** (dashboard cookies). Machines use project API keys; the CLI uses RFC 8628 device tokens,
  which a signed-in user approves at `/device` in the dashboard.
- **Management API auth** (ADR-0009) accepts a session, a device token, or (self-host only) the admin token, and every
  call is scoped to orgs the caller belongs to with the caller's role.

## Consequences
- Passkeys, OIDC and SAML verify classical signatures; ADR-0010 is amended to allow verifying external identity
  protocols while keeping our own crypto symmetric/PQ.
- Turning on a wired-off method is a config change plus (for SSO) a per-org flag, not a code change.
- D1 has no interactive transactions; Better Auth uses `batch()` there. Tests run the auth package on SQLite.

## Verification
HTTP journeys through the public API on the self-host server: email-code sign-up creates a personal org, claims a try
project, approves a CLI device login, and a member cannot act on another org (break: drop the org scope). A config test
proves each wired-off plugin can be switched on without code changes. The CBOM lists the verified classical algorithms.
