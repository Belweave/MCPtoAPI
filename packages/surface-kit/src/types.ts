/**
 * The contract every output surface compiles to (ADR-0005). Routes are data only:
 * the gateway turns them into handlers; a surface compiler never serves HTTP.
 */
import type { Effect } from "effect";
import type { Digest } from "effect/crypto";
import type { HttpMethod, HttpSemantics, JsonSchemaDocument, ServerSnapshot } from "@mcptoapi/ir";
import { Schema } from "effect";

export type RouteKind = "tool" | "resource" | "resourceTemplate" | "prompt" | "complete";

/**
 * One REST-style route projection. `name` is the upstream identifier the gateway invokes:
 * the original tool or prompt name, a resource URI or URI template, or `complete`.
 */
export interface RouteTableEntry {
  readonly method: HttpMethod;
  readonly path: string;
  readonly server: string;
  readonly kind: RouteKind;
  readonly name: string;
  readonly inputSchema?: JsonSchemaDocument;
  readonly outputSchema?: JsonSchemaDocument;
  readonly semantics: HttpSemantics;
}

/** Per-tool REST overrides. `path` is the complete path and must start with `/`. */
export interface ToolOverride {
  readonly method?: HttpMethod;
  readonly path?: string;
  readonly rename?: string;
  readonly hide?: boolean;
}

/** Overrides are nested as `tools[server][tool]` so equal tool names on different servers stay distinct. */
export interface SurfaceOverrides {
  readonly tools?: Readonly<Record<string, Readonly<Record<string, ToolOverride>>>>;
}

/**
 * One upstream server as mounted in a project. `slug` is the project's mount name (`/v1/{slug}/...`, GraphQL
 * namespace, override key); it is chosen by the project, not reported by the server, so two projects can mount the same
 * server under different names and one project can mount two servers that report the same name.
 */
export interface MountedServer {
  readonly slug: string;
  readonly snapshot: ServerSnapshot;
}

export interface SurfaceProject {
  readonly servers: ReadonlyArray<MountedServer>;
  readonly overrides?: SurfaceOverrides;
}

export interface CompiledSurface<Artifact> {
  readonly artifact: Artifact;
  readonly routes: ReadonlyArray<RouteTableEntry>;
}

export class SurfaceCompileError extends Schema.TaggedError<SurfaceCompileError>()("SurfaceCompileError", {
  reason: Schema.Literals(["duplicate-route", "duplicate-server", "invalid-override"]),
  message: Schema.String,
}) {}

export interface SurfaceCompiler<Artifact> {
  readonly surface: string;
  readonly compile: (
    project: SurfaceProject,
  ) => Effect.Effect<CompiledSurface<Artifact>, SurfaceCompileError, Digest.Digest>;
}
