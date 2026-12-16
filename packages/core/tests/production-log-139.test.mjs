// Roadmap 139: production log from recorded facts. Synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productionLog, productionLogMarkdown } from '../dist/production-log.js';

const t = (min) => new Date(Date.UTC(2026, 11, 16, 10, 0, 0) + min * 60_000).toISOString();
const facts = {
  audit: [
    { at: t(0), type: 'project.created', details: {} },
    { at: t(2), type: 'project.topic_selected', details: {} },
    { at: t(2), type: 'project.topic_snapshot', details: {} },
    { at: t(5), type: 'project.media_search', details: {} },
    { at: t(9), type: 'project.script_version', details: { version: 1 } },
    { at: t(14), type: 'project.script_approval', details: { decision: 'approved' } },
    { at: t(20), type: 'project.voice_approval', details: { decision: 'approved' } },
    { at: t(21), type: 'project.media_coverage_fallback', details: {} },
    { at: t(22), type: 'project.scene_plan', details: {} },
    { at: t(23), type: 'project.render_started', details: {} },
    { at: t(24), type: 'project.lifecycle_moved', details: { to: 'rendering' } },
  ],
  llm: [
    {
      at: t(8),
      purpose: 'outline',
      status: 'succeeded',
      errorCode: null,
      costEur: 0.01,
      durationMs: 9000,
    },
    {
      at: t(8.5),
      purpose: 'script',
      status: 'failed',
      errorCode: 'timeout',
      costEur: 0,
      durationMs: 60000,
    },
    {
      at: t(9),
      purpose: 'script',
      status: 'succeeded',
      errorCode: null,
      costEur: 0.02,
      durationMs: 20000,
    },
  ],
  takes: [
    {
      id: 'k1',
      at: t(15),
      finishedAt: t(17),
      status: 'succeeded',
      errorCode: null,
      costEur: 0.05,
      generated: 6,
      reused: 0,
      failed: 0,
    },
  ],
  renders: [
    {
      id: 'r1',
      createdAt: t(23),
      startedAt: t(23.5),
      finishedAt: t(25),
      status: 'cancelled',
      errorCode: null,
      filmSeconds: 30,
    },
    {
      id: 'r2',
      createdAt: t(26),
      startedAt: t(26),
      finishedAt: t(32),
      status: 'succeeded',
      errorCode: null,
      filmSeconds: 30,
    },
  ],
};

test('139 phases, totals and the first MP4', () => {
  const log = productionLog(facts);
  assert.equal(log.complete, true);
  assert.deepEqual(log.mp4, { renderId: 'r2', filmSeconds: 30, at: t(32) });
  assert.equal(log.totals.wallMinutes, 32);
  assert.equal(log.totals.renderMinutes, 6);
  assert.equal(log.totals.costEur, 0.08);
  assert.equal(log.totals.failures, 1);
  const by = Object.fromEntries(log.phases.map((p) => [p.key, p]));
  assert.deepEqual([by.create.actions, by.topic.actions, by.topic.minutes], [1, 2, 0]);
  assert.equal(by.script.start, t(8));
  assert.equal(by.script.end, t(14));
  assert.equal(by.script.failures, 1);
  assert.equal(by.script.costEur, 0.03);
  assert.equal(by.voice.costEur, 0.05);
  assert.equal(by.media.minutes, 16);
  assert.equal(by.render.end, t(32));
  // timeline is ordered; texts are readable
  const times = log.entries.map((e) => Date.parse(e.at));
  assert.deepEqual(
    times,
    [...times].sort((a, b) => a - b),
  );
  const text = log.entries.map((e) => e.text);
  assert.ok(text.includes('Script approval: approved'));
  assert.ok(text.includes('Script version v1'));
  assert.ok(text.includes('Lifecycle moved → rendering'));
  assert.ok(text.includes('Render cancelled'));
  assert.ok(text.includes('MP4 finished (30.0 s film)'));
  assert.ok(text.some((x) => /^LLM script \(60\.0 s\): timeout$/.test(x)));
});

test('139 no MP4 yet; Markdown export', () => {
  const log = productionLog({ ...facts, renders: [facts.renders[0]] });
  assert.equal(log.complete, false);
  assert.equal(log.totals.wallMinutes, null);
  const md = productionLogMarkdown('Synthetic', productionLog(facts));
  assert.match(md, /^### Production log: Synthetic/);
  assert.match(md, /\| Script \| .* \| 6 \| 5 \| 1 \| 0\.0300 \|/);
  assert.match(md, /32 min from Create; render 6 min/);
  const empty = productionLog({ audit: [], llm: [], takes: [], renders: [] });
  assert.equal(empty.totals.startedAt, null);
  assert.ok(empty.phases.every((p) => p.actions === 0 && p.minutes === null));
});
