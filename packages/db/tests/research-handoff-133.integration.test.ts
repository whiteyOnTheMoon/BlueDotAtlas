import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import {
  createProject,
  draftOutline,
  getResearchHandoff,
  migrateDatabase,
  openDatabase,
  OutlineSnapshotMismatch,
  saveScriptVersion,
  ScriptSnapshotMismatch,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const example = JSON.parse(
  readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url), 'utf8'),
) as ScriptDocumentV1;

const fact = (claimId: string, verdict = 'confirmed') => ({
  claimId,
  statement: 'Fact ' + claimId,
  figure: null,
  keyFigure: claimId === 'c1',
  verdict,
  when: 'on 1 May 2026',
  caveats: [],
  sources: [],
});
const claim = (id: string, verdict: string) => ({
  id,
  statement: 'Claim ' + id,
  status: 'supported',
  value: null,
  unit: null,
  verdict,
  activeEvidence: 1,
  observedAt: null,
  observedUntil: null,
});
const content = (topicKey: string) => ({
  schema: 'topic-snapshot.v1',
  topicKey,
  label: 'Storm ' + topicKey,
  brief: {
    schema: 'research-brief.v1',
    version: 'v',
    topic: {
      key: topicKey,
      title: 'Storm Synth',
      category: null,
      categoryLabel: null,
      places: [],
      point: null,
      score: 80,
      recommendation: 'go',
    },
    situation: 'A synthetic storm.',
    chronology: [],
    facts: [fact('c1'), fact('c2', 'qualified'), fact('c3')],
    uncertainties: [{ claimId: 'u1', text: 'Damage totals are not known yet.' }],
    notUsed: [{ claimId: 'b1', statement: 'Claim b1', reasons: ['blocked'] }],
    sources: [],
    visualIdeas: [],
    dramaturgy: [
      { beat: 'hook', text: '', claimIds: ['c1'] },
      { beat: 'evidence', text: '', claimIds: ['c2', 'c3'] },
    ],
    dataStand: [],
    readiness: { ready: true, issues: [] },
  },
  claims: [
    claim('c1', 'confirmed'),
    claim('c2', 'qualified'),
    claim('c3', 'confirmed'),
    claim('u1', 'unclear'),
    claim('b1', 'blocked'),
  ],
  reports: [],
  dataStand: [],
});

test('133: research handoff, binding to the selected topic and refusal of foreign snapshots', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, {
      title: 'Handoff 133 ' + Date.now(),
      brief: { language: 'de', targetMinutes: 8, note: null },
    });
    const empty = await getResearchHandoff(conn, project.id);
    assert.equal(empty.selected, false);
    assert.equal(empty.handoff, null);
    assert.equal(empty.projectBrief.language, 'de');
    assert.equal(empty.binding.outline.state, 'none');

    const topicA = 'c-' + randomUUID();
    const topicB = 'c-' + randomUUID();
    const snap = async (version: number, topicKey: string, hash: string) => {
      await conn.pool.query(
        `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
         VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6)`,
        [
          project.id,
          version,
          topicKey,
          version === 1 ? 'selected' : 'accepted_updates',
          JSON.stringify(content(topicKey)),
          hash,
        ],
      );
    };
    await conn.pool.query(
      "UPDATE video_projects SET topic_key = $2, topic_label = 'Storm', topic_selected_at = now() WHERE id = $1::uuid",
      [project.id, topicA],
    );
    await snap(1, topicA, 'a'.repeat(64));
    await conn.pool.query(
      `INSERT INTO topic_snapshot_sources (project_id, snapshot_version, register_hash, sources)
       VALUES ($1::uuid, 1, $2, $3::jsonb)`,
      [
        project.id,
        'e'.repeat(64),
        JSON.stringify([
          {
            sourceId: 's1',
            revision: 1,
            name: 'S',
            kind: 'rss',
            baseUrl: 'https://x.example.org/',
          },
        ]),
      ],
    );

    const h1 = await getResearchHandoff(conn, project.id);
    assert.equal(h1.selected, true);
    assert.equal(h1.snapshot?.version, 1);
    assert.deepEqual(h1.register, { hash: 'e'.repeat(64), sources: 1 });
    assert.deepEqual(
      h1.handoff?.facts.map((f) => f.claimId),
      ['c1', 'c2', 'c3'],
    );
    assert.deepEqual(
      h1.handoff?.excluded.map((e) => e.claimId + ':' + e.reason),
      ['b1:blocked', 'u1:unclear'],
    );
    assert.equal(h1.handoff?.ok, true);
    assert.match(h1.handoffHash ?? '', /^[0-9a-f]{64}$/);

    // Outline from the snapshot of the selected topic: current, and only handed-over claims.
    const drafted = await draftOutline(conn, project.id, null);
    const allowed = new Set(['c1', 'c2', 'c3', 'u1']);
    for (const ch of drafted.outline.outline.chapters)
      for (const c of ch.claimIds) assert.ok(allowed.has(c), c);
    assert.equal((await getResearchHandoff(conn, project.id)).binding.outline.state, 'current');

    // New research of the same topic: the outline is now on an older snapshot.
    await snap(2, topicA, 'b'.repeat(64));
    const h2 = await getResearchHandoff(conn, project.id);
    assert.equal(h2.binding.outline.state, 'older_snapshot');
    assert.equal(h2.register, null);
    assert.notEqual(h2.handoffHash, h1.handoffHash);

    // Another topic is selected: snapshots of the old topic can no longer feed outline or script.
    await conn.pool.query(
      "UPDATE video_projects SET topic_key = $2, topic_label = 'Storm', topic_selected_at = now() WHERE id = $1::uuid",
      [project.id, topicB],
    );
    await snap(3, topicB, 'c'.repeat(64));
    assert.equal((await getResearchHandoff(conn, project.id)).binding.outline.state, 'other_topic');
    const doc = (version: number, hash: string): ScriptDocumentV1 => ({
      ...structuredClone(example),
      projectId: project.id,
      basedOn: { snapshotVersion: version, snapshotHash: hash },
    });
    await assert.rejects(
      saveScriptVersion(conn, project.id, {
        document: doc(2, 'b'.repeat(64)),
        parentVersion: null,
        origin: 'manual',
      }),
      ScriptSnapshotMismatch,
    );
    const ok = await saveScriptVersion(conn, project.id, {
      document: doc(3, 'c'.repeat(64)),
      parentVersion: null,
      origin: 'manual',
    });
    assert.equal(ok.created, true);
    const { saveOutline } = await import('../src/outline-service.js');
    const stale = structuredClone(drafted.outline.outline);
    await assert.rejects(
      saveOutline(conn, project.id, { outline: stale, parentVersion: 1, origin: 'manual' }),
      OutlineSnapshotMismatch,
    );
    const after = await getResearchHandoff(conn, project.id);
    assert.equal(after.binding.script.state, 'current');
    assert.equal(after.binding.outline.state, 'other_topic');
  } finally {
    await conn.pool.end();
  }
});
