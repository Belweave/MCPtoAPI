import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ServerSnapshot } from '@mcptoapi/ir';
import {
  EndpointList,
  KeySecretPanel,
  ServerPreview,
  controlApiUrl,
  controlBaseRejection,
  curlCommand,
  endpointPath,
  upstreamUrlRejection,
  type ApiKeyCreated,
  type Project,
  type ProjectServer,
} from '@mcptoapi/web';

const webDir = decodeURIComponent(new URL('..', import.meta.url).pathname);

type ServerEntry = {
  readonly default: {
    readonly fetch: (request: Request) => Promise<Response>;
  };
};

const snapshot: ServerSnapshot = {
  ir: 'mcptoapi.ir/v0',
  server: { name: 'fixture-hub', version: '1.2.0' },
  protocolVersion: '2026-07-28',
  capabilities: { tools: {}, resources: {}, prompts: {} },
  tools: [
    {
      name: 'search_issues',
      description: 'Search issues by query',
      inputSchema: { type: 'object' },
    },
    {
      name: 'get_issue',
      description: 'Read one issue',
      inputSchema: { type: 'object' },
      annotations: { readOnlyHint: true },
    },
    {
      name: 'create_issue',
      description: 'Create an issue',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
    },
  ],
  resources: [{ uri: 'fixture://issues/open', name: 'open-issues' }],
  resourceTemplates: [],
  prompts: [{ name: 'triage' }],
  events: [],
};

const project: Project = {
  id: 'prj_1',
  orgId: 'org_1',
  slug: 'acme',
  publicSlug: 'acme',
  name: 'Acme APIs',
  publicDocs: true,
  createdAt: 1,
  updatedAt: 1,
};

const server: ProjectServer = {
  slug: 'fixture-hub',
  url: 'https://mcp.example.com',
  transport: 'auto',
  snapshotDigest: 'sha256:abc123',
  credentialMode: 'none',
  createdAt: 1,
  updatedAt: 1,
};

const apiKey: ApiKeyCreated = {
  id: 'key_1',
  orgId: 'org_1',
  projectId: 'prj_1',
  name: 'production',
  prefix: 'mta_live_abc',
  token: 'mta_live_test_secret',
  revokedAt: null,
  createdAt: 1,
};

function distFiles(kind: 'client' | 'server') {
  const root = join(webDir, 'dist', kind);
  const files: Array<string> = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(root);
  return files;
}

describe('dashboard public rendered surface', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [join(webDir, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: webDir, stdio: 'pipe' });
  });

  it('serves sign-in as the first screen and redirects the root to it', async () => {
    const server = await import(pathToFileURL(join(webDir, 'dist/server/server.js')).href) as ServerEntry;
    const root = await server.default.fetch(new Request('http://web.test/'));
    expect(root.status).toBe(307);
    expect(root.headers.get('location')).toBe('/sign-in');

    const response = await server.default.fetch(new Request('http://web.test/sign-in'));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('dashboard access');
    expect(html).toContain('Control API');
    expect(html).toContain('Admin token');
    expect(html).toContain('name="controlBase"');
    expect(html).toContain('type="password"');
    expect(html).toContain('OpenMono-Regular.woff2');
    expect(html).toContain('points="0,38 62,38 62,0 120,56 62,112 62,74 0,74"');
  });

  it('serves the guarded app shell at /app', async () => {
    const server = await import(pathToFileURL(join(webDir, 'dist/server/server.js')).href) as ServerEntry;
    const response = await server.default.fetch(new Request('http://web.test/app'));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('aria-label="Loading dashboard"');
    expect(html).toContain('loading dashboard');
  });

  it('renders discovery facets only from the advertised snapshot', () => {
    const html = renderToStaticMarkup(
      React.createElement(ServerPreview, {
        snapshot,
        url: 'https://mcp.example.com',
        slug: 'fixture-hub',
      }),
    );
    expect(html).toContain('fixture-hub');
    expect(html).toContain('2026-07-28');
    expect(html).toContain('>tools</span>');
    expect(html).toContain('>resources</span>');
    expect(html).toContain('>prompts</span>');
    expect(html).not.toContain('>events</span>');
    expect(html).toContain('Add server');
  });

  it('renders tool endpoints with a copyable curl command', () => {
    const html = renderToStaticMarkup(
      React.createElement(EndpointList, {
        project,
        server,
        snapshot,
        origin: 'https://api.mcptoapi.test',
        token: apiKey.token,
      }),
    );
    expect(html).toContain('POST');
    expect(html).toContain('GET');
    expect(html).toContain('/p/acme/v1/fixture-hub/search_issues');
    expect(html).toContain('Copy curl');
    expect(html).toContain('curl -X POST');
    expect(html).toContain('Authorization: Bearer mta_live_test_secret');
    expect(endpointPath(project, server, 'search_issues')).toBe('/p/acme/v1/fixture-hub/search_issues');
    expect(curlCommand({ origin: 'https://api.mcptoapi.test', project, server, toolName: 'search_issues', token: apiKey.token }))
      .toContain('https://api.mcptoapi.test/p/acme/v1/fixture-hub/search_issues');
    const readCurl = curlCommand({ origin: 'https://api.mcptoapi.test', project, server, toolName: 'get_issue', method: 'GET', token: apiKey.token });
    expect(readCurl).toContain('curl -X GET');
    expect(readCurl).not.toContain('Content-Type: application/json');
  });

  it('shows a minted key once with a copy action', () => {
    const html = renderToStaticMarkup(React.createElement(KeySecretPanel, { apiKey }));
    expect(html).toContain('Shown once');
    expect(html).toContain('cannot show it again');
    expect(html).toContain(apiKey.token);
    expect(html).toContain('Copy key');
  });

  it('ships the OpenMono visual system in the built stylesheet', () => {
    const css = distFiles('client').filter((file) => file.endsWith('.css')).map((file) => readFileSync(file, 'utf8')).join('\n');
    for (const file of ['OpenMono-Regular', 'OpenMono-Medium', 'OpenMono-SemiBold', 'OpenMono-Bold', 'OpenMono-ExtraCondensedBlack']) {
      expect(css).toContain(`${file}.woff2`);
    }
    expect(css.match(/@font-face/gu)?.length).toBe(5);
    expect(css).toContain('#ffd400');
    expect(css).toContain('#0e0e0f');
    expect(css).toContain('#eaeae6');
  });

  it('keeps control URLs normalized and rejects unsafe discovery URLs', () => {
    expect(controlApiUrl('/api/', '/orgs')).toBe('/api/orgs');
    expect(controlApiUrl('https://control.example.com/api/', '/orgs')).toBe('https://control.example.com/api/orgs');
    expect(controlBaseRejection('//evil.example/api')).toContain('protocol-relative');
    expect(controlBaseRejection('http://control.example.com/api')).toContain('https');
    expect(controlBaseRejection('http://127.0.0.1:3000/api')).toBeUndefined();
    expect(upstreamUrlRejection('https://user:pass@mcp.example.com')).toContain('credentials');
    expect(upstreamUrlRejection('https://127.0.0.1/mcp')).toContain('public host');
    expect(upstreamUrlRejection('http://127.0.0.1:3000/mcp', { allowLoopback: true })).toBeUndefined();
    expect(upstreamUrlRejection('http://example.com/mcp', { allowLoopback: true })).toBe('URL must use https');
  });
});
