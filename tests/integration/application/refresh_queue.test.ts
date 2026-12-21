import { dispatch } from '../../../src/infrastructure/system/dispatch';
import { flows } from '../../../src/application/session/flows';
import { engine as lifecycle } from '../../../src/infrastructure/system/machine';
import { engine } from '../../../src/infrastructure/system/query_engine';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { concurrentLookups, createRefreshQueue } from '../../../src/application/session/refresh_queue';
import type { MediaKey } from '../../../src/domain/value_objects/media_key';
import { key as buildKey } from '../../fixtures/builders/media';

const key = (id: string): MediaKey => buildKey('movie', id);
const tick = () => new Promise(resolve => setImmediate(resolve));

test('one lookup per title serves every listener, and at most two run at once', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const replies = new Map<string, (value: string) => void>();
  const started: string[] = [];
  const job = (id: string) => () => { started.push(id); return new Promise<string>(resolve => replies.set(id, resolve)); };
  const received: string[] = [];
  queue.subscribe(key('1'), value => received.push('first ' + value), job('1'));
  queue.subscribe(key('1'), value => received.push('second ' + value), job('1 again'));
  queue.subscribe(key('2'), () => {}, job('2'));
  queue.subscribe(key('3'), () => {}, job('3'));
  assert.equal(concurrentLookups, 2);
  assert.deepEqual(started, ['1', '2']);
  replies.get('1')!('8.0');
  await tick();
  assert.deepEqual(received, ['first 8.0', 'second 8.0']);
  assert.deepEqual(started, ['1', '2', '3']);
});

test('a cancelled listener is not served, a failing job serves nobody, and a reset drops listeners', async () => {
  const epoch = createCacheEpoch();
  const queue = createRefreshQueue<string>(epoch, { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const received: string[] = [];
  let finish!: (value: string) => void;
  const cancel = queue.subscribe(key('1'), value => received.push('cancelled ' + value), () => new Promise(resolve => { finish = resolve; }));
  queue.subscribe(key('1'), value => received.push('kept ' + value), async () => 'unused');
  cancel();
  finish('7.0');
  await tick();
  queue.subscribe(key('2'), value => received.push('failed ' + value), async () => { throw new Error('defect'); });
  await tick();
  let late!: (value: string) => void;
  queue.subscribe(key('3'), value => received.push('reset ' + value), () => new Promise(resolve => { late = resolve; }));
  epoch.advance();
  queue.clear();
  late('9.0');
  await tick();
  assert.deepEqual(received, ['kept 7.0']);
});

test('a cancelled running lookup is still shared with a later subscriber of the same title', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const started: string[] = [];
  const received: string[] = [];
  let reply!: (value: string) => void;
  const cancel = queue.subscribe(key('1'), () => {}, () => { started.push('a'); return new Promise<string>(resolve => { reply = resolve; }); });
  cancel();
  queue.subscribe(key('1'), value => received.push(value), () => { started.push('b'); return Promise.resolve('b'); });
  assert.deepEqual(started, ['a']);
  reply('A');
  await tick();
  assert.deepEqual(received, ['A']);
});

// Fills both lookup slots and returns the functions that finish them.
const busy = (queue: ReturnType<typeof createRefreshQueue<string>>, started: string[]) => {
  const finish = new Map<string, (value: string) => void>();
  for (const id of ['1', '2']) {
    queue.subscribe(key(id), () => {}, () => { started.push(id); return new Promise<string>(resolve => finish.set(id, resolve)); });
  }
  return finish;
};

test('cancelling one of two listeners of a queued lookup keeps it for the other', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const started: string[] = [];
  const finish = busy(queue, started);
  const received: string[] = [];
  const cancel = queue.subscribe(key('3'), value => received.push('cancelled ' + value), async () => { started.push('3'); return '6.5'; });
  queue.subscribe(key('3'), value => received.push('kept ' + value), async () => 'unused');
  cancel();
  finish.get('1')!('8.0');
  await tick();
  assert.deepEqual([started, received], [['1', '2', '3'], ['kept 6.5']]);
});

test('a lookup that fails unexpectedly is reported once as a lookup defect', async () => {
  const reports: unknown[] = [];
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: event => { reports.push(event); } }, engine.requests(), flows(lifecycle).createJob, dispatch);
  queue.subscribe(key('1'), () => {}, async () => { throw new Error('defect'); });
  await tick();
  assert.deepEqual(reports, [{ code: 'ratings_lookup.failed' }]);
});

test('a reset drops queued lookups and the listeners of running ones', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const started: string[] = [];
  const received: string[] = [];
  const finish = busy(queue, started);
  queue.subscribe(key('1'), value => received.push('running ' + value), async () => 'unused');
  queue.subscribe(key('3'), value => received.push('queued ' + value), async () => { started.push('3'); return '6.5'; });
  queue.clear();
  finish.get('1')!('8.0');
  await tick();
  assert.deepEqual([started, received], [['1', '2'], []]);
});

test('a lookup queued after a reset is not dropped when a lookup from before the reset finishes', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const started: string[] = [];
  const received: string[] = [];
  const finish = busy(queue, started);
  queue.clear();
  queue.subscribe(key('1'), value => received.push('after reset ' + value), async () => { started.push('1 again'); return '7.5'; });
  finish.get('1')!('8.0');
  await tick();
  assert.deepEqual([started, received], [['1', '2', '1 again'], ['after reset 7.5']]);
});

test('a lookup that finishes after the cache epoch moved serves nobody', async () => {
  const epoch = createCacheEpoch();
  const queue = createRefreshQueue<string>(epoch, { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const received: string[] = [];
  let finish!: (value: string) => void;
  queue.subscribe(key('1'), value => received.push(value), () => new Promise<string>(resolve => { finish = resolve; }));
  epoch.advance();
  finish('8.0');
  await tick();
  assert.deepEqual(received, []);
});

test('a running lookup learns when no listener waits for it any more', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  let interested!: () => boolean;
  const cancel = queue.subscribe(key('1'), () => {}, wants => { interested = wants; return new Promise<string>(() => {}); });
  assert.equal(interested(), true);
  cancel();
  assert.equal(interested(), false);
});

test('the same callback subscribed twice stays served after one of its subscriptions is cancelled', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const received: string[] = [];
  const listener = (value: string) => { received.push(value); };
  let finish!: (value: string) => void;
  const cancel = queue.subscribe(key('1'), listener, () => new Promise<string>(resolve => { finish = resolve; }));
  queue.subscribe(key('1'), listener, async () => 'unused');
  cancel();
  finish('8.0');
  await tick();
  assert.deepEqual(received, ['8.0']);
});

test('cancelling a queued lookup from before a reset keeps the lookup queued after it for the same title', async () => {
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: () => {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const replies: ((value: string) => void)[] = [];
  const started: string[] = [];
  const job = (name: string) => () => { started.push(name); return new Promise<string>(resolve => replies.push(resolve)); };
  queue.subscribe(key('1'), () => {}, job('busy 1'));
  queue.subscribe(key('2'), () => {}, job('busy 2'));
  const cancelOld = queue.subscribe(key('3'), () => {}, job('old 3'));
  queue.clear();
  const received: string[] = [];
  queue.subscribe(key('3'), value => received.push(value), job('new 3'));
  cancelOld();
  replies[0]!('done');
  await tick();
  assert.deepEqual(started, ['busy 1', 'busy 2', 'new 3']);
  replies[2]!('6.5');
  await tick();
  assert.deepEqual(received, ['6.5']);
});

test('a detached view that throws when asked its priority cannot block the queue', async () => {
  const reports: string[] = [];
  const queue = createRefreshQueue<string>(createCacheEpoch(), { report: event => reports.push(event.code) }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const received: string[] = [];
  queue.subscribe(key('1'), v => received.push(v), async () => 'ok', () => { throw new Error('detached'); });
  queue.subscribe(key('2'), v => received.push(v), async () => 'later');
  await tick();
  assert.deepEqual(received, ['ok', 'later']);
  assert.deepEqual(reports, ['view.failed']);
});
