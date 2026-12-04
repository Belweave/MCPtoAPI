import { Data, Effect } from "effect";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { recordJsonRpc, recordSseMessages, type TranscriptRecorder } from "./transcript.ts";

export class FixtureServerError extends Data.TaggedError("FixtureServerError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

export interface LoopbackServer {
  readonly url: string;
  readonly server: Server;
}

export const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

export const listenLoopback = (
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
): Effect.Effect<LoopbackServer, FixtureServerError, import("effect/Scope").Scope> =>
  Effect.acquireRelease(
    Effect.callback<LoopbackServer, FixtureServerError>((resume) => {
      const server = createServer((req, res) => {
        void Promise.resolve()
          .then(() => handler(req, res))
          .catch((error: unknown) => {
            if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          });
      });
      server.once("error", (error) => resume(Effect.fail(new FixtureServerError({ message: error.message, cause: error }))));
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (address === null || typeof address === "string") {
          resume(Effect.fail(new FixtureServerError({ message: "fixture server did not bind a TCP port", cause: address })));
          return;
        }
        resume(Effect.succeed({ url: `http://127.0.0.1:${address.port}`, server }));
      });
    }),
    ({ server }) =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  );

export const writeWebResponse = async (response: Response, res: ServerResponse, recorder?: TranscriptRecorder): Promise<void> => {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(response.status, headers);
  const contentType = response.headers.get("content-type") ?? "";
  if (response.body === null) {
    res.end();
    return;
  }
  if (!contentType.includes("text/event-stream")) {
    const text = await response.text();
    if (recorder !== undefined && text.length > 0) {
      try {
        await Effect.runPromise(recordJsonRpc(recorder, "out", JSON.parse(text)));
      } catch {
      }
    }
    res.end(text);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let remainder = "";
  const flushRecorder = async () => {
    if (recorder !== undefined && buffered.length > 0) await Effect.runPromise(recordSseMessages(recorder, "out", buffered));
    buffered = "";
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      remainder += text;
      let split = remainder.indexOf("\n\n");
      while (split >= 0) {
        buffered += `${remainder.slice(0, split + 2)}`;
        remainder = remainder.slice(split + 2);
        if (buffered.length > 16_384) await flushRecorder();
        split = remainder.indexOf("\n\n");
      }
      res.write(text);
    }
    buffered += remainder;
    await flushRecorder();
  } finally {
    res.end();
  }
};

export const nodeRequestToWeb = async (req: IncomingMessage, url: string): Promise<{ request: Request; bodyText: string }> => {
  const bodyText = req.method === "GET" || req.method === "HEAD" ? "" : await readBody(req);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) headers.set(name, value.join(", "));
  }
  return {
    request: new Request(`${url}${req.url ?? "/"}`, { method: req.method ?? "GET", headers, body: bodyText.length > 0 ? bodyText : null }),
    bodyText,
  };
};
