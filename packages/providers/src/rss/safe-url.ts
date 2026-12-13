// Roadmap 081: SSRF protection for feeds whose address an administrator typed in.
//
// Three layers:
// 1. `checkFeedUrl` – static rules on the address itself (scheme, credentials, port,
//    internal host names, literal private IPs). Used when a source is saved.
// 2. `assertPublicHost` – every address the host name resolves to must be public.
//    Used when a source is saved and for the start URL and every redirect target.
// 3. `safeFeedFetch` – the connection itself only goes to an address that passed the
//    check at connect time (undici `connect.lookup`), so a DNS answer that changes
//    between check and connect (DNS rebinding) cannot reach an internal address.
// Size, time, redirect and content-type limits come from `fetchFeed` (077).
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { lookup as dnsLookupAsync } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { fetchFeed, type FeedFetchOptions, type FeedFetchResult } from './fetch.js';
import { FeedError } from './parse.js';

export type FeedUrlProblem =
  'invalid' | 'scheme' | 'credentials' | 'port' | 'internal_host' | 'private_address';

const ALLOWED_PORTS = new Set(['', '80', '443']);
const INTERNAL_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.intranet',
  '.lan',
  '.home',
  '.corp',
  '.home.arpa',
  '.localdomain',
];

// IPv4 ranges that are not public (RFC 6890 special-purpose registry and multicast/reserved).
const V4_BLOCKED: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function v4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

function isPublicV4(ip: string): boolean {
  const value = v4ToInt(ip);
  if (value === null) return false;
  return !V4_BLOCKED.some(([base, bits]) => {
    const start = v4ToInt(base)!;
    const size = 2 ** (32 - bits);
    return value >= start && value < start + size;
  });
}

/** Eight 16-bit groups of an IPv6 address, or null. Handles `::` and an embedded IPv4 tail. */
function v6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  const lastColon = text.lastIndexOf(':');
  if (text.includes('.', lastColon)) {
    // Embedded IPv4 tail (e.g. ::ffff:127.0.0.1) becomes two hex groups.
    const v4 = v4ToInt(text.slice(lastColon + 1));
    if (v4 === null) return null;
    text =
      text.slice(0, lastColon + 1) +
      Math.floor(v4 / 65536).toString(16) +
      ':' +
      (v4 % 65536).toString(16);
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parse = (s: string) =>
    s === '' ? [] : s.split(':').map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  const head = parse(halves[0]!);
  const rest = halves.length === 2 ? parse(halves[1]!) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill(0), ...rest];
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g))) return null;
  return groups;
}

function isPublicV6(ip: string): boolean {
  const g = v6Groups(ip);
  if (!g) return false;
  // IPv4-mapped (::ffff:a.b.c.d): judge the IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return isPublicV4([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join('.'));
  }
  // Only global unicast 2000::/3 is public …
  if ((g[0]! & 0xe000) !== 0x2000) return false;
  // … minus documentation, Teredo, 6to4, ORCHID and benchmarking ranges.
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return false;
  if (g[0] === 0x2001 && g[1]! >= 0x10 && g[1]! <= 0x2f) return false;
  if (g[0] === 0x2001 && g[1] === 2 && g[2] === 0) return false;
  if (g[0] === 0x2002) return false;
  if (g[0] === 0x3fff && g[1]! <= 0x0fff) return false;
  return true;
}

/** True only for addresses that are routable on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPublicV4(ip);
  if (family === 6) return isPublicV6(ip);
  return false;
}

function bareHost(url: URL) {
  return url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
}

/** Static checks on a typed-in feed address. No network access. */
export function checkFeedUrl(
  raw: string,
): { ok: true; url: URL } | { ok: false; problem: FeedUrlProblem } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, problem: 'invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return { ok: false, problem: 'scheme' };
  if (url.username || url.password) return { ok: false, problem: 'credentials' };
  if (!ALLOWED_PORTS.has(url.port)) return { ok: false, problem: 'port' };
  const host = bareHost(url);
  if (!host) return { ok: false, problem: 'invalid' };
  if (isIP(host)) {
    return isPublicAddress(host) ? { ok: true, url } : { ok: false, problem: 'private_address' };
  }
  if (
    host === 'localhost' ||
    !host.includes('.') ||
    INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return { ok: false, problem: 'internal_host' };
  }
  return { ok: true, url };
}

export type HostResolver = (host: string) => Promise<readonly { address: string }[]>;

const defaultResolver: HostResolver = (host) => dnsLookupAsync(host, { all: true, verbatim: true });

/**
 * Throws `FeedError('url_refused')` for statically bad addresses, `private_address` when any
 * resolved address is not public and `network_error` when the name does not resolve.
 */
export async function assertPublicHost(url: URL, resolve: HostResolver = defaultResolver) {
  const check = checkFeedUrl(url.href);
  if (!check.ok) {
    throw new FeedError(check.problem === 'private_address' ? 'private_address' : 'url_refused');
  }
  const host = bareHost(url);
  if (isIP(host)) return;
  let addresses: readonly { address: string }[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new FeedError('network_error');
  }
  if (!addresses.length) throw new FeedError('network_error');
  if (addresses.some((a) => !isPublicAddress(a.address))) throw new FeedError('private_address');
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** DNS lookup for the socket: refuses the connection if any answer is not public. */
function publicLookup(hostname: string, options: object, callback: LookupCallback) {
  dnsLookup(hostname, { ...options, all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error, []);
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) {
      const refused = Object.assign(new Error('private address refused'), {
        code: 'EPRIVATEADDRESS',
      });
      return callback(refused, []);
    }
    const wantsAll = (options as { all?: boolean }).all;
    if (wantsAll) return callback(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
}

let agent: Agent | null = null;

/** fetch whose sockets only connect to public addresses (checked at connect time). */
export const safeFeedFetch: typeof fetch = (input, init) => {
  agent ??= new Agent({ connect: { lookup: publicLookup }, connections: 4 });
  // A literal IP skips DNS, so it is checked here as well.
  const host = bareHost(new URL(String(input instanceof Request ? input.url : input)));
  if (isIP(host) && !isPublicAddress(host)) {
    return Promise.reject(
      Object.assign(new Error('private address refused'), { code: 'EPRIVATEADDRESS' }),
    );
  }
  return undiciFetch(
    input as Parameters<typeof undiciFetch>[0],
    {
      ...(init as Parameters<typeof undiciFetch>[1]),
      dispatcher: agent,
    } as Parameters<typeof undiciFetch>[1],
  ) as unknown as Promise<Response>;
};

export type CustomFeedOptions = Pick<
  FeedFetchOptions,
  'etag' | 'lastModified' | 'timeoutMs' | 'maxBytes' | 'fetchImpl'
> & { resolve?: HostResolver };

/** Fetches an administrator-entered feed with all SSRF checks applied to every hop. */
export function fetchCustomFeed(
  url: string,
  options: CustomFeedOptions = {},
): Promise<FeedFetchResult> {
  const { resolve, ...rest } = options;
  return fetchFeed(url, {
    ...rest,
    fetchImpl: rest.fetchImpl ?? safeFeedFetch,
    assertUrl: (u) => assertPublicHost(u, resolve),
  });
}
