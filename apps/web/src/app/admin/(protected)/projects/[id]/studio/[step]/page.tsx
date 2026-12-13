import { notFound } from 'next/navigation';
import { stepNumberFromSlug } from '@bluedotatlas/core/status';

export const dynamic = 'force-dynamic';

/** Validates the step slug; the studio shell in the layout renders the step itself. */
export default async function StudioStepPage({ params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (!stepNumberFromSlug(step)) notFound();
  return null;
}
