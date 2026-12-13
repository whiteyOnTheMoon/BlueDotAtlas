'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

/** "+ Create New Video": creates a draft project only — no render, no provider call. */
export function CreateVideoForm() {
  const router = useRouter();
  const [title, setTitle] = useState('');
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
        body: JSON.stringify({ title }),
      });
      if (response.status === 401)
        throw new Error('Your administrator session ended. Sign in again.');
      if (response.status === 400) throw new Error('Check the title and try again.');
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
          maxLength={160}
          placeholder="e.g. The Arctic Ocean"
          required
          disabled={busy}
        />
        <button className="button button-primary" type="submit" disabled={busy || !title.trim()}>
          {busy ? 'Creating…' : '+ Create New Video'}
        </button>
      </div>
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
