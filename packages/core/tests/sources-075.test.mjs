import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isSourceKeyRef,
  nextSourceFetch,
  parseSourceInput,
  parseSourceUrl,
  sourceDto,
  SourceValidationError,
} from '../dist/sources.js';

const base = {
  name: 'NASA Earth Observatory',
  kind: 'rss',
  baseUrl: 'https://earthobservatory.nasa.gov/feeds/earth-observatory.rss',
  usageTerms: 'NASA imagery and text: public domain unless noted; credit NASA.',
};
const fields = (fn) => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof SourceValidationError);
    return error.fields;
  }
  assert.fail('expected SourceValidationError');
};

test('075: a minimal RSS source gets safe defaults', () => {
  const s = parseSourceInput(base);
  assert.deepEqual(s, {
    ...base,
    apiKeyRef: null,
    active: false,
    fetchIntervalMinutes: 360,
  });
});

test('075: key references are names, never values', () => {
  for (const ok of ['BDA_SOURCE_NASA_API_KEY', 'BDA_SOURCE_X', 'BDA_SOURCE_NOAA_2']) {
    assert.ok(isSourceKeyRef(ok), ok);
  }
  for (const bad of [
    'DEMO_KEY',
    ['sk', '-live-4f9a8b7c6d5e4f3a2b1c'].join(''),
    ['AI', 'za', 'SyD-EXAMPLEONLYnotarealkey000000'].join(''),
    'bda_source_nasa',
    'BDA_SOURCE_',
    'BDA_SOURCE__X',
    'BDA_SOURCE_NASA KEY',
    'BDA_SOURCE_' + 'A'.repeat(60),
    // built at runtime so the 030 secret scanner sees no token-shaped literal
    ['gh', 'p_', '0123456789abcdefghijklmnopqrstuvwxyz'].join(''),
  ]) {
    assert.equal(isSourceKeyRef(bad), false, bad);
    assert.deepEqual(
      fields(() => parseSourceInput({ ...base, apiKeyRef: bad })),
      ['apiKeyRef'],
    );
  }
});

test('075: unknown fields such as a raw apiKey are refused', () => {
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, apiKey: 'secret-value' })),
    ['unknownField'],
  );
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, password: 'x' })),
    ['unknownField'],
  );
});

test('075: URLs may not carry credentials', () => {
  for (const url of [
    'https://user:pw@example.org/feed',
    'https://api.example.org/v1?api_key=abc',
    'https://api.example.org/v1?apikey=abc',
    'https://api.example.org/v1?token=abc',
    'https://api.example.org/v1?access_token=abc',
    'https://api.example.org/v1?Signature=abc',
  ]) {
    assert.deepEqual(parseSourceUrl(url), { error: 'baseUrlCredential' }, url);
  }
  for (const url of [
    'ftp://example.org/x',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'nope',
    '',
  ]) {
    assert.deepEqual(parseSourceUrl(url), { error: 'baseUrl' }, url);
  }
  assert.deepEqual(parseSourceUrl(' https://www.noaa.gov/rss?topic=ocean#top '), {
    url: 'https://www.noaa.gov/rss?topic=ocean',
  });
});

test('075: an active API source needs a key reference', () => {
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, kind: 'api', active: true })),
    ['apiKeyRefMissing'],
  );
  const ok = parseSourceInput({
    ...base,
    kind: 'api',
    active: true,
    apiKeyRef: 'BDA_SOURCE_NASA_API_KEY',
  });
  assert.equal(ok.apiKeyRef, 'BDA_SOURCE_NASA_API_KEY');
  // patch path: activating a stored API source without reference is refused
  const stored = parseSourceInput({ ...base, kind: 'api' });
  assert.deepEqual(
    fields(() => parseSourceInput({ active: true }, stored)),
    ['apiKeyRefMissing'],
  );
  assert.deepEqual(parseSourceInput({ fetchIntervalMinutes: 60 }, stored), {
    fetchIntervalMinutes: 60,
  });
});

test('075: interval, name and usage terms are bounded', () => {
  for (const v of [14, 10081, 30.5, '60', null]) {
    assert.deepEqual(
      fields(() => parseSourceInput({ ...base, fetchIntervalMinutes: v })),
      ['fetchIntervalMinutes'],
    );
  }
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, name: '  ' })),
    ['name'],
  );
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, name: 'a\nb' })),
    ['name'],
  );
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, usageTerms: '' })),
    ['usageTerms'],
  );
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, kind: 'scrape' })),
    ['kind'],
  );
  assert.deepEqual(
    fields(() => parseSourceInput({ ...base, active: 'yes' })),
    ['active'],
  );
});

test('075: the DTO exposes only the key reference name and its status', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  const row = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'X',
    kind: 'api',
    baseUrl: 'https://api.example.org/',
    apiKeyRef: 'BDA_SOURCE_X_KEY',
    active: true,
    fetchIntervalMinutes: 60,
    usageTerms: 'terms',
    lastSuccessAt: null,
    createdAt: now,
    updatedAt: now,
    apiKeyValue: 'MUST-NOT-LEAK',
  };
  const dto = sourceDto(row);
  assert.deepEqual(dto.apiKey, { status: 'referenced', ref: 'BDA_SOURCE_X_KEY' });
  assert.ok(!JSON.stringify(dto).includes('MUST-NOT-LEAK'));
  assert.deepEqual(Object.keys(dto).sort(), [
    'active',
    'apiKey',
    'baseUrl',
    'createdAt',
    'fetchIntervalMinutes',
    'id',
    'kind',
    'lastSuccessAt',
    'name',
    'updatedAt',
    'usageTerms',
  ]);
  // a malformed stored reference is not echoed
  assert.deepEqual(sourceDto({ ...row, apiKeyRef: 'raw-secret' }).apiKey, {
    status: 'none',
    ref: null,
  });
});

test('075: next fetch follows the interval and only for active sources', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  assert.equal(
    nextSourceFetch({ active: false, fetchIntervalMinutes: 60, lastSuccessAt: null }, now),
    null,
  );
  assert.equal(
    nextSourceFetch({ active: true, fetchIntervalMinutes: 60, lastSuccessAt: null }, now),
    now,
  );
  assert.equal(
    nextSourceFetch(
      { active: true, fetchIntervalMinutes: 60, lastSuccessAt: '2026-12-13T09:30:00Z' },
      now,
    ).toISOString(),
    '2026-12-13T10:30:00.000Z',
  );
  assert.equal(
    nextSourceFetch(
      { active: true, fetchIntervalMinutes: 60, lastSuccessAt: '2026-12-13T07:00:00Z' },
      now,
    ).toISOString(),
    now.toISOString(),
  );
});
