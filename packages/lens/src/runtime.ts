import { Context, Effect, Layer, Ref, Schema } from "effect";
import type { ServerSnapshot, Tool } from "@mcptoapi/ir";
import {
  McpUpstream,
  type ConnectorError,
  type Continuation,
  type JsonObject,
  type Outcome,
  type UpstreamTarget,
} from "@mcptoapi/connector";

/** Traceability key required on every virtual tool a lens synthesizes. */
export const LENS_META_KEY = "mcptoapi.com/lens";

export interface LensToolMeta {
  readonly lens: string;
  readonly upstreamTool: string;
  readonly path: string;
}

export const lensMetaOf = (tool: Tool): LensToolMeta | undefined => {
  const meta = tool._meta?.[LENS_META_KEY];
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) return undefined;
  const record = meta as Readonly<Record<string, unknown>>;
  return typeof record.lens === "string" && typeof record.upstreamTool === "string" && typeof record.path === "string"
    ? { lens: record.lens, upstreamTool: record.upstreamTool, path: record.path }
    : undefined;
};

/** The upstream operations a lens may use, already bound to one target/session owner. */
export interface LensUpstreamAccess {
  readonly callTool: (
    name: string,
    args: JsonObject,
    continuation?: Continuation,
  ) => Effect.Effect<Outcome<JsonObject>, ConnectorError>;
  readonly readResource: (uri: string) => Effect.Effect<JsonObject, ConnectorError>;
}

/** Bind the connector's public service once for use by lens expansion and routing. */
export const upstreamAccess = (target: UpstreamTarget): Effect.Effect<LensUpstreamAccess, never, McpUpstream> =>
  Effect.gen(function* () {
    const upstream = yield* McpUpstream;
    return {
      callTool: (name, args, continuation) => upstream.callTool(target, name, args, continuation),
      readResource: (uri) => upstream.readResource(target, uri),
    } satisfies LensUpstreamAccess;
  });

export class LensExpansionFailed extends Schema.TaggedError<LensExpansionFailed>()("LensExpansionFailed", {
  lens: Schema.String,
  reason: Schema.String,
}) {}

export class LensRouteFailed extends Schema.TaggedError<LensRouteFailed>()("LensRouteFailed", {
  lens: Schema.String,
  tool: Schema.String,
  reason: Schema.String,
}) {}

export class LensToolNotFound extends Schema.TaggedError<LensToolNotFound>()("LensToolNotFound", {
  tool: Schema.String,
}) {}

export type LensError = LensExpansionFailed | LensRouteFailed | LensToolNotFound;

export interface LensExpandInput {
  readonly snapshot: ServerSnapshot;
  readonly upstream: LensUpstreamAccess;
}

export interface LensRouteInput {
  readonly virtualTool: Tool;
  readonly args: JsonObject;
  readonly continuation?: Continuation;
  readonly upstream: LensUpstreamAccess;
}

/**
 * A lens is data plus the pure interpretation points the runtime needs. Server-specific semantics do not
 * live in the gateway: `matches` decides applicability from the advertised snapshot, `expand` derives a
 * fresh IR snapshot, and `route` maps one virtual call back to concrete upstream MCP calls.
 */
export interface Lens {
  readonly id: string;
  readonly matches: (snapshot: ServerSnapshot) => boolean;
  readonly expand: (input: LensExpandInput) => Effect.Effect<ServerSnapshot, LensExpansionFailed | ConnectorError>;
  readonly route: (input: LensRouteInput) => Effect.Effect<Outcome<JsonObject>, LensRouteFailed | ConnectorError>;
}

/** Escape hatch contract for the rare lens that cannot be declarative. Sandbox implementations arrive with T12. */
export interface CodeLensEscapeHatch {
  readonly lens: Lens;
  readonly sandbox: "dynamic-worker" | "v8-isolate";
  /** Opaque module data handed to the sandbox owner; it is never evaluated in this package. */
  readonly module: string;
}

export interface LensApplication {
  /** The snapshot exactly as supplied. It is never mutated. */
  readonly original: ServerSnapshot;
  /** The derived snapshot when a lens matched; otherwise the original snapshot. */
  readonly snapshot: ServerSnapshot;
  /** The lens that produced `snapshot`, when one matched. */
  readonly lens?: Lens;
  readonly callTool: (
    name: string,
    args: JsonObject,
    continuation?: Continuation,
  ) => Effect.Effect<Outcome<JsonObject>, LensError | ConnectorError>;
  readonly readResource: (uri: string) => Effect.Effect<JsonObject, ConnectorError>;
}

export class LensRegistry extends Context.Service<
  LensRegistry,
  {
    readonly register: (lens: Lens) => Effect.Effect<void>;
    readonly lenses: Effect.Effect<readonly Lens[]>;
  }
>()("@mcptoapi/lens/LensRegistry") {}

export const makeLensRegistryLayer = (initial: readonly Lens[] = []): Layer.Layer<LensRegistry> =>
  Layer.effect(
    LensRegistry,
    Effect.gen(function* () {
      const ref = yield* Ref.make<readonly Lens[]>([...initial]);
      return LensRegistry.of({
        register: (lens) =>
          Ref.update(ref, (lenses) => [...lenses.filter((existing) => existing.id !== lens.id), lens]),
        lenses: Ref.get(ref),
      });
    }),
  );

export const LensRegistryEmpty = makeLensRegistryLayer();

const passthrough = (
  snapshot: ServerSnapshot,
  upstream: LensUpstreamAccess,
  lens?: Lens,
  expanded?: ServerSnapshot,
): LensApplication => ({
  original: snapshot,
  snapshot: expanded ?? snapshot,
  ...(lens === undefined ? {} : { lens }),
  callTool: (name, args, continuation) => {
    if (lens === undefined) return upstream.callTool(name, args, continuation);
    const tool = (expanded ?? snapshot).tools.find((candidate) => candidate.name === name);
    if (tool === undefined) {
      return Effect.fail(new LensToolNotFound({ tool: name }));
    }
    if (lensMetaOf(tool) !== undefined) {
      return lens.route({ virtualTool: tool, args, ...(continuation === undefined ? {} : { continuation }), upstream });
    }
    return upstream.callTool(name, args, continuation);
  },
  readResource: (uri) => upstream.readResource(uri),
});

/**
 * Apply the first matching registered lens. Registry order is explicit and deterministic; overlapping
 * lenses are a configuration error domain, not something the runtime should guess through composition.
 */
export const applyLenses = (
  snapshot: ServerSnapshot,
  upstream: LensUpstreamAccess,
): Effect.Effect<LensApplication, LensError | ConnectorError, LensRegistry> =>
  Effect.gen(function* () {
    const registry = yield* LensRegistry;
    const lenses = yield* registry.lenses;
    const lens = lenses.find((candidate) => candidate.matches(snapshot));
    if (lens === undefined) return passthrough(snapshot, upstream);
    const expanded = yield* lens.expand({ snapshot, upstream });
    return passthrough(snapshot, upstream, lens, expanded);
  });
