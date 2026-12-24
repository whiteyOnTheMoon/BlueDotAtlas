import { notFound } from 'next/navigation';
import { guidedStepIndex, GUIDED_STEPS } from '@bluedotatlas/core/guided-wizard';
import { GuidedWizard } from '../../../../../../../components/guided-wizard';

export const dynamic = 'force-dynamic';

/** Roadmap 159 (DEC-181): one URL per step of the guided production wizard. */
export default async function ProduceStepPage({
  params,
}: {
  params: Promise<{ id: string; step: string }>;
}) {
  const { id, step } = await params;
  const index = guidedStepIndex(step);
  if (index < 0) notFound();
  return <GuidedWizard projectId={id} step={GUIDED_STEPS[index]!.slug} />;
}
