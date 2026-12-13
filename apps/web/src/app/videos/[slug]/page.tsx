import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SiteHeader } from '../../../components/site-header';
import { formatPublished, formatRuntime, languageLabel } from '../../../lib/public-library';
import { publicVideoPaths, readPublicVideo } from '../../../lib/public-video';

// Roadmap 066: published videos only; everything else is the regular 404 page.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const lookup = await readPublicVideo((await params).slug);
  if (lookup.state !== 'ok') return { title: 'BlueDotAtlas' };
  return {
    title: lookup.video.title + ' · BlueDotAtlas',
    ...(lookup.video.description ? { description: lookup.video.description } : {}),
  };
}

export default async function VideoPage({ params }: Props) {
  const lookup = await readPublicVideo((await params).slug);
  if (lookup.state === 'missing') notFound();
  return (
    <>
      <SiteHeader />
      <main className="container public-view video-detail">
        <p>
          <Link href="/#library" className="back-link">
            ← All films
          </Link>
        </p>
        {lookup.state === 'unavailable' ? (
          <div className="empty-state" role="status">
            <span className="empty-state-mark" aria-hidden="true" />
            <div>
              <p className="empty-state-title">This film is briefly unavailable.</p>
              <p className="muted">Please try again in a few minutes.</p>
            </div>
          </div>
        ) : (
          <VideoDetail video={lookup.video} />
        )}
      </main>
      <footer className="container site-footer">
        <span>BlueDotAtlas · The Planet Has a Story.</span>
        <Link href="/admin/login" className="footer-link">
          Studio login
        </Link>
      </footer>
    </>
  );
}

function VideoDetail({
  video,
}: {
  video: Extract<Awaited<ReturnType<typeof readPublicVideo>>, { state: 'ok' }>['video'];
}) {
  const paths = publicVideoPaths(video.slug);
  const runtime = formatRuntime(video.durationMs);
  return (
    <article aria-labelledby="video-title">
      <div className="player-frame">
        <video
          className="public-player"
          controls
          playsInline
          preload="metadata"
          poster={video.poster ? paths.poster : '/brand/poster-fallback.svg'}
          aria-label={video.title}
        >
          <source src={paths.media} type="video/mp4" />
          {video.subtitles ? (
            <track
              kind="subtitles"
              src={paths.subtitles}
              srcLang={video.language}
              label={languageLabel(video.language)}
            />
          ) : null}
          Your browser cannot play this video.
        </video>
      </div>
      <header className="video-detail-header">
        <h1 id="video-title">{video.title}</h1>
        <p className="video-card-meta">
          <time dateTime={video.publishedAt.toISOString()}>
            {formatPublished(video.publishedAt)}
          </time>
          {runtime ? ' · ' + runtime : ''}
          {video.subtitles ? ' · Subtitles available' : ''}
        </p>
        {video.description ? (
          <p className="video-description" lang={video.language}>
            {video.description}
          </p>
        ) : null}
      </header>
    </article>
  );
}
