/**
 * Roadmap 140 (DEC-189): the private YouTube upload of an approved publish package (141).
 * Pure helpers shared by the web app (connect, queue) and the uploader worker (resumable
 * upload). Nothing here sets a video public: privacyStatus is always `private`, and making it
 * public stays a manual step in YouTube Studio.
 */
export const YOUTUBE_UPLOAD_VERSION = 'youtube-upload-140-v1';
export const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
/** Reading the channel name after the connect needs the read-only scope as well. */
export const YOUTUBE_SCOPES = [YOUTUBE_SCOPE, 'https://www.googleapis.com/auth/youtube.readonly'];
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';
export const YOUTUBE_UPLOAD_API = 'https://www.googleapis.com/upload/youtube/v3';
/** Science & Technology. */
export const YOUTUBE_CATEGORY_ID = '28';
/** Chunks must be multiples of 256 KiB; 8 MiB keeps memory small and retries cheap. */
export const UPLOAD_CHUNK_BYTES = 32 * 256 * 1024;
export const MAX_UPLOAD_ATTEMPTS = 5;

export type YoutubeEnv = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  tokenKey: string;
};

/**
 * Reads the private YouTube settings (`.private-046/secrets/.env.youtube`). Returns null and
 * the names of what is missing; values are never logged or returned to the browser.
 */
export function youtubeEnv(env: Record<string, string | undefined>): {
  config: YoutubeEnv | null;
  missing: string[];
} {
  const names = {
    clientId: 'BDA_YOUTUBE_CLIENT_ID',
    clientSecret: 'BDA_YOUTUBE_CLIENT_SECRET',
    redirectUri: 'BDA_YOUTUBE_REDIRECT_URI',
    tokenKey: 'BDA_YOUTUBE_TOKEN_KEY',
  } as const;
  const missing: string[] = Object.values(names).filter((n) => !env[n]?.trim());
  const redirect = env[names.redirectUri]?.trim() ?? '';
  if (redirect && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/api\/v1\/youtube\/callback$/i.test(redirect))
    missing.push(names.redirectUri + ' (must be https://<host>/api/v1/youtube/callback)');
  const key = env[names.tokenKey]?.trim() ?? '';
  if (key && !/^[A-Za-z0-9+/]{43}=$/.test(key))
    missing.push(names.tokenKey + ' (32 bytes, base64: openssl rand -base64 32)');
  if (missing.length) return { config: null, missing };
  return {
    config: {
      clientId: env[names.clientId]!.trim(),
      clientSecret: env[names.clientSecret]!.trim(),
      redirectUri: redirect,
      tokenKey: key,
    },
    missing: [],
  };
}

/** The Google consent URL (offline access so a refresh token is issued; PKCE S256). */
export function consentUrl(config: YoutubeEnv, state: string, codeChallenge: string) {
  const q: Record<string, string> = {
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: YOUTUBE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  };
  return (
    GOOGLE_AUTH_URL +
    '?' +
    Object.entries(q)
      .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
      .join('&')
  );
}

export type UploadPackage = { title: string; description: string; tags: string[] };

/** The video resource of `videos.insert`: always private, never "made for kids". */
export function videoResource(p: UploadPackage) {
  return {
    snippet: {
      title: p.title.trim().slice(0, 100),
      description: p.description,
      tags: p.tags,
      categoryId: YOUTUBE_CATEGORY_ID,
      defaultLanguage: 'en',
      defaultAudioLanguage: 'en',
    },
    status: {
      privacyStatus: 'private',
      selfDeclaredMadeForKids: false,
      embeddable: true,
      license: 'youtube',
    },
  };
}

/**
 * Next chunk after the server confirmed `confirmed` bytes (`Range: bytes=0-N` → N+1).
 * Returns null when everything is sent.
 */
export function nextChunk(confirmed: number, total: number, chunk = UPLOAD_CHUNK_BYTES) {
  if (confirmed >= total) return null;
  const end = Math.min(total, confirmed + chunk) - 1;
  return { start: confirmed, end, header: `bytes ${confirmed}-${end}/${total}` };
}

/** Bytes the server has, from a 308 response's Range header (absent = none). */
export function confirmedBytes(range: string | null): number {
  const m = /^bytes=0-(\d+)$/.exec(range?.trim() ?? '');
  return m ? Number(m[1]) + 1 : 0;
}

export type UploadFailure = { code: string; message: string; retry: boolean };

/** Sorts a Google API error into retry (network, 5xx, rate) or a final reason. */
export function classifyUploadError(status: number, body: unknown): UploadFailure {
  const reason =
    (body as { error?: { errors?: { reason?: string }[]; status?: string } } | null)?.error
      ?.errors?.[0]?.reason ??
    (body as { error?: string } | null)?.error ??
    '';
  const r = String(reason);
  if (status === 0)
    return { code: 'network', message: 'YouTube could not be reached.', retry: true };
  if (r === 'invalid_grant')
    return {
      code: 'not_connected',
      message: 'The YouTube connection expired or was revoked. Connect YouTube again.',
      retry: false,
    };
  if (r === 'quotaExceeded' || r === 'uploadLimitExceeded' || r === 'dailyLimitExceeded')
    return {
      code: 'quota',
      message: 'The YouTube upload limit for today is reached. It is retried later.',
      retry: true,
    };
  if (status === 401)
    return { code: 'not_connected', message: 'YouTube refused the access.', retry: false };
  if (status === 429 || status >= 500)
    return { code: 'temporary', message: `YouTube answered ${status}.`, retry: true };
  return {
    code: 'rejected',
    message: `YouTube refused the upload (${status}${r ? ', ' + r : ''}).`,
    retry: false,
  };
}

/** Back-off before the next try: 1, 5, 15, 60 minutes; quota waits until tomorrow-ish. */
export function retryDelayMinutes(attempt: number, code: string) {
  if (code === 'quota') return 6 * 60;
  return [1, 5, 15, 60][Math.min(attempt, 4) - 1] ?? 60;
}

export function studioUrl(videoId: string) {
  return `https://studio.youtube.com/video/${encodeURIComponent(videoId)}/edit`;
}
