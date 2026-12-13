import Link from 'next/link';
import { SiteHeader } from '../components/site-header';
import { formatPublished, formatRuntime, readPublicLibrary } from '../lib/public-library';

// Roadmap 065: read the published library on each request (no build-time DB access).
export const dynamic = 'force-dynamic';

export default async function Home() {
  const library = await readPublicLibrary();
  const items = library.available ? library.items : [];
  return (
    <>
      <SiteHeader />
      <main className="container public-view">
        <section className="public-hero" aria-labelledby="hero-heading">
          <div className="hero-copy">
            <p className="eyebrow">Documentary films about Earth</p>
            <h1 id="hero-heading">The Planet Has a Story.</h1>
            <p>
              Short, science-led documentaries about oceans, storms, ice and climate. Every film is
              reviewed by an editor before it appears here.
            </p>
            <a className="button button-primary" href="#library">
              Watch the films
            </a>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="earth" />
          </div>
        </section>
        <section id="library" className="library-section" aria-labelledby="library-heading">
          <p className="eyebrow">Video library</p>
          <h2 id="library-heading">Films</h2>
          {items.length > 0 ? (
            <ul className="video-grid" aria-label="Published films">
              {items.map((video) => {
                const runtime = formatRuntime(video.durationMs);
                return (
                  <li key={video.slug}>
                    <Link className="video-card" href={'/videos/' + encodeURIComponent(video.slug)}>
                      <span className="video-card-art" aria-hidden="true">
                        {video.hasPoster ? (
                          <img
                            src={'/videos/' + encodeURIComponent(video.slug) + '/poster'}
                            alt=""
                            loading="lazy"
                            decoding="async"
                          />
                        ) : null}
                        <span className="video-card-play" />
                        {runtime ? <span className="video-card-runtime">{runtime}</span> : null}
                      </span>
                      <span className="video-card-body">
                        <span className="video-card-title">{video.title}</span>
                        <span className="video-card-meta">
                          {runtime ? runtime + ' · ' : ''}
                          <time dateTime={video.publishedAt.toISOString()}>
                            {formatPublished(video.publishedAt)}
                          </time>
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="empty-state" role="status">
              <span className="empty-state-mark" aria-hidden="true" />
              <div>
                {library.available ? (
                  <>
                    <p className="empty-state-title">The first films are in production.</p>
                    <p className="muted">
                      They will appear here once they have passed editorial and rights review.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="empty-state-title">The library is briefly unavailable.</p>
                    <p className="muted">Please try again in a few minutes.</p>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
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
