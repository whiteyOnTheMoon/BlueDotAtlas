'use client';

import { useEffect, useState } from 'react';

/**
 * Roadmap 128: timestamps, scene timeline and subtitles of a finished take. The whole take
 * plays as one file with the live subtitle and the active scene, so the operator can hear
 * whether both follow the narration before approving it.
 */
type Word = { text: string; start: number; end: number };
type Timing = {
  durationSeconds: number;
  sections: { sectionId: string; start: number; end: number; segments: number }[];
  segments: {
    segmentId: string;
    sectionId: string;
    start: number;
    end: number;
    alignment: { breaks: number; anchored: number };
    words: Word[];
  }[];
};
type Cue = { index: number; start: number; end: number; lines: string[]; segmentId: string };
type Finding = { severity: 'issue' | 'warning'; code: string; message: string; cue?: number };
type Data = {
  timing: Timing;
  cues: Cue[];
  qa: { findings: Finding[]; summary: { cues: number; issues: number; warnings: number } };
};

export function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export function NarrationTiming({ base, takeId }: { base: string; takeId: string }) {
  const url = base + '/takes/' + takeId;
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await fetch(url + '/timing', { credentials: 'same-origin', cache: 'no-store' });
      if (!live) return;
      if (r.status === 200) setData((await r.json()) as Data);
      else setFailed(true);
    })();
    return () => {
      live = false;
    };
  }, [url]);

  if (failed) return <p className="muted">Timestamps are not available for this take.</p>;
  if (!data) return null;
  const { timing, cues, qa } = data;
  const cue = cues.find((c) => now >= c.start && now < c.end) ?? null;
  const section = timing.sections.find((s) => now >= s.start && now < s.end) ?? null;
  const word =
    timing.segments.flatMap((s) => s.words).find((w) => now >= w.start && now < w.end) ?? null;
  const total = timing.durationSeconds || 1;

  return (
    <section className="narration-timing" aria-labelledby={'timing-' + takeId} data-timing>
      <h5 id={'timing-' + takeId}>Timing and subtitles</h5>
      <p className="muted">
        Word times are aligned to the audio (the voice provider returns none). Play the take and
        check that the subtitle and the highlighted scene follow what you hear.
      </p>
      <audio
        controls
        preload="metadata"
        src={url + '/audio.wav'}
        onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
        onSeeked={(e) => setNow(e.currentTarget.currentTime)}
        data-take-audio
      >
        <track kind="captions" />
      </audio>
      <div
        className="narration-live-cue"
        data-live-cue={cue?.index ?? ''}
        data-live-word={word?.text ?? ''}
      >
        {cue ? cue.lines.map((l, i) => <span key={i}>{l}</span>) : <span className="muted">…</span>}
      </div>
      <ol className="narration-timeline" aria-label="Scene timeline">
        {timing.sections.map((s) => (
          <li
            key={s.sectionId}
            data-timeline-section={s.sectionId}
            data-start={s.start}
            data-end={s.end}
            data-active={section?.sectionId === s.sectionId ? 'true' : 'false'}
            style={{ flexGrow: Math.max(1, Math.round(((s.end - s.start) / total) * 1000)) }}
          >
            <strong>{s.sectionId}</strong>{' '}
            <span className="muted">
              {formatTime(s.start)}–{formatTime(s.end)}
            </span>
          </li>
        ))}
      </ol>
      <p data-subtitle-issues={qa.summary.issues} data-subtitle-warnings={qa.summary.warnings}>
        Subtitles: {qa.summary.cues} cues · <strong>{qa.summary.issues}</strong>{' '}
        {qa.summary.issues === 1 ? 'problem' : 'problems'}, {qa.summary.warnings}{' '}
        {qa.summary.warnings === 1 ? 'warning' : 'warnings'} · {formatTime(timing.durationSeconds)}{' '}
        total
      </p>
      {qa.findings.length ? (
        <ul className="narration-findings" data-subtitle-findings>
          {qa.findings.map((f, i) => (
            <li key={i} data-finding={f.code} data-severity={f.severity}>
              <strong>{f.severity === 'issue' ? 'Problem' : 'Check'}:</strong> {f.message}
            </li>
          ))}
        </ul>
      ) : null}
      <details className="narration-cues">
        <summary>All {cues.length} subtitle cues</summary>
        <div className="narration-cue-scroll" tabIndex={0} role="region" aria-label="Subtitle cues">
          <ol>
            {cues.map((c) => (
              <li
                key={c.index}
                data-cue={c.index}
                data-active={cue?.index === c.index ? 'true' : 'false'}
              >
                <span className="muted">
                  {formatTime(c.start)}–{formatTime(c.end)}
                </span>{' '}
                {c.lines.join(' / ')}
              </li>
            ))}
          </ol>
        </div>
      </details>
      <p className="narration-downloads">
        <a href={url + '/timestamps.json'} download data-download="timestamps">
          timestamps.json
        </a>{' '}
        ·{' '}
        <a href={url + '/subtitles.vtt'} download data-download="vtt">
          subtitles.vtt
        </a>{' '}
        ·{' '}
        <a href={url + '/subtitles.srt'} download data-download="srt">
          subtitles.srt
        </a>
      </p>
    </section>
  );
}
