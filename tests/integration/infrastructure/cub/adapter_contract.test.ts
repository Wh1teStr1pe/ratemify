import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindCancellation, checkAdmission } from '../../../../src/infrastructure/external/cub/cancellation';
import { nativeTransport } from '../../../../src/infrastructure/external/cub/cub_request';
import { fetchTransport } from '../../../../src/infrastructure/external/cub/fetch_transport';
import { cubRatings } from '../../../../src/infrastructure/external/cub/ratings_source';
import { key } from '../../../fixtures/builders/media';
import { retryAfter } from '../../../../src/infrastructure/external/cub/retry_after';

test('native admission checks cancellation and detaches the guard exactly once', () => {
  let total = 0;
  checkAdmission(() => () => { total++; });
  assert.equal(total, 1);
  assert.throws(() => checkAdmission(stop => { stop(); return () => { total++; }; }), { kind: 'cancelled' });
  assert.equal(total, 2);
  assert.throws(() => checkAdmission(() => { throw Error('registration failed'); }), { kind: 'cancelled' });
  const binding = bindCancellation(() => () => { total++; }, () => {});
  binding.attach();
  binding.release();
  binding.release();
  assert.equal(total, 3);
});

test('both transports preserve Retry-After and a native failure cannot be promoted by headers alone', async () => {
  const direct = fetchTransport({ Request, AbortController, fetch: async (_url, init) => {
    assert.equal(init?.cache, 'no-store');
    return new Response(null, { status: 429, headers: { 'Retry-After': '37' } });
  } })!;
  const native = nativeTransport(() => ({ native(url, _ok, fail) {
    fail({ status: Number(url), getResponseHeader: (name: string) => name === 'Retry-After' ? '37' : null });
  } }));
  for (const run of [native, direct]) await assert.rejects(run('429'), { kind: 'rate_limited', waitMs: 37000 });
  await assert.rejects(native('500'), { kind: 'transport' });
});

test('invalid direct JSON and an aborted body retain distinct failures', async () => {
  const direct = fetchTransport({ Request, AbortController, fetch: async url => {
    const response = new Response('invalid');
    if (url === 'cancel') response.json = async () => { throw new DOMException('Stopped', 'AbortError'); };
    return response;
  } })!;
  await assert.rejects(direct('parse'), { kind: 'malformed' });
  await assert.rejects(direct('cancel'), { kind: 'cancelled' });
});

test('partial browser APIs never advertise physical cancellation', () => {
  for (const override of [{ fetch: null }, { AbortController: null }, { AbortController: { prototype: { abort() {} } } }, { AbortController: class {} }, { Request: class {} }]) {
    const host = Object.assign({ fetch, Request, AbortController }, override);
    assert.equal(fetchTransport(host as Parameters<typeof fetchTransport>[0]), undefined);
  }
});

test('native transport passes JSON values through and rejects functions carrying executable thenables', async () => {
  for (const value of [null, 0, 'body', false]) {
    const run = nativeTransport(() => ({ native(_url, ok) { ok(value); } }));
    assert.equal(await run('title'), value);
  }
  const callback = Object.assign(() => {}, { then(resolve: (value: string) => void) { resolve('unsafe'); } });
  const run = nativeTransport(() => ({ native(_url, ok) { ok(callback); } }));
  await assert.rejects(run('title'), { kind: 'malformed' });
});

test('the absolute Retry-After deadline must fit in a safe integer', () => {
  assert.equal(retryAfter('1', Number.MAX_SAFE_INTEGER - 1000), 1000);
  assert.equal(retryAfter('1', Number.MAX_SAFE_INTEGER - 999), undefined);
});

test('a native fallback that fails during construction retains the actual host failure', async () => {
  const cause = new TypeError('bridge unavailable');
  const native = nativeTransport(() => { throw cause; });
  await assert.rejects(native('title'), { kind: 'transport', reason: cause });
});

test('callable host objects are neither JSON titles nor HTTP throttling responses', async () => {
  const object = Object.assign(() => {}, { id: 42, imdb_rating: 8, status: 429 });
  const source = cubRatings({
    apiKey: () => 'fixture', language: () => 'en', domain: () => 'cub.example',
    createRequest: () => ({ native(_url, ok) { ok(object); } }),
  });
  await assert.rejects(source.fetch(key('movie', 42)), { kind: 'malformed' });
  const run = nativeTransport(() => ({ native(_url, _ok, fail) { fail(object); } }));
  await assert.rejects(run('title'), { kind: 'transport' });
});

test('partial legacy dates are never valid response headers', () => {
  for (const header of ['ThuThursday, 17-Dec-26 00:01:00 GMT', 'Thursday, 17-Dec-26 00:01:00 GMT trailing']) {
    assert.equal(retryAfter(header, Date.UTC(2026, 11, 17)), undefined);
  }
});

test('the native 429 reader invokes the first header method with its original receiver', async () => {
  let reads = 0;
  const response = {
    status: 429,
    get getResponseHeader() {
      if (++reads !== 1) throw Error('host accessor was consumed');
      return function (this: unknown, name: string) {
        return this === response && name === 'Retry-After' ? '21' : null;
      };
    },
  };
  const request = nativeTransport(() => ({ native(_url, _ok, fail) { fail(response); } }));
  await assert.rejects(request('title'), { kind: 'rate_limited', waitMs: 21000 });
  assert.equal(reads, 1);
});

test('native 429 replies tolerate an absent, inaccessible or non-callable header reader', async () => {
  let reads = 0;
  const absent = new Proxy({ status: 429 }, {
    get(target, field, receiver): unknown {
      if (field === 'getResponseHeader') { reads++; return () => '42'; }
      return Reflect.get(target, field, receiver);
    },
  });
  const denied = { status: 429, get getResponseHeader() { throw Error('denied'); } };
  for (const response of [absent, denied, { status: 429, getResponseHeader: 'disabled' }]) {
    const run = nativeTransport(() => ({ native(_url, _ok, fail) { fail(response); } }));
    await assert.rejects(run('title'), { kind: 'rate_limited', waitMs: undefined });
  }
  assert.equal(reads, 0);
});

test('asctime timestamps must occupy the entire Retry-After header', () => {
  const now = Date.UTC(2026, 11, 17);
  for (const header of ['ignored Thu Dec 17 00:01:00 2026', 'Thu Dec 17 00:01:00 2026 ignored']) {
    assert.equal(retryAfter(header, now), undefined);
  }
});
