// Roadmap 118: ScriptFactCheck — a deliberately wrong number and an unsourced sentence are
// found and marked; units, contradictions, repetition, source gaps; review decisions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateScriptDocument } from '../dist/script-model.js';
import { canonicalUnit, factCheckScript, measuresIn } from '../dist/fact-check.js';

const src = (kind = 'primary') => ({ publisher: 'Agency', url: 'https://agency.example.org/x', locator: 'p. 1', kind });
const fact = (claimId, statement, extra = {}) => ({ claimId, statement, figure: null, keyFigure: false, verdict: 'confirmed', when: '', caveats: [], sources: [src()], ...extra });
const brief = {
  facts: [
    fact('c1', 'Winds rose by 100 km/h within a day.', { figure: '100 km/h' }),
    fact('c2', 'Rainfall reached 300 mm.'),
    fact('c3', 'About 12,000 people were evacuated.', { verdict: 'qualified', caveats: ['preliminary count'] }),
    fact('c4', 'Warm water fuels storms.', { sources: [src('secondary')] }),
    fact('c5', 'Waves reached 9 m.', { sources: [] }),
  ],
  uncertainties: [{ claimId: 'u1', text: 'Damage totals are not known yet.' }],
};
const script = (segments) => validateScriptDocument({
  schema: 'script.v1', projectId: '00000000-0000-4000-8000-000000000118', title: 'T', language: 'en',
  basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) }, templateVersion: 't',
  sections: [{ id: 's-a', key: 'event', title: 'A', segments: segments.map(([text, claims], i) => ({ id: 'g' + (i + 1), text, sourceRefs: claims.map((claimId) => ({ claimId, kind: claimId.startsWith('u') ? 'uncertainty' : 'fact' })), expectedDurationSeconds: 1 })) }],
}).document;

test('118: units are recognised in several spellings', () => {
  assert.equal(canonicalUnit('kilometres per hour'), 'km/h');
  assert.equal(canonicalUnit('mph'), 'mph');
  assert.deepEqual(measuresIn('Winds of one hundred kilometres per hour and 300 mm of rain, 30 °C.'), [{ value: 100, unit: 'km/h' }, { value: 300, unit: 'mm' }, { value: 30, unit: '°C' }]);
});

test('118 acceptance: a deliberately wrong number and an unsourced sentence are found and marked', () => {
  const r = factCheckScript(script([
    ['Within a day, winds rose by 150 km/h.', ['c1']],
    ['About 40,000 homes lost power.', []],
    ['Rainfall reached 300 mm.', ['c2']],
  ]), brief);
  assert.equal(r.ok, false);
  const issues = r.findings.filter((f) => f.severity === 'issue');
  assert.ok(issues.some((f) => f.segmentId === 'g1' && f.code === 'unsupported_number'), 'wrong number');
  assert.ok(issues.some((f) => f.segmentId === 'g2' && f.code === 'unsourced_fact'), 'unsourced sentence');
  assert.ok(!r.findings.some((f) => f.segmentId === 'g3'), 'the correct sentence is clean');
  assert.equal(r.summary.openIssues, issues.length);
});

test('118: unit mismatch, contradiction, missing caveat, source gaps and repetition', () => {
  const r = factCheckScript(script([
    ['Winds rose by 100 mph within a day.', ['c1']],
    ['Winds rose by 100 km/h.', ['c1']],
    ['Later the same storm, winds rose by 300 km/h.', ['c1', 'c2']],
    ['12,000 people were evacuated.', ['c3']],
    ['Warm water fuels storms.', ['c4']],
    ['Waves reached 9 m.', ['c5']],
    ['Warm water fuels the storms.', ['c4']],
  ]), brief);
  const codes = (sev) => [...new Set(r.findings.filter((f) => f.severity === sev).map((f) => f.code))].sort();
  assert.deepEqual(codes('issue'), ['claim_without_source', 'inconsistent_figure', 'unit_mismatch']);
  assert.ok(r.findings.some((f) => f.code === 'unit_mismatch' && f.segmentId === 'g1' && /100 mph/.test(f.message)));
  assert.ok(codes('warning').includes('qualified_without_caveat'));
  assert.ok(codes('warning').includes('no_primary_source'));
  assert.ok(codes('warning').includes('duplicate_statement'));
});

test('118: review decisions close issues only as false positives; ids are stable', () => {
  const s = script([['Within a day, winds rose by 150 km/h.', ['c1']], ['Warm water fuels storms.', ['c4']]]);
  const first = factCheckScript(s, brief);
  const again = factCheckScript(s, brief);
  assert.deepEqual(first.findings.map((f) => f.id), again.findings.map((f) => f.id));
  const issue = first.findings.find((f) => f.severity === 'issue');
  const warning = first.findings.find((f) => f.severity === 'warning');
  const at = (n) => `2026-12-13T10:0${n}:00.000Z`;
  const willFix = factCheckScript(s, brief, null, [{ findingId: issue.id, decision: 'will_fix', note: 'Rewrite', reviewer: 'admin', createdAt: at(1) }]);
  assert.equal(willFix.ok, false);
  const accepted = factCheckScript(s, brief, null, [{ findingId: issue.id, decision: 'accepted', note: '', reviewer: 'admin', createdAt: at(1) }]);
  assert.equal(accepted.ok, false, 'an issue cannot be accepted away');
  const fp = factCheckScript(s, brief, null, [
    { findingId: issue.id, decision: 'will_fix', note: '', reviewer: 'admin', createdAt: at(1) },
    { findingId: issue.id, decision: 'false_positive', note: 'Source says 150', reviewer: 'admin', createdAt: at(2) },
    { findingId: warning.id, decision: 'accepted', note: 'Secondary is fine here', reviewer: 'admin', createdAt: at(3) },
  ]);
  assert.equal(fp.ok, true);
  assert.equal(fp.findings.find((f) => f.id === issue.id).review.decision, 'false_positive');
  assert.equal(fp.findings.find((f) => f.id === warning.id).open, false);
});
