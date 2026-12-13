'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 125: pronunciation dictionary in Voice Studio. Shows what applies (defaults and the
 * project's own entries), lets the editor override or add a term for this video and test a
 * phrase: first as the text the voice receives, then as audio with the chosen voice.
 */
type Entry = {
  term: string;
  say: string;
  ipa?: string;
  kind: string;
  caseSensitive?: boolean;
  note?: string;
};
type State = {
  projectVersion: number | null;
  entries: Entry[];
  effective: (Entry & { source: 'default' | 'project' })[];
};
type Voice = { presetId: string; voiceId: string; language: string; speed: number; style?: string };
const kinds = ['acronym', 'agency', 'place', 'scientific', 'unit', 'term'];

const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';

export function PronunciationPanel({
  projectId,
  readonly,
  voice,
  canListen,
}: {
  projectId: string;
  readonly: boolean;
  voice: Voice | null;
  canListen: boolean;
}) {
  const base = '/api/v1/projects/' + projectId + '/voice';
  const [state, setState] = useState<State | null>(null);
  const [term, setTerm] = useState('');
  const [say, setSay] = useState('');
  const [kind, setKind] = useState('term');
  const [phrase, setPhrase] = useState('');
  const [spoken, setSpoken] = useState<{
    text: string;
    applied: { term: string; say: string }[];
  } | null>(null);
  const [audio, setAudio] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(base + '/pronunciations', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (r.status === 200) setState((await r.json()) as State);
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  const post = async (path: string, body: unknown) => {
    const r = await fetch(base + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as unknown };
  };

  async function saveEntries(entries: Entry[], label: string) {
    if (!state) return;
    setBusy(true);
    const r = await post('/pronunciations', { parentVersion: state.projectVersion, entries });
    setBusy(false);
    setNotice(r.status === 201 ? label : problemText(r.body));
    await load();
  }

  async function check(listen: boolean) {
    setBusy(true);
    setNotice('');
    const r = await post('/pronunciations/test', {
      text: phrase,
      ...(listen && voice ? { listen: true, ...voice } : {}),
    });
    setBusy(false);
    const body = r.body as {
      spokenText?: string;
      applied: { term: string; say: string }[];
      preview?: { id: string; spokenText: string };
      cached?: boolean;
    } | null;
    if ((r.status === 200 || r.status === 201) && body) {
      setSpoken({ text: body.preview?.spokenText ?? body.spokenText ?? '', applied: body.applied });
      if (body.preview) {
        setAudio(base + '/previews/' + body.preview.id + '/audio');
        setNotice(body.cached ? 'Played from the cache – no new cost.' : 'Test phrase spoken.');
      }
    } else setNotice(problemText(r.body));
  }

  if (!state) return null;
  const own = state.entries;
  return (
    <section className="voice-pronunciation" aria-labelledby="pronunciation-title">
      <h4 id="pronunciation-title">Pronunciation</h4>
      <p className="muted">
        Agencies, places, science terms, coordinates, numbers and units are rewritten before the
        text reaches the voice. Entries for this video override the defaults.
        {state.projectVersion ? ` Project version ${state.projectVersion}.` : ''}
      </p>

      <div className="voice-controls">
        <label>
          Test phrase
          <input
            type="text"
            maxLength={300}
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            data-pronunciation-phrase
          />
        </label>
        <div className="script-actions">
          <button
            className="button button-secondary"
            type="button"
            disabled={!phrase.trim() || busy}
            onClick={() => void check(false)}
            data-pronunciation-check
          >
            Show spoken text
          </button>
          <button
            className="button button-primary"
            type="button"
            disabled={!phrase.trim() || busy || !canListen || readonly}
            onClick={() => void check(true)}
            data-pronunciation-listen
          >
            Listen with this voice
          </button>
        </div>
        {spoken ? (
          <p data-pronunciation-spoken>
            Voice receives: <q>{spoken.text}</q>
            {spoken.applied.length
              ? ' · ' + spoken.applied.map((a) => `${a.term} → ${a.say}`).join(', ')
              : ''}
          </p>
        ) : null}
        {audio ? (
          <audio controls preload="auto" src={audio} data-pronunciation-audio>
            <track kind="captions" />
          </audio>
        ) : null}
      </div>

      <form
        className="voice-controls pronunciation-form"
        onSubmit={(e) => {
          e.preventDefault();
          const entry: Entry = { term: term.trim(), say: say.trim(), kind };
          setTerm('');
          setSay('');
          void saveEntries(
            [...own.filter((x) => x.term.toLowerCase() !== entry.term.toLowerCase()), entry],
            `Saved: ${entry.term} → ${entry.say}`,
          );
        }}
      >
        <label>
          Term
          <input
            type="text"
            maxLength={60}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            disabled={readonly}
            data-pronunciation-term
          />
        </label>
        <label>
          Say it as
          <input
            type="text"
            maxLength={120}
            value={say}
            onChange={(e) => setSay(e.target.value)}
            disabled={readonly}
            data-pronunciation-say
          />
        </label>
        <label>
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value)} disabled={readonly}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <div className="script-actions">
          <button
            className="button button-secondary"
            type="submit"
            disabled={readonly || busy || !term.trim() || !say.trim()}
            data-pronunciation-save
          >
            Save for this video
          </button>
        </div>
      </form>
      <p className="muted" role="status" aria-live="polite" data-pronunciation-notice>
        {notice}
      </p>

      <details className="voice-cache voice-dictionary">
        <summary>Dictionary ({state.effective.length})</summary>
        <div
          className="pronunciation-scroll"
          tabIndex={0}
          role="region"
          aria-label="Pronunciation dictionary"
        >
          <table className="pronunciation-table">
            <thead>
              <tr>
                <th scope="col">Term</th>
                <th scope="col">Said as</th>
                <th scope="col">Kind</th>
                <th scope="col">Source</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {state.effective.map((e) => (
                <tr key={e.term} data-pronunciation-entry={e.term} data-source={e.source}>
                  <td>{e.term}</td>
                  <td>{e.say}</td>
                  <td>{e.kind}</td>
                  <td>{e.source === 'project' ? 'this video' : 'default'}</td>
                  <td>
                    {readonly ? null : e.source === 'project' ? (
                      <button
                        className="button button-secondary"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void saveEntries(
                            own.filter((x) => x.term !== e.term),
                            `Removed the entry for ${e.term}`,
                          )
                        }
                        aria-label={'Remove ' + e.term}
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        className="button button-secondary"
                        type="button"
                        onClick={() => {
                          setTerm(e.term);
                          setSay(e.say);
                          setKind(e.kind);
                        }}
                        aria-label={'Override ' + e.term}
                      >
                        Override
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
