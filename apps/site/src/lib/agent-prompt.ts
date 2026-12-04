/**
 * The "Copy prompt for your agent" text: a short, complete brief any coding agent can follow to integrate an MCP
 * server through MCPtoAPI. With a URL it names the server; without one it asks the user for it first.
 */

export const defaultApiBase = 'https://api.mcptoapi.com';
export const defaultSiteUrl = 'https://mcptoapi.com';

/** A pasted value we can safely embed in a shell command, or undefined. */
export function promptServerUrl(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  // Single quotes would end the shell string the URL sits in.
  return url.href.replace(/'/gu, '%27');
}

export function buildAgentPrompt(input: { url?: string | undefined; apiBase?: string | undefined; siteUrl?: string | undefined } = {}): string {
  const api = (input.apiBase ?? defaultApiBase).replace(/\/$/u, '');
  const site = (input.siteUrl ?? defaultSiteUrl).replace(/\/$/u, '');
  const url = promptServerUrl(input.url);
  const server = url ?? '<MCP_SERVER_URL>';
  const intro = url
    ? `Integrate the MCP server at ${url} into this\nproject through MCPtoAPI, which serves it as a REST API with OpenAPI.`
    : `Integrate an MCP server into this project through MCPtoAPI, which\nserves it as a REST API with OpenAPI. First ask me for the MCP server\nURL and use it as <MCP_SERVER_URL> below.`;
  return `${intro}

1. Create the API:
   curl -X POST ${api}/v1/try \\
     -H "Content-Type: application/json" \\
     -d '{"url": ${JSON.stringify(server)}}'
   Save apiKey as MCPTOAPI_KEY and baseUrl as MCPTOAPI_BASE_URL in
   the environment. Never commit the key.
2. Read the OpenAPI spec at the returned openapi URL. Generate a
   typed client with this project's existing tooling, or use fetch.
3. Each tool is POST {baseUrl}/v1/{server}/{tool} with JSON
   arguments and "Authorization: Bearer $MCPTOAPI_KEY".
4. Errors are application/problem+json. Handle 401, 403, 429
   (honor Retry-After) and 502.
5. A 202 with "status": "input_required" means the server needs
   input. Show inputRequests to the user, then resend the same call
   with requestState and inputResponses added to the body.
6. Add one smoke test that calls a read-only tool.

Try keys last 24 hours. For a permanent key, sign in at ${site}.
Reference for agents: ${site}/llms.txt
`;
}
