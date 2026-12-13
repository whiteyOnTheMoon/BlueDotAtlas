import Link from 'next/link';
import {
  uiState,
  type UiStateAction,
  type UiStateCopy,
  type UiStateKind,
} from '@bluedotatlas/core/ui-states';

/** A link target or a click handler (client components only), with an optional label. */
export type UiStateHandler =
  { href: string; label?: string } | { onClick: () => void; label?: string; disabled?: boolean };

const defaultLabels: Record<UiStateAction, string> = {
  sign_in: 'Sign in again',
  retry: 'Try again',
  reload_saved: 'Discard and reload stored version',
  go_dashboard: 'Back to dashboard',
  go_projects: 'All projects',
  edit_source: 'Edit source',
  clear_filters: 'Clear filters',
  open_media_step: 'Open Media Library',
  view_render_log: 'View render details',
  create: 'Create',
};

/**
 * Roadmap 072: shared error and empty state. Only actions with a handler are shown, so a
 * state never offers a button that does nothing. The first available action is primary.
 */
export function UiState({
  kind,
  override,
  actions = {},
  headingLevel = 3,
  detail,
  id,
}: {
  kind: UiStateKind;
  override?: Partial<UiStateCopy>;
  actions?: Partial<Record<UiStateAction, UiStateHandler | undefined>>;
  headingLevel?: 2 | 3;
  /** Extra technical detail, e.g. an error code; never secrets or raw payloads. */
  detail?: string | undefined;
  id?: string;
}) {
  const state = uiState(kind, override);
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const headingId = (id ?? 'ui-state-' + kind) + '-title';
  const available = state.actions.filter((action) => actions[action]);
  return (
    <section
      id={id}
      className={'ui-state ui-state-' + state.tone}
      data-ui-state={kind}
      role={state.tone === 'alert' ? 'alert' : 'status'}
      aria-labelledby={headingId}
    >
      <span className="ui-state-icon" aria-hidden="true">
        {state.tone === 'alert' ? '!' : 'i'}
      </span>
      <div className="ui-state-body">
        <Heading id={headingId} className="ui-state-title">
          {state.title}
        </Heading>
        <p>{state.body}</p>
        {state.safety ? <p className="ui-state-safety">{state.safety}</p> : null}
        {detail ? <p className="muted ui-state-detail">{detail}</p> : null}
        {available.length ? (
          <div className="ui-state-actions">
            {available.map((action, index) => {
              const handler = actions[action]!;
              const label = handler.label ?? defaultLabels[action];
              const className = 'button ' + (index === 0 ? 'button-primary' : 'button-secondary');
              return 'href' in handler ? (
                <Link key={action} href={handler.href} className={className} data-action={action}>
                  {label}
                </Link>
              ) : (
                <button
                  key={action}
                  type="button"
                  className={className}
                  data-action={action}
                  onClick={handler.onClick}
                  disabled={handler.disabled}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
