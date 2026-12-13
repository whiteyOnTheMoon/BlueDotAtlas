// Roadmap 096: research validation over fixtures. Each fixture in ./fixtures is a small news
// situation (repost, correction, multi-place event, wrong figure, old report, missing source)
// with the clusters, origins, warnings and claim verdicts an editor expects. The pipeline runs
// the same core functions as the database services (see pipeline.mjs); a change in clustering,
// independence, scorecard, dates or review that alters an expected result fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { analyzeTopics, analyzeClaim } from './pipeline.mjs';

const dir = new URL('./fixtures/', import.meta.url);
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));

const REQUIRED = ['correction', 'missing-source', 'multi-place', 'old-report', 'repost', 'wrong-figure'];
const RULES = ['time_window', 'event_type', 'named_event', 'magnitude', 'place'];
// describeConflict wording → rule id (keptApartFrom stores the readable reason).
const ruleOf = (reason) =>
  reason.startsWith('published ')
    ? 'time_window'
    : reason.startsWith('different event types')
      ? 'event_type'
      : reason.startsWith('different named storms')
        ? 'named_event'
        : reason.startsWith('different magnitudes')
          ? 'magnitude'
          : reason.startsWith('different places')
            ? 'place'
            : 'unknown';
const sorted = (xs) => [...xs].sort();

test('096 fixture set covers every required situation', () => {
  assert.deepEqual(
    fixtures.map((f) => f.id),
    REQUIRED,
  );
  for (const f of fixtures) {
    assert.ok(f.items.length > 0, f.id + ': items');
    assert.ok(f.expect?.clusters?.length, f.id + ': cluster expectations');
    for (const c of f.claims) assert.ok(c.expect, `${f.id}/${c.id}: claim expectation`);
    // Synthetic content only: no real event, no secret, no private path.
    assert.doesNotMatch(JSON.stringify(f), /\.private|BDA_|api[_-]?key|token/i, f.id);
  }
});

for (const fx of fixtures) {
  const now = new Date(fx.now);

  test(`096 ${fx.id}: clusters, origins, warnings and traffic light`, () => {
    const topics = analyzeTopics(fx.items, now);
    // Every item lands in exactly one cluster, and the partition is the expected one.
    assert.deepEqual(
      sorted(topics.map((t) => sorted(t.cluster.members.map((m) => m.id)).join(','))),
      sorted(fx.expect.clusters.map((c) => sorted(c.members).join(','))),
      'cluster partition',
    );
    for (const want of fx.expect.clusters) {
      const key = sorted(want.members).join(',');
      const t = topics.find((x) => sorted(x.cluster.members.map((m) => m.id)).join(',') === key);
      const label = `${fx.id} [${key}]`;
      assert.deepEqual(t.cluster.places, want.places, label + ' places');
      const rules = [...new Set(t.cluster.keptApartFrom.map((k) => ruleOf(k.reason)))].sort();
      assert.ok(rules.every((r) => RULES.includes(r)), label + ' known rules: ' + rules);
      assert.deepEqual(rules, sorted(want.keptApart), label + ' kept apart by');
      assert.equal(t.independence.independentOrigins, want.independentOrigins, label + ' origins');
      assert.equal(t.independence.dependentReports, want.dependentReports, label + ' dependent');
      assert.deepEqual(
        sorted(t.independence.origins.map((o) => String(o.originator))),
        sorted(want.originators.map(String)),
        label + ' originators',
      );
      const relations = Object.fromEntries(
        t.independence.origins
          .flatMap((o) => o.members)
          .filter((m) => m.relation !== 'original')
          .map((m) => [m.id, m.relation]),
      );
      assert.deepEqual(relations, want.relations, label + ' relations');
      assert.deepEqual(
        sorted(t.scorecard.warnings.map((w) => w.code)),
        sorted(want.warnings),
        label + ' scorecard warnings',
      );
      assert.equal(t.light.light, want.light, label + ' traffic light');
      // A red light always names its reason.
      if (want.light !== 'green') assert.ok(t.light.reasons.length, label + ' light reasons');
    }
  });

  for (const c of fx.claims) {
    test(`096 ${fx.id}/${c.id}: claim verdict and warnings`, () => {
      const r = analyzeClaim(c.claim, c.evidence, now);
      const want = c.expect;
      const label = `${fx.id}/${c.id}`;
      assert.equal(r.review.verdict, want.verdict, label + ' verdict');
      assert.deepEqual(sorted(r.review.reasons.map((x) => x.code)), sorted(want.reasons), label + ' reasons');
      assert.deepEqual(sorted(r.assessment.issues), sorted(want.issues), label + ' issues');
      assert.equal(r.assessment.marker, want.marker, label + ' marker');
      assert.deepEqual(sorted(r.statusChangeProblems), sorted(want.statusChangeProblems), label + ' status change');
      assert.equal(r.timing.timing, want.timing, label + ' timing');
      assert.deepEqual(sorted(r.timing.warnings), sorted(want.timingWarnings), label + ' timing warnings');
      assert.equal(r.review.differences.length, want.differences, label + ' figure differences');
      // Nothing blocked or unclear may read as confirmed in the script phrase or label.
      if (want.verdict !== 'confirmed') assert.notEqual(r.review.label, 'bestätigt', label);
    });
  }
}

test('096 results are deterministic and independent of item order', () => {
  for (const fx of fixtures) {
    const now = new Date(fx.now);
    const a = analyzeTopics(fx.items, now);
    const b = analyzeTopics([...fx.items].reverse(), now);
    assert.deepEqual(
      b.map((t) => [t.cluster.key, t.light.light, t.independence.independentOrigins]),
      a.map((t) => [t.cluster.key, t.light.light, t.independence.independentOrigins]),
      fx.id,
    );
  }
});
