// Roadmap 112: script.v1 model — text and direction separated, edits stay local. Synthetic data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  diffScripts,
  editSegmentText,
  narrationText,
  scriptDocumentJsonSchema,
  scriptSeconds,
  validateScriptDocument,
} from '../dist/script-model.js';

const example = JSON.parse(
  readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url)),
);
const valid = () => {
  const r = validateScriptDocument(structuredClone(example));
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  return r.document;
};

test('112: the documented example validates and links text, intents, sources and durations', () => {
  const doc = valid();
  assert.equal(doc.sections.length, 2);
  assert.equal(doc.sections[0].segments[0].sourceRefs[0].claimId, 'claim-example-1');
  assert.equal(scriptSeconds(doc), 14.3);
  assert.match(narrationText(doc), /^Within a single day/);
  assert.equal(scriptDocumentJsonSchema().type, 'object');
});

test('112: direction inside narration text is rejected', () => {
  for (const text of [
    '[VISUAL: map] The storm grew.',
    'Cut to the satellite loop.',
    'Shot: aerial view',
    'The <b>storm</b> grew.',
  ]) {
    const doc = structuredClone(example);
    doc.sections[0].segments[0].text = text;
    const r = validateScriptDocument(doc);
    assert.equal(r.ok, false, text);
    assert.ok(r.errors.some((e) => e.includes('direction')));
  }
});

test('112: duplicate ids and unknown sections are rejected', () => {
  const doc = structuredClone(example);
  doc.sections[1].segments[0].id = 'g-hook-1';
  assert.equal(validateScriptDocument(doc).ok, false);
  const doc2 = structuredClone(example);
  doc2.sections[0].key = 'filler';
  assert.equal(validateScriptDocument(doc2).ok, false);
});

test('112: editing one segment leaves other approved sections untouched', () => {
  const doc = valid();
  doc.sections[0].status = 'approved';
  doc.sections[1].status = 'approved';
  const edited = editSegmentText(doc, 'g-science-1', 'Warm water is the fuel of the storm.');
  assert.equal(edited.sections[0].status, 'approved');
  assert.deepEqual(edited.sections[0], doc.sections[0]);
  assert.equal(edited.sections[1].status, 'needs_review');
  assert.deepEqual(
    edited.sections[1].segments[0].visualIntent,
    doc.sections[1].segments[0].visualIntent,
  );
  assert.equal(edited.sections[1].segments[0].expectedDurationSeconds, 3.8);
  assert.deepEqual(diffScripts(doc, edited), {
    changedSegments: ['g-science-1'],
    addedSegments: [],
    removedSegments: [],
    changedSections: ['s-science'],
  });
});

test('112: edits that break the model are refused', () => {
  const doc = valid();
  assert.throws(() => editSegmentText(doc, 'nope', 'x'), /No segment/);
  assert.throws(() => editSegmentText(doc, 'g-hook-1', 'Fade to black.'), /direction/);
});

test('112: stored example durations match the word-count estimate', async () => {
  const { segmentSeconds } = await import('../dist/script-model.js');
  for (const s of valid().sections)
    for (const g of s.segments) assert.equal(g.expectedDurationSeconds, segmentSeconds(g.text));
});
