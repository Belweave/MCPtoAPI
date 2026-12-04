export interface Org {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface Project {
  readonly id: string;
  readonly orgId: string;
  readonly slug: string;
  readonly publicSlug: string;
  readonly name: string;
  readonly publicDocs: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ProjectServer {
  readonly slug: string;
  readonly url: string;
  readonly transport?: 'auto' | 'streamable-http' | 'sse' | 'stdio';
  readonly snapshotDigest: string;
  readonly credentialMode: 'none' | 'shared' | 'per-consumer';
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ApiKeyMetadata {
  readonly id: string;
  readonly orgId: string;
  readonly projectId: string;
  readonly name: string;
  readonly prefix: string;
  readonly allow?: ReadonlyArray<string>;
  readonly revokedAt: number | null;
  readonly createdAt: number;
}

export interface ApiKeyCreated extends ApiKeyMetadata {
  readonly token: string;
}

export interface DashboardSession {
  readonly controlBase: string;
  readonly token: string;
}

export const defaultControlBase = '/api';

export const normalizeControlBase = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed === '') return defaultControlBase;
  return trimmed.length > 1 ? trimmed.replace(/\/+$/u, '') : trimmed;
};


const loopbackHost = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/iu;

export const controlBaseRejection = (value: string): string | undefined => {
  const base = normalizeControlBase(value);
  if (base.startsWith('//')) return 'Control API must not be protocol-relative';
  if (base.startsWith('/')) return undefined;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return 'Control API must be a relative path or absolute URL';
  }
  if (url.username !== '' || url.password !== '') return 'Control API URL must not embed credentials';
  if (url.protocol === 'https:') return undefined;
  if (url.protocol === 'http:' && loopbackHost.test(url.hostname)) return undefined;
  return 'Control API must use https outside loopback';
};

export const controlApiUrl = (base: string, path: string): string => {
  if (!path.startsWith('/')) throw new Error(`Control API path must start with /: ${path}`);
  const normalized = normalizeControlBase(base);
  const rejection = controlBaseRejection(normalized);
  if (rejection !== undefined) throw new Error(rejection);
  return `${normalized}${path}`;
};

export class ControlApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ControlApiError';
    this.status = status;
  }
}

const errorMessage = (status: number, body: unknown): string => {
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    for (const key of ['detail', 'message', 'title']) {
      if (typeof record[key] === 'string') return record[key] as string;
    }
  }
  return `Control API returned ${status}`;
};

export async function controlFetch<T>(
  session: DashboardSession,
  path: string,
  options: {
    readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    readonly body?: unknown;
  } = {},
): Promise<T> {
  const response = await fetch(controlApiUrl(session.controlBase, path), {
    method: options.method ?? 'GET',
    headers: {
      authorization: `Bearer ${session.token}`,
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let body: unknown;
  try {
    body = text === '' ? undefined : JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!response.ok) throw new ControlApiError(response.status, errorMessage(response.status, body));
  return body as T;
}

export const listOrgs = (session: DashboardSession) => controlFetch<ReadonlyArray<Org>>(session, '/orgs');
export const createOrg = (session: DashboardSession, input: { readonly slug: string; readonly name: string }) =>
  controlFetch<Org>(session, '/orgs', { method: 'POST', body: input });
export const listProjects = (session: DashboardSession, orgId: string) =>
  controlFetch<ReadonlyArray<Project>>(session, `/orgs/${orgId}/projects`);
export const createProject = (
  session: DashboardSession,
  orgId: string,
  input: { readonly slug: string; readonly publicSlug?: string; readonly name: string; readonly publicDocs?: boolean },
) => controlFetch<Project>(session, `/orgs/${orgId}/projects`, { method: 'POST', body: input });
/** The control plane dials the server, pins the snapshot and returns both. The dashboard never dials upstreams. */
export const discoverSnapshot = <T>(session: DashboardSession, orgId: string, url: string) =>
  controlFetch<{ readonly digest: string; readonly snapshot: T }>(session, `/orgs/${orgId}/discover`, { method: 'POST', body: { url } });
export const getSnapshot = <T>(session: DashboardSession, orgId: string, digest: string) =>
  controlFetch<T>(session, `/orgs/${orgId}/snapshots/${encodeURIComponent(digest)}`);
export const attachServer = (
  session: DashboardSession,
  orgId: string,
  projectId: string,
  input: {
    readonly slug: string;
    readonly url: string;
    readonly transport: 'auto';
    readonly snapshotDigest: string;
    readonly credentialMode: 'none';
  },
) => controlFetch<ProjectServer>(session, `/orgs/${orgId}/projects/${projectId}/servers`, { method: 'POST', body: input });
export const listServers = (session: DashboardSession, orgId: string, projectId: string) =>
  controlFetch<ReadonlyArray<ProjectServer>>(session, `/orgs/${orgId}/projects/${projectId}/servers`);
export const listApiKeys = (session: DashboardSession, orgId: string, projectId: string) =>
  controlFetch<ReadonlyArray<ApiKeyMetadata>>(session, `/orgs/${orgId}/projects/${projectId}/keys`);
export const createApiKey = (session: DashboardSession, orgId: string, projectId: string, name: string) =>
  controlFetch<ApiKeyCreated>(session, `/orgs/${orgId}/projects/${projectId}/keys`, {
    method: 'POST',
    body: name.trim() === '' ? {} : { name },
  });
export const revokeApiKey = (session: DashboardSession, orgId: string, projectId: string, keyId: string) =>
  controlFetch<ApiKeyMetadata>(session, `/orgs/${orgId}/projects/${projectId}/keys/${encodeURIComponent(keyId)}/revoke`, {
    method: 'POST',
  });
