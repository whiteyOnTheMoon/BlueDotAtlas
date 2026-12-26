import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { assembleNarration, buildNarrationTiming } from '@bluedotatlas/core/narration-timing';
import type { ScenePlan } from '@bluedotatlas/core/scene-director';
import {
  assetRefId,
  BRAND_INTRO_ID,
  BRAND_OUTRO_ID,
  compileSceneDocument,
  INTRO_SECONDS,
} from '@bluedotatlas/core/studio-render';
import { canonicalJson } from '@bluedotatlas/core/topic-snapshot';
import {
  cancelRunningStudioRender,
  claimStudioRender,
  failStudioRender,
  finishStudioRender,
  getScriptVersion,
  narrationTakeAudio,
  openDatabase,
  recoverStudioRenders,
  studioRenderEnabled,
  studioRenderHeartbeat,
  type StudioRenderClaim,
} from '@bluedotatlas/db';
import { parseWav, pcmToWav } from '@bluedotatlas/providers/tts';
import { LocalStorage, StorageError } from '@bluedotatlas/storage';

/**
 * Roadmap 137 (DEC-168): the studio render worker. Claims one studio render job, rebuilds its
 * frozen inputs (saved scene plan, script texts, approved narration with the same timing hash,
 * cleared project media), compiles the Scene-Director document V1 and runs the scene renderer
 * (057/062) as a child process. Progress and the log go to the database; a cancel request
 * stops the child at the next heartbeat. The film is checked, stored privately and committed
 * atomically. Never publishes; one attempt per job.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const MAX_FILM_BYTES = 2_000_000_000;
const JOB_TIMEOUT_MS = 6 * 60 * 60_000;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
type Conn = ReturnType<typeof openDatabase>;

class JobError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function openStores() {
  if (process.env.BDA_STUDIO_RENDER_137 === 'TRUE') {
    return {
      scratch: '/work',
      output: await LocalStorage.openRender046VpsRoot('/bda-media'),
      media: await LocalStorage.openMediaLibraryRoot('/bda-library'),
    };
  }
  const out = process.env.BDA_046_TEST_STORAGE_ROOT;
  const media = process.env.BDA_MEDIA_TEST_STORAGE_ROOT ?? out;
  const scratch = process.env.BDA_STUDIO_RENDER_TEST_SCRATCH;
  if (!out || !media || !scratch?.startsWith('/'))
    throw new Error('137 test storage or scratch missing');
  return {
    scratch,
    output: await LocalStorage.openIsolatedTestRoot(out),
    media: await LocalStorage.openIsolatedTestRoot(media),
  };
}

/** Rebuilds the frozen inputs of the job into the private job directory. */
async function stageInputs(conn: Conn, claim: StudioRenderClaim, dir: string, media: LocalStorage) {
  const m = claim.manifest;
  const plans = await conn.pool.query<{ plan: ScenePlan; plan_hash: string; title: string }>(
    `SELECT sp.plan, sp.plan_hash, p.title FROM scene_plans sp
     JOIN video_projects p ON p.id = sp.project_id
     WHERE sp.project_id = $1::uuid AND sp.version = $2`,
    [m.projectId, m.scenePlanVersion],
  );
  const saved = plans.rows[0];
  if (!saved || saved.plan_hash !== m.planHash)
    throw new JobError('inputs_changed', 'The saved scene plan of this job is not available');
  const plan = saved.plan;
  const script = await getScriptVersion(conn, m.projectId, m.scriptVersion);
  if (!script) throw new JobError('inputs_changed', 'The script version of this job is missing');
  const texts: Record<string, string> = {};
  for (const s of script.document.sections) for (const g of s.segments) texts[g.id] = g.text;

  // Narration: the same take with exactly the approved timing.
  const audio = await narrationTakeAudio(conn, m.projectId, m.takeId);
  const inputs = audio.map((a) => {
    const wav = parseWav(a.wav);
    return {
      sectionId: a.sectionId,
      segmentId: a.segmentId,
      text: a.text,
      samples: wav.samples,
      sampleRate: wav.sampleRate,
    };
  });
  const timing = buildNarrationTiming({ takeId: m.takeId, scriptVersion: m.scriptVersion }, inputs);
  const hash = createHash('sha256').update(canonicalJson(timing)).digest('hex');
  if (hash !== m.timingHash || timing.sampleRate === null)
    throw new JobError('inputs_changed', 'The narration timing differs from the approved timing');
  const voice = assembleNarration(timing, inputs);
  // DEC-190: the narration starts after the brand intro (silence under the intro).
  const pcm = new Int16Array(Math.round(INTRO_SECONDS * timing.sampleRate) + voice.length);
  pcm.set(voice, pcm.length - voice.length);
  const narration = join(dir, 'narration.wav');
  writeFileSync(
    narration,
    pcmToWav(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), timing.sampleRate),
    { mode: 0o600 },
  );

  // Media: the plan's assets from the media library or the media cache.
  const ids = [
    ...new Set(plan.scenes.flatMap((s) => (s.medium?.type === 'media' ? s.medium.assetIds : []))),
  ];
  const rows = ids.length
    ? await conn.pool.query<{
        id: string;
        kind: string;
        credit: string | null;
        duration_ms: number | null;
        key: string | null;
      }>(
        `SELECT a.id, a.kind, a.creator AS credit, a.duration_ms,
           COALESCE(c.cache_key, (SELECT u.library_key FROM media_uploads u
             WHERE u.asset_id = a.id AND u.status = 'accepted' LIMIT 1)) AS key
         FROM media_assets a
         LEFT JOIN media_cache c ON c.asset_id = a.id AND c.status = 'ready'
         WHERE a.id = ANY($1::uuid[])`,
        [ids],
      )
    : { rows: [] };
  const credits = await conn.pool
    .query<{ asset_id: string; credit: string | null }>(
      `SELECT DISTINCT ON (asset_id) asset_id, credit FROM project_media_rights
     WHERE project_id = $1::uuid AND asset_id = ANY($2::uuid[]) AND status = 'approved'
     ORDER BY asset_id, revision DESC`,
      [m.projectId, ids],
    )
    .catch(() => ({ rows: [] as { asset_id: string; credit: string | null }[] }));
  const creditOf = new Map(credits.rows.map((r) => [r.asset_id, r.credit]));
  const assets: Record<string, { file: string }> = {};
  for (const r of rows.rows) {
    if (!r.key) throw new JobError('media_missing', `The file of a medium is not available`);
    const file = join(dir, 'asset-' + r.id + (r.key.match(/\.[a-z0-9]+$/)?.[0] ?? ''));
    const opened = await media.openForStreaming(r.key);
    await pipeline(
      opened.stream(0, opened.size - 1) as AsyncIterable<Uint8Array>,
      createWriteStream(file, { mode: 0o600 }),
    );
    assets[assetRefId(r.id)] = { file };
  }
  // DEC-190: the approved brand clips (committed in the repository, baked into the image).
  for (const [id, name] of [
    [BRAND_INTRO_ID, 'BlueDotAtlas Intro.mp4'],
    [BRAND_OUTRO_ID, 'BlueDotAtlas_Outro.mp4'],
  ] as const) {
    const file = join(ROOT, 'assets/brand/motion/final', name);
    if (!existsSync(file))
      throw new JobError('media_missing', 'The brand intro or outro is missing');
    assets[id] = { file };
  }
  const { document } = compileSceneDocument({
    jobId: claim.id,
    title: saved.title,
    brand: true,
    plan,
    texts,
    media: rows.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      credit: creditOf.get(r.id) ?? r.credit,
      durationSeconds: r.duration_ms === null ? null : Number(r.duration_ms) / 1000,
    })),
  });
  writeFileSync(join(dir, 'scene.json'), JSON.stringify(document), { mode: 0o600 });
  writeFileSync(join(dir, 'assets.json'), JSON.stringify(assets), { mode: 0o600 });
  const music = await makeMusic(dir, document.durationFrames / 30);
  return { narration, shots: document.scenes.length, music };
}

/**
 * DEC-190: the film's own music bed, synthesized from code like the hurricane film (063, no
 * samples, no licence questions). A missing generator is a hint, not a blocker: the film is
 * then rendered without music and the log says so.
 */
async function makeMusic(dir: string, seconds: number): Promise<string | null> {
  // Asynchronous on purpose: a blocking child would stop the 2 s heartbeat, and the job would
  // lose its 60 s lease while the music is generated (VPS, 0.5 CPU: about a minute).
  const file = join(dir, 'music.wav');
  const status = await new Promise<number | null>((done) => {
    const child = spawn(
      'python3',
      ['-I', join(ROOT, 'scripts/generate-music-063.py'), file, seconds.toFixed(3)],
      {
        stdio: 'ignore',
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/tmp' },
      },
    );
    const timer = setTimeout(() => child.kill('SIGKILL'), 20 * 60_000);
    child.on('error', () => {
      clearTimeout(timer);
      done(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done(code);
    });
  });
  return status === 0 && existsSync(file) ? file : null;
}

/** Renderer lines `SCENE V1 SHOT i/n …` map to 5–85 %; the film pass to 95 %. */
export function studioProgressFromLine(line: string): number | null {
  const shot = /^SCENE V1 SHOT (\d+)\/(\d+)/.exec(line);
  if (shot) return 5 + Math.floor((80 * Number(shot[1])) / Math.max(1, Number(shot[2])));
  if (line.startsWith('SCENE V1 FILM PASS')) return 95;
  return null;
}

function runRenderer(
  dir: string,
  out: string,
  signal: AbortSignal,
  onLine: (line: string) => void,
  music: string | null,
) {
  return new Promise<void>((done, reject) => {
    const child = spawn(
      process.execPath,
      [
        'scripts/render-scene-v1.mjs',
        '--scene',
        join(dir, 'scene.json'),
        '--assets',
        join(dir, 'assets.json'),
        '--narration',
        join(dir, 'narration.wav'),
        '--out',
        out,
        '--grade',
        ...(music ? ['--music', music] : []),
      ],
      {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/tmp' },
      },
    );
    let pending = '';
    let tail = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      lines.forEach(onLine);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      tail = (tail + chunk).slice(-1500);
    });
    const stop = () => child.kill('SIGTERM');
    const timer = setTimeout(stop, JOB_TIMEOUT_MS);
    signal.addEventListener('abort', stop, { once: true });
    child.once('error', reject);
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (code === 0 && !signal.aborted) done();
      else reject(new JobError('render_failed', 'The renderer stopped: ' + tail.slice(-300)));
    });
  });
}

function probeDurationMs(file: string) {
  const p = spawnSync('ffprobe', ['-v', 'error', '-show_format', '-of', 'json', file], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (p.status !== 0) throw new JobError('qa_failed', 'ffprobe could not read the film');
  const ms = Math.round(Number(JSON.parse(p.stdout).format.duration) * 1000);
  if (!Number.isSafeInteger(ms)) throw new JobError('qa_failed', 'The film has no duration');
  return ms;
}

/** Exactly one studio render job per call. Returns the job id and its outcome, or null. */
export async function runStudioRender137Once(externalSignal?: AbortSignal) {
  if (!studioRenderEnabled()) throw new Error('137 studio render is not enabled here');
  const stores = await openStores();
  const conn = openDatabase();
  try {
    await recoverStudioRenders(conn);
    const claim = await claimStudioRender(conn);
    if (!claim) return null;
    if (!UUID.test(claim.id)) throw new Error('137 invalid job id');
    process.stdout.write('137 RENDER CLAIMED ' + claim.id + '\n');
    const controller = new AbortController();
    const abort = () => controller.abort();
    externalSignal?.addEventListener('abort', abort, { once: true });
    let progress = 1;
    let note: string | undefined;
    let lastNoted = 0;
    let cancel = false;
    let lost = false;
    let busy = false;
    const beat = async () => {
      if (busy) return;
      busy = true;
      try {
        const message = note;
        note = undefined;
        const r = await studioRenderHeartbeat(conn, claim, progress, message);
        if (!r.owned) {
          lost = true;
          controller.abort();
        } else if (r.cancel) {
          cancel = true;
          controller.abort();
        }
      } catch {
        lost = true;
        controller.abort();
      } finally {
        busy = false;
      }
    };
    const ticker = setInterval(() => void beat(), 2_000);
    const dir = join(stores.scratch, 'studio-' + claim.id);
    try {
      mkdirSync(stores.scratch, { recursive: true, mode: 0o700 });
      if (existsSync(dir)) throw new JobError('render_failed', 'The job directory already exists');
      mkdirSync(dir, { mode: 0o700 });
      const out = join(dir, 'out');
      mkdirSync(out, { mode: 0o700 });
      const staged = await stageInputs(conn, claim, dir, stores.media);
      progress = 4;
      note = `Inputs ready: ${staged.shots} scenes with brand intro and outro, narration and media staged; ${staged.music ? 'music bed generated' : 'no music (the generator is not available)'}`;
      await beat();
      if (controller.signal.aborted) throw new JobError('cancelled', 'stopped');
      await runRenderer(
        dir,
        out,
        controller.signal,
        (line) => {
          const pct = studioProgressFromLine(line);
          if (pct === null) return;
          progress = Math.max(progress, pct);
          // The log keeps one line per 10 % so it stays readable.
          if (progress - lastNoted >= 10 || pct === 95) {
            lastNoted = progress;
            note = line.slice(0, 200);
          }
        },
        staged.music,
      );
      const film = resolve(out, 'scene-v1.mp4');
      const receipt = JSON.parse(readFileSync(film + '.receipt.json', 'utf8')) as {
        sha256: string;
      };
      const durationMs = probeDurationMs(film);
      const opened = readFileSync(film);
      if (opened.byteLength > MAX_FILM_BYTES)
        throw new JobError('qa_failed', 'The film is too large');
      const sha256 = createHash('sha256').update(opened).digest('hex');
      if (sha256 !== receipt.sha256) throw new JobError('qa_failed', 'Receipt SHA-256 mismatch');
      const storageKey = `rendered/jobs/${claim.id}.mp4`;
      let stored;
      try {
        stored = await stores.output.put('rendered', `jobs/${claim.id}.mp4`, opened, {
          maxBytes: MAX_FILM_BYTES,
        });
      } catch (error) {
        if (!(error instanceof StorageError) || error.code !== 'file_exists') throw error;
        stored = { storageKey, sha256, sizeBytes: opened.byteLength };
      }
      if (controller.signal.aborted && cancel) throw new JobError('cancelled', 'stopped');
      if (lost) throw new JobError('lease_lost', 'The job lease was lost');
      if (!(await finishStudioRender(conn, claim, { ...stored, durationMs })))
        throw new JobError('lease_lost', 'The job could not be committed');
      rmSync(dir, { recursive: true, force: true });
      process.stdout.write('137 RENDER SUCCEEDED ' + claim.id + ' ' + sha256 + '\n');
      return { jobId: claim.id, outcome: 'succeeded' as const };
    } catch (error) {
      if (cancel) {
        await cancelRunningStudioRender(conn, claim);
        rmSync(dir, { recursive: true, force: true });
        process.stdout.write('137 RENDER CANCELLED ' + claim.id + '\n');
        return { jobId: claim.id, outcome: 'cancelled' as const };
      }
      const code = error instanceof JobError ? error.code : 'render_failed';
      const message =
        error instanceof JobError ? error.message : 'The render failed: ' + String(error);
      process.stderr.write('137 RENDER FAILED ' + claim.id + ' ' + code + ': ' + message + '\n');
      if (!lost) await failStudioRender(conn, claim, code, message);
      return { jobId: claim.id, outcome: 'failed' as const };
    } finally {
      clearInterval(ticker);
      externalSignal?.removeEventListener('abort', abort);
    }
  } finally {
    await conn.pool.end();
  }
}
