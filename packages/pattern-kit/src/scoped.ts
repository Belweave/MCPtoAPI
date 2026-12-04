/**
 * Pattern 6: anything that must be closed (an upstream session, an SSE stream, a socket) is acquired with
 * `Effect.acquireRelease` and lives in a `Scope`. Release runs on success, failure and interruption.
 */
import { Effect } from "effect";

export interface Connection {
  readonly url: string;
  readonly send: (message: string) => Effect.Effect<void>;
}

/** `log` stands in for the side effects of a real transport so tests can observe open and close. */
export const connect = (url: string, log: Array<string>) =>
  Effect.acquireRelease(
    Effect.sync((): Connection => {
      log.push(`open ${url}`);
      return { url, send: (message) => Effect.sync(() => void log.push(`send ${message}`)) };
    }),
    (connection) => Effect.sync(() => void log.push(`close ${connection.url}`)),
  );
