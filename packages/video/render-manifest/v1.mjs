// Roadmap 060: render manifest V1 and timeline preview.
// The manifest fixes everything a render depends on: final order, media in/out points,
// sources, audio files, data references and the renderer version. It is canonical JSON
// (sorted keys, no timestamps), so identical input yields byte-identical output and the same
// SHA-256. It is written once; a different manifest under the same name is refused.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export const MANIFEST_SCHEMA = 'bluedotatlas.render-manifest';
export const MANIFEST_VERSION = 1;

/** JSON with sorted object keys at every level (arrays keep their order). */
export function canonicalJson(value) {
  const sort = (v) => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, sort(v[k])]),
      );
    return v;
  };
  return JSON.stringify(sort(value), null, 2) + '\n';
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Builds the manifest.
 * @param {{ doc: any, timeline: (doc: any) => any[], renderer: { name: string, version: string },
 *   delivery: { width: number, height: number, fps: number, video: string, audio: string },
 *   audio: { narration: { sha256: string, [k: string]: unknown }, music?: { sha256: string, [k: string]: unknown } | null, introSound?: string | null },
 *   grade?: string | null }} input
 */
export function buildRenderManifest({ doc, timeline, renderer, delivery, audio, grade = null }) {
  const shots = timeline(doc);
  const assets = new Map(doc.assets.map((a) => [a.id, a]));
  const fps = doc.fps;
  const order = shots.map((s, index) => {
    const assetId = s.assetIds?.[0] ?? null;
    const inFrame = assetId ? (s.assetInFrame ?? 0) : null;
    return {
      index,
      shotId: s.id,
      beat: s.beat,
      kind: s.kind,
      startFrame: s.start,
      frames: s.frames,
      transitionIn: s.transitionIn,
      // Media in/out in source frames; the outgoing blend reads `tail` frames past the cut.
      media: assetId
        ? {
            assetId,
            inFrame,
            outFrame: inFrame + s.renderFrames,
            inSeconds: inFrame / fps,
            outSeconds: (inFrame + s.renderFrames) / fps,
          }
        : null,
      animation: s.animation ?? null,
      overlays: (s.overlays ?? []).map((o) => ({
        style: o.style,
        text: o.text,
        startFrame: o.startFrame,
        endFrame: o.endFrame,
        sourceIds: o.sourceIds ?? [],
        dataRefIds: o.dataRefIds ?? [],
      })),
    };
  });
  const usedAssets = [...new Set(order.flatMap((o) => (o.media ? [o.media.assetId] : [])))].sort();
  const usedData = new Set(order.flatMap((o) => o.overlays.flatMap((x) => x.dataRefIds)));
  const usedSources = new Set([
    ...order.flatMap((o) => o.overlays.flatMap((x) => x.sourceIds)),
    ...usedAssets.flatMap((id) => assets.get(id)?.sourceIds ?? []),
    ...doc.dataRefs.filter((d) => usedData.has(d.id)).map((d) => d.sourceId),
  ]);
  const body = {
    schema: MANIFEST_SCHEMA,
    version: MANIFEST_VERSION,
    scene: {
      id: doc.id,
      title: doc.title,
      language: doc.language,
      sha256: sha256(canonicalJson(doc)),
      publicationAuthorized: doc.publicationAuthorized === true,
    },
    renderer,
    delivery: { ...delivery, grade },
    durationFrames: doc.durationFrames,
    order,
    media: usedAssets.map((id) => {
      const a = assets.get(id) ?? {};
      return {
        assetId: id,
        kind: a.kind ?? null,
        sha256: a.sha256 ?? null,
        credit: a.credit ?? null,
        sourceIds: a.sourceIds ?? [],
        rightsStatus: a.rightsStatus ?? null,
      };
    }),
    audio: {
      narration: audio.narration,
      music: audio.music ?? null,
      introSound: audio.introSound ?? null,
    },
    data: doc.dataRefs.filter((d) => usedData.has(d.id)).sort((a, b) => a.id.localeCompare(b.id)),
    sources: doc.sources
      .filter((s) => usedSources.has(s.id))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  const text = canonicalJson(body);
  return {
    manifest: { ...body, manifestSha256: sha256(text) },
    text: canonicalJson({ ...body, manifestSha256: sha256(text) }),
  };
}

/** Checks a stored manifest: its hash must match its content. */
export function verifyRenderManifest(manifest) {
  const { manifestSha256, ...body } = manifest;
  return manifestSha256 === sha256(canonicalJson(body));
}

/** Writes once. The same manifest again is fine (idempotent); a different one is refused. */
export function writeRenderManifest(path, text) {
  if (existsSync(path)) {
    if (readFileSync(path, 'utf8') === text) return 'unchanged';
    throw new Error(
      `render manifest ${path} exists with different content; manifests are immutable`,
    );
  }
  writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
  return 'written';
}

const COLORS = {
  brand_intro: '#1f3b73',
  brand_outro: '#1f3b73',
  footage_fullscreen: '#2f7d6d',
  footage_with_overlay: '#3f9b86',
  breathing_video: '#9bc7bd',
  infographic: '#c7792f',
  map: '#7a5fb0',
  text_card: '#b8455a',
};
const esc = (t) =>
  String(t)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Timeline preview as SVG: one strip with a block per shot (colour = shot kind, tooltip with
 * time and media in/out), text overlays as bars above it, a minute scale and a legend.
 * Deterministic: same manifest, same SVG.
 */
export function timelinePreviewSvg(manifest, { width = 1600 } = {}) {
  const total = manifest.durationFrames;
  const x = (f) => ((f / total) * (width - 40) + 20).toFixed(2);
  const rows = [];
  rows.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="190" viewBox="0 0 ${width} 190" font-family="DejaVu Sans, sans-serif" font-size="11">`,
  );
  rows.push(
    `<title>${esc(manifest.scene.title)} – timeline (${manifest.order.length} shots, ${(total / manifest.delivery.fps).toFixed(1)} s, manifest ${manifest.manifestSha256.slice(0, 12)})</title>`,
  );
  rows.push(`<rect width="${width}" height="190" fill="#ffffff"/>`);
  rows.push(`<text x="20" y="22" font-size="14" fill="#111">${esc(manifest.scene.title)}</text>`);
  for (const o of manifest.order) {
    const x0 = x(o.startFrame);
    const w = (Number(x(o.startFrame + o.frames)) - Number(x0)).toFixed(2);
    rows.push(
      `<rect x="${x0}" y="60" width="${w}" height="60" fill="${COLORS[o.kind] ?? '#888'}" stroke="#fff" stroke-width="0.5"><title>${esc(`${o.shotId} ${o.kind} ${(o.startFrame / manifest.delivery.fps).toFixed(1)}–${((o.startFrame + o.frames) / manifest.delivery.fps).toFixed(1)} s${o.media ? ` · ${o.media.assetId} ${o.media.inSeconds.toFixed(1)}–${o.media.outSeconds.toFixed(1)} s` : ''}`)}</title></rect>`,
    );
    for (const ov of o.overlays) {
      if (ov.style === 'source_credit') continue;
      rows.push(
        `<rect x="${x(o.startFrame + ov.startFrame)}" y="48" width="${(Number(x(o.startFrame + ov.endFrame)) - Number(x(o.startFrame + ov.startFrame))).toFixed(2)}" height="8" fill="#111" opacity="0.6"><title>${esc(ov.text)}</title></rect>`,
      );
    }
  }
  for (let s = 0; s * manifest.delivery.fps <= total; s += 60) {
    rows.push(
      `<line x1="${x(s * manifest.delivery.fps)}" y1="122" x2="${x(s * manifest.delivery.fps)}" y2="130" stroke="#111"/><text x="${x(s * manifest.delivery.fps)}" y="142" text-anchor="middle" fill="#111">${s / 60} min</text>`,
    );
  }
  let lx = 20;
  for (const [kind, color] of Object.entries(COLORS)) {
    if (!manifest.order.some((o) => o.kind === kind)) continue;
    rows.push(
      `<rect x="${lx}" y="160" width="12" height="12" fill="${color}"/><text x="${lx + 16}" y="170" fill="#111">${kind}</text>`,
    );
    lx += 30 + kind.length * 6.5;
  }
  rows.push(
    `<text x="${width - 20}" y="22" text-anchor="end" fill="#555">renderer ${esc(manifest.renderer.version)} · manifest ${manifest.manifestSha256.slice(0, 12)}</text>`,
  );
  rows.push('</svg>');
  return rows.join('\n') + '\n';
}
