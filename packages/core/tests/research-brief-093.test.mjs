// Roadmap 093: research brief. Topic, statements and sources are synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildResearchBrief, researchBriefMarkdown, validateResearchBrief, BRIEF_MAX_FACTS } from '../dist/research-brief.js';
import { reviewClaim } from '../dist/research-review.js';
import { claimTiming } from '../dist/research-dates.js';

const now = new Date('2026-10-30T12:00:00Z');
const topic = {
  key: 'c-00000000-0000-4000-8000-000000000093',
  label: 'Hurricane Rhea',
  eventType: 'tropical_cyclone',
  namedEvent: 'storm:rhea',
  firstPublishedAt: '2026-10-27T09:00:00Z',
  lastPublishedAt: '2026-10-29T18:00:00Z',
  itemCount: 4,
  independentOrigins: 3,
  taxonomy: { primaryCategory: 'extreme_weather', places: [{ label: 'Jamaica' }, { label: 'Caribbean' }], point: { lat: 18.1, lon: -77.3 } },
  scorecard: { overall: 88, recommendation: 'strong', warnings: [{ code: 'ongoing_disaster', message: 'Ongoing disaster: be careful with victims.' }], dataCandidates: ['NOAA NHC best track (HURDAT2)'] },
  members: [
    { title: 'Rhea becomes a major hurricane', originalUrl: 'https://news.example.org/rhea-1', sourceName: 'Example News', publishedAt: '2026-10-27T09:00:00Z' },
    { title: 'Rhea becomes a major hurricane', originalUrl: 'https://repost.example.org/rhea-1', sourceName: 'Repost Site', publishedAt: '2026-10-27T10:00:00Z' },
    { title: 'Rhea makes landfall in Jamaica', originalUrl: 'https://news.example.org/rhea-2', sourceName: 'Example News', publishedAt: '2026-10-28T20:00:00Z' },
    { title: 'Agencies assess Rhea damage', originalUrl: 'https://agency.example.org/rhea', sourceName: 'Agency', publishedAt: '2026-10-29T18:00:00Z' },
  ],
};

let n = 0;
function claim(statement, { value = null, unit = null, kind = 'measurement', keyFigure = kind === 'measurement', status = 'supported', confidence = 'high', note = null, evidence, observedAt = '2026-10-28T06:00:00Z' }) {
  const id = `00000000-0000-4000-8000-0000000000${String(++n).padStart(2, '0')}`;
  const ev = (evidence ?? [{ kind: 'primary', publisher: 'NHC' }]).map((e, i) => ({ stance: 'supports', url: `https://data.example.org/${id}/${i}`, locator: 'Advisory table', withdrawnAt: null, publishedAt: '2026-10-28T10:00:00Z', ...e }));
  const c = { id, statement, kind, keyFigure, value, unit, status, confidence, uncertaintyNote: note };
  return {
    ...c,
    evidence: ev,
    review: reviewClaim(c, ev.map((e) => ({ ...e, withdrawn: e.withdrawnAt !== null }))),
    timing: claimTiming({ kind, observedAt }, ev, now),
  };
}

const claims = [
  claim('Rhea formed east of Barbados.', { kind: 'event', observedAt: '2026-10-24T00:00:00Z' }),
  claim('Central pressure fell to 902 hPa.', { value: 902, unit: 'hPa' }),
  claim('Maximum sustained winds reached 285 km/h.', { value: 285, unit: 'km/h', evidence: [{ kind: 'primary', publisher: 'NHC', reportedValue: 285 }, { kind: 'secondary', publisher: 'Model Group', reportedValue: 260, stance: 'qualifies' }] }),
  claim('Storm surge reached 4 m on the south coast.', { value: 4, unit: 'm' }),
  claim('Rainfall exceeded 600 mm in the Blue Mountains.', { value: 600, unit: 'mm' }),
  claim('The warm ocean fuelled rapid intensification.', { kind: 'context', observedAt: null }),
  claim('Rhea is the strongest storm ever recorded, an unprecedented catastrophe.', { kind: 'event', status: 'unverified', evidence: [{ kind: 'secondary', publisher: 'Tabloid' }] }),
  claim('About 30 % of the island lost power.', { kind: 'event', status: 'unverified', evidence: [{ kind: 'secondary', publisher: 'Example News' }] }),
];

test('093: brief from reviewed claims — facts, chronology, sources, open questions', () => {
  const b = buildResearchBrief({ topic, claims, dataStand: { lines: ['NHC — data as of 28 October 2026', 'Tabloid — data as of 28 October 2026'] }, generatedAt: now });
  assert.deepEqual(validateResearchBrief(b), []);
  assert.equal(b.schema, 'research-brief.v1');
  assert.equal(b.facts.length, 6);
  assert.ok(b.facts.length >= 5 && b.facts.length <= BRIEF_MAX_FACTS);
  // Confirmed key figures first, the qualified one after confirmed ones.
  assert.deepEqual(b.facts.slice(0, 3).map((f) => f.figure), ['902 hPa', '4 m', '600 mm']);
  const winds = b.facts.find((f) => f.figure === '285 km/h');
  assert.equal(winds.verdict, 'qualified');
  assert.ok(winds.caveats.some((c) => c.includes('Model Group (secondary) reports 260 km/h')));
  // The spectacular, unsupported claim never becomes a fact.
  assert.ok(!b.facts.some((f) => f.statement.includes('strongest storm ever')));
  assert.equal(b.notUsed.length, 1);
  assert.match(b.notUsed[0].reasons.join(), /extraordinary wording/);
  assert.ok(b.uncertainties.some((u) => u.text.startsWith('Unclear: "About 30 %')));
  assert.ok(b.uncertainties.some((u) => u.text === 'Ongoing disaster: be careful with victims.'));
  // Chronology: observations and de-duplicated reports, oldest first.
  assert.equal(b.chronology[0].text, 'Rhea formed east of Barbados.');
  assert.equal(b.chronology.filter((e) => e.text === 'Rhea becomes a major hurricane').length, 1);
  assert.deepEqual(b.chronology.map((e) => e.at), [...b.chronology.map((e) => e.at)].sort());
  // Primary sources first; the blocked claim's tabloid is not a source.
  assert.equal(b.sources[0].kind, 'primary');
  assert.ok(!b.sources.some((s) => s.publisher === 'Tabloid'));
  assert.ok(b.sources.some((s) => s.kind === 'report' && s.url === 'https://agency.example.org/rhea'));
  assert.deepEqual(b.visualIdeas.map((v) => v.type), ['map', 'chart', 'chart', 'chart', 'chart', 'timeline', 'dataset', 'footage']);
  assert.deepEqual(b.dramaturgy.map((d) => d.beat), ['hook', 'context', 'evidence', 'uncertainty', 'outlook']);
  assert.match(b.dramaturgy[0].text, /902 hPa/);
  assert.match(b.situation, /^Hurricane Rhea: 4 reports from 3 independent origins between 27 October 2026 and 29 October 2026, category Extreme weather, Jamaica\. 5 confirmed and 1 qualified fact, /);
  assert.deepEqual(b.readiness, { ready: true, issues: [] });
  assert.deepEqual(b.dataStand, ['NHC — data as of 28 October 2026']);
});

test('093: too few facts or blocked key figures are not ready', () => {
  const thin = buildResearchBrief({ topic, claims: claims.slice(0, 2).concat(claim('Gusts of 330 km/h.', { value: 330, unit: 'km/h', evidence: [] })), dataStand: { lines: [] }, generatedAt: now });
  assert.equal(thin.readiness.ready, false);
  assert.deepEqual(thin.readiness.issues, ['only 2 usable facts; a brief needs at least 5', '1 key figure is blocked']);
});

test('093: Markdown for people, validator for machines', () => {
  const b = buildResearchBrief({ topic, claims, dataStand: { lines: [] }, generatedAt: now });
  const md = researchBriefMarkdown(b);
  for (const h of ['# Research brief: Hurricane Rhea', '## Situation', '## Chronology', '## Key facts (6)', '## Open questions', '## Not used (blocked)', '## Sources', '## Visual ideas', '## Possible dramaturgy']) assert.ok(md.includes(h), h);
  assert.ok(md.includes('**Ready for Script Studio.**'));
  assert.deepEqual(validateResearchBrief({ ...b, schema: 'x', facts: [{ claimId: 'a', statement: 's', when: 'w', verdict: 'blocked', sources: [] }] }), ['schema', 'facts[0].verdict']);
  assert.deepEqual(validateResearchBrief(null), ['$']);
});
