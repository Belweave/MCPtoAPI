/** Small HTTP edge helpers. Every non-2xx response is rendered from problem+json when present. */
import { Effect, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { CliFailure, fail } from "./config.ts";

const isRecord = Predicate.isObject;

export interface ProblemBody {
  readonly title?: string;
  readonly detail?: string;
  readonly status?: number;
  readonly type?: string;
}

export const problemMessage = (status: number, problem: ProblemBody | undefined, fallback: string) =>
  problem?.detail ?? problem?.title ?? `${fallback} (HTTP ${status})`;

export const parseProblem = (value: unknown): ProblemBody | undefined =>
  isRecord(value) ? value as ProblemBody : undefined;

export const httpJson = (
  method: string,
  url: string,
  options: {
    readonly body?: unknown;
    readonly bearer?: string;
    readonly allow404?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const fetcher = yield* FetchHttpClient.Fetch;
    const response = yield* Effect.tryPromise({
      try: () => fetcher(url, {
        method,
        headers: {
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          ...(options.bearer === undefined ? {} : { authorization: `Bearer ${options.bearer}` }),
          accept: "application/json",
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      }),
      catch: (cause) => fail(`Could not reach ${url}: ${cause instanceof Error ? cause.message : String(cause)}`),
    });
    const text = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (cause) => fail(`Could not read the response from ${url}: ${String(cause)}`),
    });
    let parsed: unknown = undefined;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }
    if (!response.ok) {
      const problem = parseProblem(parsed);
      return yield* new CliFailure({ message: problemMessage(response.status, problem, `Request failed: ${method} ${url}`) });
    }
    return parsed;
  });

export const formPost = (url: string, form: Readonly<Record<string, string>>, bearer?: string) =>
  Effect.gen(function* () {
    const fetcher = yield* FetchHttpClient.Fetch;
    const response = yield* Effect.tryPromise({
      try: () => fetcher(url, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
          ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
        },
        body: new URLSearchParams(form),
      }),
      catch: (cause) => fail(`Could not reach ${url}: ${cause instanceof Error ? cause.message : String(cause)}`),
    });
    const parsed: unknown = yield* Effect.tryPromise({
      try: () => response.json(),
      catch: () => fail(`The authorization server returned non-JSON (HTTP ${response.status})`),
    });
    return { status: response.status, body: parsed } as const;
  });
