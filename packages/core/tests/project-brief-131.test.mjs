// Roadmap 131: "New Video" basics – title, language, optional target length and note.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBriefChange, parseNewVideo } from '../dist/project-brief.js';

test('a new video needs a title; the basics are optional with safe defaults', () => {
  assert.deepEqual(parseNewVideo({ title: '  Arctic sea ice  ' }), {
    title: 'Arctic sea ice', language: 'en', targetMinutes: null, note: null,
  });
  assert.deepEqual(
    parseNewVideo({ title: 'Polo', language: 'de', targetMinutes: 10, note: '  Long form,\nwith maps.  ' }),
    { title: 'Polo', language: 'de', targetMinutes: 10, note: 'Long form,\nwith maps.' },
  );
  assert.equal(parseNewVideo({ title: 'x', targetMinutes: null, note: '   ' }).note, null);
  for (const [body, field] of [
    [null, 'body'], [[], 'body'], [{}, 'title'], [{ title: ' ' }, 'title'], [{ title: 'x'.repeat(161) }, 'title'],
    [{ title: 'a\u0007b' }, 'title'], [{ title: 'x', language: 'xx' }, 'language'], [{ title: 'x', language: 'EN' }, 'language'],
    [{ title: 'x', targetMinutes: 0 }, 'targetMinutes'], [{ title: 'x', targetMinutes: 61 }, 'targetMinutes'],
    [{ title: 'x', targetMinutes: 2.5 }, 'targetMinutes'], [{ title: 'x', targetMinutes: '10' }, 'targetMinutes'],
    [{ title: 'x', note: 5 }, 'note'], [{ title: 'x', note: 'n'.repeat(2001) }, 'note'], [{ title: 'x', note: 'a\u0000' }, 'note'],
    [{ title: 'x', status: 'approved' }, 'status'],
  ])
    assert.throws(() => parseNewVideo(body), (e) => e.field === field, JSON.stringify(body));
});

test('a step 1 change sends the whole set with the revision it was made on', () => {
  assert.deepEqual(parseBriefChange({ title: 'Polo', language: 'fr', targetMinutes: null, note: null, expectedRevision: 2 }), {
    title: 'Polo', language: 'fr', targetMinutes: null, note: null, expectedRevision: 2,
  });
  assert.throws(() => parseBriefChange({ title: 'Polo', language: 'fr' }), (e) => e.field === 'expectedRevision');
  assert.throws(() => parseBriefChange({ title: 'Polo', expectedRevision: 1 }), (e) => e.field === 'language');
  assert.throws(() => parseBriefChange({ title: 'Polo', language: 'en', expectedRevision: -1 }), (e) => e.field === 'expectedRevision');
});
