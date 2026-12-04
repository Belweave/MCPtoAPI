const loopbackHost = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/iu;
const ipLiteral = /^(\d+\.\d+\.\d+\.\d+|\[[0-9a-f:.]+\])$/iu;

export interface UpstreamPolicyOptions {
  readonly allowLoopback?: boolean;
}

export const upstreamUrlRejection = (raw: unknown, options: UpstreamPolicyOptions = {}): string | undefined => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return 'URL must be a string of at most 2048 characters';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'URL must be a valid absolute URL';
  }
  if (url.username !== '' || url.password !== '') return 'URL must not embed credentials';
  if (options.allowLoopback === true && url.protocol === 'http:' && loopbackHost.test(url.hostname)) return undefined;
  if (url.protocol !== 'https:') return 'URL must use https';
  if (ipLiteral.test(url.hostname) || loopbackHost.test(url.hostname) || url.hostname.endsWith('.local') || url.hostname.endsWith('.internal')) {
    return 'URL must name a public host, not an IP literal or private name';
  }
  return undefined;
};
