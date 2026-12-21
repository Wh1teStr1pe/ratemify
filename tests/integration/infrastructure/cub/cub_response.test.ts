import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cubRatings, type CubRequest } from '../../../../src/infrastructure/external/cub/ratings_source';

const cubRatingsOf = (domain: () => string, apiKey: () => string, language: () => unknown, createRequest: () => CubRequest) =>
  cubRatings({ domain, apiKey, language, createRequest });
import type { MediaKey } from '../../../../src/domain/value_objects/media_key';
import { key } from '../../../fixtures/builders/media';
import { RatingsSourceError } from '../../../../src/application/ports/external/ratings_source';

function lookup(payload: unknown) {
  const source = cubRatingsOf(() => 'cub.example', () => 'test', () => 'ru', () => ({
    native(_url, success) { success(payload); },
  }));
  return source.fetch(key('movie', '42'));
}

function requestedUrl(language: unknown, media: MediaKey = key('movie', '42')) {
  let url = '';
  const source = cubRatingsOf(() => 'cub.example', () => 'k y', () => language, () => ({
    native(target, success) { url = target; success({ id: media.id }); },
  }));
  return source.fetch(media).then(() => url);
}

const details = 'append_to_response=content_ratings,release_dates,external_ids,keywords,alternative_titles,images';

test('CUB is asked with the detail query that Lampa sends for the same title', async () => {
  assert.equal(await requestedUrl('ru'),
    'https://tmdb.cub.example/3/movie/42?api_key=k%20y&' + details + '&include_image_language=ru,en,null&language=ru');
  assert.equal(await requestedUrl('pt-BR', key('tv', '7')),
    'https://tmdb.cub.example/3/tv/7?api_key=k%20y&' + details + '&include_image_language=pt,en,null&language=pt-BR');
  assert.equal(await requestedUrl('en'),
    'https://tmdb.cub.example/3/movie/42?api_key=k%20y&' + details + '&include_image_language=en,null&language=en');
});

test('CUB falls back to English for a missing or malformed TMDB language', async () => {
  for (const language of ['', null, 'ru&x=1', 42, ['ru'], { toString: () => 'ru' }]) {
    assert.match(await requestedUrl(language), /&include_image_language=en,null&language=en$/);
  }
});

test('CUB rejects malformed or different IDs even if coercion would match the movie', async () => {
  for (const id of [[42], {}, null, false, 43, '042']) {
    await assert.rejects(lookup({ id, imdb_rating: 9 }), { name: 'RatingsSourceError', kind: 'mismatch' });
  }
  for (const payload of [null, 'text', { imdb_rating: 9 }]) {
    await assert.rejects(lookup(payload), { name: 'RatingsSourceError', kind: 'malformed' });
  }
});

test('CUB reports a missing host, a host failure and a thrown request as typed failures', async () => {
  const fetch = (domain: string, request: Partial<CubRequest>) =>
    cubRatingsOf(() => domain, () => 'test', () => 'ru', () => ({ native() {}, ...request })).fetch(key('movie', '42'));
  await assert.rejects(fetch('', {}), { kind: 'not_configured' });
  await assert.rejects(fetch('cub.example', { native(_url, _success, failure) { failure(); } }), { kind: 'transport' });
  await assert.rejects(fetch('cub.example', { native() { throw new Error('bridge'); } }), { kind: 'transport' });
  const failingHost = cubRatingsOf(() => 'cub.example', () => 'test', () => 'ru', () => { throw new TypeError('Reguest is not a constructor'); });
  await assert.rejects(failingHost.fetch(key('movie', '42')), { name: 'RatingsSourceError', kind: 'transport' });
  const missingDomain = cubRatingsOf(() => { throw new TypeError('no manifest'); }, () => 'test', () => 'ru', () => ({ native() {} }));
  await assert.rejects(missingDomain.fetch(key('movie', '42')), { name: 'RatingsSourceError', kind: 'not_configured' });
  const missingLanguage = cubRatingsOf(() => 'cub.example', () => 'test', () => { throw new TypeError('no storage'); }, () => ({ native() {} }));
  await assert.rejects(missingLanguage.fetch(key('movie', '42')), { name: 'RatingsSourceError', kind: 'not_configured' });
});

test('a CUB setting that cannot be read keeps the reason for diagnostics', async () => {
  const unreadable = new TypeError('no manifest');
  const missingDomain = cubRatingsOf(() => { throw unreadable; }, () => 'test', () => 'ru', () => ({ native() {} }));
  await assert.rejects(missingDomain.fetch(key('movie', '42')), { kind: 'not_configured', reason: unreadable });
});

test('CUB accepts matching string and number IDs and distinguishes missing scores from failures', async () => {
  assert.deepEqual(await lookup({ id: 42, kp_rating: 8 }), { imdb: null, kp: '8.0' });
  assert.deepEqual(await lookup({ id: '42' }), { imdb: null, kp: null });
});

test('a plain TMDB response without rating fields is a lookup with no scores', async () => {
  assert.deepEqual(await lookup({ id: 42, title: 'Plain TMDB', vote_average: 7.1 }), { imdb: null, kp: null });
});

const film: MediaKey = key('movie', '42');
const answering = (url: (target: string) => void = () => {}) => () => ({ native(target: string, success: (data: unknown) => void) { url(target); success({ id: 42 }); } });

test('an empty API key and malformed hosts are not configured', async () => {
  await assert.rejects(cubRatingsOf(() => 'cub.example', () => '', () => 'ru', answering()).fetch(film), { kind: 'not_configured' });
  for (const host of ['cub', 'a..b', '-x.y', 'x.y.']) {
    await assert.rejects(cubRatingsOf(() => host, () => 'k', () => 'ru', answering()).fetch(film), { kind: 'not_configured' });
  }
});

test('an underscore language variant is kept', async () => {
  let url = '';
  await cubRatingsOf(() => 'cub.example', () => 'k', () => 'pt_BR', answering(target => { url = target; })).fetch(film);
  assert.match(url, /&language=pt_BR$/);
});

// Shortens the adapter's deadlines so the test does not wait six seconds.
async function withShortTimers(run: (wait: (ms: number) => Promise<void>) => Promise<void>) {
  const real = globalThis.setTimeout;
  const wait = (ms: number) => new Promise<void>(resolve => real(resolve, ms));
  (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms: number) => real(fn, Math.min(ms, 20))) as typeof setTimeout;
  try { await run(wait); } finally { globalThis.setTimeout = real; }
}

test('the CUB deadline frees the caller with a typed timeout and cleans up the host request', async () => {
  const calls: string[] = [];
  const source = cubRatingsOf(() => 'cub.example', () => 'k', () => 'ru',
    () => ({ native() {}, timeout(ms) { calls.push('timeout ' + ms); }, clear() { calls.push('clear'); } }));
  await withShortTimers(async wait => {
    await assert.rejects(source.fetch(film), { kind: 'timeout' });
    await wait(10);
  });
  assert.deepEqual(calls, ['timeout 5000', 'clear']);
});

test('a finished CUB request is not cleaned up by a late deadline', async () => {
  const cleared: string[] = [];
  const source = cubRatingsOf(() => 'cub.example', () => 'k', () => 'ru',
    () => ({ native(_url, success) { success({ id: 42 }); }, clear() { cleared.push('clear'); } }));
  await withShortTimers(async wait => { await source.fetch(film); await wait(60); });
  assert.deepEqual(cleared, []);
});

test('the request is made with a null body and JSON data type', async () => {
  let seen: unknown[] = [];
  const source = cubRatings({ domain: () => 'cub.example', apiKey: () => 'k', language: () => 'ru', createRequest: () => ({
    native(...args: unknown[]) { seen = args; (args[1] as (raw: unknown) => void)({ id: 42 }); },
  } as never) });
  await source.fetch(film);
  assert.deepEqual([seen[3], seen[4]], [null, { dataType: 'json' }]);
});

test('a throwing request keeps the host error as the cause', async () => {
  const cause = new Error('bridge');
  const source = cubRatings({ domain: () => 'cub.example', apiKey: () => 'k', language: () => 'ru', createRequest: () => ({ native() { throw cause; } }) });
  await assert.rejects(source.fetch(film), (error: unknown) => error instanceof RatingsSourceError && error.reason === cause);
});

test('a failed request does not run host cleanup at the deadline afterwards', async () => {
  const real = globalThis.setTimeout;
  const cleared: string[] = [];
  globalThis.setTimeout = ((handler: () => void, ms?: number) => real(handler, ms === 6000 ? 30 : ms)) as typeof setTimeout;
  try {
    const source = cubRatings({ domain: () => 'cub.example', apiKey: () => 'k', language: () => 'ru', createRequest: () => ({
      native(_url: string, _ok: unknown, failure: () => void) { failure(); }, clear() { cleared.push('clear'); },
    }) as never });
    await assert.rejects(source.fetch(film), { kind: 'transport' });
    await new Promise(resolve => real(resolve, 120));
  } finally { globalThis.setTimeout = real; }
  assert.deepEqual(cleared, []);
});

test('the CUB deadline is 6 seconds', async () => {
  const delays: (number | undefined)[] = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((handler: () => void, ms?: number) => { delays.push(ms); return real(handler, 0); }) as typeof setTimeout;
  try {
    const source = cubRatings({ domain: () => 'cub.example', apiKey: () => 'k', language: () => 'ru', createRequest: () => ({ native() {} }) });
    await source.fetch(film).catch(() => {});
  } finally { globalThis.setTimeout = real; }
  assert.deepEqual(delays, [6000]);
});

test('a language is two letters with an optional region, matched from its start', async () => {
  for (const language of ['xru', 'russian', 'ru-', 'ru-RUS']) {
    assert.match(await requestedUrl(language), /&include_image_language=en,null&language=en$/, language);
  }
  assert.match(await requestedUrl('RU'), /&include_image_language=RU,en,null&language=RU$/);
  assert.match(await requestedUrl('pt_BR'), /&include_image_language=pt,en,null&language=pt_BR$/);
});

test('a host may use capital letters and hyphens between its labels', async () => {
  for (const host of ['CUB.Example', 'my-cub.example']) {
    let url = '';
    await cubRatingsOf(() => host, () => 'k', () => 'ru', answering(target => { url = target; })).fetch(film);
    assert.ok(url.startsWith('https://tmdb.' + host + '/3/movie/'), host);
  }
});

test('a throwing host field is contained as a typed malformed response', async () => {
  await assert.rejects(lookup({ get id() { throw new Error('host field'); } }), { kind: 'malformed' });
});
