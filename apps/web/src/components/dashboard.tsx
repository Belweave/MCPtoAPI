import { useAtom } from '@effect/atom-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import type { ServerSnapshot } from '@mcptoapi/ir';
import {
  attachServer,
  createApiKey,
  createOrg,
  createProject,
  listApiKeys,
  listOrgs,
  listProjects,
  listServers,
  putSnapshot,
  getSnapshot,
  revokeApiKey,
  type ApiKeyCreated,
  type ApiKeyMetadata,
  type DashboardSession,
  type Org,
  type Project,
  type ProjectServer,
} from '../lib/control';
import { curlCommand, endpointPath, facetLabels, gatewayOrigin, keyStatus, slugify, toolMethod } from '../lib/format';
import { readStoredSession, sessionStateAtom, writeStoredSession } from '../lib/session';
import { Button, CodeBlock, CopyButton, ErrorNotice, Field, Input, Logo, Select } from './brand';

export function DashboardLoading() {
  return (
    <main className="grid min-h-screen place-items-center bg-bg text-fg" role="status" aria-label="Loading dashboard">
      <div className="grid justify-items-center gap-5">
        <Logo />
        <p className="mta-label text-muted">loading dashboard</p>
      </div>
    </main>
  );
}

export function OrgEmptyState() {
  return (
    <section className="border-2 border-dashed border-line bg-white p-8 text-center">
      <p className="mta-label text-muted">no organization yet</p>
      <h2 className="mta-display mt-3 text-4xl">Create your first organization</h2>
      <p className="mx-auto mt-4 max-w-xl text-[16px] leading-7 text-muted">
        Organizations hold projects, servers, keys and audit history. Create one to start compiling APIs.
      </p>
    </section>
  );
}

export function ProjectSidebar({
  projects,
  selectedProjectId,
  onSelect,
}: {
  readonly projects: ReadonlyArray<Project>;
  readonly selectedProjectId?: string;
  readonly onSelect?: (projectId: string) => void;
}) {
  return (
    <nav aria-label="Projects" className="grid gap-2">
      {projects.map((project) => {
        const active = project.id === selectedProjectId;
        return (
          <button
            key={project.id}
            type="button"
            onClick={() => onSelect?.(project.id)}
            className={`border-2 px-4 py-3 text-left transition ${
              active
                ? 'border-accent bg-panel text-panel-fg'
                : 'border-line bg-white text-fg hover:border-fg'
            }`}
            aria-current={active ? 'page' : undefined}
          >
            <span className="block text-[15px] font-bold uppercase tracking-[0.02em]">{project.name}</span>
            <span className={`mt-1 block text-[13px] ${active ? 'text-panel-muted' : 'text-muted'}`}>/{project.publicSlug}</span>
          </button>
        );
      })}
    </nav>
  );
}

export function ServerPreview({
  snapshot,
  url,
  slug,
  pending = false,
  onSlugChange,
  onAdd,
  onCancel,
}: {
  readonly snapshot: ServerSnapshot;
  readonly url: string;
  readonly slug: string;
  readonly pending?: boolean;
  readonly onSlugChange?: (slug: string) => void;
  readonly onAdd?: () => void;
  readonly onCancel?: () => void;
}) {
  const facets = facetLabels(snapshot);
  return (
    <section aria-label="Discovered server" className="border-2 border-fg bg-white">
      <div className="border-b-2 border-fg bg-accent px-5 py-4">
        <p className="mta-label text-fg">discovered server</p>
        <h3 className="mta-display mt-1 text-4xl">{snapshot.server.name}</h3>
      </div>
      <div className="grid gap-5 p-5">
        <dl className="grid gap-3 text-[15px] sm:grid-cols-2">
          <div>
            <dt className="mta-label text-muted">version</dt>
            <dd className="mt-1 font-semibold">{snapshot.server.version}</dd>
          </div>
          <div>
            <dt className="mta-label text-muted">protocol</dt>
            <dd className="mt-1 font-semibold">{snapshot.protocolVersion}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="mta-label text-muted">url</dt>
            <dd className="mt-1 break-all font-semibold">{url}</dd>
          </div>
        </dl>
        <div>
          <p className="mta-label text-muted">advertised facets</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {facets.length === 0 ? <span className="text-muted">No facets advertised</span> : facets.map((facet) => (
              <span key={facet} className="border border-fg px-2 py-1 text-[12px] font-semibold uppercase tracking-[0.04em]">{facet}</span>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-px border border-line bg-line text-center">
          {[
            ['tools', snapshot.tools.length],
            ['resources', snapshot.resources.length],
            ['prompts', snapshot.prompts.length],
          ].map(([label, count]) => (
            <div key={label} className="bg-white px-3 py-3">
              <div className="mta-display text-3xl">{count}</div>
              <div className="mta-label text-muted">{label}</div>
            </div>
          ))}
        </div>
        <Field label="Mount slug">
          <Input value={slug} onChange={(event) => onSlugChange?.(event.currentTarget.value)} spellCheck={false} />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Button onClick={onAdd} disabled={pending}>{pending ? 'Adding' : 'Add server'}</Button>
          <Button variant="secondary" onClick={onCancel} disabled={pending}>Cancel</Button>
        </div>
      </div>
    </section>
  );
}

export function EndpointList({
  project,
  server,
  snapshot,
  origin,
  token,
}: {
  readonly project: Project;
  readonly server: ProjectServer;
  readonly snapshot: ServerSnapshot;
  readonly origin: string;
  readonly token?: string;
}) {
  const firstTool = snapshot.tools[0];
  return (
    <section aria-label="Endpoints" className="border-2 border-fg bg-white">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-fg px-5 py-4">
        <div>
          <p className="mta-label text-muted">endpoints</p>
          <h3 className="mta-display mt-1 text-4xl">{server.slug}</h3>
        </div>
        <span className="border border-line px-2 py-1 text-[12px] font-semibold uppercase tracking-[0.04em] text-muted">
          snapshot {server.snapshotDigest.slice(0, 18)}
        </span>
      </div>
      {snapshot.tools.length === 0 ? (
        <p className="p-5 text-[16px] text-muted">This server did not advertise tools.</p>
      ) : (
        <div className="divide-y divide-line">
          {snapshot.tools.map((tool) => {
            const path = endpointPath(project, server, tool.name);
            const method = toolMethod(tool);
            const curl = curlCommand({ origin, project, server, toolName: tool.name, method, ...(token === undefined ? {} : { token }) });
            return (
              <article key={tool.name} className="grid gap-3 px-5 py-4 lg:grid-cols-[1fr_auto] lg:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-fg px-2 py-1 text-[12px] font-bold uppercase tracking-[0.04em] text-accent">{method}</span>
                    <code className="break-all text-[15px] font-semibold">{path}</code>
                  </div>
                  <p className="mt-2 text-[14px] leading-6 text-muted">{tool.description ?? tool.title ?? tool.name}</p>
                </div>
                <span className="inline-flex w-fit border border-panel bg-panel">
                  <CopyButton value={curl} label="Copy curl" />
                </span>
              </article>
            );
          })}
        </div>
      )}
      {firstTool === undefined ? null : (
        <div className="border-t-2 border-fg p-5">
          <CodeBlock
            label="Copy curl"
            code={curlCommand({ origin, project, server, toolName: firstTool.name, method: toolMethod(firstTool), ...(token === undefined ? {} : { token }) })}
          />
        </div>
      )}
    </section>
  );
}

export function KeySecretPanel({ apiKey }: { readonly apiKey: ApiKeyCreated }) {
  return (
    <section aria-label="New API key" className="border-2 border-accent bg-panel p-5 text-panel-fg">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mta-label text-accent">new api key</p>
          <h3 className="mta-display mt-1 text-4xl">Shown once</h3>
          <p className="mt-3 max-w-2xl text-[15px] leading-7 text-panel-muted">
            Store this key now. MCPtoAPI keeps only its keyed hash and cannot show it again.
          </p>
        </div>
        <span className="inline-flex border border-panel-fg/20">
          <CopyButton value={apiKey.token} label="Copy key" />
        </span>
      </div>
      <code className="mt-5 block overflow-x-auto border border-panel-fg/15 bg-black px-4 py-3 text-[15px] text-accent">{apiKey.token}</code>
    </section>
  );
}

export function ServersPanel({
  servers,
  selectedServerSlug,
  onSelect,
}: {
  readonly servers: ReadonlyArray<ProjectServer>;
  readonly selectedServerSlug?: string;
  readonly onSelect?: (slug: string) => void;
}) {
  return (
    <div className="grid gap-2" role="list" aria-label="Servers">
      {servers.map((server) => {
        const active = server.slug === selectedServerSlug;
        return (
          <button
            key={server.slug}
            type="button"
            role="listitem"
            onClick={() => onSelect?.(server.slug)}
            className={`border-2 px-4 py-3 text-left ${active ? 'border-fg bg-accent text-fg' : 'border-line bg-white text-fg hover:border-fg'}`}
          >
            <span className="block text-[15px] font-bold uppercase tracking-[0.02em]">{server.slug}</span>
            <span className="mt-1 block break-all text-[13px] text-muted">{server.url}</span>
          </button>
        );
      })}
    </div>
  );
}

const messageOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

export function DashboardPage() {
  const [sessionState, setSessionState] = useAtom(sessionStateAtom);
  const navigate = useNavigate();

  useEffect(() => {
    if (sessionState.status === 'ready' && sessionState.session === null) {
      void navigate({ to: '/sign-in' });
    }
  }, [navigate, sessionState]);

  if (sessionState.status === 'loading' || sessionState.session === null) return <DashboardLoading />;
  return (
    <DashboardHome
      session={sessionState.session}
      onSignOut={() => {
        writeStoredSession(window.localStorage, null);
        setSessionState({ status: 'ready', session: null });
      }}
    />
  );
}

export function SessionRestore() {
  const [, setSessionState] = useAtom(sessionStateAtom);
  useEffect(() => {
    setSessionState({ status: 'ready', session: readStoredSession(window.localStorage) });
  }, [setSessionState]);
  return null;
}

function DashboardHome({ session, onSignOut }: { readonly session: DashboardSession; readonly onSignOut: () => void }) {
  const [orgs, setOrgs] = useState<ReadonlyArray<Org> | null>(null);
  const [selectedOrgId, setSelectedOrgId] = useState<string>();
  const [projects, setProjects] = useState<ReadonlyArray<Project> | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>();
  const [servers, setServers] = useState<ReadonlyArray<ProjectServer> | null>(null);
  const [keys, setKeys] = useState<ReadonlyArray<ApiKeyMetadata> | null>(null);
  const [snapshots, setSnapshots] = useState<Readonly<Record<string, ServerSnapshot>>>({});
  const [selectedServerSlug, setSelectedServerSlug] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [orgName, setOrgName] = useState('');
  const [projectName, setProjectName] = useState('');
  const [keyName, setKeyName] = useState('');
  const [newKey, setNewKey] = useState<ApiKeyCreated | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [preview, setPreview] = useState<{ readonly url: string; readonly snapshot: ServerSnapshot } | null>(null);
  const [claimSlug, setClaimSlug] = useState('server');
  const [busy, setBusy] = useState<string | null>(null);
  const [projectDataVersion, setProjectDataVersion] = useState(0);

  const org = orgs?.find((row) => row.id === selectedOrgId) ?? orgs?.[0];
  const project = projects?.find((row) => row.id === selectedProjectId) ?? projects?.[0];
  const server = servers?.find((row) => row.slug === selectedServerSlug) ?? servers?.[0];
  const selectedSnapshot = server === undefined ? undefined : snapshots[server.snapshotDigest];
  const pageOrigin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
  const origin = gatewayOrigin(session.controlBase, pageOrigin);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    listOrgs(session).then((rows) => {
      if (!cancelled) setOrgs(rows);
    }).catch((cause: unknown) => {
      if (!cancelled) setError(messageOf(cause, 'Could not load organizations'));
    });
    return () => {
      cancelled = true;
    };
  }, [session]);

  useEffect(() => {
    if (orgs !== null && orgs.length > 0 && !orgs.some((row) => row.id === selectedOrgId)) setSelectedOrgId(orgs[0]?.id);
  }, [orgs, selectedOrgId]);

  useEffect(() => {
    if (org === undefined) {
      setProjects(null);
      return;
    }
    let cancelled = false;
    setProjects(null);
    setServers(null);
    setKeys(null);
    listProjects(session, org.id).then((rows) => {
      if (!cancelled) setProjects(rows);
    }).catch((cause: unknown) => {
      if (!cancelled) setError(messageOf(cause, 'Could not load projects'));
    });
    return () => {
      cancelled = true;
    };
  }, [org?.id, session]);

  useEffect(() => {
    if (projects !== null && projects.length > 0 && !projects.some((row) => row.id === selectedProjectId)) {
      setSelectedProjectId(projects[0]?.id);
    }
  }, [projects, selectedProjectId]);

  useEffect(() => {
    setNewKey(null);
  }, [project?.id]);

  useEffect(() => {
    if (org === undefined || project === undefined) {
      setServers(null);
      setKeys(null);
      return;
    }
    let cancelled = false;
    Promise.all([listServers(session, org.id, project.id), listApiKeys(session, org.id, project.id)]).then(([serverRows, keyRows]) => {
      if (cancelled) return;
      setServers(serverRows);
      setKeys(keyRows);
    }).catch((cause: unknown) => {
      if (!cancelled) setError(messageOf(cause, 'Could not load project data'));
    });
    return () => {
      cancelled = true;
    };
  }, [org?.id, project?.id, projectDataVersion, session]);

  useEffect(() => {
    if (servers !== null && servers.length > 0 && !servers.some((row) => row.slug === selectedServerSlug)) {
      setSelectedServerSlug(servers[0]?.slug);
    }
  }, [servers, selectedServerSlug]);

  useEffect(() => {
    if (org === undefined || servers === null) return;
    const missing = servers.filter((row) => snapshots[row.snapshotDigest] === undefined);
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.all(missing.map(async (row) => [row.snapshotDigest, await getSnapshot<ServerSnapshot>(session, org.id, row.snapshotDigest)] as const))
      .then((entries) => {
        if (cancelled) return;
        setSnapshots((current) => ({ ...current, ...Object.fromEntries(entries) }));
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(messageOf(cause, 'Could not load server snapshots'));
      });
    return () => {
      cancelled = true;
    };
  }, [org, servers, session, snapshots]);

  const submitOrg = async (event: FormEvent) => {
    event.preventDefault();
    if (orgName.trim() === '') return;
    setBusy('org');
    setError(null);
    try {
      const created = await createOrg(session, { slug: slugify(orgName), name: orgName.trim() });
      setOrgs((current) => [...(current ?? []), created]);
      setSelectedOrgId(created.id);
      setOrgName('');
    } catch (cause) {
      setError(messageOf(cause, 'Could not create organization'));
    } finally {
      setBusy(null);
    }
  };

  const submitProject = async (event: FormEvent) => {
    event.preventDefault();
    if (org === undefined || projectName.trim() === '') return;
    setBusy('project');
    setError(null);
    try {
      const slug = slugify(projectName);
      const created = await createProject(session, org.id, {
        slug,
        publicSlug: slug,
        name: projectName.trim(),
        publicDocs: true,
      });
      setProjects((current) => [...(current ?? []), created]);
      setSelectedProjectId(created.id);
      setProjectName('');
    } catch (cause) {
      setError(messageOf(cause, 'Could not create project'));
    } finally {
      setBusy(null);
    }
  };

  const discover = async (event: FormEvent) => {
    event.preventDefault();
    if (serverUrl.trim() === '') return;
    setBusy('discover');
    setError(null);
    setPreview(null);
    try {
      const response = await fetch('/api/discover', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${session.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ url: serverUrl.trim(), controlBase: session.controlBase }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
          ? body.error
          : `Discovery returned ${response.status}`;
        throw new Error(message);
      }
      const snapshot = body as ServerSnapshot;
      setPreview({ url: serverUrl.trim(), snapshot });
      setClaimSlug(slugify(snapshot.server.name));
    } catch (cause) {
      setError(messageOf(cause, 'Could not discover server'));
    } finally {
      setBusy(null);
    }
  };

  const addServer = async () => {
    if (org === undefined || project === undefined || preview === null) return;
    setBusy('add-server');
    setError(null);
    try {
      const reference = await putSnapshot(session, org.id, preview.snapshot);
      const attached = await attachServer(session, org.id, project.id, {
        slug: slugify(claimSlug),
        url: preview.url,
        transport: 'auto',
        snapshotDigest: reference.digest,
        credentialMode: 'none',
      });
      setPreview(null);
      setServerUrl('');
      setSelectedServerSlug(attached.slug);
      setProjectDataVersion((version) => version + 1);
    } catch (cause) {
      setError(messageOf(cause, 'Could not add server'));
    } finally {
      setBusy(null);
    }
  };

  const mintKey = async (event: FormEvent) => {
    event.preventDefault();
    if (org === undefined || project === undefined) return;
    setBusy('key');
    setError(null);
    try {
      const created = await createApiKey(session, org.id, project.id, keyName || 'dashboard');
      setNewKey(created);
      setKeyName('');
      setProjectDataVersion((version) => version + 1);
    } catch (cause) {
      setError(messageOf(cause, 'Could not mint key'));
    } finally {
      setBusy(null);
    }
  };

  const revokeKey = async (keyId: string) => {
    if (org === undefined || project === undefined) return;
    setBusy(`revoke:${keyId}`);
    setError(null);
    try {
      await revokeApiKey(session, org.id, project.id, keyId);
      setProjectDataVersion((version) => version + 1);
    } catch (cause) {
      setError(messageOf(cause, 'Could not revoke key'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="min-h-screen bg-bg text-fg">
      <header className="sticky top-0 z-20 border-b-2 border-fg bg-white">
        <div className="flex min-h-[72px] flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
          <a href="/app" aria-label="MCPtoAPI dashboard"><Logo /></a>
          <div className="flex flex-wrap items-center gap-3">
            {orgs !== null && orgs.length > 0 ? (
              <label className="flex items-center gap-2">
                <span className="mta-label text-muted">org</span>
                <Select value={org?.id ?? ''} onChange={(event) => {
                  setSelectedOrgId(event.currentTarget.value);
                  setSelectedProjectId(undefined);
                }} aria-label="Organization">
                  {orgs.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </Select>
              </label>
            ) : null}
            <Button variant="secondary" onClick={onSignOut}>Sign out</Button>
          </div>
        </div>
      </header>

      <div className="grid lg:grid-cols-[300px_1fr]">
        <aside className="mta-panel-grid min-h-[calc(100vh-72px)] border-b-2 border-fg bg-panel p-5 text-panel-fg lg:border-b-0 lg:border-r-2">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="mta-label text-accent">projects</p>
              <h1 className="mta-display mt-1 text-4xl">Dashboard</h1>
            </div>
            <span className="text-right text-[13px] text-panel-muted">{projects?.length ?? 0} total</span>
          </div>
          <div className="mt-6">
            {projects !== null && projects.length > 0 ? (
              <ProjectSidebar projects={projects} {...(project === undefined ? {} : { selectedProjectId: project.id })} onSelect={setSelectedProjectId} />
            ) : (
              <p className="border border-panel-fg/15 p-4 text-[15px] leading-7 text-panel-muted">No projects yet. Create one to compile your first server.</p>
            )}
          </div>
          <form onSubmit={submitProject} className="mt-8 grid gap-3 border-t border-panel-fg/15 pt-6">
            <Field label="new project">
              <Input value={projectName} onChange={(event) => setProjectName(event.currentTarget.value)} placeholder="Payments API" className="border-panel-fg/40 bg-black text-panel-fg placeholder:text-panel-muted" />
            </Field>
            <Button type="submit" disabled={busy === 'project' || org === undefined}>{busy === 'project' ? 'Creating' : 'Create project'}</Button>
          </form>
        </aside>

        <section className="mta-grid-bg min-w-0 p-4 sm:p-6 lg:p-8">
          {error === null ? null : <div className="mb-5"><ErrorNotice>{error}</ErrorNotice></div>}

          {orgs === null ? (
            <DashboardLoading />
          ) : orgs.length === 0 ? (
            <div className="mx-auto grid max-w-3xl gap-6 pt-10">
              <OrgEmptyState />
              <form onSubmit={submitOrg} className="grid gap-4 border-2 border-fg bg-white p-5">
                <Field label="organization name">
                  <Input value={orgName} onChange={(event) => setOrgName(event.currentTarget.value)} placeholder="Acme" />
                </Field>
                <Button type="submit" disabled={busy === 'org'}>{busy === 'org' ? 'Creating' : 'Create organization'}</Button>
              </form>
            </div>
          ) : project === undefined ? (
            <section className="mx-auto max-w-3xl border-2 border-dashed border-line bg-white p-8 text-center">
              <p className="mta-label text-muted">no project selected</p>
              <h2 className="mta-display mt-3 text-4xl">Create a project</h2>
              <p className="mt-4 text-[16px] leading-7 text-muted">A project groups MCP servers behind one API surface and one set of keys.</p>
            </section>
          ) : (
            <div className="grid gap-6">
              <section className="flex flex-wrap items-end justify-between gap-5 border-2 border-fg bg-white p-5">
                <div>
                  <p className="mta-label text-muted">project</p>
                  <h2 className="mta-display mt-1 text-5xl">{project.name}</h2>
                  <p className="mt-2 text-[15px] text-muted">Public base /p/{project.publicSlug}</p>
                </div>
                <div className="grid grid-cols-3 gap-px border border-line bg-line text-center">
                  {[
                    ['servers', servers?.length ?? 0],
                    ['keys', keys?.length ?? 0],
                    ['docs', project.publicDocs ? 'on' : 'off'],
                  ].map(([label, value]) => (
                    <div key={label} className="min-w-24 bg-white px-4 py-3">
                      <div className="mta-display text-3xl">{value}</div>
                      <div className="mta-label text-muted">{label}</div>
                    </div>
                  ))}
                </div>
              </section>

              <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
                <section className="border-2 border-fg bg-white">
                  <div className="border-b-2 border-fg px-5 py-4">
                    <p className="mta-label text-muted">add server</p>
                    <h3 className="mta-display mt-1 text-4xl">Paste URL</h3>
                  </div>
                  <form onSubmit={discover} className="grid gap-4 p-5">
                    <Field label="MCP server URL" hint="The dashboard discovers the server, shows advertised facets, then pins the snapshot.">
                      <Input value={serverUrl} onChange={(event) => setServerUrl(event.currentTarget.value)} placeholder="https://mcp.example.com" spellCheck={false} inputMode="url" />
                    </Field>
                    <Button type="submit" disabled={busy === 'discover'}>{busy === 'discover' ? 'Discovering' : 'Discover server'}</Button>
                  </form>
                  {servers !== null && servers.length > 0 ? (
                    <div className="border-t border-line p-5">
                      <ServersPanel servers={servers} {...(server === undefined ? {} : { selectedServerSlug: server.slug })} onSelect={setSelectedServerSlug} />
                    </div>
                  ) : null}
                </section>

                <div className="grid gap-6 content-start">
                  {preview === null ? null : (
                    <ServerPreview
                      snapshot={preview.snapshot}
                      url={preview.url}
                      slug={claimSlug}
                      pending={busy === 'add-server'}
                      onSlugChange={setClaimSlug}
                      onAdd={() => void addServer()}
                      onCancel={() => setPreview(null)}
                    />
                  )}
                  {server === undefined ? (
                    <section className="border-2 border-dashed border-line bg-white p-8 text-center">
                      <p className="mta-label text-muted">no server yet</p>
                      <h3 className="mta-display mt-2 text-4xl">Endpoints appear here</h3>
                      <p className="mt-4 text-[16px] leading-7 text-muted">Paste a server URL, inspect what it advertises and add it to this project.</p>
                    </section>
                  ) : selectedSnapshot === undefined ? (
                    <section className="border-2 border-fg bg-white p-8" role="status">
                      <p className="mta-label text-muted">loading snapshot</p>
                    </section>
                  ) : (
                    <EndpointList
                      project={project}
                      server={server}
                      snapshot={selectedSnapshot}
                      origin={origin}
                      {...(newKey === null ? {} : { token: newKey.token })}
                    />
                  )}
                </div>
              </div>

              <div className="grid gap-6 xl:grid-cols-2">
                <section className="border-2 border-fg bg-white">
                  <div className="border-b-2 border-fg px-5 py-4">
                    <p className="mta-label text-muted">api keys</p>
                    <h3 className="mta-display mt-1 text-4xl">Mint and revoke</h3>
                  </div>
                  <form onSubmit={mintKey} className="grid gap-4 p-5 sm:grid-cols-[1fr_auto] sm:items-end">
                    <Field label="key name">
                      <Input value={keyName} onChange={(event) => setKeyName(event.currentTarget.value)} placeholder="production" />
                    </Field>
                    <Button type="submit" disabled={busy === 'key'}>{busy === 'key' ? 'Minting' : 'Mint key'}</Button>
                  </form>
                  <div className="divide-y divide-line border-t border-line">
                    {keys === null || keys.length === 0 ? (
                      <p className="p-5 text-[16px] text-muted">No keys yet. Mint one before calling the API.</p>
                    ) : keys.map((key) => (
                      <div key={key.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                        <div>
                          <p className="text-[15px] font-bold uppercase tracking-[0.02em]">{key.name}</p>
                          <p className="mt-1 text-[13px] text-muted">{key.prefix}… · {keyStatus(key)}</p>
                        </div>
                        {key.revokedAt === null ? (
                          <Button variant="danger" onClick={() => void revokeKey(key.id)} disabled={busy === `revoke:${key.id}`}>
                            {busy === `revoke:${key.id}` ? 'Revoking' : 'Revoke'}
                          </Button>
                        ) : <span className="mta-label text-muted">revoked</span>}
                      </div>
                    ))}
                  </div>
                </section>
                <div>{newKey === null ? null : <KeySecretPanel apiKey={newKey} />}</div>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
