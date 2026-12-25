import { YoutubeConnectionView } from '../../../../components/youtube-connection';

export const dynamic = 'force-dynamic';

export default async function AdminYoutubePage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const { result } = await searchParams;
  return <YoutubeConnectionView result={typeof result === 'string' ? result : null} />;
}
