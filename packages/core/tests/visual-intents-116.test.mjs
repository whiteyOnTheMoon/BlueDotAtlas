// Roadmap 116: every segment gets a visual task; text cards are no default. Synthetic data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { validateScriptDocument } from '../dist/script-model.js';
import { applyVisualIntents, deriveVisualIntent, lintVisualIntents, visualIntentsReport } from '../dist/visual-intents.js';

const fact = (claimId, statement, figure = null) => ({ claimId, statement, figure, keyFigure: false, verdict: 'confirmed', when: 'on 1 May 2026', caveats: [], sources: [] });
const brief = {
  topic: { key: 'c-x', title: 'Storm Synth', category: null, categoryLabel: null, places: ['Synth Coast'], point: null, score: 80, recommendation: 'go' },
  facts: [fact('c1', 'Winds rose by 100 km/h within a day.', '100 km/h'), fact('c2', 'The storm made landfall on 2 May.'), fact('c3', 'Warm ocean water fuels the storm.'), fact('c4', 'Sea surface temperatures have risen since 1980.', '0.6 °C')],
  visualIdeas: [{ type: 'footage', idea: 'Satellite loop of the storm (rights to check)', claimId: null }],
};
const seg = (text, claims) => ({ text, sourceRefs: claims.map((claimId) => ({ claimId, kind: 'fact' })) });

test('116: intents follow the content — figure → chart, mechanism → diagram, place → map, else footage', () => {
  assert.equal(deriveVisualIntent(seg('Its winds rose by 100 km/h within a day.', ['c1']), 'hook', { brief }).visualIntent.kind, 'chart');
  const science = deriveVisualIntent(seg('Warm ocean water fuels the storm.', ['c3']), 'science', { brief });
  assert.equal(science.visualIntent.kind, 'diagram');
  assert.equal(science.animationIntent.kind, 'diagram_build');
  assert.equal(science.visualIntent.tempo, 'calm');
  const map = deriveVisualIntent(seg('It made landfall on the coast.', ['c2']), 'event', { brief });
  assert.equal(map.visualIntent.kind, 'map');
  assert.equal(map.animationIntent.kind, 'map_flight');
  const footage = deriveVisualIntent(seg('Then it began to change.', []), 'event', { brief });
  assert.equal(footage.visualIntent.kind, 'footage');
  assert.match(footage.visualIntent.subject, /Satellite loop/);
  const chart = deriveVisualIntent(seg('Sea surface temperatures have risen by 0.6 °C since 1980.', ['c4']), 'consequences', { brief });
  assert.deepEqual(chart.visualIntent.dataNeeds, ['0.6 °C (c4)']);
  assert.deepEqual(chart.visualIntent.sourceNeeds, ['c4']);
  for (const r of [science, map, footage, chart]) {
    assert.ok(r.visualIntent.kind !== 'text_card');
    assert.match(r.visualIntent.variants.at(-1), /^text_card: last resort/);
  }
});

test('116: the outline plan wins for its claim', () => {
  const r = deriveVisualIntent(seg('It made landfall on the coast.', ['c2']), 'event', { brief, outlineOptions: [{ type: 'timeline', idea: 'Day-by-day track', claimId: 'c2' }] });
  assert.equal(r.visualIntent.kind, 'timeline');
  assert.equal(r.visualIntent.subject, 'Day-by-day track');
});

test('116: apply fills every segment, keeps manual intents, lint passes', () => {
  const example = JSON.parse(readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url)));
  const doc = validateScriptDocument(example).document;
  doc.sections[1].segments[0].visualIntent = null;
  doc.sections[1].segments[0].animationIntent = null;
  doc.sections[0].status = 'approved';
  const { script, changedSegments } = applyVisualIntents(doc, brief, null);
  assert.deepEqual(changedSegments, ['g-science-1']);
  assert.equal(script.sections[0].status, 'approved', 'untouched approved section stays approved');
  assert.deepEqual(script.sections[0].segments[0].visualIntent, doc.sections[0].segments[0].visualIntent);
  assert.equal(script.sections[1].segments[0].visualIntent.kind, 'diagram');
  assert.equal(validateScriptDocument(script).ok, true);
  assert.equal(lintVisualIntents(script).ok, true);
  const report = visualIntentsReport(script);
  assert.equal(report.schema, 'visual-intents.v1');
  assert.equal(report.segments.length, 2);
  // Overwrite re-derives manual intents and sends the approved section back to review.
  const over = applyVisualIntents(doc, brief, null, { overwrite: true });
  assert.ok(over.changedSegments.includes('g-hook-1'));
  assert.equal(over.script.sections[0].status, 'needs_review');
});

test('116: missing visuals and default text cards fail the lint; monotony warns', () => {
  const example = JSON.parse(readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url)));
  const doc = validateScriptDocument(example).document;
  doc.sections[0].segments[0].visualIntent = null;
  doc.sections[1].segments[0].visualIntent = { ...doc.sections[1].segments[0].visualIntent, kind: 'text_card' };
  const lint = lintVisualIntents(doc);
  assert.equal(lint.ok, false);
  assert.deepEqual(lint.findings.filter((f) => f.severity === 'issue').map((f) => f.code).sort(), ['no_visual', 'text_card_default']);
  const many = structuredClone(validateScriptDocument(example).document);
  const base = many.sections[0].segments[0];
  many.sections[0].segments = [1, 2, 3, 4].map((i) => ({ ...base, id: 'g-m-' + i }));
  assert.ok(lintVisualIntents(many).findings.some((f) => f.code === 'monotony'));
});

test('159: renderer-built visuals take at most a third of the scenes, never two in a row', () => {
  const example = JSON.parse(readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url)));
  const doc = validateScriptDocument(example).document;
  // Twelve scenes that all read as maps or charts on their own (long 8–10 minute script).
  const texts = ['Winds rose by 100 km/h within a day.', 'The storm moved across the coast near the island.'];
  doc.sections = doc.sections.slice(0, 1).map((s) => ({
    ...s,
    status: 'draft',
    segments: Array.from({ length: 12 }, (_, i) => ({ ...s.segments[0], id: `g-many-${i}`, text: texts[i % 2], visualIntent: null, animationIntent: null })),
  }));
  const { script } = applyVisualIntents(doc, brief, null);
  const kinds = script.sections[0].segments.map((g) => g.visualIntent.kind);
  const generated = kinds.map((k) => ['map', 'chart', 'diagram', 'timeline'].includes(k));
  assert.ok(generated.filter(Boolean).length <= 4, kinds.join(','));
  assert.ok(generated.filter(Boolean).length >= 1, kinds.join(','));
  assert.ok(!generated.some((g, i) => g && generated[i + 1]), 'no two in a row: ' + kinds);
  const footage = script.sections[0].segments.find((g) => g.visualIntent.kind === 'footage');
  assert.match(footage.visualIntent.subject, /^Storm Synth in Synth Coast: /);
  assert.equal(footage.animationIntent.kind, 'none');
  assert.equal(validateScriptDocument(script).ok, true);
});
