import { ResearchBriefView } from '../../../../../../components/research-brief';
import { loadResearchBrief } from '../../../../../../lib/research-brief-093';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }> };

/** Roadmap 093: /admin/topics/<id>/brief – the research brief of a topic. */
export default async function ResearchBriefPage({ params }: Props) {
  const { id } = await params;
  return <ResearchBriefView brief={await loadResearchBrief(id)} id={id} />;
}
