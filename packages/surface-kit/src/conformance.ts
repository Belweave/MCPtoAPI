/**
 * Surface conformance kit (ADR-0005). The route checks are objective; facets whose
 * projection lives inside a surface-specific artifact are reported through `artifactFacets`.
 */
import { canonicalJson, facetsOf, httpSemantics } from "@mcptoapi/ir";
import type { Facet, ServerSnapshot } from "@mcptoapi/ir";
import type { RouteKind, RouteTableEntry } from "./types.ts";

export interface SurfaceConformanceInput<Artifact> {
  readonly snapshot: ServerSnapshot;
  readonly artifact: Artifact;
  readonly routes: ReadonlyArray<RouteTableEntry>;
  /** Facets projected by the artifact itself (for example interaction, tasks, UI or events affordances). */
  readonly artifactFacets: (artifact: Artifact, server: string) => ReadonlySet<Facet>;
}

export interface SurfaceConformanceReport {
  readonly server: string;
  readonly missing: ReadonlyArray<string>;
  readonly unexpected: ReadonlyArray<string>;
  readonly mismatched: ReadonlyArray<string>;
  readonly ok: boolean;
}

const routeFacet: Record<RouteKind, Facet> = {
  tool: "tools",
  resource: "resources",
  resourceTemplate: "resourceTemplates",
  prompt: "prompts",
  complete: "completions",
};

export const checkSurfaceConformance = <Artifact>(input: SurfaceConformanceInput<Artifact>): SurfaceConformanceReport => {
  const { snapshot, artifact } = input;
  const server = snapshot.server.name;
  const routes = input.routes.filter((route) => route.server === server);
  const expected = facetsOf(snapshot);
  const artifactFacets = input.artifactFacets(artifact, server);
  const missing: string[] = [];
  const unexpected: string[] = [];
  const mismatched: string[] = [];

  const routesFor = (kind: RouteKind, name: string) => routes.filter((route) => route.kind === kind && route.name === name);

  if (expected.has("tools")) {
    for (const tool of snapshot.tools) {
      const matches = routesFor("tool", tool.name);
      if (matches.length !== 1) {
        missing.push(`tools:${tool.name}`);
        continue;
      }
      const route = matches[0]!;
      const semantics = httpSemantics(tool.annotations);
      if (canonicalJson(route.semantics) !== canonicalJson(semantics)) {
        mismatched.push(`annotations:${tool.name}: expected ${canonicalJson(semantics)}, got ${canonicalJson(route.semantics)}`);
      }
      if (canonicalJson(route.inputSchema) !== canonicalJson(tool.inputSchema)) {
        mismatched.push(`tools:${tool.name}: input schema is not the IR schema`);
      }
      if (tool.outputSchema !== undefined) {
        if (canonicalJson(route.outputSchema) !== canonicalJson(tool.outputSchema)) {
          mismatched.push(`structuredOutput:${tool.name}: output schema is not the IR schema`);
        }
      } else if (route.outputSchema !== undefined) {
        unexpected.push(`structuredOutput:${tool.name}`);
      }
    }
  }

  if (expected.has("resources")) {
    for (const resource of snapshot.resources) {
      if (routesFor("resource", resource.uri).length !== 1) missing.push(`resources:${resource.uri}`);
    }
  }
  if (expected.has("resourceTemplates")) {
    for (const template of snapshot.resourceTemplates) {
      if (routesFor("resourceTemplate", template.uriTemplate).length !== 1) {
        missing.push(`resourceTemplates:${template.uriTemplate}`);
      }
    }
  }
  if (expected.has("prompts")) {
    for (const prompt of snapshot.prompts) {
      if (routesFor("prompt", prompt.name).length !== 1) missing.push(`prompts:${prompt.name}`);
    }
  }
  if (expected.has("completions") && routes.filter((route) => route.kind === "complete").length !== 1) {
    missing.push("completions");
  }

  for (const route of routes) {
    const facet = routeFacet[route.kind];
    if (!expected.has(facet)) unexpected.push(`${facet}:${route.name}`);
  }

  for (const facet of ["interactions", "tasks", "ui", "skills", "events"] as const) {
    if (expected.has(facet) && !artifactFacets.has(facet)) missing.push(facet);
    if (!expected.has(facet) && artifactFacets.has(facet)) unexpected.push(facet);
  }
  if (expected.has("structuredOutput") && !artifactFacets.has("structuredOutput")) missing.push("structuredOutput");
  if (!expected.has("structuredOutput") && artifactFacets.has("structuredOutput")) unexpected.push("structuredOutput");

  return { server, missing, unexpected, mismatched, ok: missing.length + unexpected.length + mismatched.length === 0 };
};
