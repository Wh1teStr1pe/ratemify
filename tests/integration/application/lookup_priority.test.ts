import { key } from '../../fixtures/builders/media';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from './core';
import { entryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';

const preferences = { imdb: true, kp: true, enrich: true };
const card = (catalogId: number) => ({
  type: 'movie' as const, catalog: 'cub', catalogId, tmdbId: null, imdb: null, kp: null,
});

function scenario() {
  const timers = manualScheduler();
  const started: number[] = [];
  const replies: (() => void)[] = [];
  const { service } = createCore(entryRepository(), {
    async fetch(media) {
      started.push(Number(media.id));
      await new Promise<void>(resolve => replies.push(resolve));
      return { imdb: 8, kp: 7 };
    },
  }, () => 1000, timers.scheduler);
  const show = (id: number, priority: () => 'visible' | 'detail' | 'background') =>
    service.prepare(card(id), preferences).start({ show() {}, isCurrent: () => true, priority });
  return { show, started, service, async enqueue() { timers.advance(300); await settle(); },
    async next() { replies.shift()!(); await settle(); } };
}

test('a queued preload follows its highest remaining subscriber, with no duplicate calls', async () => {
  const s = scenario();
  s.service.preload([1, 2, 3, 4, 5, 6].map(card), preferences);
  await settle();
  const left = s.show(3, () => 'detail');
  s.show(4, () => 'visible');
  s.show(6, () => 'detail');
  await s.enqueue();
  left.dispose();
  for (let n = 0; n < 6; n++) await s.next();
  assert.deepEqual(s.started, [1, 2, 6, 4, 3, 5]);
});

test('a newly visible feed item takes precedence over offscreen mounted entries', async () => {
  const s = scenario();
  s.service.preload([1, 2, 3, 4].map(card), preferences);
  await settle();
  let active = 3;
  for (const id of [3, 4]) s.show(id, () => active === id ? 'visible' : 'background');
  await s.enqueue();
  active = 4;
  await s.next();
  assert.deepEqual(s.started, [1, 2, 4]);
});

test('the oldest background title gets a turn during a long burst of visible work', async () => {
  const s = scenario();
  s.service.preload([1, 2, 3].map(card), preferences);
  await settle();
  for (let id = 4; id < 24; id++) s.show(id, () => 'visible');
  await s.enqueue();
  for (let n = 0; n < 10; n++) await s.next();
  assert.equal(s.started[2], 4);
  assert.ok(s.started.includes(3));
});

test('a cancelled source cannot write a late success over a newer request for the same title', async () => {
  const timers = manualScheduler();
  const writes: (string | null)[] = [];
  let release!: () => void;
  let stopped = 0;
  let started = 0;
  const app = createCore(entryRepository({ write(_, record) { writes.push(record.imdb); } }), {
    async fetch(_key, register) {
      if (++started === 1) {
        register?.(() => stopped++);
        await new Promise<void>(resolve => { release = resolve; });
        return { imdb: 5 };
      }
      return { imdb: 8 };
    },
  }, () => 1000, timers.scheduler);
  const view = { show() {}, isCurrent: () => true };
  const first = app.service.prepare(card(1), preferences).start(view);
  timers.advance(300);
  await settle();
  first.dispose();
  await settle();
  app.service.prepare(card(1), preferences).start(view);
  timers.advance(300);
  await settle();
  release();
  await settle();
  assert.deepEqual({ started, stopped, writes }, { started: 2, stopped: 1, writes: ['8.0'] });
  assert.deepEqual(app.diagnostics, []);
});

test('a poster in its visibility delay keeps a lookup started by a later preload', async () => {
  const timers = manualScheduler();
  const events: string[] = [];
  const finish = new Map<string, () => void>();
  const { service } = createCore(entryRepository(), {
    async fetch(media, register) {
      events.push('start ' + media.id);
      await new Promise<void>(resolve => {
        register?.(() => { events.push('stop ' + media.id); resolve(); });
        finish.set(media.id, resolve);
      });
      return { imdb: 8 };
    },
  }, () => 1000, timers.scheduler);
  const seen: (string | null)[] = [];
  const view = service.prepare(card(1), preferences).start({ show: v => seen.push(v.imdb), isCurrent: () => true });
  const first = service.preload([1, 2, 3].map(card), preferences);
  await settle();
  timers.advance(100);
  first();
  const second = service.preload([card(4)], preferences);
  await settle();
  timers.advance(200);
  await settle();
  assert.deepEqual(events, ['start 1', 'start 2', 'stop 2', 'start 4']);
  finish.get('1')!();
  await settle();
  assert.equal(seen[seen.length - 1], '8.0');
  second();
  view.dispose();
});

test('a visibility hold from the next epoch cannot revive a pre-reset read for the same key', async () => {
  const timers = manualScheduler();
  let unblock!: () => void;
  let calls = 0;
  let first = true;
  const app = createCore(entryRepository({ read: async () => {
    if (first) {
      first = false;
      await new Promise<void>(resolve => { unblock = resolve; });
    }
    return null;
  } }), { async fetch() { calls++; return { imdb: 8 }; } }, () => 1000, timers.scheduler);
  app.refresh(key('movie', 1), () => {});
  await settle();
  await app.service.clear();
  const current = app.service.prepare(card(1), preferences).start({ show() {}, isCurrent: () => true });
  unblock();
  await settle();
  assert.equal(calls, 0);
  timers.advance(300);
  await settle();
  assert.equal(calls, 1);
  current.dispose();
});

test('a detail takes one interruptible background slot and the displaced title resumes', async () => {
  const timers = manualScheduler();
  const events: string[] = [];
  let active = 0, peak = 0;
  const releases = new Map<string, () => void>();
  const app = createCore(entryRepository(), {
    async fetch(media, register) {
      events.push('start ' + media.id);
      peak = Math.max(peak, ++active);
      let detach: (() => void) | undefined;
      await new Promise<void>(ok => {
        releases.set(media.id, ok);
        detach = register?.(() => { events.push('abort ' + media.id); ok(); });
      });
      detach?.();
      active--;
      return { imdb: 8 };
    },
  }, () => 1000, timers.scheduler);
  const close = app.service.preload([1, 2].map(card), preferences);
  await settle();
  const detail = app.service.prepare(card(3), preferences).start({ show() {}, isCurrent: () => true, priority: () => 'detail' });
  timers.advance(300);
  await settle();
  assert.deepEqual(events, ['start 1', 'start 2', 'abort 1', 'start 3']);
  assert.equal(app.peek(key('movie', 1)).imdb, null);
  releases.get('3')!();
  await settle();
  assert.equal(events[events.length - 1], 'start 1');
  for (const release of releases.values()) release();
  await settle();
  assert.equal(peak, 2);
  assert.equal(app.peek(key('movie', 1)).imdb, '8.0');
  close(); detail.dispose();
});
