'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PLACEHOLDER_TITLE } from '@bluedotatlas/core/guided-wizard';

/**
 * "+ Create New Video" (159, DEC-181): one click creates a private draft and opens the
 * production wizard at its first step (topic). The title follows in step 2, suggested from
 * the topic; language and target length stay editable in the expert view.
 */
export function CreateVideoForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/v1/projects', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: PLACEHOLDER_TITLE }),
      });
      if (response.status === 401)
        throw new Error('Your administrator session ended. Sign in again.');
      if (!response.ok) throw new Error('The project service is temporarily unavailable.');
      const created = (await response.json()) as { id: string };
      router.push('/admin/projects/' + encodeURIComponent(created.id) + '/produce/topic');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create the project.');
      setBusy(false);
    }
  }

  return (
    <div className="dashboard-create-form">
      <button
        className="button button-primary"
        type="button"
        onClick={() => void create()}
        disabled={busy}
      >
        {busy ? 'Creating…' : '+ Create New Video'}
      </button>
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
