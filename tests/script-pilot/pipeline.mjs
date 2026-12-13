// Roadmap 121: runs the M09 script pipeline over the three pilot topics without a database or
// model call. The narration fixture stands in for the model answer (115); everything else is
// the production code: 111 structure, 114 outline check, 115 narration check, 116 visual
// intents, 117 duration, 118 fact check.
import { planScriptStructure, sectionTemplate } from '../../packages/core/dist/script-template.js';
import { checkOutline } from '../../packages/core/dist/outline.js';
import { checkNarration, scriptFromModel } from '../../packages/core/dist/narration.js';
import { applyVisualIntents, lintVisualIntents } from '../../packages/core/dist/visual-intents.js';
import { estimateScriptDuration } from '../../packages/core/dist/script-duration.js';
import { factCheckScript } from '../../packages/core/dist/fact-check.js';
import * as polo from './polo.mjs';
import * as enso from './enso.mjs';
import * as deadZone from './dead-zone.mjs';

export const topics = { polo, enso, 'dead-zone': deadZone };

const PROJECT = '00000000-0000-4000-8000-000000000121';
const basedOn = { snapshotVersion: 1, snapshotHash: '1'.repeat(64) };

export function briefOf(t) {
  return {
    schema: 'research-brief.v1',
    version: 'pilot-121',
    topic: { key: t.topic.key, title: t.topic.title, category: null, categoryLabel: null, places: t.topic.places, point: null, score: 0, recommendation: 'go' },
    situation: t.situation,
    chronology: [],
    facts: t.facts.map(([claimId, statement, source, figure]) => ({
      claimId, statement, figure: figure ?? null, keyFigure: !!figure, verdict: 'confirmed', when: '', caveats: [],
      sources: [{ publisher: source.publisher, url: source.url, locator: source.locator ?? '', kind: source.kind }],
    })),
    uncertainties: t.uncertainties.map(([claimId, text]) => ({ claimId, text })),
    notUsed: [],
    sources: [],
    visualIdeas: t.visualIdeas.map(([type, idea, claimId]) => ({ type, idea, claimId })),
    dramaturgy: [],
    dataStand: [],
    readiness: { ready: true, issues: [] },
  };
}

export function outlineOf(t, brief) {
  const statement = (c) => brief.facts.find((f) => f.claimId === c)?.statement ?? brief.uncertainties.find((u) => u.claimId === c)?.text ?? c;
  return {
    schema: 'outline.v1',
    projectId: PROJECT,
    title: t.topic.title,
    basedOn,
    templateVersion: 'pilot',
    chapters: t.chapters.map(([section, title, thesis, claimIds]) => ({
      id: 'ch-' + section, section, title, purpose: sectionTemplate(section).purpose, thesis, claimIds,
      keyPoints: claimIds.map((c) => statement(c).slice(0, 300)),
      visualOptions: brief.visualIdeas.filter((v) => claimIds.includes(v.claimId)).map((v) => ({ type: v.type, idea: v.idea, claimId: v.claimId })),
    })),
  };
}

export function runPilot(t) {
  const brief = briefOf(t);
  const outline = outlineOf(t, brief);
  const material = Object.fromEntries(t.chapters.map(([section, , , ids]) => [section, ids.length]));
  const plan = planScriptStructure(material);
  const outlineCheck = checkOutline(outline, brief);
  const answer = JSON.stringify({
    chapters: outline.chapters.map((c) => ({ chapterId: c.id, segments: t.narration[c.section].map(([text, claimIds]) => ({ text, claimIds })) })),
  });
  const draft = scriptFromModel(answer, outline, brief);
  if (!draft.ok) throw new Error(t.topic.key + ': ' + draft.errors.join('; '));
  const script = applyVisualIntents(draft.script, brief, outline).script;
  const narration = checkNarration(script, brief, outline);
  const facts = factCheckScript(script, brief, outline, []);
  const visuals = lintVisualIntents(script);
  const duration = estimateScriptDuration(script, brief);
  const kinds = {};
  for (const g of script.sections.flatMap((s) => s.segments)) kinds[g.visualIntent?.kind ?? 'none'] = (kinds[g.visualIntent?.kind ?? 'none'] ?? 0) + 1;
  return { topic: t.topic, media: t.media, plan, outlineCheck, narration, facts, visuals, duration, visualKinds: kinds, script };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [name, t] of Object.entries(topics)) {
    const r = runPilot(t);
    console.log(`\n## ${name}: ${r.topic.title}`);
    console.log(`plan: ${r.plan.format} ~${r.plan.totalSeconds}s; issues: ${r.plan.issues.join(' | ') || '-'}; warnings: ${r.plan.warnings.join(' | ') || '-'}`);
    console.log(`outline ok=${r.outlineCheck.ok} issues=${JSON.stringify(r.outlineCheck.issues)} warnings=${r.outlineCheck.warnings.length}`);
    console.log(`narration ok=${r.narration.ok}`, JSON.stringify(r.narration.findings.map((f) => [f.segmentId, f.code, f.message])));
    console.log(`fact check ok=${r.facts.ok} summary=${JSON.stringify(r.facts.summary)}`);
    for (const f of r.facts.findings) console.log('  ', f.severity, f.code, f.segmentId, f.message);
    console.log(`visuals: ${JSON.stringify(r.visualKinds)}; lint: ${JSON.stringify(r.visuals.findings?.map((f) => [f.severity, f.code, f.segmentId]) ?? r.visuals)}`);
    console.log(`duration: ${r.duration.words} words, ${r.duration.totalSeconds}s (${r.duration.minutes} min) ${r.duration.format}; ${r.duration.warnings.join(' | ')}; unused=${r.duration.unusedMaterial.map((u) => u.claimId).join(',')}`);
  }
}
