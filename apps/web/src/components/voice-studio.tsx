'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { NarrationPanel } from './narration-panel';
import { PronunciationPanel } from './pronunciation-panel';
import { UiState } from './ui-state';

/**
 * Roadmap 124: studio step 6 – Voice Studio. Listen to a short excerpt of the approved script
 * with every voice a preset offers, change language, pace and delivery, and keep each probe
 * in the cache so the same setting is never paid for twice.
 */
type Voice = {
  id: string;
  label: string;
  gender: string;
  character: string;
  license: { summary: string; commercialUse: string; url: string };
};
type Preset = {
  id: string;
  label: string;
  description: string;
  style: string;
  speed: number;
  voice: Voice;
  alternatives: Voice[];
  languages: string[];
};
type Preview = {
  id: string;
  scriptVersion: number;
  presetId: string;
  voiceId: string;
  language: string;
  speed: number;
  style: string | null;
  text: string;
  spokenText: string | null;
  purpose: 'script' | 'pronunciation';
  audioSeconds: number;
  costEur: number;
  createdAt: string;
};
type State = {
  provider: {
    id: string | null;
    model: string | null;
    status: string;
    message?: string;
    supportsStyle: boolean;
    nativeSpeed: boolean;
  };
  available: Preset[];
  hidden: { id: string; label: string; reason: string }[];
  script: {
    version: number | null;
    approved: boolean;
    excerpt: { text: string; sectionId: string } | null;
  };
  previews: Preview[];
};

const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';

export function VoiceStudio({ projectId, readonly }: { projectId: string; readonly: boolean }) {
  const base = '/api/v1/projects/' + projectId + '/voice/previews';
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const [presetId, setPresetId] = useState('');
  const [voiceId, setVoiceId] = useState('');
  const [language, setLanguage] = useState('en');
  const [speed, setSpeed] = useState(1);
  const [style, setStyle] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [current, setCurrent] = useState<Preview | null>(null);

  const presetRef = useRef('');
  const choosePreset = useCallback((preset: Preset | undefined) => {
    if (!preset) return;
    presetRef.current = preset.id;
    setPresetId(preset.id);
    setVoiceId(preset.voice.id);
    setLanguage(preset.languages[0] ?? 'en');
    setSpeed(preset.speed);
    setStyle(preset.style);
  }, []);

  const load = useCallback(async () => {
    setFailed(null);
    const response = await fetch(base, { credentials: 'same-origin', cache: 'no-store' });
    if (response.status !== 200) return setFailed(response.status);
    const body = (await response.json()) as State;
    setState(body);
    if (!body.available.some((p) => p.id === presetRef.current)) choosePreset(body.available[0]);
  }, [base, choosePreset]);

  useEffect(() => {
    void load();
  }, [load]);

  async function listen() {
    setBusy(true);
    setNotice('');
    const response = await fetch(base, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        presetId,
        voiceId,
        language,
        speed,
        ...(state?.provider.supportsStyle ? { style } : {}),
      }),
    });
    const body = (await response.json().catch(() => null)) as {
      preview: Preview;
      cached: boolean;
    } | null;
    setBusy(false);
    if ((response.status === 200 || response.status === 201) && body) {
      setCurrent(body.preview);
      setNotice(
        body.cached
          ? 'Played from the cache – no new cost.'
          : `New preview ready (${body.preview.audioSeconds.toFixed(1)} s, ${body.preview.costEur.toFixed(4)} EUR).`,
      );
      await load();
    } else {
      setNotice(problemText(body));
    }
  }

  if (failed)
    return (
      <UiState
        kind={failed === 401 ? 'session_expired' : 'service_unavailable'}
        actions={{ retry: { onClick: () => void load() } }}
        detail={'HTTP ' + failed}
      />
    );
  if (!state) return <p className="muted loading">Loading Voice Studio…</p>;

  const preset = state.available.find((p) => p.id === presetId);
  const voices = preset ? [preset.voice, ...preset.alternatives] : [];
  const voice = voices.find((v) => v.id === voiceId);
  const ready = state.provider.status === 'ready';
  const canListen = ready && state.script.approved && !!preset && !!voice && !readonly && !busy;

  return (
    <section className="panel-card voice-studio" aria-labelledby="voice-studio-title">
      <div>
        <h3 id="voice-studio-title">Voice Studio</h3>
        <p className="muted" data-voice-provider={state.provider.status}>
          {ready
            ? `Provider ${state.provider.id} · ${state.provider.model}`
            : `Speech synthesis unavailable: ${state.provider.message ?? state.provider.status}`}
        </p>
      </div>
      {state.script.approved && state.script.excerpt ? (
        <figure className="voice-excerpt">
          <figcaption className="muted">
            Preview text – opening of the approved script, version {state.script.version}
          </figcaption>
          <blockquote data-voice-excerpt>{state.script.excerpt.text}</blockquote>
        </figure>
      ) : (
        <p className="muted" data-voice-no-script>
          {state.script.version === null
            ? 'No script yet. Voices are previewed with the approved script from step 5.'
            : 'Approve the script in step 5 first; previews always speak the approved text.'}
        </p>
      )}

      {state.available.length ? (
        <fieldset className="voice-presets" disabled={readonly}>
          <legend>Preset</legend>
          {state.available.map((p) => (
            <label key={p.id} className="voice-preset" data-preset={p.id}>
              <input
                type="radio"
                name="voice-preset"
                value={p.id}
                checked={p.id === presetId}
                onChange={() => choosePreset(p)}
              />
              <span>
                <strong>{p.label}</strong>
                <span className="muted"> – {p.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {preset ? (
        <div className="voice-controls">
          <label>
            Voice
            <select
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              disabled={readonly}
              data-voice-select
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} ({v.gender}, {v.character})
                </option>
              ))}
            </select>
          </label>
          <label>
            Language
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              disabled={readonly}
            >
              {preset.languages.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Pace {speed.toFixed(2)}×
            <input
              type="range"
              min={0.8}
              max={1.2}
              step={0.05}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              disabled={readonly}
              data-voice-speed
            />
          </label>
          {state.provider.supportsStyle ? (
            <label className="voice-style">
              Delivery
              <textarea
                rows={2}
                maxLength={240}
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                disabled={readonly}
              />
            </label>
          ) : (
            <p className="muted">
              This provider has no delivery control; the voice speaks plainly.
            </p>
          )}
          {voice ? (
            <p className="muted voice-license" data-voice-license={voice.license.commercialUse}>
              Terms: {voice.license.summary}{' '}
              <a href={voice.license.url} rel="noreferrer noopener" target="_blank">
                (source)
              </a>
            </p>
          ) : null}
          <div className="script-actions">
            <button
              className="button button-primary"
              type="button"
              disabled={!canListen}
              onClick={() => void listen()}
              data-voice-listen
            >
              {busy ? 'Generating…' : 'Listen'}
            </button>
          </div>
        </div>
      ) : null}

      <p className="muted" role="status" aria-live="polite" data-voice-notice>
        {notice}
      </p>
      {current ? (
        <div className="voice-player" data-voice-current={current.id}>
          <p>
            {current.voiceId} · {current.language} · {current.speed.toFixed(2)}× ·{' '}
            {current.audioSeconds.toFixed(1)} s
          </p>
          <audio controls preload="auto" src={`${base}/${current.id}/audio`}>
            <track kind="captions" />
          </audio>
        </div>
      ) : null}

      <NarrationPanel
        projectId={projectId}
        readonly={readonly}
        canStart={ready && !!preset && !!voice}
        voice={
          preset && voice
            ? {
                presetId,
                voiceId,
                language,
                speed,
                ...(state.provider.supportsStyle ? { style } : {}),
              }
            : null
        }
      />

      <PronunciationPanel
        projectId={projectId}
        readonly={readonly}
        canListen={ready && !!preset && !!voice}
        voice={
          preset && voice
            ? {
                presetId,
                voiceId,
                language,
                speed,
                ...(state.provider.supportsStyle ? { style } : {}),
              }
            : null
        }
      />

      {state.hidden.length ? (
        <details className="voice-hidden">
          <summary>Not available ({state.hidden.length})</summary>
          <ul>
            {state.hidden.map((h) => (
              <li key={h.id} data-hidden-preset={h.id}>
                <strong>{h.label}</strong>: {h.reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {state.previews.length ? (
        <details className="voice-cache">
          <summary>Cached previews ({state.previews.length})</summary>
          <ul>
            {state.previews.map((p) => (
              <li key={p.id} data-preview-id={p.id}>
                <span>
                  {p.presetId} · {p.voiceId} · {p.language} · {p.speed.toFixed(2)}× · script v
                  {p.scriptVersion}
                  {p.scriptVersion !== state.script.version ? ' (older script)' : ''}
                </span>
                <audio controls preload="none" src={`${base}/${p.id}/audio`}>
                  <track kind="captions" />
                </audio>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
