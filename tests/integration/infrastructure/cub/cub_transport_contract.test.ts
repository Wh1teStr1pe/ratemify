import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RatingsSourceError, type RatingsSource } from '../../../../src/application/ports/external/ratings_source';
import { automaticTransport } from '../../../../src/infrastructure/external/cub/automatic_transport';
import { DirectUnavailable } from '../../../../src/infrastructure/external/cub/cub_transport';
import { Throttled } from '../../../../src/infrastructure/external/cub/retry_after';
import { nativeTransport } from '../../../../src/infrastructure/external/cub/cub_request';
import { fetchTransport } from '../../../../src/infrastructure/external/cub/fetch_transport';
import { cubRatings } from '../../../../src/infrastructure/external/cub/ratings_source';
import { key, scores } from '../../../fixtures/builders/media';
import { settle } from '../../../fixtures/fakes/manual_scheduler';

const movie = key('movie', 42);
const options = { domain: () => 'cub.example', apiKey: () => 'fixture', language: () => 'ru' };
type TestFetch = (url: string, signal: AbortSignal) => Promise<Response>;

function source(fetch: TestFetch, allowHost = true) {
  const calls: string[] = [];
  const connection = { ...options, createRequest: () => ({
    native(_url: string, reply: (value: unknown) => void, failure: () => void) {
      calls.push('host');
      if (allowHost) reply({ id: 42, imdb_rating: 7 });
      else failure();
    },
  }) };
  const direct = fetchTransport({ AbortController, Request, fetch: async (url, init) => {
    calls.push('direct');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.referrerPolicy, 'no-referrer');
    return fetch(url instanceof Request ? url.url : url.toString(), init!.signal!);
  } });
  const transport = automaticTransport({ direct, native: nativeTransport(connection.createRequest),
    fallback: () => calls.push('fallback'), useHost: () => false });
  return { ratings: cubRatings(connection, transport), calls };
}

test('simultaneous blocked requests choose the host once per session and report the switch once', async () => {
  const blocked = async () => { throw new TypeError('CORS'); };
  const { ratings, calls } = source(blocked);
  assert.deepEqual(await Promise.all([ratings.fetch(movie), ratings.fetch(key('tv', 42))]), [scores(7), scores(7)]);
  assert.deepEqual(await ratings.fetch(movie), scores(7));
  assert.deepEqual(calls, ['direct', 'direct', 'fallback', 'host', 'host', 'host']);
  const next = source(async () => Response.json({ id: 42, kp_rating: 8 }));
  assert.deepEqual(await next.ratings.fetch(movie), scores(null, 8));
  assert.deepEqual(next.calls, ['direct']);
});

test('a failed fallback reports a typed error without forwarding the URL', async () => {
  const { ratings, calls } = source(async url => { throw new TypeError(url); }, false);
  await assert.rejects(ratings.fetch(movie), (e: unknown) =>
    e instanceof RatingsSourceError && e.code() === 'ratings_source.transport' && !JSON.stringify(e).includes('fixture'));
  assert.deepEqual(calls, ['direct', 'fallback', 'host']);
});

test('cancellation while parsing a body prevents late completion and any fallback', async () => {
  let finish!: () => void;
  let abort!: () => void;
  let requestSignal!: AbortSignal;
  const { ratings, calls } = source(async (_url, signal) => {
    requestSignal = signal;
    const response = Response.json({});
    response.json = async () => {
      await new Promise<void>(resolve => { finish = resolve; });
      return { id: 42, imdb_rating: 8 };
    };
    return response;
  });
  const pending = ratings.fetch(movie, stop => { abort = stop; return () => calls.push('detach'); });
  await settle();
  abort();
  abort();
  finish();
  await assert.rejects(pending, { kind: 'cancelled' });
  assert.equal(requestSignal.aborted, true);
  assert.deepEqual(calls, ['direct', 'detach']);
});

test('a browser AbortError never replays the operation through Lampa', async () => {
  const { ratings, calls } = source(async () => { throw new DOMException('Stopped', 'AbortError'); });
  await assert.rejects(ratings.fetch(movie), { kind: 'cancelled' });
  assert.deepEqual(calls, ['direct']);
});

test('a successful direct request uses the canonical query and validates identity before returning', async () => {
  let target = '';
  const { ratings, calls } = source(async url => { target = url; return Response.json({ id: 43, imdb_rating: 9 }); });
  await assert.rejects(ratings.fetch(movie), { kind: 'mismatch' });
  assert.match(target, /^https:\/\/tmdb\.cub\.example\/3\/movie\/42\?api_key=fixture&append_to_response=/);
  assert.deepEqual(calls, ['direct']);
});

for (const route of ['direct', 'native'] as const) {
  test(route + ' CUB fulfills the ratings contract for complete, empty and failed responses', async () => {
    for (const kind of ['complete', 'empty', 'failure']) {
      const body = kind === 'complete' ? { id: 42, imdb_rating: 8, kp_rating: 7 } : { id: 42 };
      const host = { ...options, createRequest: () => ({
        native(_url: string, ok: (data: unknown) => void, fail: () => void) { if (kind === 'failure') fail(); else ok(body); },
      }) };
      const ratings: RatingsSource = route === 'native' ? cubRatings(host)
        : source(async () => kind === 'failure' ? new Response(null, { status: 500 }) : Response.json(body)).ratings;
      if (kind === 'failure') await assert.rejects(ratings.fetch(movie), { kind: 'transport' });
      else assert.deepEqual(await ratings.fetch(movie), kind === 'empty' ? scores() : scores(8, 7));
    }
  });
}

test('HTTP error streams are interrupted before the caller can reuse their slots', async () => {
  let open = 0;
  let peak = 0;
  const { ratings, calls } = source(async (_url, signal) => {
    peak = Math.max(peak, ++open);
    signal.addEventListener('abort', () => { open--; });
    return new Response(new ReadableStream(), { status: 503 });
  });
  const attempt = () => assert.rejects(ratings.fetch(movie), { kind: 'transport' });
  await Promise.all([attempt(), attempt()]);
  await Promise.all([attempt(), attempt()]);
  assert.deepEqual({ peak, open, calls }, { peak: 2, open: 0, calls: Array(4).fill('direct') });
});

test('one diagnostic per proxy settings outage and recovery without reloading the session', async () => {
  let broken = true;
  const log: string[] = [];
  const request = automaticTransport({
    direct: async () => { log.push('direct'); }, native: async () => { log.push('host'); },
    useHost() { if (broken) throw new Error('confidential'); return false; },
    fallback: () => log.push('fallback'),
  });
  await request('test');
  await request('test');
  broken = false;
  await request('test');
  broken = true;
  await request('test');
  assert.deepEqual(log, ['fallback', 'host', 'host', 'direct', 'fallback', 'host']);
});

test('a concurrent direct failure cannot bypass another title’s 429 via a native retry', async () => {
  let hosts = 0;
  let reject!: () => void;
  const direct = fetchTransport({ AbortController, Request, fetch: async input => {
    if (input === 'limited') return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    return new Promise<Response>((_, no) => { reject = () => no(new TypeError('network')); });
  } });
  const request = automaticTransport({ direct, useHost: () => false, fallback() {}, native: async () => { hosts++; } });
  const second = request('second');
  await assert.rejects(request('limited'), { kind: 'rate_limited' });
  reject();
  await assert.rejects(second, { kind: 'rate_limited' });
  assert.equal(hosts, 0);
});

test('native status metadata, when available, carries an isolated 429 delay', async () => {
  const request = nativeTransport(() => ({
    native(_url, _ok, fail) { fail({ status: 429, getResponseHeader: () => '15' }); },
  }));
  await assert.rejects(request('ignored'), { kind: 'rate_limited', waitMs: 15000 });
});

test('synchronous cancellation detaches the registration returned after the stop call', async () => {
  const { ratings, calls } = source(async () => Response.json({ id: 42 }));
  let detached = 0;
  await assert.rejects(ratings.fetch(movie, stop => {
    stop();
    return () => { detached++; };
  }), { kind: 'cancelled' });
  assert.deepEqual([detached, calls], [1, []]);
});

test('a native payload with a callable then cannot bypass the deadline or run host code', async () => {
  let invoked = false;
  const transport = nativeTransport(() => ({
    native(_url, done) { done({ then() { invoked = true; } }); },
  }));
  const outcome = await Promise.race([
    transport('fixture', undefined, 20).then(() => 'accepted', (error: RatingsSourceError) => error.kind),
    new Promise(resolve => setTimeout(() => resolve('stalled'), 100)),
  ]);
  assert.deepEqual([outcome, invoked], ['malformed', false]);
});

test('a broken cancellation detacher cannot strand an already completed response', async () => {
  const { ratings } = source(async () => Response.json({ id: 42, imdb_rating: 8 }));
  const outcome = await Promise.race([
    ratings.fetch(movie, () => () => { throw new Error('already detached'); }),
    new Promise(resolve => setTimeout(() => resolve('stalled'), 100)),
  ]);
  assert.deepEqual(outcome, scores(8));
});

test('reset between direct failure and native admission prevents the handoff', async () => {
  let reset = false, calls = 0;
  const direct = fetchTransport({ AbortController, Request, fetch: async () => { throw new TypeError('connection failed'); } });
  const request = automaticTransport({
    direct, useHost: () => false,
    fallback() { queueMicrotask(() => { reset = true; }); },
    native: async () => { calls++; },
  });
  await assert.rejects(request('fixture', stop => {
    if (reset) stop();
    return () => {};
  }), { kind: 'cancelled' });
  assert.equal(calls, 0);
});

test('synchronous cancellation of a source pause releases the waiting registration', async () => {
  const request = automaticTransport({
    direct: undefined, useHost: () => false, fallback() {},
    native: nativeTransport(() => ({ native(_url, _ok, fail) {
      fail({ status: 429, getResponseHeader: () => '10' });
    } })),
  });
  await assert.rejects(request('first'), { kind: 'rate_limited' });
  let released = 0;
  await assert.rejects(request('waiting', stop => { stop(); return () => { released++; }; }), { kind: 'cancelled' });
  assert.equal(released, 1);
});

test('a 429 received between handoff admission and dispatch prevents the native request', async () => {
  const events: string[] = [];
  const request = automaticTransport({
    direct: async url => { throw url === 'limited' ? new Throttled(60000) : new DirectUnavailable(); },
    native: async () => { events.push('native'); },
    useHost: () => false,
    fallback: () => events.push('fallback'),
    rateLimited: () => events.push('pause'),
  });
  const limited = request('limited');
  const sibling = request('sibling');
  await Promise.all([limited, sibling].map(result => assert.rejects(result, { kind: 'rate_limited' })));
  assert.deepEqual(events, ['fallback', 'pause']);
});
