import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyUploadError,
  confirmedBytes,
  consentUrl,
  nextChunk,
  retryDelayMinutes,
  UPLOAD_CHUNK_BYTES,
  videoResource,
  youtubeEnv,
} from '../dist/youtube-upload.js';

const env = {
  BDA_YOUTUBE_CLIENT_ID: 'id.apps.googleusercontent.com',
  BDA_YOUTUBE_CLIENT_SECRET: 'synthetic-secret',
  BDA_YOUTUBE_REDIRECT_URI: 'https://studio.example.org/api/v1/youtube/callback',
  BDA_YOUTUBE_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'),
};

test('140: settings are complete or name what is missing, never their values', () => {
  assert.ok(youtubeEnv(env).config);
  assert.deepEqual(youtubeEnv({}).missing.length, 4);
  const bad = youtubeEnv({ ...env, BDA_YOUTUBE_REDIRECT_URI: 'http://x/cb', BDA_YOUTUBE_TOKEN_KEY: 'short' });
  assert.equal(bad.config, null);
  assert.equal(bad.missing.length, 2);
  assert.ok(!JSON.stringify(bad).includes('synthetic-secret'));
});

test('140: consent asks for offline access, upload scope and PKCE', () => {
  const url = new URL(consentUrl(youtubeEnv(env).config, 'st', 'ch'));
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('scope'), /youtube\.upload/);
  assert.equal(url.searchParams.get('redirect_uri'), env.BDA_YOUTUBE_REDIRECT_URI);
});

test('140: the video is always private and never made for kids', () => {
  const v = videoResource({ title: ' A title ', description: 'D', tags: ['a'] });
  assert.equal(v.status.privacyStatus, 'private');
  assert.equal(v.status.selfDeclaredMadeForKids, false);
  assert.equal(v.snippet.title, 'A title');
});

test('140: resumable chunks follow the confirmed range', () => {
  assert.equal(UPLOAD_CHUNK_BYTES % (256 * 1024), 0);
  assert.deepEqual(nextChunk(0, 10, 4), { start: 0, end: 3, header: 'bytes 0-3/10' });
  assert.deepEqual(nextChunk(8, 10, 4), { start: 8, end: 9, header: 'bytes 8-9/10' });
  assert.equal(nextChunk(10, 10, 4), null);
  assert.equal(confirmedBytes('bytes=0-3'), 4);
  assert.equal(confirmedBytes(null), 0);
});

test('140: errors are sorted into retry or final', () => {
  assert.equal(classifyUploadError(0, null).retry, true);
  assert.equal(classifyUploadError(503, null).retry, true);
  assert.equal(classifyUploadError(400, { error: 'invalid_grant' }).code, 'not_connected');
  assert.equal(classifyUploadError(403, { error: { errors: [{ reason: 'quotaExceeded' }] } }).code, 'quota');
  assert.equal(classifyUploadError(400, { error: { errors: [{ reason: 'invalidTitle' }] } }).retry, false);
  assert.deepEqual([1, 2, 3, 4, 5].map((a) => retryDelayMinutes(a, 'temporary')), [1, 5, 15, 60, 60]);
});
