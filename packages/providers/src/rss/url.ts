// Roadmap 077: canonical article URLs, so the same story from one feed is one entry.

/** Tracking parameters that never change which page is meant. */
const TRACKING =
  /^(utm_[a-z_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|igshid|ref_src|cmpid)$/i;

/**
 * Resolves `href` against `base` and normalises it:
 * - only http(s);
 * - lower-case host, no default port, no user info, no fragment;
 * - tracking parameters removed, remaining parameters kept in order.
 * Returns null for anything that is not a usable web address.
 */
export function canonicalUrl(href: unknown, base?: string): string | null {
  if (typeof href !== 'string' || !href.trim()) return null;
  let url: URL;
  try {
    url = base ? new URL(href.trim(), base) : new URL(href.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.username = '';
  url.password = '';
  url.hash = '';
  url.hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING.test(key)) url.searchParams.delete(key);
  }
  if (url.search === '?') url.search = '';
  return url.toString();
}
