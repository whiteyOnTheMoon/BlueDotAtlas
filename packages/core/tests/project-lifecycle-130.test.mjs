// Roadmap 130: the project state machine. Only listed edges, cumulative requirements against
// real facts, back moves with a reason, render retry, archive, health after a change.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluateTransition,
  lifecycleHealth,
  lifecycleMoves,
  parseLifecycleMove,
  projectStatusFor,
  stageRequirements,
} from '../dist/project-lifecycle.js';
import { canTransitionProject } from '../dist/status.js';

const none = {
  topicSelected: false, scriptApproved: false, voiceApproved: false, mediaGaps: 0,
  mediaRightsPending: 0, mediaRightsBlocked: 0, render: 'none', finalVideo: false, videoReady: false,
};
const all = {
  topicSelected: true, scriptApproved: true, voiceApproved: true, mediaGaps: 0,
  mediaRightsPending: 0, mediaRightsBlocked: 0, render: 'succeeded', finalVideo: true, videoReady: true,
};
const codes = (r) => r.blockers.map((b) => b.code);

test('a jump from "topic selected" to "published" is refused even when every fact holds', () => {
  const r = evaluateTransition({ from: 'topic_selected', to: 'published', facts: all });
  assert.equal(r.allowed, false);
  assert.deepEqual(codes(r), ['transition_not_allowed']);
  for (const to of ['rendered', 'in_review', 'approved', 'voice_approved'])
    assert.equal(evaluateTransition({ from: 'topic_selected', to, facts: all }).allowed, false, to);
  assert.equal(evaluateTransition({ from: 'created', to: 'rendering', facts: all }).allowed, false);
  assert.equal(evaluateTransition({ from: 'archived', to: 'topic_selected', facts: all }).allowed, false);
});

test('forward moves need the cumulative requirements of the target stage', () => {
  assert.deepEqual(codes(evaluateTransition({ from: 'created', to: 'topic_selected', facts: none })), ['topic_missing']);
  const topic = { ...none, topicSelected: true };
  assert.equal(evaluateTransition({ from: 'created', to: 'topic_selected', facts: topic }).allowed, true);
  assert.deepEqual(codes(evaluateTransition({ from: 'topic_selected', to: 'script_approved', facts: topic })), ['script_not_approved']);
  const voice = { ...topic, scriptApproved: true, voiceApproved: true };
  const media = evaluateTransition({
    from: 'voice_approved', to: 'media_ready',
    facts: { ...voice, mediaGaps: 2, mediaRightsBlocked: 1, mediaRightsPending: 3 },
  });
  assert.deepEqual(codes(media), ['media_gaps', 'media_rights_blocked', 'media_rights_pending']);
  assert.match(media.blockers[0].message, /^2 scene/);
  assert.equal(evaluateTransition({ from: 'voice_approved', to: 'media_ready', facts: voice }).allowed, true);
  assert.deepEqual(codes(evaluateTransition({ from: 'media_ready', to: 'rendering', facts: voice })), ['render_not_started']);
  const running = { ...voice, render: 'running' };
  assert.equal(evaluateTransition({ from: 'media_ready', to: 'rendering', facts: running }).allowed, true);
  assert.deepEqual(codes(evaluateTransition({ from: 'rendering', to: 'rendered', facts: running })), ['render_not_succeeded', 'final_video_missing']);
  const failed = { ...voice, render: 'failed' };
  assert.equal(evaluateTransition({ from: 'rendering', to: 'render_failed', facts: failed }).allowed, true);
  assert.equal(evaluateTransition({ from: 'render_failed', to: 'rendering', facts: { ...voice, render: 'queued' } }).allowed, true);
  assert.equal(evaluateTransition({ from: 'render_failed', to: 'rendering', facts: failed }).allowed, false);
  assert.equal(evaluateTransition({ from: 'rendered', to: 'in_review', facts: { ...all, videoReady: false } }).allowed, true);
  assert.equal(evaluateTransition({ from: 'in_review', to: 'approved', facts: all }).allowed, true);
  assert.deepEqual(codes(evaluateTransition({ from: 'approved', to: 'published', facts: { ...all, videoReady: false } })), ['video_not_ready']);
  assert.equal(evaluateTransition({ from: 'approved', to: 'published', facts: all }).allowed, true);
  // A stale approval blocks every later stage, also the review.
  assert.deepEqual(codes(evaluateTransition({ from: 'in_review', to: 'approved', facts: { ...all, scriptApproved: false } })), ['script_not_approved']);
});

test('back moves, retry and archive: reasons, allowed targets, published only to approved', () => {
  const back = evaluateTransition({ from: 'in_review', to: 'script_approved', facts: all });
  assert.equal(back.kind, 'back');
  assert.deepEqual(codes(back), ['reason_required']);
  assert.equal(evaluateTransition({ from: 'in_review', to: 'script_approved', facts: all, reason: 'Fix the date in the hook' }).allowed, true);
  // The target must still hold: a changed script cannot go back to "script approved".
  assert.deepEqual(
    codes(evaluateTransition({ from: 'in_review', to: 'script_approved', facts: { ...all, scriptApproved: false }, reason: 'Fix the date in the hook' })),
    ['script_not_approved'],
  );
  assert.equal(evaluateTransition({ from: 'in_review', to: 'created', facts: all, reason: 'start over again' }).allowed, false);
  assert.equal(evaluateTransition({ from: 'script_approved', to: 'voice_approved', facts: all, reason: 'x'.repeat(20) }).kind, 'forward');
  const moves = lifecycleMoves('published', all).map((m) => m.to + ':' + m.kind);
  assert.deepEqual(moves, ['approved:back', 'archived:archive']);
  assert.deepEqual(codes(evaluateTransition({ from: 'created', to: 'archived', facts: none, reason: 'short' })), ['reason_required']);
  assert.equal(evaluateTransition({ from: 'created', to: 'archived', facts: none, reason: 'No usable topic this week' }).allowed, true);
  assert.deepEqual(lifecycleMoves('archived', all), []);
  assert.deepEqual(lifecycleMoves('render_failed', none).map((m) => m.to + ':' + m.kind), [
    'rendering:retry', 'topic_selected:back', 'script_approved:back', 'voice_approved:back', 'media_ready:back', 'archived:archive',
  ]);
});

test('health names the last work stage that still holds; project status follows the stage', () => {
  assert.deepEqual(lifecycleHealth('approved', all), { status: 'ok', reasons: [], suggestedBack: null });
  const stale = lifecycleHealth('approved', { ...all, voiceApproved: false });
  assert.equal(stale.status, 'stale');
  assert.equal(stale.suggestedBack, 'script_approved');
  assert.equal(lifecycleHealth('rendering', { ...all, render: 'running' }).status, 'ok');
  assert.equal(lifecycleHealth('script_approved', { ...none, topicSelected: true }).suggestedBack, 'topic_selected');
  assert.deepEqual(stageRequirements('created', none), []);
  // Every allowed edge maps onto an allowed (or unchanged) coarse project status (023).
  const stages = ['created', 'topic_selected', 'script_approved', 'voice_approved', 'media_ready', 'rendering', 'render_failed', 'rendered', 'in_review', 'approved', 'published', 'archived'];
  for (const from of stages)
    for (const m of lifecycleMoves(from, all)) {
      const a = projectStatusFor(from);
      const b = projectStatusFor(m.to);
      assert.ok(a === b || canTransitionProject(a, b), from + ' -> ' + m.to);
    }
});

test('move bodies are validated strictly', () => {
  assert.deepEqual(parseLifecycleMove({ to: 'topic_selected', expectedStage: 'created' }), { to: 'topic_selected', expectedStage: 'created', reason: null });
  assert.equal(parseLifecycleMove({ to: 'archived', expectedStage: 'created', reason: '  dropped topic  ' }).reason, 'dropped topic');
  for (const [body, field] of [
    [null, 'body'], [[], 'body'], [{ to: 'x', expectedStage: 'created' }, 'to'], [{ to: 'archived' }, 'expectedStage'],
    [{ to: 'archived', expectedStage: 'created', extra: 1 }, 'extra'], [{ to: 'archived', expectedStage: 'created', reason: 5 }, 'reason'],
    [{ to: 'archived', expectedStage: 'created', reason: 'x'.repeat(501) }, 'reason'], [{ to: 'archived', expectedStage: 'created', reason: 'a\u0000b' }, 'reason'],
  ])
    assert.throws(() => parseLifecycleMove(body), (e) => e.field === field, JSON.stringify(body));
});
