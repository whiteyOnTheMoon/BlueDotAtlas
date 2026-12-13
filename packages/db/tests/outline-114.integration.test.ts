import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  createProject,
  draftOutline,
  getOutline,
  listOutlineVersions,
  migrateDatabase,
  openDatabase,
  OutlineGenerationMissing,
  OutlineNoSnapshot,
  OutlineVersionConflict,
  saveOutline,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const fact = (claimId: string, statement: string, keyFigure = false) => ({
  claimId,
  statement,
  figure: null,
  keyFigure,
  verdict: 'confirmed',
  when: 'on 1 May 2026',
  caveats: [],
  sources: [],
});
const brief = {
  schema: 'research-brief.v1',
  version: 'brief-093-v1',
  topic: {
    key: 'c-x',
    title: 'Storm Synth',
    category: null,
    categoryLabel: null,
    places: [],
    point: null,
    score: 80,
    recommendation: 'go',
  },
  situation: 'A synthetic storm intensified rapidly.',
  chronology: [],
  facts: [
    fact('c1', 'Winds rose by 100 km/h within a day.', true),
    fact('c2', 'The storm made landfall on 2 May.'),
    fact('c3', 'Warm ocean water fuels the storm.'),
    fact('c4', 'Rainfall reached 300 mm.'),
    fact('c5', 'The storm formed on 29 April.'),
  ],
  uncertainties: [{ claimId: 'u1', text: 'Damage totals are not known yet.' }],
  notUsed: [],
  sources: [],
  visualIdeas: [{ type: 'map', idea: 'Track map', claimId: null }],
  dramaturgy: [
    { beat: 'hook', text: '', claimIds: ['c1'] },
    { beat: 'evidence', text: '', claimIds: ['c2', 'c4', 'c5'] },
    { beat: 'uncertainty', text: '', claimIds: ['u1'] },
  ],
  dataStand: [],
  readiness: { ready: true, issues: [] },
};

test('114: outline drafted from the frozen brief, edited by hand, checked and versioned', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Outline 114 ' + Date.now() });
    await assert.rejects(draftOutline(conn, project.id, null), OutlineNoSnapshot);
    const hash = 'b'.repeat(64);
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
      [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), hash],
    );
    const drafted = await draftOutline(conn, project.id, null);
    assert.equal(drafted.created, true);
    assert.equal(drafted.outline.origin, 'drafted');
    assert.equal(drafted.outline.checkOk, true, JSON.stringify(drafted.outline.check?.issues));
    assert.ok(
      drafted.outline.outline.chapters.every(
        (c) => c.purpose && (c.section === 'conclusion' || c.claimIds.length),
      ),
    );

    // A manual edit that invents a claim is stored but flagged.
    const edited = structuredClone(drafted.outline.outline);
    edited.chapters[0]!.claimIds = ['c1', 'made-up'];
    edited.chapters[0]!.thesis = 'Edited by hand.';
    const v2 = await saveOutline(conn, project.id, {
      outline: edited,
      parentVersion: 1,
      origin: 'edited',
    });
    assert.equal(v2.outline.version, 2);
    assert.equal(v2.outline.checkOk, false);
    assert.ok(v2.outline.check?.issues.some((i) => i.code === 'unknown_claim'));

    await assert.rejects(
      saveOutline(conn, project.id, { outline: edited, parentVersion: 1, origin: 'edited' }),
      OutlineVersionConflict,
    );
    await assert.rejects(
      saveOutline(conn, project.id, { outline: edited, parentVersion: 2, origin: 'generated' }),
      OutlineGenerationMissing,
    );
    assert.deepEqual(
      (await listOutlineVersions(conn, project.id)).map((v) => [v.version, v.origin, v.checkOk]),
      [
        [2, 'edited', false],
        [1, 'drafted', true],
      ],
    );
    assert.equal(
      (await getOutline(conn, project.id, 1))?.outline.chapters[0]?.thesis,
      drafted.outline.outline.chapters[0]?.thesis,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM script_outlines WHERE project_id = $1::uuid', [project.id]),
      /append-only/,
    );
  } finally {
    await conn.pool.end();
  }
});
