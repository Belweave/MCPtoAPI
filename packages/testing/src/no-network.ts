import { Effect } from "effect";
import net from "node:net";
import tls from "node:tls";

export const isLoopbackHost = (host: string): boolean => {
  const normalized = host.replace(/^\[|\]$/gu, "").toLowerCase();
  return normalized === "localhost" || normalized.endsWith(".localhost") || normalized === "127.0.0.1" || normalized === "::1";
};

export const assertLoopbackUrl = (url: string | URL): URL => {
  const parsed = typeof url === "string" ? new URL(url) : url;
  if (!isLoopbackHost(parsed.hostname)) throw new Error(`no-network guard blocked non-loopback connection to ${parsed.hostname}`);
  return parsed;
};

const assertLoopbackConnectArgs = (args: readonly unknown[]): void => {
  const first = args[0];
  let host: unknown;
  if (typeof first === "string") return;
  if (first !== null && typeof first === "object" && "host" in first) host = (first as { host?: unknown }).host;
  else if (typeof first === "number") host = args[1];
  if (typeof host === "string" && !isLoopbackHost(host)) {
    throw new Error(`no-network guard blocked non-loopback connection to ${host}`);
  }
};

type Fetch = typeof globalThis.fetch;
type NetConnect = typeof net.connect;
type TlsConnect = typeof tls.connect;

export const noNetworkGuard = Effect.acquireRelease(
  Effect.sync(() => {
    const originalFetch = globalThis.fetch;
    const originalNetConnect = net.connect;
    const originalNetCreateConnection = net.createConnection;
    const originalTlsConnect = tls.connect;
    const guardedFetch: Fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : input instanceof URL ? input : String(input);
      assertLoopbackUrl(url);
      return originalFetch(input, init);
    };
    const guardNet = (original: NetConnect): NetConnect =>
      ((...args: unknown[]) => {
        assertLoopbackConnectArgs(args);
        return (original as (...inner: unknown[]) => net.Socket)(...args);
      }) as NetConnect;
    net.connect = guardNet(originalNetConnect);
    net.createConnection = guardNet(originalNetCreateConnection);
    tls.connect = ((...args: unknown[]) => {
      assertLoopbackConnectArgs(args);
      return (originalTlsConnect as (...inner: unknown[]) => tls.TLSSocket)(...args);
    }) as TlsConnect;
    globalThis.fetch = guardedFetch;
    return { originalFetch, originalNetConnect, originalNetCreateConnection, originalTlsConnect };
  }),
  ({ originalFetch, originalNetConnect, originalNetCreateConnection, originalTlsConnect }) => Effect.sync(() => {
    globalThis.fetch = originalFetch;
    net.connect = originalNetConnect;
    net.createConnection = originalNetCreateConnection;
    tls.connect = originalTlsConnect;
  }),
);
