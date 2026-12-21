import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { createTitleUpdates } from '../../../src/application/session/title_updates';
import { createTitleMemory } from '../../../src/application/session/title_memory';
import { createTitleRecovery } from '../../../src/application/session/title_recovery';
import { createTitleStore } from '../../../src/application/session/title_store';
import { createUnreadableTitles } from '../../../src/application/session/unreadable_titles';
import { createPersistenceOrder } from '../../../src/application/session/persistence_order';
import { RequestError } from '../../../src/application/ports/system/query_engine';
import type { TitleReadResult } from '../../../src/application/ports/repositories/title_repository';
import type { MediaKeyId } from '../../../src/domain/value_objects/media_key';
import { RatedTitle } from '../../../src/domain/entities/rated_title';
import { defaultRatingsPolicy as policy } from '../../../src/domain/value_objects/ratings_policy';
import { engine } from '../../../src/infrastructure/system/query_engine';
import { signalChannel } from '../../../src/infrastructure/system/signal_channel';
import { key, scores, titleId } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';

const movie = key('movie', 1);
const id = titleId(1);

test('a mailbox detaches each listener once and stale releases preserve the replacement group', () => {
  let opened = 0, detached = 0, releases = 0;
  const seen: string[] = [];
  const updates = createTitleUpdates({ hold: () => () => { releases++; } }, { report() {} }, <T>() => {
    opened++;
    const channel = signalChannel<T>();
    return { send: channel.send.bind(channel), listen(listener: (event: T) => void) {
      const stop = channel.listen(listener);
      return () => { detached++; stop(); };
    } };
  });
  const held = updates.hold(movie);
  assert.equal(opened, 0);
  held();
  assert.equal(releases, 1);
  const a = updates.hold(movie, () => seen.push('a'));
  const b = updates.hold(movie, () => seen.push('b'));
  a();
  updates.publish(id, scores(1));
  assert.deepEqual(seen, ['b']);
  b();
  assert.deepEqual([opened, releases, detached], [1, 3, 2]);
  const old = updates.hold(movie, () => seen.push('old'));
  assert.equal(opened, 2);
  updates.clear();
  assert.equal(detached, 3);
  const fresh = updates.hold(movie, () => seen.push('fresh'));
  assert.equal(opened, 3);
  old();
  updates.publish(id, scores(2));
  assert.deepEqual(seen, ['b', 'fresh']);
  fresh();
  assert.equal(detached, 4);
});

test('memory clears eviction metadata and stops trimming at capacity', () => {
  const removed: MediaKeyId[] = [];
  const memory = createTitleMemory({ ...engine.records<MediaKeyId, RatedTitle>(), remove(k) { removed.push(k); } }, 2);
  const add = (n: number) => memory.put(titleId(n), RatedTitle.unseen(key('movie', n)));
  add(1);
  memory.clear();
  add(2);
  add(3);
  assert.deepEqual(removed, []);
  add(4);
  assert.deepEqual(removed, [titleId(2)]);
  const release = memory.hold(titleId(4));
  release();
  assert.equal(removed.length, 1);
});

test('a recovery notification is consumed once, including a write before publication', () => {
  const recovery = createTitleRecovery(createUnreadableTitles());
  const local = RatedTitle.unseen(movie), restored = RatedTitle.unseen(movie);
  recovery.recovered(id, restored, local);
  assert.equal(recovery.finish(restored), 'restored');
  assert.equal(recovery.finish(restored), null);
  local.observeCard(scores(7), 1, policy);
  recovery.recovered(id, restored, local);
  assert.ok(recovery.canSave(id, restored));
  assert.equal(recovery.finish(restored), null);
});

function fixture(find: () => Promise<TitleReadResult>, refused?: Error) {
  const events: string[] = [];
  const epoch = createCacheEpoch();
  const memory = createTitleMemory(engine.records());
  const reads = engine.requests<MediaKeyId, RatedTitle | null>();
  const titles = createTitleStore({
    reads: refused ? { ...reads, async run() { throw refused; } } : reads,
    epoch, memory, order: createPersistenceOrder(), unreadable: createUnreadableTitles(), openChannel: signalChannel,
    repository: { find, async clear() {}, async save() { events.push('saved'); } },
    diagnostics: { report(event) { events.push(event.code); }, measure(name) { events.push(name); } },
  });
  return { titles, events, epoch, memory, reads };
}

test('storage measures hits only for actual records and clearing releases old listeners', async () => {
  const title = RatedTitle.unseen(movie);
  const { titles, events } = fixture(async () => ({ status: 'found', title }));
  const release = titles.hold(movie, () => events.push('stale'));
  assert.equal(await titles.load(movie), title);
  titles.finishRecovery(title);
  await titles.clear();
  titles.save(RatedTitle.unseen(movie));
  await settle();
  release();
  assert.deepEqual(events, ['diskReads', 'diskHits', 'saved']);
  const missing = fixture(async () => ({ status: 'absent' }));
  await missing.titles.load(movie);
  assert.deepEqual(missing.events, ['diskReads']);
});

test('the first read barrier refuses cancelled and stale work before contacting storage', async () => {
  for (const reset of [true, false]) {
    const { titles, events, reads, epoch } = fixture(async () => ({ status: 'absent' }));
    const load = titles.load(movie);
    if (reset) epoch.advance();
    else reads.cancel(id);
    assert.equal(await load, null);
    await settle();
    assert.deepEqual(events, []);
  }
});

test('only explicit request cancellation avoids the unreadable mark on provider rejection', async () => {
  for (const failure of [new RequestError('cancelled'), new RequestError('failed'), Object.assign(Error(), { kind: 'cancelled' })]) {
    const { titles, events } = fixture(async () => ({ status: 'absent' }), failure);
    await titles.load(movie);
    const cancelled = failure instanceof RequestError && failure.kind === 'cancelled';
    assert.deepEqual(events, cancelled ? [] : ['ratings_storage.read_unavailable']);
    assert.equal(titles.needsRecovery(movie), !cancelled);
  }
  const rejected = fixture(async () => { throw Error('unreadable'); });
  await rejected.titles.load(movie);
  assert.deepEqual(rejected.events, ['diskReads', 'ratings_storage.read_unavailable']);
});

test('recovery uses the latest provisional observations and publishes only once', async () => {
  let finish!: (found: TitleReadResult) => void;
  let offline = true;
  const { titles, events, memory } = fixture(async () => {
    if (offline) return { status: 'unavailable' };
    return new Promise(resolve => { finish = resolve; });
  });
  const old = await titles.acquire(movie);
  old.observeCard(scores(2), 1, policy);
  offline = false;
  const reading = titles.load(movie);
  await settle();
  const latest = RatedTitle.unseen(movie);
  latest.observeCard(scores(7), 2, policy);
  memory.put(id, latest);
  finish({ status: 'absent' });
  const result = await reading;
  assert.ok(result);
  assert.deepEqual(result.ratings, scores(7));
  const stop = titles.hold(movie, () => events.push('published'));
  titles.finishRecovery(result);
  titles.finishRecovery(result);
  await settle();
  stop();
  assert.deepEqual(events.slice(3), ['published', 'saved']);
});

test('releasing an over-capacity hold trims every unpinned record until the limit is met', () => {
  const memory = createTitleMemory(engine.records(), 1);
  const a = memory.hold(id), b = memory.hold(titleId(2));
  for (const n of [1, 2, 3]) memory.put(titleId(n), RatedTitle.unseen(key('movie', n)));
  a();
  assert.equal(memory.get(id), undefined);
  assert.equal(memory.get(titleId(3)), undefined);
  assert.ok(memory.get(titleId(2)));
  b();
});

test('a rejected disk read cannot promote a provisional record to a successful read', async () => {
  const { titles, events } = fixture(async () => { throw Error('unreadable'); });
  const provisional = await titles.acquire(movie);
  assert.equal(await titles.load(movie), null);
  assert.equal(titles.current(movie), provisional);
  assert.equal(titles.needsRecovery(movie), true);
  assert.deepEqual(events, ['diskReads', 'ratings_storage.read_unavailable', 'diskReads']);
});
