import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { parseGalleryQuery } from '@bluedotatlas/core/media-gallery';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  listProjectMedia,
  MediaAssetNotFound,
  migrateDatabase,
  openDatabase,
  ProjectMediaLocked,
  transitionProjectStatus,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const query = (s = '') => {
  const q = parseGalleryQuery(new URLSearchParams(s));
  if (!q.ok) throw new Error(q.message);
  return q.value;
};

test('104: gallery filters, per-project decisions, audit and lock', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  const prov = 't104_' + tag;
  const P = 'provider=' + prov;
  try {
    const asset = (
      n: string,
      kind: 'image' | 'video',
      w: number,
      h: number,
      preview: string | null,
    ) =>
      createMediaAsset(
        conn,
        {
          provider: prov,
          providerAssetId: tag + '-' + n,
          kind,
          title: `Gallery ${n} ${tag} 50%_off`,
          originUrl: 'https://example.invalid/' + n,
          creator: 'Synthetic',
          mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
          fileSha256: null,
          sizeBytes: null,
          durationMs: kind === 'video' ? 12_000 : null,
          width: w,
          height: h,
        },
        preview,
      );
    const still = await asset('still', 'image', 1280, 720, 'https://images.example.invalid/s.jpg');
    const clip = await asset('clip', 'video', 1920, 1080, null);
    const uhd = await asset('uhd', 'video', 3840, 2160, null);
    assert.equal(still.previewUrl, 'https://images.example.invalid/s.jpg');
    await assert.rejects(
      asset('bad', 'image', 10, 10, 'http://plain.example.invalid/x.jpg'),
      /Invalid media input/,
    );

    const { project } = await createProject(conn, { title: 'Media 104 ' + tag });
    const { project: other } = await createProject(conn, { title: 'Other 104 ' + tag });

    // Filters in SQL: text (LIKE wildcards are literal), provider, kind, resolution.
    const mine = await listProjectMedia(conn, project.id, query(P + '&q=' + tag));
    assert.equal(mine.items.length, 3);
    assert.ok(mine.providers.includes(prov));
    assert.equal(
      (await listProjectMedia(conn, project.id, query(P + '&q=' + tag + ' 50%_off'))).items.length,
      3,
    );
    assert.equal(
      (await listProjectMedia(conn, project.id, query(P + '&q=' + tag + ' 50%25x'))).items.length,
      0,
    );
    assert.deepEqual(
      (await listProjectMedia(conn, project.id, query(P + '&kind=video'))).items
        .map((i) => i.id)
        .sort(),
      [clip.id, uhd.id].sort(),
    );
    assert.deepEqual(
      (await listProjectMedia(conn, project.id, query(P + '&resolution=full_hd'))).items
        .map((i) => i.id)
        .sort(),
      [clip.id, uhd.id].sort(),
    );
    assert.deepEqual(
      (await listProjectMedia(conn, project.id, query(P + '&resolution=uhd'))).items.map(
        (i) => i.id,
      ),
      [uhd.id],
    );
    // Every new asset is unreviewed for the film.
    assert.equal(
      (await listProjectMedia(conn, project.id, query(P + '&rights=cleared'))).items.length,
      0,
    );

    // Several at once; the other project is not affected.
    const approved = await decideProjectMedia(conn, project.id, {
      assetIds: [still.id, clip.id],
      decision: 'approved',
      note: null,
    });
    assert.equal(approved.changed, 2);
    const rejected = await decideProjectMedia(conn, project.id, {
      assetIds: [uhd.id],
      decision: 'rejected',
      note: 'Too dark',
    });
    assert.equal(rejected.changed, 1);
    let view = await listProjectMedia(conn, project.id, query(P + ''));
    const byId = new Map(view.items.map((i) => [i.id, i]));
    assert.equal(byId.get(still.id)!.decision, 'approved');
    assert.equal(byId.get(uhd.id)!.decision, 'rejected');
    assert.equal(byId.get(uhd.id)!.decisionNote, 'Too dark');
    assert.deepEqual(view.totals, { approved: 2, rejected: 1 });
    assert.equal(view.approvedRightsPending, 2, 'approval does not clear rights');
    assert.equal(byId.get(still.id)!.rights.film.usable, false);
    const otherView = await listProjectMedia(conn, other.id, query(P + ''));
    assert.ok(otherView.items.every((i) => i.decision === null));
    assert.deepEqual(
      (await listProjectMedia(conn, project.id, query(P + '&decision=open'))).items,
      [],
    );
    assert.equal(
      (await listProjectMedia(conn, project.id, query(P + '&decision=approved'))).items.length,
      2,
    );

    // Same decision again changes nothing (no audit noise); remove takes it out.
    assert.equal(
      (
        await decideProjectMedia(conn, project.id, {
          assetIds: [still.id],
          decision: 'approved',
          note: null,
        })
      ).changed,
      0,
    );
    const removed = await decideProjectMedia(conn, project.id, {
      assetIds: [clip.id, uhd.id],
      decision: 'remove',
      note: null,
    });
    assert.equal(removed.changed, 2);
    view = await listProjectMedia(conn, project.id, query(P + ''));
    assert.deepEqual(view.totals, { approved: 1, rejected: 0 });

    // All or nothing: one unknown asset fails the whole batch.
    await assert.rejects(
      decideProjectMedia(conn, project.id, {
        assetIds: [clip.id, randomUUID()],
        decision: 'approved',
        note: null,
      }),
      MediaAssetNotFound,
    );
    view = await listProjectMedia(conn, project.id, query(P + '&decision=approved'));
    assert.deepEqual(
      view.items.map((i) => i.id),
      [still.id],
    );

    const audit = await conn.pool.query<{ details: { decision: string; changed: number } }>(
      `SELECT details FROM audit_events WHERE project_id = $1 AND event_type = 'project.media_decision'
       ORDER BY created_at`,
      [project.id],
    );
    assert.deepEqual(
      audit.rows.map((r) => [r.details.decision, r.details.changed]),
      [
        ['approved', 2],
        ['rejected', 1],
        ['remove', 2],
      ],
    );

    // Database guards.
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO project_media (project_id, asset_id, decision) VALUES ($1, $2, 'cleared')`,
        [other.id, still.id],
      ),
      /project_media_bounded/,
    );
    await assert.rejects(
      conn.pool.query(`DELETE FROM media_assets WHERE id = $1`, [still.id]),
      /never deleted/,
    );

    // Locked while in review.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    assert.equal((await listProjectMedia(conn, project.id, query())).locked, true);
    await assert.rejects(
      decideProjectMedia(conn, project.id, {
        assetIds: [clip.id],
        decision: 'approved',
        note: null,
      }),
      ProjectMediaLocked,
    );
  } finally {
    await conn.pool.end();
  }
});
