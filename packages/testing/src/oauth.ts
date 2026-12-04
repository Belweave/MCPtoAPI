import { Effect } from "effect";
import { createHash, randomUUID } from "node:crypto";
import { listenLoopback, readBody, type FixtureServerError } from "./http.ts";

export interface OAuthFixtureHandle {
  readonly url: string;
  readonly registerCimdClient: (path: string, metadata: { redirectUris: readonly string[]; [key: string]: unknown }) => Effect.Effect<void, Error>;
}

interface AuthorizationCode {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scope?: string;
  readonly resource?: string;
}

interface RefreshToken {
  readonly clientId: string;
  readonly scope?: string;
  readonly resource?: string;
}

const json = (status: number, value: unknown, headers: Record<string, string> = {}) => ({ status, value, headers });
const oauthError = (status: number, error: string, description: string) => json(status, { error, error_description: description });

export const startOAuthFixture = (): Effect.Effect<OAuthFixtureHandle, FixtureServerError, import("effect/Scope").Scope> =>
  Effect.gen(function* () {
    const clients = new Map<string, { redirectUris: string[]; metadata: Record<string, unknown> }>();
    const codes = new Map<string, AuthorizationCode>();
    const refreshTokens = new Map<string, RefreshToken>();
    let issuer = "";
    const write = (res: import("node:http").ServerResponse, out: { status: number; value: unknown; headers: Record<string, string> }) => {
      res.writeHead(out.status, { "content-type": "application/json", ...out.headers });
      res.end(JSON.stringify(out.value));
    };
    const listening = yield* listenLoopback(async (req, res) => {
      issuer ||= listeningPlaceholder();
      const url = new URL(req.url ?? "/", issuer);
      if (req.method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
        write(res, json(200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          registration_endpoint: `${issuer}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        }));
        return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/clients/")) {
        const clientId = `${issuer}${url.pathname}`;
        const client = clients.get(clientId);
        if (client === undefined) {
          write(res, oauthError(404, "invalid_client", `unknown client metadata document ${clientId}`));
          return;
        }
        write(res, json(200, { client_id: clientId, redirect_uris: client.redirectUris, ...client.metadata }));
        return;
      }
      if (req.method === "POST" && url.pathname === "/register") {
        const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
        const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((item): item is string => typeof item === "string") : [];
        if (redirectUris.length === 0) {
          write(res, oauthError(400, "invalid_client_metadata", "redirect_uris must contain at least one URI"));
          return;
        }
        const clientId = `fixture-dcr-${randomUUID()}`;
        clients.set(clientId, { redirectUris, metadata: { token_endpoint_auth_method: "none" } });
        write(res, json(201, {
          client_id: clientId,
          client_id_issued_at: 1_767_000_000,
          redirect_uris: redirectUris,
          token_endpoint_auth_method: "none",
        }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/authorize") {
        const clientId = url.searchParams.get("client_id") ?? "";
        const redirectUri = url.searchParams.get("redirect_uri") ?? "";
        const state = url.searchParams.get("state");
        const codeChallenge = url.searchParams.get("code_challenge") ?? "";
        const client = clients.get(clientId);
        const fail = (error: string, description: string) => {
          write(res, oauthError(400, error, description));
        };
        if (client === undefined) return fail("invalid_client", `unknown client_id ${clientId}`);
        if (!client.redirectUris.includes(redirectUri)) return fail("invalid_request", `redirect_uri ${redirectUri} is not registered`);
        if (url.searchParams.get("response_type") !== "code") return fail("unsupported_response_type", "only code is supported");
        if (url.searchParams.get("code_challenge_method") !== "S256" || codeChallenge.length === 0) {
          return fail("invalid_request", "S256 PKCE is required");
        }
        const code = `fixture-code-${randomUUID()}`;
        codes.set(code, {
          clientId,
          redirectUri,
          codeChallenge,
          ...(url.searchParams.get("scope") === null ? {} : { scope: url.searchParams.get("scope") ?? "" }),
          ...(url.searchParams.get("resource") === null ? {} : { resource: url.searchParams.get("resource") ?? "" }),
        });
        const location = new URL(redirectUri);
        location.searchParams.set("code", code);
        if (state !== null) location.searchParams.set("state", state);
        location.searchParams.set("iss", issuer);
        res.writeHead(302, { location: location.toString() });
        res.end();
        return;
      }
      if (req.method === "POST" && url.pathname === "/token") {
        const form = new URLSearchParams(await readBody(req));
        if (form.get("grant_type") === "authorization_code") {
          const codeValue = form.get("code") ?? "";
          const code = codes.get(codeValue);
          if (code === undefined || form.get("client_id") !== code.clientId || form.get("redirect_uri") !== code.redirectUri) {
            write(res, oauthError(400, "invalid_grant", "authorization code, client or redirect_uri did not match"));
            return;
          }
          const digest = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
          if (digest !== code.codeChallenge) {
            write(res, oauthError(400, "invalid_grant", "PKCE code_verifier did not match"));
            return;
          }
          codes.delete(codeValue);
          const refresh = `fixture-refresh-${randomUUID()}`;
          refreshTokens.set(refresh, { clientId: code.clientId, ...(code.scope === undefined ? {} : { scope: code.scope }), ...(code.resource === undefined ? {} : { resource: code.resource }) });
          write(res, json(200, {
            access_token: `fixture-access-${randomUUID()}`,
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: refresh,
            ...(code.scope === undefined ? {} : { scope: code.scope }),
          }));
          return;
        }
        if (form.get("grant_type") === "refresh_token") {
          const token = refreshTokens.get(form.get("refresh_token") ?? "");
          if (token === undefined || token.clientId !== form.get("client_id")) {
            write(res, oauthError(400, "invalid_grant", "refresh token did not match the client"));
            return;
          }
          write(res, json(200, {
            access_token: `fixture-access-${randomUUID()}`,
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: form.get("refresh_token"),
            ...(token.scope === undefined ? {} : { scope: token.scope }),
          }));
          return;
        }
        write(res, oauthError(400, "unsupported_grant_type", "authorization_code and refresh_token are supported"));
        return;
      }
      write(res, oauthError(404, "not_found", `unknown OAuth fixture path ${url.pathname}`));
    });
    issuer = listening.url;
    return {
      url: listening.url,
      registerCimdClient: (path, metadata) => Effect.sync(() => {
        if (!path.startsWith("/clients/")) throw new Error(`CIMD path must start with /clients/: ${path}`);
        clients.set(`${listening.url}${path}`, { redirectUris: [...metadata.redirectUris], metadata });
      }),
    };
  });

const listeningPlaceholder = () => "http://127.0.0.1";
