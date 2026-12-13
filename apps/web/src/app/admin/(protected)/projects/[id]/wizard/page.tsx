import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** Roadmap 069: the 032 wizard moved into the studio; old links keep working. */
export default async function ProjectWizardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect('/admin/projects/' + encodeURIComponent(id) + '/studio/new-video');
}
