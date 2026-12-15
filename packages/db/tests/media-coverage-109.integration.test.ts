import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyScriptEdit } from '@bluedotatlas/core/script-editor';
import type { ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import {
  coverageFallbackHistory,
  CoverageSceneUnknown,
  createMediaAsset,
  createProject,
  decideProjectMedia,
  getMediaCoverage,
  mediaCoverageGaps,
  migrateDatabase,
  openDatabase,
  ProjectMediaLocked,
  readWizard,
  recordCoverageFallback,
  recordScriptApproval,
  saveScriptVersion,
  SceneSearchNotReady,
  transitionProjectStatus,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const example = JSON.parse(
  readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url), 'utf8'),
) as ScriptDocumentV1;
const SNAP_HASH = 'a'.repeat(64);

test('109: coverage report, gap blocker, documented fallbacks, append-only and lock', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const { project } = await createProject(conn, { title: 'Coverage 109 ' + tag });
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), SNAP_HASH],
    );
    // Without an approved script: no report, no blocker.
    let coverage = await getMediaCoverage(conn, project.id);
    assert.equal(coverage.available, false);
    assert.match(coverage.notReady ?? '', /no script/);
    assert.deepEqual(await mediaCoverageGaps(conn, project.id), { gaps: 0 });
    await assert.rejects(
      recordCoverageFallback(conn, project.id, {
        segmentId: 'g-hook-1',
        kind: 'variant',
        reason: 'Use the still variant.',
      }),
      SceneSearchNotReady,
    );

    let doc: ScriptDocumentV1 = {
      ...structuredClone(example),
      projectId: project.id,
      basedOn: { snapshotVersion: 1, snapshotHash: SNAP_HASH },
    };
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: null,
      origin: 'manual',
    });
    for (const s of doc.sections)
      doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: s.id });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 1,
      origin: 'edited',
    });
    await recordScriptApproval(conn, project.id, {
      scriptVersion: 2,
      decision: 'approved',
      blockers: [],
    });

    // One short clip and the same file twice: matching, but with quality warnings.
    const asset = (n: string, kind: 'video' | 'image', title: string, extra = {}) =>
      createMediaAsset(conn, {
        provider: 't109_' + tag,
        providerAssetId: tag + '-' + n,
        kind,
        title,
        originUrl: 'https://example.invalid/' + n,
        creator: 'Synthetic',
        mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
        fileSha256: null,
        sizeBytes: null,
        durationMs: kind === 'video' ? 3000 : null,
        width: 1920,
        height: 1080,
        ...extra,
      });
    const clip = await asset('clip', 'video', 'Storm rapid intensification satellite');
    const sha = 'c'.repeat(63) + tag.slice(0, 1).replace(/[^0-9a-f]/, '0');
    const s1 = await asset('s1', 'image', 'Satellite storm intensification still', {
      fileSha256: sha,
      width: 800,
      height: 600,
    });
    const s2 = await asset('s2', 'image', 'Storm intensification satellite photo', {
      fileSha256: sha,
    });

    coverage = await getMediaCoverage(conn, project.id);
    assert.equal(coverage.available, true);
    let hook = coverage.report!.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.equal(hook.shotsNeeded, 2);
    assert.equal(hook.status, 'gap');
    assert.equal(hook.gap, 2);
    assert.equal(
      coverage.report!.scenes.find((s) => s.segmentId === 'g-science-1')!.status,
      'generated',
    );
    assert.equal((await readWizard(conn, project.id)).readiness.mediaCoverage.gaps, 1);

    await decideProjectMedia(conn, project.id, {
      assetIds: [clip.id, s1.id, s2.id],
      decision: 'approved',
      note: null,
    });
    coverage = await getMediaCoverage(conn, project.id);
    hook = coverage.report!.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.equal(hook.status, 'covered');
    assert.deepEqual(hook.clips.map((c) => c.id).sort(), [clip.id, s1.id, s2.id].sort());
    const c = hook.clips.find((x) => x.id === clip.id)!;
    assert.ok(c.issues.includes('too_short') && c.issues.includes('rights_pending'));
    assert.deepEqual(hook.clips.find((x) => x.id === s1.id)!.sameFileAs, [s2.id]);
    assert.ok(hook.clips.find((x) => x.id === s1.id)!.issues.includes('low_resolution'));
    assert.equal(coverage.report!.summary.duplicateFiles, 2);
    assert.ok(hook.warnings.some((w) => /shorter than one shot/.test(w)));
    assert.ok(hook.warnings.some((w) => /same file/.test(w)));
    assert.equal((await readWizard(conn, project.id)).readiness.mediaCoverage.gaps, 0);

    // Back to a gap; a documented fallback lifts the blocker, a withdrawal restores it.
    await decideProjectMedia(conn, project.id, {
      assetIds: [clip.id, s1.id, s2.id],
      decision: 'remove',
      note: null,
    });
    assert.equal((await mediaCoverageGaps(conn, project.id)).gaps, 1);
    await assert.rejects(
      recordCoverageFallback(conn, project.id, {
        segmentId: 'g-science-1',
        kind: 'variant',
        reason: 'Diagram scenes need no footage.',
      }),
      CoverageSceneUnknown,
    );
    coverage = await recordCoverageFallback(conn, project.id, {
      segmentId: 'g-hook-1',
      kind: 'variant',
      reason: 'Use the still satellite image with the wind-speed lower third.',
    });
    hook = coverage.report!.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.equal(hook.status, 'fallback');
    assert.equal(hook.fallback?.revision, 1);
    assert.equal(coverage.report!.summary.gaps, 0);
    assert.equal((await readWizard(conn, project.id)).readiness.mediaCoverage.gaps, 0);
    await recordCoverageFallback(conn, project.id, {
      segmentId: 'g-hook-1',
      kind: 'withdrawn',
      reason: 'Real footage will be searched again.',
    });
    assert.equal((await mediaCoverageGaps(conn, project.id)).gaps, 1);
    await recordCoverageFallback(conn, project.id, {
      segmentId: 'g-hook-1',
      kind: 'longer_shots',
      reason: 'One long satellite shot is enough here.',
    });
    const history = await coverageFallbackHistory(conn, project.id, 'g-hook-1');
    assert.deepEqual(
      history.map((h) => [h.revision, h.kind]),
      [
        [3, 'longer_shots'],
        [2, 'withdrawn'],
        [1, 'variant'],
      ],
    );

    // A new motif makes the fallback outdated (and a new approval is needed first).
    doc = applyScriptEdit(doc, { op: 'reopen_section', sectionId: 's-hook' });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 2,
      origin: 'edited',
    });
    const section = doc.sections.find((s) => s.id === 's-hook')!;
    doc = {
      ...doc,
      sections: doc.sections.map((s) =>
        s.id !== 's-hook'
          ? s
          : {
              ...section,
              segments: section.segments.map((g) =>
                g.id === 'g-hook-1'
                  ? {
                      ...g,
                      visualIntent: { ...g.visualIntent!, subject: 'Storm surge on the coast' },
                    }
                  : g,
              ),
            },
      ),
    };
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 3,
      origin: 'edited',
    });
    doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: 's-hook' });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 4,
      origin: 'edited',
    });
    assert.equal((await getMediaCoverage(conn, project.id)).available, false);
    await recordScriptApproval(conn, project.id, {
      scriptVersion: 5,
      decision: 'approved',
      blockers: [],
    });
    coverage = await getMediaCoverage(conn, project.id);
    hook = coverage.report!.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.equal(hook.status, 'gap');
    assert.equal(hook.outdatedFallback, true);

    // Append-only and audited; locked in review.
    await assert.rejects(
      conn.pool.query('DELETE FROM media_coverage_fallbacks WHERE project_id = $1', [project.id]),
      /append-only/,
    );
    const audit = await conn.pool.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM audit_events
       WHERE project_id = $1 AND event_type = 'project.media_coverage_fallback'`,
      [project.id],
    );
    assert.equal(audit.rows[0]!.n, 3);
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    assert.equal((await getMediaCoverage(conn, project.id)).locked, true);
    await assert.rejects(
      recordCoverageFallback(conn, project.id, {
        segmentId: 'g-hook-1',
        kind: 'variant',
        reason: 'Use the still variant.',
      }),
      ProjectMediaLocked,
    );
  } finally {
    await conn.pool.end();
  }
});
