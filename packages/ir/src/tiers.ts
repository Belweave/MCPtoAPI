/**
 * Capability tiers (ADR-0003). A surface feature exists only when the server advertised what it needs.
 *
 *   0 universal    tools
 *   1 common       structured output, annotations, resources, templates, prompts, completions
 *   2 interactive  progress, MRTR/elicitation, tasks (decided per call, so a server is tier-2 capable by protocol)
 *   3 extensions   MCP Apps UI, Skills, Events
 */
import type { ServerSnapshot } from "./schema.ts";

export const EXTENSION_UI = "io.modelcontextprotocol/ui";
export const EXTENSION_SKILLS = "io.modelcontextprotocol/skills";
export const EXTENSION_EVENTS = "io.modelcontextprotocol/events";
export const EXTENSION_TASKS = "io.modelcontextprotocol/tasks";

export type Facet =
  | "tools"
  | "structuredOutput"
  | "annotations"
  | "resources"
  | "resourceTemplates"
  | "prompts"
  | "completions"
  | "interactions"
  | "tasks"
  | "ui"
  | "skills"
  | "events";

export const facetsOf = (snapshot: ServerSnapshot): ReadonlySet<Facet> => {
  const facets = new Set<Facet>();
  const caps = snapshot.capabilities;
  const ext = caps.extensions ?? {};
  if (caps.tools !== undefined && snapshot.tools.length > 0) {
    facets.add("tools");
    if (snapshot.tools.some((t) => t.outputSchema !== undefined)) facets.add("structuredOutput");
    if (snapshot.tools.some((t) => t.annotations !== undefined)) facets.add("annotations");
  }
  if (caps.resources !== undefined) {
    if (snapshot.resources.length > 0) facets.add("resources");
    if (snapshot.resourceTemplates.length > 0) facets.add("resourceTemplates");
  }
  if (caps.prompts !== undefined && snapshot.prompts.length > 0) facets.add("prompts");
  if (caps.completions !== undefined) facets.add("completions");
  // Every revision can ask for input mid-call (server-initiated before 2026-07-28, MRTR after).
  if (facets.has("tools")) facets.add("interactions");
  if (EXTENSION_TASKS in ext) facets.add("tasks");
  if (EXTENSION_UI in ext) facets.add("ui");
  if (EXTENSION_SKILLS in ext) facets.add("skills");
  if (EXTENSION_EVENTS in ext && snapshot.events.length > 0) facets.add("events");
  return facets;
};
