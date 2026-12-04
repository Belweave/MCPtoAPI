/**
 * Content addressing for snapshots (ADR-0002). Two snapshots with the same meaning have the same digest,
 * whatever order the server listed keys in. Snapshots are immutable and cached by digest at the edge.
 */
import { Effect } from "effect";
import { Digest } from "effect/crypto";
import type { ServerSnapshot } from "./schema.ts";

/** JSON with object keys sorted recursively. Array order is meaningful and kept. */
export const canonicalJson = (value: unknown): string => JSON.stringify(sortKeys(value));

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) out[key] = sortKeys(child);
    }
    return out;
  }
  return value;
};

/** `sha256:<hex>` over the canonical JSON of the snapshot. */
export const snapshotDigest = (snapshot: ServerSnapshot) =>
  Effect.gen(function* () {
    const digest = yield* Digest.Digest;
    const hex = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(canonicalJson(snapshot)));
    return `sha256:${hex}` as const;
  });
