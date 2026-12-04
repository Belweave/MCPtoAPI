import { Effect, Ref } from "effect";

export interface TranscriptEntry {
  readonly sequence: number;
  readonly direction: "in" | "out";
  readonly message: unknown;
}

export interface TranscriptRecorder {
  readonly entries: Effect.Effect<readonly TranscriptEntry[]>;
  readonly record: (direction: "in" | "out", message: unknown) => Effect.Effect<void>;
}

const normalizeId = (value: unknown, ids: Map<string, number>): unknown => {
  if (typeof value !== "string" && typeof value !== "number") return value;
  const key = `${typeof value}:${String(value)}`;
  let id = ids.get(key);
  if (id === undefined) {
    id = ids.size + 1;
    ids.set(key, id);
  }
  return `rpc-${id}`;
};

const looksTemporal = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/u.test(value);

export const normalizeTranscriptMessage = (message: unknown, ids = new Map<string, number>()): unknown => {
  const walk = (value: unknown, root: boolean): unknown => {
    if (Array.isArray(value)) return value.map((item) => walk(item, false));
    if (value === null || typeof value !== "object") return value;
    const input = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(input)) {
      if (root && key === "id") out[key] = normalizeId(child, ids);
      else if ((key === "timestamp" || key === "createdAt" || key === "updatedAt") && looksTemporal(child)) out[key] = "1970-01-01T00:00:00.000Z";
      else out[key] = walk(child, false);
    }
    return out;
  };
  return walk(message, true);
};

export const makeTranscriptRecorder = Effect.gen(function* () {
  const ref = yield* Ref.make<readonly TranscriptEntry[]>([]);
  const ids = new Map<string, number>();
  const record = (direction: "in" | "out", message: unknown) =>
    Ref.update(ref, (entries) => [
      ...entries,
      { sequence: entries.length + 1, direction, message: normalizeTranscriptMessage(message, ids) },
    ]);
  return { entries: Ref.get(ref), record } satisfies TranscriptRecorder;
});

export const recordJsonRpc = (recorder: TranscriptRecorder, direction: "in" | "out", body: unknown) => {
  if (Array.isArray(body)) {
    return Effect.forEach(body, (message) => recorder.record(direction, message), { discard: true });
  }
  return recorder.record(direction, body);
};

const decodeDataFrames = (text: string): unknown[] => {
  const frames: unknown[] = [];
  for (const block of text.split("\n\n")) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (data.length > 0) {
      try {
        frames.push(JSON.parse(data));
      } catch {
      }
    }
  }
  return frames;
};

export const recordSseMessages = (recorder: TranscriptRecorder, direction: "in" | "out", text: string) =>
  Effect.forEach(decodeDataFrames(text), (message) => recorder.record(direction, message), { discard: true });

export const replayTranscript = (
  transcript: readonly TranscriptEntry[],
  send: (message: unknown) => Effect.Effect<unknown>,
) =>
  Effect.gen(function* () {
    const replayed = yield* makeTranscriptRecorder;
    for (const entry of transcript.filter((item) => item.direction === "in")) {
      yield* replayed.record("in", entry.message);
      const response = yield* send(entry.message);
      yield* replayed.record("out", response);
    }
    return replayed;
  });
