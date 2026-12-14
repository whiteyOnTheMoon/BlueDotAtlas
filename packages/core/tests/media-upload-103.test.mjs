// Roadmap 103: upload rules (formats, magic bytes, names) and the ffprobe verdict.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  declaredMatches,
  MAX_UPLOAD_BYTES,
  precheckUpload,
  probeVerdict,
  safeDisplayName,
  sniffFormat,
  titleFromName,
  UPLOAD_FORMATS,
  UPLOAD_PROBLEM_LABELS,
} from '../dist/media-upload.js';

const bytes = (...parts) => {
  const out = [];
  for (const p of parts) {
    if (typeof p === 'string') for (const c of p) out.push(c.charCodeAt(0));
    else out.push(...p);
  }
  while (out.length < 64) out.push(0);
  return Uint8Array.from(out);
};
const HEADS = {
  jpeg: bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF'),
  png: bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  webp: bytes('RIFF', [1, 0, 0, 0], 'WEBPVP8 '),
  wav: bytes('RIFF', [1, 0, 0, 0], 'WAVEfmt '),
  mp4: bytes([0, 0, 0, 0x20], 'ftypisom', [0, 0, 2, 0], 'isomiso2avc1mp41'),
  mov: bytes([0, 0, 0, 0x14], 'ftypqt  ', [0, 0, 2, 0]),
  webm: bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x84], 'webm'),
  mp3: bytes('ID3', [4, 0, 0]),
};

test('103 sniffing: accepted signatures; SVG, GIF, PDF, HTML, Matroska and truncated heads refused', () => {
  for (const [format, head] of Object.entries(HEADS)) assert.equal(sniffFormat(head), format, format);
  assert.equal(sniffFormat(bytes([0xff, 0xfb, 0x90, 0x44])), 'mp3', 'bare MPEG frame');
  for (const bad of [
    bytes('<?xml version="1.0"?><svg'),
    bytes('<svg xmlns="http://www.w3.org/2000/svg"'),
    bytes('GIF89a'),
    bytes('%PDF-1.7'),
    bytes('<!doctype html><script>'),
    bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x88], 'matroska'),
    bytes('RIFF', [1, 0, 0, 0], 'AVI LIST'),
    bytes([0, 0, 0, 0x20], 'ftypheic'),
    Uint8Array.from([0xff, 0xd8, 0xff]),
  ]) {
    assert.equal(sniffFormat(bad), null);
  }
});

test('103 precheck: declared type must match the bytes; size per format; empty files', () => {
  assert.deepEqual(precheckUpload({ declaredMime: 'image/jpeg', sizeBytes: 1000, head: HEADS.jpeg }), { format: 'jpeg', problems: [] });
  assert.deepEqual(precheckUpload({ declaredMime: 'image/png', sizeBytes: 1000, head: HEADS.jpeg }).problems, ['declared_type_mismatch'], 'renamed JPEG');
  assert.deepEqual(precheckUpload({ declaredMime: 'video/mp4', sizeBytes: 1000, head: bytes('<html>') }).problems, ['unknown_format']);
  assert.deepEqual(precheckUpload({ declaredMime: 'image/png', sizeBytes: 51 * 1024 * 1024, head: HEADS.png }).problems, ['too_large']);
  assert.deepEqual(precheckUpload({ declaredMime: 'video/mp4', sizeBytes: 90 * 1024 * 1024, head: HEADS.mp4 }).problems, []);
  assert.deepEqual(precheckUpload({ declaredMime: 'video/mp4', sizeBytes: 96 * 1024 * 1024, head: HEADS.mp4 }).problems, ['too_large'], 'Cloudflare tunnel limit');
  assert.ok(precheckUpload({ declaredMime: 'image/png', sizeBytes: 0, head: HEADS.png }).problems.includes('empty'));
  assert.equal(declaredMatches('audio/x-wav', 'wav'), true);
  assert.equal(declaredMatches('video/mp4; codecs="avc1"', 'mp4'), true);
  assert.equal(declaredMatches(null, 'mp4'), false);
  assert.equal(MAX_UPLOAD_BYTES, 95 * 1024 * 1024);
  for (const spec of Object.values(UPLOAD_FORMATS)) assert.match(spec.mimeType, /^(image|video|audio)\//);
  for (const label of Object.values(UPLOAD_PROBLEM_LABELS)) assert.ok(label.length > 10);
});

test('103 display names: no paths, controls, bidi tricks or leading dots', () => {
  assert.equal(safeDisplayName('C:\\Users\\x\\..\\storm.jpg'), 'storm.jpg');
  assert.equal(safeDisplayName('../../etc/passwd'), 'passwd');
  assert.equal(safeDisplayName('.htaccess'), 'htaccess');
  assert.equal(safeDisplayName('evil\u202egpj.exe'), 'evilgpj.exe');
  assert.equal(safeDisplayName('a<b>|c;$(rm).mp4'), 'a_b__c__(rm).mp4');
  assert.equal(safeDisplayName('Ｈｕｒｒｉｃａｎｅ Polo.mp4'), 'Hurricane Polo.mp4');
  assert.equal(safeDisplayName(''), 'upload');
  assert.equal(safeDisplayName(42), 'upload');
  assert.equal(safeDisplayName('x'.repeat(300)).length, 120);
  assert.equal(titleFromName('Polo landfall.mp4'), 'Polo landfall');
});

const probe = (format_name, streams, duration) => ({ format: { format_name, ...(duration ? { duration: String(duration) } : {}) }, streams });

test('103 probe verdict: consistent files pass with their technical facts', () => {
  const img = probeVerdict('jpeg', probe('image2', [{ codec_type: 'video', codec_name: 'mjpeg', width: 4000, height: 3000 }]));
  assert.deepEqual([img.ok, img.kind, img.width, img.height, img.durationMs, img.mimeType], [true, 'image', 4000, 3000, null, 'image/jpeg']);
  const vid = probeVerdict('mp4', probe('mov,mp4,m4a,3gp,3g2,mj2', [
    { codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 },
    { codec_type: 'audio', codec_name: 'aac' },
    { codec_type: 'data', codec_name: 'none' },
  ], 12.5));
  assert.deepEqual([vid.ok, vid.durationMs, vid.width], [true, 12_500, 1920], vid.problems.join());
  const mp3 = probeVerdict('mp3', probe('mp3', [
    { codec_type: 'audio', codec_name: 'mp3' },
    { codec_type: 'video', codec_name: 'mjpeg', width: 300, height: 300, disposition: { attached_pic: 1 } },
  ], 61));
  assert.deepEqual([mp3.ok, mp3.width, mp3.durationMs], [true, null, 61_000], 'cover art is allowed');
  const wav = probeVerdict('wav', probe('wav', [{ codec_type: 'audio', codec_name: 'pcm_s24le' }], 3));
  assert.equal(wav.ok, true);
  assert.equal(probeVerdict('webm', probe('matroska,webm', [{ codec_type: 'video', codec_name: 'vp9', width: 1280, height: 720 }, { codec_type: 'audio', codec_name: 'opus' }], 8)).ok, true);
});

test('103 probe verdict: polyglots, wrong containers, odd streams and broken shapes are rejected', () => {
  const v = (format, report) => probeVerdict(format, report).problems;
  // A "JPEG" that ffprobe reads as something else (polyglot / renamed).
  assert.ok(v('jpeg', probe('png_pipe', [{ codec_type: 'video', codec_name: 'png', width: 10, height: 10 }])).includes('container_mismatch'));
  assert.ok(v('jpeg', probe('image2', [{ codec_type: 'video', codec_name: 'png', width: 100, height: 100 }])).includes('codec_not_allowed'));
  assert.ok(v('png', probe('png_pipe', [{ codec_type: 'video', codec_name: 'png', width: 8, height: 4000 }])).includes('dimensions_out_of_range'));
  assert.ok(v('png', probe('png_pipe', [{ codec_type: 'video', codec_name: 'png', width: 20000, height: 100 }])).includes('dimensions_out_of_range'));
  assert.ok(v('mp4', probe('mov,mp4,m4a,3gp,3g2,mj2', [{ codec_type: 'audio', codec_name: 'aac' }], 5)).includes('no_media_stream'));
  assert.ok(v('mp4', probe('mov,mp4,m4a,3gp,3g2,mj2', [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }, { codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }], 5)).includes('too_many_streams'));
  assert.ok(v('mp4', probe('mov,mp4,m4a,3gp,3g2,mj2', [{ codec_type: 'video', codec_name: 'mjpeg', width: 640, height: 360 }], 5)).includes('codec_not_allowed'));
  assert.ok(v('mp4', probe('mov,mp4,m4a,3gp,3g2,mj2', [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }, { codec_type: 'attachment', codec_name: 'ttf' }], 5)).includes('unexpected_stream'));
  assert.ok(v('mp4', probe('mov,mp4,m4a,3gp,3g2,mj2', [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }])).includes('duration_out_of_range'));
  assert.ok(v('mp4', probe('mov,mp4,m4a,3gp,3g2,mj2', [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }], 0.05)).includes('duration_out_of_range'));
  assert.ok(v('webm', probe('mov,mp4,m4a,3gp,3g2,mj2', [{ codec_type: 'video', codec_name: 'vp9', width: 640, height: 360 }], 5)).includes('container_mismatch'));
  assert.ok(v('wav', probe('wav', [{ codec_type: 'audio', codec_name: 'adpcm_ms' }], 5)).includes('codec_not_allowed'));
  assert.ok(v('mp3', probe('mp3', [{ codec_type: 'audio', codec_name: 'mp3' }, { codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }], 5)).includes('too_many_streams'));
  assert.deepEqual(v('jpeg', {}), ['container_mismatch', 'no_media_stream', 'dimensions_out_of_range']);
});
