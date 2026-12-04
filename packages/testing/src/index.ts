import { Effect } from "effect";
import { modernFixtureSpec, legacy2025FixtureSpec, sse2024FixtureSpec, type FixtureSpec } from "./fixture-data.ts";
import { listenLoopback, type FixtureServerError } from "./http.ts";
import { legacy2025RequestHandler, sse2024RequestHandler } from "./legacy.ts";
import { modernRequestHandler } from "./modern.ts";
import { makeTranscriptRecorder, type TranscriptRecorder } from "./transcript.ts";

export * from "./fixture-data.ts";
export * from "./no-network.ts";
export * from "./oauth.ts";
export * from "./transcript.ts";

export interface FixtureHandle {
  readonly url: string;
  readonly transcript: TranscriptRecorder;
}

export const startFixture = (spec: FixtureSpec): Effect.Effect<FixtureHandle, FixtureServerError, import("effect/Scope").Scope> =>
  Effect.gen(function* () {
    const transcript = yield* makeTranscriptRecorder;
    if (spec.revision === "2026-07-28") {
      let bound!: { url: string };
      const modern = modernRequestHandler(spec, transcript);
      const listening = yield* listenLoopback((req, res) => modern(req, res, bound.url));
      bound = listening;
      return { url: listening.url, transcript };
    }
    if (spec.revision === "2025-11-25") {
      const legacy = legacy2025RequestHandler(spec, transcript);
      const listening = yield* listenLoopback(legacy.handle);
      yield* Effect.addFinalizer(() => Effect.promise(() => legacy.close()));
      return { url: listening.url, transcript };
    }
    const legacy = sse2024RequestHandler(spec, transcript);
    const listening = yield* listenLoopback(legacy.handle);
    yield* Effect.addFinalizer(() => Effect.promise(() => legacy.close()));
    return { url: `${listening.url}/sse`, transcript };
  });

export const fixtureSpecs = {
  modern: modernFixtureSpec,
  legacy2025: legacy2025FixtureSpec,
  sse2024: sse2024FixtureSpec,
} as const;
