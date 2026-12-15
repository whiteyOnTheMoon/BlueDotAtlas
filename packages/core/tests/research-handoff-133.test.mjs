// Roadmap 133: the research handoff from step 3 to the script. Data is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  allowedClaimIds,
  bindingState,
  EXCLUSION_TEXT,
  researchHandoff,
} from '../dist/research-handoff.js';
import { draftOutlineFromBrief, outlinePromptInput } from '../dist/outline.js';
import { draftPromptInput } from '../dist/narration.js';

const fact = (claimId, verdict = 'confirmed', caveats = []) => ({
  claimId,
  statement: 'Fact ' + claimId,
  figure: null,
  keyFigure: claimId === 'c1',
  verdict,
  when: 'on 1 May 2026',
  caveats,
  sources: [],
});
const claim = (id, verdict, activeEvidence = 1) => ({
  id,
  statement: 'Claim ' + id,
  status: 'supported',
  value: null,
  unit: null,
  verdict,
  activeEvidence,
  observedAt: null,
  observedUntil: null,
});
const brief = {
  schema: 'research-brief.v1',
  version: 'v',
  topic: {
    key: 'c-k',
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
  facts: [fact('c1'), fact('c2', 'qualified', ['preliminary']), fact('c3')],
  uncertainties: [
    { claimId: 'u1', text: 'Damage totals are not known yet.' },
    { claimId: null, text: 'Data are old.' },
  ],
  notUsed: [{ claimId: 'b1', statement: 'Claim b1', reasons: ['blocked'] }],
  sources: [],
  visualIdeas: [],
  dramaturgy: [
    { beat: 'hook', text: '', claimIds: ['c1'] },
    { beat: 'evidence', text: '', claimIds: ['c2', 'c3'] },
  ],
  dataStand: ['P — data as of 1 May 2026'],
  readiness: { ready: true, issues: [] },
};
const content = {
  schema: 'topic-snapshot.v1',
  topicKey: 'c-k',
  label: 'Storm Synth',
  brief,
  claims: [
    claim('c1', 'confirmed'),
    claim('c2', 'qualified'),
    claim('c3', 'confirmed'),
    claim('u1', 'unclear'),
    claim('b1', 'blocked'),
    claim('p1', 'pending'),
    claim('x1', 'confirmed'),
  ],
  reports: [
    {
      newsItemId: 'n1',
      title: 'R',
      url: 'https://x.example.org/1',
      source: 'Src',
      publishedAt: null,
    },
  ],
  dataStand: ['P — data as of 1 May 2026'],
};

test('133: only confirmed and qualified facts of the brief are handed over', () => {
  const h = researchHandoff(content);
  assert.equal(h.ok, true);
  assert.deepEqual(
    h.facts.map((f) => [f.claimId, f.verdict]),
    [
      ['c1', 'confirmed'],
      ['c2', 'qualified'],
      ['c3', 'confirmed'],
    ],
  );
  assert.deepEqual(h.facts[1].caveats, ['preliminary']);
  assert.deepEqual(
    h.excluded.map((e) => [e.claimId, e.reason]),
    [
      ['b1', 'blocked'],
      ['p1', 'not_reviewed'],
      ['u1', 'unclear'],
      ['x1', 'over_limit'],
    ],
  );
  for (const e of h.excluded) assert.ok(EXCLUSION_TEXT[e.reason]);
  assert.equal(h.reports, 1);
  assert.deepEqual(h.issues, []);
  assert.deepEqual([...allowedClaimIds(h)].sort(), ['c1', 'c2', 'c3', 'u1']);
});

test('133: the outline and script prompts receive exactly the handed-over research', () => {
  const h = researchHandoff(content);
  const allowed = allowedClaimIds(h);
  const outlineIn = outlinePromptInput(brief);
  assert.deepEqual(
    outlineIn.facts.map((f) => f.claimId),
    h.facts.map((f) => f.claimId),
  );
  for (const u of outlineIn.uncertainties) if (u.claimId) assert.ok(allowed.has(u.claimId));
  const text = JSON.stringify(outlineIn);
  for (const e of h.excluded.filter((x) => x.reason !== 'unclear'))
    assert.equal(text.includes(e.claimId), false, e.claimId);
  const outline = draftOutlineFromBrief({
    projectId: '00000000-0000-4000-8000-000000000001',
    basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) },
    title: 'Storm Synth',
    brief,
  });
  for (const ch of outline.chapters) for (const c of ch.claimIds) assert.ok(allowed.has(c), c);
  const scriptIn = draftPromptInput(outline, brief);
  for (const f of scriptIn.facts)
    assert.ok(
      h.facts.some((x) => x.claimId === f.claimId),
      f.claimId,
    );
  assert.equal(JSON.stringify(scriptIn).includes('b1'), false);
});

test('133: inconsistent snapshots are reported, never silently handed over', () => {
  const broken = { ...content, claims: [claim('c1', 'blocked'), claim('c2', 'qualified', 0)] };
  const h = researchHandoff(broken);
  assert.equal(h.ok, false);
  assert.deepEqual(
    h.issues.map((i) => [i.code, i.claimId, i.level]),
    [
      ['fact_not_reviewed', 'c1', 'error'],
      ['fact_without_evidence', 'c2', 'warning'],
      ['fact_without_claim', 'c3', 'error'],
    ].sort((a, b) => (a[1] < b[1] ? -1 : 1)),
  );
  const few = researchHandoff({ ...content, brief: { ...brief, facts: [fact('c1')] } });
  assert.equal(few.ok, true);
  assert.deepEqual(
    few.issues.map((i) => i.code),
    ['too_few_facts'],
  );
  // Older snapshots without claims (pre-095 tests) still produce a handoff.
  assert.equal(
    researchHandoff({
      topicKey: 'k',
      label: 'L',
      dataStand: [],
      brief: { facts: [], uncertainties: [] },
    }).facts.length,
    0,
  );
});

test('133: binding of outline and script to the latest snapshot of the selected topic', () => {
  const latest = { version: 3, topicKey: 'c-k' };
  assert.equal(bindingState(null, latest), 'none');
  assert.equal(bindingState({ snapshotVersion: 3, topicKey: 'c-k' }, latest), 'current');
  assert.equal(bindingState({ snapshotVersion: 2, topicKey: 'c-k' }, latest), 'older_snapshot');
  assert.equal(bindingState({ snapshotVersion: 2, topicKey: 'c-other' }, latest), 'other_topic');
  assert.equal(bindingState({ snapshotVersion: 1, topicKey: null }, null), 'older_snapshot');
});
