// Roadmap 129: approval blockers and TimelineUpdate.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { timelineUpdate, voiceApprovalBlockers, voiceApprovalNotes } from '../dist/voice-approval.js';

const ok = {
  take: { status: 'succeeded', scriptVersion: 4 },
  script: { version: 4, approved: true },
  dependency: { status: 'current', reasons: [] },
  audioQa: { issues: 0 },
  subtitles: { issues: 0 },
};
const codes = (i) => voiceApprovalBlockers(i).map((b) => b.code);

test('129: a clean, current take can be approved', () => {
  assert.deepEqual(codes(ok), []);
});

test('129: script drift and unfinished takes block approval; audio QA is a note (159)', () => {
  // 159 (DEC-186): the audio check is a note; the editor listens and decides.
  assert.deepEqual(codes({ ...ok, audioQa: { issues: 2 } }), []);
  assert.deepEqual(codes({ ...ok, audioQa: null }), []);
  assert.deepEqual(
    voiceApprovalNotes({ subtitles: null, audioQa: { issues: 1 }, finished: true }).map((n) => n.code),
    ['audio_qa_issues'],
  );
  assert.deepEqual(
    voiceApprovalNotes({ subtitles: null, audioQa: null, finished: true }).map((n) => n.code),
    ['audio_qa_missing'],
  );
  assert.deepEqual(voiceApprovalNotes({ subtitles: null, audioQa: null, finished: false }), []);
  // 139 (DEC-178): subtitle problems are a note, not a blocker.
  assert.deepEqual(codes({ ...ok, subtitles: { issues: 1 } }), []);
  assert.deepEqual(
    voiceApprovalNotes({ subtitles: { issues: 1 } }).map((n) => n.code),
    ['subtitle_issues'],
  );
  assert.deepEqual(codes({ ...ok, script: { version: 5, approved: true } }), ['script_changed']);
  assert.deepEqual(codes({ ...ok, script: { version: 4, approved: false } }), [
    'script_not_approved',
  ]);
  assert.deepEqual(
    codes({
      ...ok,
      dependency: { status: 'recheck', reasons: ['s1: the narration text changed'] },
    }),
    ['voice_recheck'],
  );
  assert.deepEqual(codes({ ...ok, take: { status: 'running', scriptVersion: 4 }, audioQa: null }), [
    'take_not_finished',
  ]);
});

const tl = (pairs, d) => ({
  durationSeconds: d,
  sections: pairs.map(([sectionId, start, end]) => ({ sectionId, start, end })),
});

test('129: the first timeline has nothing to recheck', () => {
  const u = timelineUpdate(
    null,
    tl(
      [
        ['a', 0.1, 5],
        ['b', 5.7, 9],
      ],
      9.4,
    ),
  );
  assert.equal(u.first, true);
  assert.deepEqual(u.recheckSections, []);
  assert.deepEqual(
    u.changes.map((c) => c.status),
    ['new', 'new'],
  );
});

test('129: changed scene lengths are marked, shifts alone are not', () => {
  const before = tl(
    [
      ['a', 0.1, 5],
      ['b', 5.6, 9],
      ['c', 9.6, 12],
    ],
    12.4,
  );
  // a grows by 1 s: b and c shift but keep their length; c is shortened by 0.2 s (tolerance).
  const after = tl(
    [
      ['a', 0.1, 6],
      ['b', 6.6, 10],
      ['c', 10.6, 12.8],
    ],
    13.2,
  );
  const u = timelineUpdate(before, after);
  assert.deepEqual(u.recheckSections, ['a']);
  const b = u.changes.find((c) => c.sectionId === 'b');
  assert.equal(b.status, 'unchanged');
  assert.equal(b.shift, 1);
  const a = u.changes.find((c) => c.sectionId === 'a');
  assert.equal(a.delta, 1);
  assert.equal(u.durationBefore, 12.4);
  assert.equal(u.durationAfter, 13.2);
});

test('129: new and removed scenes are marked', () => {
  const u = timelineUpdate(
    tl(
      [
        ['a', 0, 4],
        ['b', 4.6, 8],
      ],
      8.4,
    ),
    tl(
      [
        ['a', 0, 4],
        ['c', 4.6, 7],
      ],
      7.4,
    ),
  );
  assert.deepEqual(u.recheckSections, ['c', 'b']);
  assert.deepEqual(
    u.changes.map((c) => [c.sectionId, c.status]),
    [
      ['a', 'unchanged'],
      ['c', 'new'],
      ['b', 'removed'],
    ],
  );
});
