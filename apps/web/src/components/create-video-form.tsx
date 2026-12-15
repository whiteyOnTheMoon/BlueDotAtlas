'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import {
  LANGUAGE_LABELS,
  NOTE_MAX,
  projectLanguages,
  TARGET_MINUTES_MAX,
  TARGET_MINUTES_MIN,
  TITLE_MAX,
  type ProjectLanguage,
} from '@bluedotatlas/core/project-brief';

/**
 * "+ Create New Video": creates a draft project only — no render, no provider call.
 * Roadmap 131: with the desired language, an optional target length and a note.
 */
export function CreateVideoForm() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<ProjectLanguage>('en');
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/v1/projects', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          language,
          targetMinutes: minutes.trim() ? Number(minutes) : null,
          note: note.trim() ? note : null,
        }),
      });
      if (response.status === 401)
        throw new Error('Your administrator session ended. Sign in again.');
      if (response.status === 400) {
        const body = (await response.json().catch(() => null)) as {
          error?: { details?: { field?: string } };
        } | null;
        const field = body?.error?.details?.field;
        throw new Error(
          field === 'targetMinutes'
            ? `The target length must be a whole number from ${TARGET_MINUTES_MIN} to ${TARGET_MINUTES_MAX} minutes.`
            : field === 'note'
              ? 'Check the note and try again.'
              : 'Check the title and try again.',
        );
      }
      if (!response.ok) throw new Error('The project service is temporarily unavailable.');
      const created = (await response.json()) as { id: string };
      router.push('/admin/projects/' + encodeURIComponent(created.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create the project.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="dashboard-create-form">
      <label htmlFor="dashboard-new-title">Working title</label>
      <div className="dashboard-create-row">
        <input
          id="dashboard-new-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          minLength={1}
          maxLength={TITLE_MAX}
          placeholder="e.g. The Arctic Ocean"
          required
          disabled={busy}
        />
        <button className="button button-primary" type="submit" disabled={busy || !title.trim()}>
          {busy ? 'Creating…' : '+ Create New Video'}
        </button>
      </div>
      <div className="dashboard-create-options">
        <span>
          <label htmlFor="dashboard-new-language">Language</label>
          <select
            id="dashboard-new-language"
            value={language}
            onChange={(event) => setLanguage(event.target.value as ProjectLanguage)}
            disabled={busy}
          >
            {projectLanguages.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABELS[l]}
              </option>
            ))}
          </select>
        </span>
        <span>
          <label htmlFor="dashboard-new-minutes">Target minutes (optional)</label>
          <input
            id="dashboard-new-minutes"
            type="number"
            inputMode="numeric"
            min={TARGET_MINUTES_MIN}
            max={TARGET_MINUTES_MAX}
            step={1}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            disabled={busy}
          />
        </span>
      </div>
      <label htmlFor="dashboard-new-note">Note (optional)</label>
      <textarea
        id="dashboard-new-note"
        rows={2}
        maxLength={NOTE_MAX}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        disabled={busy}
      />
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
