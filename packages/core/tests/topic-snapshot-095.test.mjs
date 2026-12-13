// Roadmap 095: snapshot content, canonical JSON and change detection. Data is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson, diffSnapshot, snapshotContent } from '../dist/topic-snapshot.js';

const brief = (facts, dataStand = []) => ({ schema: 'research-brief.v1', version: 'v', generatedAt: '2026-12-13T00:00:00Z', topic: {}, situation: '', chronology: [], facts: facts.map((claimId) => ({ claimId })), uncertainties: [], notUsed: [], sources: [], visualIdeas: [], dramaturgy: [], dataStand, readiness: { ready: true, issues: [] } });
const member = (id, title) => ({ newsItemId: id, title, originalUrl: 'https://x.example.org/' + id, sourceName: 'Src', publishedAt: null });
const claim = (id, over = {}) => ({ id, statement: 'S ' + id, status: 'supported', value: 1, unit: 'm', observedAt: null, observedUntil: null, review: { verdict: 'confirmed' }, evidence: [{ withdrawnAt: null }], ...over });
const content = (members, claims, facts, stand) => snapshotContent({ topic: { key: 'c-k', label: 'L', members }, claims, brief: brief(facts, stand) });

test('095: content ignores generation time and order; canonical JSON is stable', () => {
  const a = content([member('2', 'B'), member('1', 'A')], [claim('b'), claim('a')], ['a']);
  const b = content([member('1', 'A'), member('2', 'B')], [claim('a'), claim('b')], ['a']);
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal('generatedAt' in a.brief, false);
  assert.equal(canonicalJson({ b: 1, a: [2, { d: null, c: 'x' }] }), '{"a":[2,{"c":"x","d":null}],"b":1}');
});

test('095: later news are reported as changes', () => {
  const frozen = content([member('1', 'Storm nears coast')], [claim('a'), claim('b')], ['a'], ['P — data as of 1 May 2026']);
  const live = content(
    [member('1', 'Storm nears coast'), member('2', 'Storm makes landfall')],
    [claim('a', { value: 2, status: 'disputed', review: { verdict: 'qualified' } }), claim('c')],
    ['a', 'c'],
    ['P — data as of 3 May 2026'],
  );
  const d = diffSnapshot(frozen, live);
  assert.equal(d.changed, true);
  assert.deepEqual(d.changes.map((c) => c.kind), ['report_added', 'claim_changed', 'claim_added', 'claim_removed', 'facts_changed', 'data_stand_changed']);
  assert.equal(d.changes[1].text, '“S a”: figure 1 m → 2 m, status supported → disputed, review confirmed → qualified');
  assert.deepEqual(diffSnapshot(frozen, frozen), { changed: false, changes: [] });
  assert.equal(diffSnapshot(frozen, null).changes[0].kind, 'topic_missing');
});
