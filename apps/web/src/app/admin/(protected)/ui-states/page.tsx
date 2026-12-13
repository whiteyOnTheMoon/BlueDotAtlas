import Link from 'next/link';
import { uiStateKinds, uiState, type UiStateAction } from '@bluedotatlas/core/ui-states';
import { BrandMark } from '../../../../components/brand-mark';
import { UiState, type UiStateHandler } from '../../../../components/ui-state';

export const dynamic = 'force-dynamic';

/** Roadmap 072: reference page of every shared error and empty state (admin only). */
export default function UiStatesPage() {
  // Demo targets only; each real screen wires its own actions.
  const demo: Record<UiStateAction, UiStateHandler> = {
    sign_in: { href: '/admin/login' },
    retry: { href: '/admin/ui-states' },
    reload_saved: { href: '/admin/ui-states' },
    go_dashboard: { href: '/admin' },
    go_projects: { href: '/admin/projects' },
    edit_source: { href: '/admin/ui-states' },
    clear_filters: { href: '/admin/ui-states' },
    open_media_step: { href: '/admin/projects' },
    view_render_log: { href: '/admin/ui-states' },
    create: { href: '/admin' },
  };
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin · UI states</span>
        </div>
      </header>
      <main className="container admin-view">
        <p className="eyebrow">Component library</p>
        <h1>Error and empty states</h1>
        <p className="muted">
          Every state names what happened, whether work is safe, and the next possible action. The
          screens use these components; this page only shows them side by side.
        </p>
        <p>
          <Link href="/admin">Back to dashboard</Link>
        </p>
        <div className="ui-state-gallery">
          {uiStateKinds.map((kind) => (
            <UiState
              key={kind}
              id={'gallery-' + kind}
              kind={kind}
              detail={'Kind: ' + kind + ' · tone: ' + uiState(kind).tone}
              actions={demo}
            />
          ))}
        </div>
      </main>
    </>
  );
}
