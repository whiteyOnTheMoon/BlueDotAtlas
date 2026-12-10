// Roadmap 063: the 9-minute film's scene document, narration timeline and VPS runner (no media).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateSceneDocument } from '../packages/core/dist/scene-schema/v1.js';
import { USABLE_FROM, buildScene063, sourceFit } from './build-scene-063.mjs';
import { checkTiming, stageFile063 } from './render-film-063.mjs';
import { timeline } from './scene-render-v1-plan.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const doc = read('../docs/film/hurricanes-9min.scene.json');
const timing = read('../docs/film/hurricanes-9min.narration-timing.json');
const plan = read('../docs/film/hurricanes-9min-shots.json');

test('063 scene: valid, reproducible from shot plan + measured narration, 8–10 minutes', () => {
  const v = validateSceneDocument(doc);
  assert.ok(v.ok, v.ok ? '' : v.errors.join('\n'));
  assert.deepEqual(buildScene063(plan, timing), doc);
  const minutes = doc.durationFrames / 1800;
  assert.ok(minutes >= 8 && minutes <= 10, 'length ' + minutes);
  assert.equal(doc.publicationAuthorized, false);
  assert.equal(timing.words, 885);
  assert.ok(timing.meanWordsPerSecond <= 2.3, '050: at most 2.3 words/s');
});

test('063 scene: calm documentary rhythm (050) and every source long enough', async () => {
  const shots = timeline(doc);
  const share = (kinds) => shots.filter((s) => kinds.includes(s.kind)).reduce((a, s) => a + s.frames, 0) / doc.durationFrames;
  assert.ok(share(['footage_fullscreen', 'footage_with_overlay', 'breathing_video', 'map']) >= 0.5, 'footage >= 50 %');
  assert.ok(share(['infographic', 'text_card']) <= 0.3, 'graphics <= 30 %');
  const content = shots.filter((s) => !s.kind.startsWith('brand_'));
  assert.ok(content.reduce((a, s) => a + s.frames, 0) / content.length >= 9 * 30, 'mean shot >= 9 s');
  for (const s of shots.filter((x) => x.kind === 'infographic')) assert.ok(s.frames <= 10 * 30 + 1, 'infographic <= 10 s');
  for (const f of await sourceFit(doc)) assert.ok(f.ok, `${f.id} ${f.asset} needs ${f.needSeconds} s of ${f.haveSeconds}`);
});

test('063 scene: cuts only in speech pauses, overlays short and readable', () => {
  const paragraphs = timing.chapters.flatMap((c) => c.paragraphs);
  const pauses = paragraphs.flatMap((p) => p.sentencePauseFrames);
  for (const s of timeline(doc).slice(1)) {
    const inside = paragraphs.some((p) => s.start > p.startFrame && s.start < p.endFrame);
    // Allowed only in a paragraph pause or at the middle of a 0.6 s sentence pause.
    assert.ok(!inside || pauses.some((f) => Math.abs(f - s.start) <= 3), `cut at ${s.start} (${s.id}) falls inside speech`);
  }
  for (const scene of doc.scenes) for (const shot of scene.shots) for (const o of shot.overlays ?? []) {
    if (o.style === 'info_box') {
      assert.ok(o.text.split(/\s+/).length <= 12 && o.text.length <= 65, 'info box too long: ' + o.text);
      assert.ok(o.endFrame - o.startFrame <= 6 * 30 + 30, 'info box on screen too long: ' + o.text);
    }
    assert.ok(o.startFrame >= 0 && o.endFrame <= shot.duration.frames, 'overlay outside its shot');
  }
});

test('063 scene: rights conditions of the manifest are respected', () => {
  const shots = doc.scenes.flatMap((s) => s.shots);
  for (const shot of shots.filter((s) => s.assetIds[0] === 'F063-K1-SVS5131-IAN')) {
    assert.ok(shot.assetInFrame >= USABLE_FROM['F063-K1-SVS5131-IAN'] * 30, 'K1 must start after the CIRA/NOAA opening');
  }
  // Storms other than Polo carry name and year wherever they illustrate the narration.
  for (const [id, label] of [['F063-K4-SVS5575-ERIN', /Erin 2025/], ['F063-K9-SVS5181-OTIS', /Otis 2023/], ['F063-K8-SVS4456-GLOBALHAWK', /NASA Global Hawk/],
    ['F063-K2-SVS5401-MILTON', /Milton 2024/], ['F063-K3-SVS4933-IDA', /Ida 2021/]]) {
    for (const shot of shots.filter((s) => s.assetIds[0] === id)) {
      if (shot.kind === 'breathing_video') continue; // label-free pause shots carry no storm claim
      assert.ok(shot.overlays.some((o) => label.test(o.text)), `${shot.id} (${id}) must be labelled ${label}`);
    }
  }
  assert.equal(stageFile063('F063-K5-SVS5425-OCEANTEMP'), 'film/.private-063/F063-K5-SVS5425-OCEANTEMP.mp4');
  assert.equal(stageFile063('P60-VID-003'), 'pilot/.private-046/hd-proxy-046/P60-VID-003-hd.mp4');
});

test('063 narration check: same script, same frames, else refused', () => {
  assert.equal(checkTiming(timing, timing), true);
  const shifted = structuredClone(timing);
  shifted.chapters[2].paragraphs[1].endFrame += 1;
  assert.throws(() => checkTiming(shifted, timing), /paragraph frames differ/);
  assert.throws(() => checkTiming({ ...timing, scriptSha256: '0'.repeat(64) }, timing), /different script/);
});

test('063 TTS layout: sentences, split of long sentences, pause rules', () => {
  const py = spawnSync('python3', ['-I', '-c', `
import importlib.util, json
spec = importlib.util.spec_from_file_location('t', 'scripts/generate-tts-063.py'); t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)
ch = t.parse_script(open('docs/film/hurricanes-9min-script-v1.md', encoding='utf-8').read())
sents = [s for c in ch for p in c['paragraphs'] for s in t.sentences(p)]
calls = [x for s in sents for x in t.clauses(s)]
plan = t.layout(ch, [30] * sum(len(c['paragraphs']) for c in ch))
print(json.dumps({'chapters': len(ch), 'paragraphs': sum(len(c['paragraphs']) for c in ch), 'maxWords': max(len(x.split()) for x in calls),
  'gap': plan['chapters'][0]['paragraphs'][1]['startFrame'] - plan['chapters'][0]['paragraphs'][0]['endFrame'], 'breath': plan['chapters'][0]['endFrame'] - plan['chapters'][0]['speechEndFrame']}))
`], { encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname, env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(py.status, 0, py.stderr);
  const r = JSON.parse(py.stdout);
  assert.deepEqual([r.chapters, r.paragraphs], [7, 41]);
  assert.ok(r.maxWords <= 24, 'bounded TTS input (memory)');
  assert.ok(r.gap >= 30, '>= 1.0 s between paragraphs');
  assert.ok(r.breath >= 240, '>= 8 s breathing shot per chapter');
});

test('063 VPS runner stays private, offline, bounded and resumable', () => {
  const sh = readFileSync(new URL('./run-film-063.sh', import.meta.url), 'utf8');
  for (const needle of [
    'test "$root" = "$HOME/www/blueDotAtlas"', 'git check-ignore -q "$private_root/stage"', 'voice="$private_root/film-063-tts-01"',
    'out="$private_root/film-063-01"', 'BDA_FILM_063_TTS_PRIVATE=TRUE', 'BDA_FILM_063_PRIVATE=TRUE', 'refuse overwrite',
    '--memory 800m --memory-swap 800m', '--memory 512m --memory-swap 512m', 'need_tts=3104', 'need_film=2816',
    'below 2048 MiB MemAvailable', 'org.opencontainers.image.revision', 'resumes',
  ]) assert.ok(sh.includes(needle), 'runner lost: ' + needle);
  const runs = sh.match(/docker run[^\n]*\n(?:[^\n]*\\\n)*/g) ?? [];
  assert.ok(runs.length >= 4);
  for (const run of runs) assert.ok(run.includes('--network none') && run.includes('--read-only') && run.includes('--cap-drop ALL'), run);
  assert.ok(!/docker (system|image|container) prune|compose |rm -rf/.test(sh));
  const docker = readFileSync(new URL('../deploy/Dockerfile', import.meta.url), 'utf8');
  assert.ok(docker.includes('COPY scripts/generate-tts-063.py scripts/') && docker.includes('COPY docs/film/hurricanes-9min-script-v1.md docs/film/'));
});

// ---- V2 rework (review 1, DEC-070/071) ----
const v2doc = read('../docs/film/hurricanes-9min-v2.scene.json');
const v2timing = read('../docs/film/hurricanes-9min-v2.narration-timing.json');
const v2plan = read('../docs/film/hurricanes-9min-v2-shots.json');

test('063 V2: valid, reproducible, at least 8 minutes, script V2 with af_heart at 0.92 and own music', () => {
  const v = validateSceneDocument(v2doc);
  assert.ok(v.ok, v.ok ? '' : v.errors.join('\n'));
  assert.deepEqual(buildScene063(v2plan, v2timing), v2doc);
  assert.ok(v2doc.durationFrames / 1800 >= 8, 'owner: at least 8 minutes');
  assert.equal(v2timing.variant, 'v2');
  assert.deepEqual([v2timing.voice, v2timing.speed, v2timing.language], ['af_heart', 0.92, 'en-us']);
  assert.match(v2timing.music.sha256, /^[a-f0-9]{64}$/);
  assert.equal(v2timing.music.generator, 'scripts/generate-music-063.py');
});

test('063 V2: review-1 rules – pauses <= 3 s, clips from 3 s, no reused segment, storms labelled', async () => {
  for (const c of v2timing.chapters) {
    const ps = c.paragraphs;
    for (let i = 1; i < ps.length; i++) assert.ok(ps[i].startFrame - ps[i - 1].endFrame <= 45, `pause before ${ps[i].id} > 1.5 s`);
  }
  for (let i = 1; i < v2timing.chapters.length; i++) {
    const silence = v2timing.chapters[i].paragraphs[0].startFrame - v2timing.chapters[i - 1].speechEndFrame;
    assert.ok(silence <= 90, `silence between chapters ${i} and ${i + 1} is ${silence / 30} s (owner: max 2–3 s)`);
  }
  const { segmentOverlaps } = await import('./build-scene-063.mjs');
  assert.deepEqual(await segmentOverlaps(v2doc), []);
  const shots = v2doc.scenes.flatMap((s) => s.shots);
  for (const s of shots.filter((x) => x.assetIds.length && !x.kind.startsWith('brand_') && x.assetIds[0] !== 'V2-VID-CIRA-POLO-RI')) {
    assert.ok(s.assetInFrame >= 90, `${s.id} starts before 3 s`);
  }
  for (const [id, label] of [['F063-K13-SVS5129-CALVIN', /Calvin 2023/], ['F063-K14-SVS5146-IDALIA', /Idalia 2023/], ['F063-K15-SVS5390-HELENE-TROPICS', /Helene 2024/],
    ['F063-K19-SVS4674-JOHN', /John 2018/], ['F063-K18-SVS5158-IDALIA-WINDS', /Idalia and Franklin 2023/], ['F063-K1-SVS5131-IAN', /Ian 2022/],
    ['F063-K2-SVS5401-MILTON', /Milton 2024/], ['F063-K3-SVS4933-IDA', /Ida 2021/], ['F063-K4-SVS5575-ERIN', /Erin 2025/], ['F063-K9-SVS5181-OTIS', /Otis 2023/]]) {
    for (const s of shots.filter((x) => x.assetIds[0] === id && x.kind !== 'breathing_video')) {
      assert.ok(s.overlays.some((o) => label.test(o.text)), `${s.id} (${id}) must be labelled ${label}`);
    }
  }
  assert.ok(new Set(shots.flatMap((s) => s.assetIds)).size >= 25, 'many different sources');
});

test('063 runner and TTS image know the V2 variant', () => {
  const sh = readFileSync(new URL('./run-film-063.sh', import.meta.url), 'utf8');
  for (const needle of ['BDA_FILM_063_VARIANT', 'film-063v2-tts-01', 'film-063v2-01', 'BDA_TTS_063_VARIANT="$variant"']) assert.ok(sh.includes(needle), needle);
  const docker = readFileSync(new URL('../deploy/Dockerfile', import.meta.url), 'utf8');
  assert.ok(docker.includes('generate-music-063.py') && docker.includes('hurricanes-9min-script-v2.md'));
});

test('063 V1 + V2: bottom-left text boxes never overlap in time, no clip with burned-in simulation stats', () => {
  for (const d of [doc, v2doc]) for (const sc of d.scenes) for (const sh of sc.shots) {
    const bl = (sh.overlays ?? []).filter((o) => o.style === 'info_box' || o.style === 'lower_third');
    bl.forEach((a, i) => bl.slice(i + 1).forEach((b) => {
      assert.ok(!(a.startFrame < b.endFrame && b.startFrame < a.endFrame), `${d.id} ${sh.id}: "${a.text}" overlaps "${b.text}"`);
    }));
  }
  assert.ok(!v2doc.scenes.some((s) => s.shots.some((x) => x.assetIds.includes('F063-K17-SVS5394-GULFDIVE'))), 'K17 carries burned-in stats');
});

// ---- v2g: Gemini voice Kore, measured on the new VPS (DEC-073/079) ----
const v2gDoc = read('../docs/film/hurricanes-9min-v2g.scene.json');
const v2gTiming = read('../docs/film/hurricanes-9min-v2g.narration-timing.json');

test('063 v2g: measured Kore timing, valid scene, same script as V2, calm rhythm, storms labelled', async () => {
  const v = validateSceneDocument(v2gDoc);
  assert.ok(v.ok, v.ok ? '' : v.errors.join('\n'));
  assert.equal(v2gDoc.publicationAuthorized, false);
  assert.deepEqual([v2gTiming.variant, v2gTiming.provider, v2gTiming.voice, v2gTiming.model], ['v2g', 'gemini', 'Kore', 'gemini-2.5-flash-preview-tts']);
  assert.equal(v2gTiming.scriptSha256, v2timing.scriptSha256, 'same script V2, only the voice differs');
  assert.equal(v2gTiming.words, v2timing.words);
  assert.ok(checkTiming(v2gTiming, v2gTiming));
  assert.equal(v2gDoc.durationFrames, v2gTiming.durationFrames);
  const minutes = v2gDoc.durationFrames / 1800;
  assert.ok(minutes >= 8 && minutes <= 10.5, 'length ' + minutes);
  assert.ok(v2gTiming.meanWordsPerSecond <= 2.3, '050: at most 2.3 words/s');
  // Timeline is internally consistent: chapters chain, paragraphs ordered, pauses inside their paragraph.
  let prev = v2gTiming.intro;
  for (const c of v2gTiming.chapters) {
    assert.equal(c.startFrame, prev);
    assert.equal(c.speechEndFrame, c.paragraphs.at(-1).endFrame);
    for (const p of c.paragraphs) {
      assert.ok(p.startFrame < p.endFrame, p.id);
      for (const f of p.sentencePauseFrames) assert.ok(p.startFrame < f && f < p.endFrame, p.id);
    }
    for (let i = 1; i < c.paragraphs.length; i++) assert.ok(c.paragraphs[i].startFrame - c.paragraphs[i - 1].endFrame <= 45, `pause before ${c.paragraphs[i].id}`);
    prev = c.endFrame;
  }
  const shots = timeline(v2gDoc);
  const share = (kinds) => shots.filter((s) => kinds.includes(s.kind)).reduce((a, s) => a + s.frames, 0) / v2gDoc.durationFrames;
  assert.ok(share(['footage_fullscreen', 'footage_with_overlay', 'breathing_video', 'map']) >= 0.5, 'footage >= 50 %');
  assert.ok(share(['infographic', 'text_card']) <= 0.3, 'graphics <= 30 %');
  for (const sc of v2gDoc.scenes) for (const sh of sc.shots) {
    const bl = (sh.overlays ?? []).filter((o) => o.style === 'info_box' || o.style === 'lower_third');
    bl.forEach((a, i) => bl.slice(i + 1).forEach((b) => assert.ok(!(a.startFrame < b.endFrame && b.startFrame < a.endFrame), `${sh.id}: "${a.text}" overlaps "${b.text}"`)));
  }
  const all = v2gDoc.scenes.flatMap((s) => s.shots);
  for (const [id, label] of [['F063-K13-SVS5129-CALVIN', /Calvin 2023/], ['F063-K14-SVS5146-IDALIA', /Idalia 2023/], ['F063-K15-SVS5390-HELENE-TROPICS', /Helene 2024/],
    ['F063-K2-SVS5401-MILTON', /Milton 2024/], ['F063-K3-SVS4933-IDA', /Ida 2021/], ['F063-K4-SVS5575-ERIN', /Erin 2025/], ['F063-K9-SVS5181-OTIS', /Otis 2023/]]) {
    for (const s of all.filter((x) => x.assetIds[0] === id && x.kind !== 'breathing_video')) {
      assert.ok(s.overlays.some((o) => label.test(o.text)), `${s.id} (${id}) must be labelled ${label}`);
    }
  }
  assert.ok(!all.some((x) => x.assetIds.includes('F063-K17-SVS5394-GULFDIVE')), 'K17 carries burned-in stats');
});

// ---- Owner rule 07.12.2026: never the last 3 s of a foreign clip (logo / end card) ----
test('063 v2g: tailGuard keeps every shot out of the last 3 s of its clip; brand clips exempt', async () => {
  const { TAIL_GUARD_S, sourceFit, segmentOverlaps } = await import('./build-scene-063.mjs');
  const plan = read('../docs/film/hurricanes-9min-v2g-shots.json');
  assert.equal(plan.variant, 'v2g');
  assert.equal(plan.tailGuard, TAIL_GUARD_S);
  assert.equal(TAIL_GUARD_S, 3);
  // Measured Kore timing (VPS 10.12.2026); the committed scene must be exactly what the builder makes.
  const g = buildScene063(plan, v2gTiming);
  assert.equal(g.id, 'hurricanes-9min-v2g');
  assert.deepEqual(g, v2gDoc);
  for (const f of await sourceFit(g, plan.tailGuard)) assert.ok(f.ok, `${f.id} ${f.asset} reaches into the last 3 s: needs ${f.needSeconds.toFixed(2)} s of ${f.haveSeconds.toFixed(2)}`);
  assert.deepEqual(await segmentOverlaps(g), []);
  const shots = g.scenes.flatMap((s) => s.shots);
  assert.ok(!shots.some((s) => s.assetIds.includes('V2-VID-CIRA-POLO-RI')), 'CIRA (7.6 s) cannot fit its sentence under tailGuard');
  for (const s of shots.filter((x) => x.assetIds.length && !x.kind.startsWith('brand_'))) assert.ok(s.assetInFrame >= 90, `${s.id} starts before 3 s`);
  // The rule really bites: the already rendered V2 film used the last 3 s three times.
  assert.equal((await sourceFit(v2doc, 3)).filter((f) => !f.ok).length, 3);
  // Brand clips are ours: never shortened by the guard.
  assert.ok((await sourceFit(v2doc, 3)).filter((f) => f.asset.startsWith('brand-')).every((f) => f.ok));
});

test('063 v2g: the narration step also writes the music bed the v2g film requires', async () => {
  const { VARIANTS_063 } = await import('./render-film-063.mjs');
  assert.equal(VARIANTS_063.v2g.music, true);
  assert.equal(VARIANTS_063.v2g.shots, 'docs/film/hurricanes-9min-v2g-shots.json');
  const tts = readFileSync(new URL('./generate-tts-063.py', import.meta.url), 'utf8');
  assert.match(tts, /if VARIANT in \("v2", "v2g"\):.*\n.*music bed/);
});
