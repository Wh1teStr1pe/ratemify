import { RatingsStorageError, type RatedTitleRepository } from '../../../src/application/ports/repositories/title_repository';
import { mediaKeyId } from '../../../src/domain/value_objects/media_key';
import { flatten, titleFrom, type FlatEntry } from '../builders/media';

export interface EntryHooks {
  // Throwing or rejecting simulates a storage failure.
  read?(key: string): Promise<FlatEntry | null> | FlatEntry | null;
  write?(key: string, entry: FlatEntry): Promise<void> | void;
  clear?(): Promise<void> | void;
}

// The port rejects with RatingsStorageError; a hook may throw anything.
async function typed(action: () => unknown) {
  try { await action(); }
  catch (error) { throw error instanceof RatingsStorageError ? error : new RatingsStorageError('unavailable', error); }
}

// A repository fake keyed by "movie:42" that exchanges flat records with the test.
export function entryRepository(hooks: EntryHooks = {}): RatedTitleRepository {
  return {
    async find(key) {
      let entry: FlatEntry | null;
      try { entry = await (hooks.read?.(mediaKeyId(key)) ?? null); }
      catch { return { status: 'unavailable' }; }
      return entry ? { status: 'found', title: titleFrom(key, entry) } : { status: 'absent' };
    },
    async save(title) { await typed(() => hooks.write?.(mediaKeyId(title.key), flatten(title))); },
    async clear() { await typed(() => hooks.clear?.()); },
  };
}

// An in-memory repository with inspectable records.
export function memoryRepository(initial: Record<string, FlatEntry> = {}) {
  const entries = new Map<string, FlatEntry>(Object.entries(initial));
  let writes = 0;
  const repository = entryRepository({
    read: key => entries.get(key) ?? null,
    write: (key, entry) => { writes++; entries.set(key, entry); },
    clear: () => { entries.clear(); },
  });
  return { repository, entries, writes: () => writes };
}
