import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { rankSceneCandidates, scenePlan } from '@bluedotatlas/core/scene-media-search';
import { applyScriptEdit } from '@bluedotatlas/core/script-editor';
import type { ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import { fetchProviderJson, MediaRegistry, runPlannedQueries } from '@bluedotatlas/providers/media';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  getSceneMediaSearch,
  migrateDatabase,
  openDatabase,
  ProjectMediaLocked,
  recordSceneMediaSearch,
  recordScriptApproval,
  saveScriptVersion,
  sceneSearchSource,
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
const SNAP_HASH = 'd'.repeat(64);

/** A synthetic provider behind an injected fetch: nothing leaves the machine. */
function fakeRegistry(tag: string) {
  const host = 'archive.qa-108.example';
  const adapter = {
    id: 'qa_archive',
    name: 'QA archive',
    kinds: ['image', 'video'] as const,
    optional: false,
    hosts: [host],
    keyVariable: null,
    termsUrl: `https://${host}/terms`,
    termsSummary: 'Synthetic terms.',
    termsCheckedOn: '2026-12-14',
    async search(q: { text: string; page: number; perPage: number }, ctx: never) {
      const data = await fetchProviderJson<{ ids: string[] }>(
        'qa_archive',
        `https://${host}/search?q=${encodeURIComponent(q.text)}`,
        ctx,
        { hosts: [host] },
      );
      return {
        provider: 'qa_archive',
        candidates: data.ids.map((n) => ({
          provider: 'qa_archive',
          providerAssetId: tag + '-' + n,
          kind: 'video' as const,
          title: `Storm rapid intensification satellite ${n}`,
          description: null,
          creator: 'Synthetic',
          originUrl: `https://${host}/item/${n}`,
          publishedAt: null,
          width: 1920,
          height: 1080,
          durationMs: 9000,
          preview: { url: `https://${host}/thumb/${n}.jpg`, width: 320, height: 180 },
          tags: [],
        })),
        page: q.page,
        perPage: q.perPage,
        total: data.ids.length,
        hasMore: false,
      };
    },
    async details(): Promise<never> {
      throw new Error('not used');
    },
  };
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ ids: ['a', 'b', 'mine'] }), {
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
  return new MediaRegistry([adapter as never], { env: {}, fetchImpl });
}

test('108: scene search after script approval, coverage gaps, versions and refusals', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const { project } = await createProject(conn, { title: 'Scene media 108 ' + tag });
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), SNAP_HASH],
    );
    // No script yet; then a script that is not approved.
    await assert.rejects(sceneSearchSource(conn, project.id), SceneSearchNotReady);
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
    await assert.rejects(sceneSearchSource(conn, project.id), /Approve the latest script/);
    assert.equal((await getSceneMediaSearch(conn, project.id)).script?.approved, false);
    await recordScriptApproval(conn, project.id, {
      scriptVersion: 2,
      decision: 'approved',
      blockers: [],
    });

    // One matching clip approved for the project; the footage scene needs two shots.
    const mine = await createMediaAsset(conn, {
      provider: 'qa_archive',
      providerAssetId: tag + '-mine',
      kind: 'video',
      title: 'Storm rapid intensification satellite',
      originUrl: 'https://archive.qa-108.example/item/mine',
      creator: 'Synthetic',
      mimeType: 'video/mp4',
      fileSha256: null,
      sizeBytes: null,
      durationMs: 9000,
      width: 1920,
      height: 1080,
    });
    await decideProjectMedia(conn, project.id, {
      assetIds: [mine.id],
      decision: 'approved',
      note: null,
    });
    const source = await sceneSearchSource(conn, project.id);
    assert.equal(source.scriptVersion, 2);
    assert.equal(source.topic, null, 'no topic selected on the project');
    const plan = scenePlan(source);
    const hook = plan.needs.find((n) => n.segmentId === 'g-hook-1')!;
    const science = plan.needs.find((n) => n.segmentId === 'g-science-1')!;
    assert.equal(hook.shotsNeeded, 2);
    assert.deepEqual(hook.matchingAssetIds, [mine.id]);
    assert.deepEqual(hook.usableAssetIds, [], 'project rights are still pending');
    assert.equal(hook.gap, 1);
    assert.equal(science.skipped, 'generated');
    assert.ok(plan.queries.length >= 1);

    const { outcomes, hits } = await runPlannedQueries(fakeRegistry(tag), plan.queries, 8);
    const approved = new Set(source.assets.map((a) => a.provider + '\u0000' + a.providerAssetId));
    const proposals = rankSceneCandidates(plan, hits, source.topic, approved);
    assert.deepEqual(
      proposals.map((p) => p.candidate.providerAssetId).sort(),
      [tag + '-a', tag + '-b'],
      'the clip already in the project is not proposed again',
    );
    const stored = await recordSceneMediaSearch(conn, project.id, { plan, outcomes, proposals });
    assert.equal(stored.run?.version, 1);
    assert.equal(stored.stale, false);
    const storedHook = stored.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.equal(storedHook.gap, 1);
    assert.equal(storedHook.proposals.length, 2);
    assert.equal(storedHook.proposals[0]!.rank, 1);

    // A new script version makes the search stale and refuses the old plan.
    doc = applyScriptEdit(doc, { op: 'reopen_section', sectionId: 's-hook' });
    doc = applyScriptEdit(doc, {
      op: 'edit_segment',
      segmentId: 'g-hook-1',
      text: 'Within one day, the strongest winds of the storm rose by more than one hundred kilometres per hour.',
    });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 2,
      origin: 'edited',
    });
    assert.equal((await getSceneMediaSearch(conn, project.id)).stale, true);
    await assert.rejects(
      recordSceneMediaSearch(conn, project.id, { plan, outcomes, proposals }),
      SceneSearchNotReady,
    );

    // Append-only and audited.
    await assert.rejects(
      conn.pool.query('DELETE FROM scene_media_searches WHERE project_id = $1', [project.id]),
      /append-only/,
    );
    const audit = await conn.pool.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM audit_events
       WHERE project_id = $1 AND event_type = 'project.scene_media_search'`,
      [project.id],
    );
    assert.equal(audit.rows[0]!.n, 1);

    // Locked in review.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    await assert.rejects(
      recordSceneMediaSearch(conn, project.id, { plan, outcomes, proposals }),
      ProjectMediaLocked,
    );
  } finally {
    await conn.pool.end();
  }
});
