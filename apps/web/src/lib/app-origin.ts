/**
 * Public origin of the app (e.g. https://studio.ap-pixels.com) from the server-side
 * APP_ORIGIN setting. Behind the Cloudflare tunnel, `request.url` of the Next.js
 * standalone server reflects the container's internal address (0.0.0.0:3000 / http),
 * so absolute redirects built from it send the browser to an unreachable host.
 * Returns null when APP_ORIGIN is missing or not a plain http(s) origin.
 */
export function configuredAppOrigin(): string | null {
  const configured = process.env.APP_ORIGIN;
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Absolute URL for a redirect: public APP_ORIGIN first, request URL only as fallback. */
export function appUrl(path: string, request: { url: string }): URL {
  return new URL(path, configuredAppOrigin() ?? request.url);
}
