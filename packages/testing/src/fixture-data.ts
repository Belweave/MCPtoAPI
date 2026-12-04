import type { Capabilities, EventType, Prompt, Resource, ResourceTemplate, ServerSnapshot, Tool } from "@mcptoapi/ir";

export type FixtureRevision = "2026-07-28" | "2025-11-25" | "2024-11-05";
export type ExtensionFacet = "ui" | "skills" | "events" | "tasks";

export interface FixtureSpec {
  readonly revision: FixtureRevision;
  readonly name?: string;
  readonly version?: string;
  readonly extensions?: readonly ExtensionFacet[];
}

export const modernFixtureSpec: FixtureSpec = {
  revision: "2026-07-28",
  extensions: ["ui", "skills", "events", "tasks"],
};
export const legacy2025FixtureSpec: FixtureSpec = { revision: "2025-11-25" };
export const sse2024FixtureSpec: FixtureSpec = { revision: "2024-11-05" };

const objectSchema = { type: "object", properties: {}, additionalProperties: true };

export const fixtureTools: readonly Tool[] = [
  {
    name: "read_file",
    title: "Read file",
    description: "Read a small deterministic fixture file.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { path: { type: "string" }, text: { type: "string" } },
      required: ["path", "text"],
      additionalProperties: false,
    },
    annotations: { title: "Read file", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "write_file",
    description: "Write a fixture file; returns isError for the path 'bad'.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, text: { type: "string" } },
      required: ["path", "text"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "media_bundle",
    description: "Return image and audio content blocks.",
    inputSchema: objectSchema,
    outputSchema: {
      type: "object",
      properties: { alt: { type: "string" } },
      required: ["alt"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "confirm_action",
    description: "Asks for confirmation through MRTR before completing.",
    inputSchema: {
      type: "object",
      properties: { action: { type: "string" } },
      required: ["action"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "ui_report",
    description: "A tool whose result is rendered by its ui:// resource.",
    inputSchema: objectSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: "ui://fixture/report" } },
  },
  {
    name: "long_running",
    description: "Creates a tasks-extension handle when the client advertises tasks.",
    inputSchema: {
      type: "object",
      properties: { label: { type: "string" } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

export const fixtureResources: readonly Resource[] = [
  {
    uri: "fixture://notes/welcome",
    name: "welcome",
    title: "Welcome note",
    description: "A plain text fixture resource.",
    mimeType: "text/plain",
    size: 24,
  },
  {
    uri: "ui://fixture/report",
    name: "report-ui",
    title: "Report UI",
    description: "MCP Apps HTML resource.",
    mimeType: "text/html;profile=mcp-app",
    _meta: { ui: { csp: { resourceDomains: [] }, permissions: [] } },
  },
  {
    uri: "skill://fixture-review/SKILL.md",
    name: "skill-fixture-review",
    title: "Fixture review skill",
    mimeType: "text/markdown",
  },
  {
    uri: "skill://fixture-review/references/checklist.md",
    name: "skill-checklist",
    title: "Fixture review checklist",
    mimeType: "text/markdown",
  },
];

export const fixtureResourceTemplates: readonly ResourceTemplate[] = [
  {
    uriTemplate: "fixture://files/{path}",
    name: "fixture-file",
    title: "Fixture file by path",
    description: "Reads a deterministic fixture file by path.",
    mimeType: "text/plain",
  },
];

export const fixturePrompts: readonly Prompt[] = [
  {
    name: "review_diff",
    title: "Review a diff",
    description: "Review a diff with the fixture checklist.",
    arguments: [
      { name: "diff", description: "The diff to review", required: true },
      { name: "strictness", description: "review strictness", required: false },
    ],
  },
];

export const fixtureEvents: readonly EventType[] = [
  {
    name: "fixture.tick",
    description: "A deterministic event emitted by the fixture.",
    inputSchema: {
      type: "object",
      properties: { topic: { type: "string" } },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: { topic: { type: "string" }, sequence: { type: "integer" } },
      required: ["topic", "sequence"],
      additionalProperties: false,
    },
    delivery: ["poll", "push", "webhook"],
  },
];

export const modernCapabilities = (extensions: readonly ExtensionFacet[]): Capabilities => {
  const extensionCapabilities: Record<string, Record<string, unknown>> = {};
  for (const extension of extensions) {
    if (extension === "ui") extensionCapabilities["io.modelcontextprotocol/ui"] = { mimeTypes: ["text/html;profile=mcp-app"] };
    if (extension === "skills") extensionCapabilities["io.modelcontextprotocol/skills"] = { directoryRead: true };
    if (extension === "events") extensionCapabilities["io.modelcontextprotocol/events"] = { listChanged: true };
    if (extension === "tasks") extensionCapabilities["io.modelcontextprotocol/tasks"] = {};
  }
  return {
    tools: { listChanged: true },
    resources: { subscribe: true, listChanged: true },
    prompts: { listChanged: true },
    completions: {},
    extensions: extensionCapabilities,
  };
};

export const legacyCapabilities: Capabilities = {
  tools: { listChanged: true },
  resources: { subscribe: true, listChanged: true },
  prompts: { listChanged: true },
  completions: {},
};

export const expectedSnapshot = (spec: FixtureSpec): ServerSnapshot => {
  const modern = spec.revision === "2026-07-28";
  const extensions = spec.extensions ?? (modern ? ["ui", "skills", "events", "tasks"] : []);
  return {
    ir: "mcptoapi.ir/v0",
    server: {
      name: spec.name ?? `fixture-${spec.revision}`,
      version: spec.version ?? "1.0.0",
      ...(modern ? { instructions: "Deterministic MCPtoAPI conformance fixture." } : {}),
    },
    protocolVersion: spec.revision,
    capabilities: modern ? modernCapabilities(extensions) : legacyCapabilities,
    tools: [...fixtureTools],
    resources: [...fixtureResources],
    resourceTemplates: [...fixtureResourceTemplates],
    prompts: [...fixturePrompts],
    events: modern && extensions.includes("events") ? [...fixtureEvents] : [],
  };
};

export const skillMarkdown = `---
name: fixture-review
description: Review a change with the fixture checklist.
---

# Fixture review

Read references/checklist.md, then review the change.
`;
export const skillChecklist = "# Fixture checklist\n\nCheck correctness, tests, and compatibility.\n";
export const reportHtml = "<!doctype html><html><body><mcp-app>Fixture report</mcp-app></body></html>";
