import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automaticTransport } from '../../../../src/infrastructure/external/cub/automatic_transport';
import { nativeTransport } from '../../../../src/infrastructure/external/cub/cub_request';
import { fetchTransport } from '../../../../src/infrastructure/external/cub/fetch_transport';
import { DirectUnavailable } from '../../../../src/infrastructure/external/cub/cub_transport';
import { sourcePause } from '../../../../src/infrastructure/external/cub/source_pause';
import { cubRatings } from '../../../../src/infrastructure/external/cub/ratings_source';
import { retryAfter } from '../../../../src/infrastructure/external/cub/retry_after';
import { key } from '../../../fixtures/builders/media';
import { settle } from '../../../fixtures/fakes/manual_scheduler';

test('a late direct failure never hands an expired deadline to the host', async () => {
  const now = Date.now;
  let time = 0, hosts = 0;
  try {
    Date.now = () => time;
    const run = automaticTransport({ direct: async () => { time = 6001; throw new DirectUnavailable(); },
      native: async () => { hosts++; }, useHost: () => false, fallback() {} });
    await assert.rejects(run('fixture'), { kind: 'timeout' });
    assert.equal(hosts, 0);
  } finally { Date.now = now; }
});

test('missing browser capabilities, refusal of cancellation and rejection after abort are isolated', async () => {
  assert.equal(fetchTransport({ get fetch(): typeof fetch { throw Error('denied'); }, Request, AbortController }), undefined);
  const broken = fetchTransport({ fetch, Request, AbortController: class extends AbortController {
    constructor() { super(); throw Error('broken'); }
  } })!;
  await assert.rejects(broken('fixture'), DirectUnavailable);
  let starts = 0;
  const direct = fetchTransport({ AbortController, Request, fetch: async (_url, init) => {
    starts++;
    return new Promise<Response>((_, fail) => init!.signal!.addEventListener('abort', () => fail(Error('after stop'))));
  } })!;
  await assert.rejects(direct('fixture', () => { throw Error('closed'); }), { kind: 'cancelled' });
  let cancel!: () => void;
  const active = direct('fixture', stop => { cancel = stop; return () => {}; });
  cancel();
  await assert.rejects(active, { kind: 'cancelled' });
  await settle();
  assert.equal(starts, 1);
});

test('a native response with a hostile field probe and a 429 without header metadata stay typed', async () => {
  const response = new Proxy({}, { has() { throw Error('unreadable'); } });
  const run = nativeTransport(() => ({ native(url, ok, fail) {
    if (url === 'bad') ok(response);
    else fail({ status: 429 });
  } }));
  await assert.rejects(run('bad'), { kind: 'malformed' });
  await assert.rejects(run('limited'), { kind: 'rate_limited', waitMs: undefined });
  const now = Date.UTC(2026, 11, 17);
  assert.equal(retryAfter('Thu Dec 17 00:01:00 2026', now), 60000);
  assert.equal(retryAfter('Thu, 17 Foo 2026 00:00:00 GMT', now), undefined);
});

test('a programming error constructing the request is not classified as a missing API key', async () => {
  const source = cubRatings({ domain: () => 'cub.test', apiKey: () => 'test', language: () => 'en',
    createRequest() { throw Error('unexpected'); } });
  const media = new Proxy(key('movie', 2), { get() { throw Error('invalid identity'); } });
  await assert.rejects(source.fetch(media), /invalid identity/);
});

test('a handoff waiting for the thirteenth token can be cancelled twice, including failed registration', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(performance, 'now');
  Object.defineProperty(performance, 'now', { value: () => 1, configurable: true });
  try {
    const run = sourcePause(() => {}, () => {});
    for (let index = 0; index < 11; index++) await run(async () => 'ok');
    let cancel!: () => void;
    const pending = run(handoff => handoff(async () => 'unexpected'), stop => { cancel = stop; return () => {}; });
    await settle();
    cancel(); cancel();
    await assert.rejects(pending, { kind: 'cancelled' });
    await assert.rejects(run(async () => 'unexpected', () => { throw Error('expired'); }), { kind: 'cancelled' });
  } finally {
    if (descriptor) Object.defineProperty(performance, 'now', descriptor);
    else Reflect.deleteProperty(performance, 'now');
  }
});

test('a stale cooldown timer cannot revive a cancelled waiter', async () => {
  const pause = sourcePause(() => {}, () => {});
  const { Throttled } = await import('../../../../src/infrastructure/external/cub/retry_after');
  await assert.rejects(pause(async () => { throw new Throttled(10000); }), { kind: 'rate_limited' });
  const original = globalThis.setTimeout;
  let resume!: () => void, stop!: () => void;
  let attempts = 0;
  try {
    Object.assign(globalThis, { setTimeout(handler: () => void) { resume = handler; return 0; } });
    const pending = pause(async () => { attempts++; }, cancel => { stop = cancel; return () => {}; });
    stop();
    resume();
    await assert.rejects(pending, { kind: 'cancelled' });
    assert.equal(attempts, 0);
  } finally { globalThis.setTimeout = original; }
});
