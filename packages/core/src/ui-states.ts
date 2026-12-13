// Roadmap 072: one vocabulary for error and empty states across the admin UI.
// Every state says what happened, what it means for the user's work, and what to do next.

export const uiStateKinds = [
  'session_expired',
  'service_unavailable',
  'provider_unavailable',
  'not_found',
  'edit_conflict',
  'invalid_input',
  'invalid_source',
  'no_results',
  'missing_media',
  'render_failed',
  'empty',
] as const;
export type UiStateKind = (typeof uiStateKinds)[number];

/** Suggested next actions. The component maps each id to a concrete button or link. */
export const uiStateActions = [
  'sign_in',
  'retry',
  'reload_saved',
  'go_dashboard',
  'go_projects',
  'edit_source',
  'clear_filters',
  'open_media_step',
  'view_render_log',
  'create',
] as const;
export type UiStateAction = (typeof uiStateActions)[number];

export type UiStateCopy = {
  kind: UiStateKind;
  /** "alert" interrupts work and is announced; "notice" is informational (empty states). */
  tone: 'alert' | 'notice';
  title: string;
  body: string;
  /** Reassurance about the user's own data; shown when work could seem lost. */
  safety?: string;
  actions: readonly UiStateAction[];
};

const copy: Record<UiStateKind, Omit<UiStateCopy, 'kind'>> = {
  session_expired: {
    tone: 'alert',
    title: 'Your admin session has expired',
    body: 'Sign in again to continue. For security, the studio does not save while you are signed out.',
    safety: 'Text you typed stays in this tab until you reload it.',
    actions: ['sign_in', 'retry'],
  },
  service_unavailable: {
    tone: 'alert',
    title: 'The service is temporarily unavailable',
    body: 'The server or database did not answer. This is usually short-lived.',
    safety: 'Everything shown as saved is stored. Nothing was lost.',
    actions: ['retry', 'go_dashboard'],
  },
  provider_unavailable: {
    tone: 'alert',
    title: 'An external provider is not reachable',
    body: 'A news, media or voice provider did not respond. Other steps keep working.',
    safety: 'No costs were incurred for the failed request.',
    actions: ['retry', 'go_dashboard'],
  },
  not_found: {
    tone: 'alert',
    title: 'This item no longer exists',
    body: 'It may have been archived or the link is outdated.',
    actions: ['go_projects', 'go_dashboard'],
  },
  edit_conflict: {
    tone: 'alert',
    title: 'This was changed in another tab',
    body: 'Your local text has not overwritten the stored version.',
    safety: 'Copy your local text first if you need it, then reload the saved version.',
    actions: ['reload_saved'],
  },
  invalid_input: {
    tone: 'alert',
    title: 'This input could not be accepted',
    body: 'Check the highlighted field and try again.',
    actions: ['retry'],
  },
  invalid_source: {
    tone: 'alert',
    title: 'This source cannot be used',
    body: 'The address is not a valid https:// feed or page, or it is not on the approved source list.',
    actions: ['edit_source'],
  },
  no_results: {
    tone: 'notice',
    title: 'No results',
    body: 'Nothing matches the current filters or search.',
    actions: ['clear_filters'],
  },
  missing_media: {
    tone: 'notice',
    title: 'No media for this version yet',
    body: 'Add footage, images or audio with a rights record in the media step before rendering.',
    actions: ['open_media_step'],
  },
  render_failed: {
    tone: 'alert',
    title: 'The render failed',
    body: 'The job stopped before a video was produced. The error code shows which stage failed.',
    safety: 'Project drafts and approvals are unaffected. Nothing was published.',
    actions: ['view_render_log', 'retry'],
  },
  empty: {
    tone: 'notice',
    title: 'Nothing here yet',
    body: 'Create the first entry to get started.',
    actions: ['create'],
  },
};

export function uiState(kind: UiStateKind, override: Partial<UiStateCopy> = {}): UiStateCopy {
  return { kind, ...copy[kind], ...override };
}

/** Maps an HTTP status from our own API to the matching state. */
export function uiStateKindForStatus(status: number): UiStateKind {
  if (status === 401) return 'session_expired';
  if (status === 404) return 'not_found';
  if (status === 409) return 'edit_conflict';
  if (status === 400 || status === 413 || status === 415) return 'invalid_input';
  if (status === 502 || status === 504) return 'provider_unavailable';
  return 'service_unavailable';
}
