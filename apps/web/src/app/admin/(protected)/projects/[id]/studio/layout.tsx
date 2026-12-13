import type { ReactNode } from 'react';
import { StudioWorkspace } from '../../../../../../components/wizard-workspace';

export const dynamic = 'force-dynamic';

/**
 * Roadmap 069: the studio shell (sidebar stepper, editor, previous/next) lives in the
 * layout, so moving between the seven step URLs is a client-side navigation: the shell
 * stays mounted and the page is never fully reloaded.
 */
export default async function StudioLayout({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: ReactNode;
}) {
  const { id } = await params;
  return (
    <>
      <StudioWorkspace projectId={id} />
      {children}
    </>
  );
}
