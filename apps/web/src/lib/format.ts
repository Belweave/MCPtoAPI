import { facetsOf, httpSemantics, type HttpMethod, type ServerSnapshot, type Tool } from '@mcptoapi/ir';
import type { Project, ProjectServer } from './control';

export const slugify = (value: string): string => {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48)
    .replace(/-+$/u, '');
  return slug === '' ? 'server' : slug;
};

export const facetLabels = (snapshot: ServerSnapshot): ReadonlyArray<string> => Array.from(facetsOf(snapshot)).sort();

export const encodePathSegment = (value: string): string => encodeURIComponent(value);

export const endpointPath = (project: Project, server: ProjectServer, toolName: string): string =>
  `/p/${encodePathSegment(project.publicSlug)}/v1/${encodePathSegment(server.slug)}/${encodePathSegment(toolName)}`;

export const toolMethod = (tool: Pick<Tool, 'annotations'>): HttpMethod => httpSemantics(tool.annotations).method;

export const gatewayOrigin = (controlBase: string, pageOrigin: string): string => {
  if (controlBase.startsWith('/')) return pageOrigin;
  try {
    return new URL(controlBase).origin;
  } catch {
    return pageOrigin;
  }
};

export const curlCommand = (input: {
  readonly origin: string;
  readonly project: Project;
  readonly server: ProjectServer;
  readonly toolName: string;
  readonly method?: HttpMethod;
  readonly token?: string;
}): string => {
  const url = `${input.origin}${endpointPath(input.project, input.server, input.toolName)}`;
  const token = input.token ?? 'mta_live_PASTE_YOUR_KEY';
  const method = input.method ?? 'POST';
  const lines = [`curl -X ${method} "${url}"`, `  -H "Authorization: Bearer ${token}"`];
  if (method !== 'GET') {
    lines.push('  -H "Content-Type: application/json"', "  -d '{}'");
  }
  return lines.join(' \\\n');
};

export const keyStatus = (key: { readonly revokedAt: number | null }): string =>
  key.revokedAt === null ? 'Active' : 'Revoked';
