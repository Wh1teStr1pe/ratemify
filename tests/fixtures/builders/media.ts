import { RatedTitle, type RatedTitleState } from '../../../src/domain/entities/rated_title';
import { mediaKeyId, parseMediaKey, type MediaKey, type MediaKeyId, type MediaType } from '../../../src/domain/value_objects/media_key';
import type { RatingSource } from '../../../src/domain/value_objects/rating_source';
import { freshUntil, never, retryNotBefore } from '../../../src/domain/value_objects/lifetime';
import { ratingsFrom, type Ratings } from '../../../src/domain/value_objects/ratings';
import { parseScore } from '../../../src/domain/value_objects/score';

export type RawScore = string | number | null | undefined;

export function scores(imdb: RawScore = null, kp: RawScore = null): Ratings {
  return ratingsFrom(source => parseScore(source === 'imdb' ? imdb : kp));
}

export function asRatings(raw: { imdb?: RawScore; kp?: RawScore }): Ratings {
  return scores(raw.imdb, raw.kp);
}

// The flat record shape that version 1 storage uses, convenient for assertions.
export interface FlatEntry {
  readonly imdb: string | null;
  readonly kp: string | null;
  readonly expires: number;
  readonly retryAfter?: number;
  readonly partialCard?: true;
  readonly lastCard?: { readonly imdb: string | null; readonly kp: string | null };
  // The sources the record is complete for; v1 records without it cover IMDb and Kinopoisk.
  readonly sources?: readonly RatingSource[];
}

function stateFrom(key: MediaKey, entry: FlatEntry): RatedTitleState {
  return {
    key,
    ratings: asRatings(entry),
    freshness: freshUntil(entry.expires) ?? never,
    retry: entry.retryAfter === undefined ? null : retryNotBefore(entry.retryAfter),
    partialCard: entry.partialCard === true,
    lastCard: entry.lastCard ? asRatings(entry.lastCard) : null,
    coverage: entry.sources ?? ['imdb', 'kp'],
  };
}

export function titleFrom(key: MediaKey, entry: FlatEntry): RatedTitle {
  return RatedTitle.restore(stateFrom(key, entry));
}

export function flatten(title: RatedTitle): FlatEntry {
  const state = title.snapshot();
  return {
    imdb: state.ratings.imdb,
    kp: state.ratings.kp,
    expires: state.freshness.expiresAt,
    ...(state.retry && { retryAfter: state.retry.notBefore }),
    ...(state.partialCard && { partialCard: true as const }),
    ...(state.lastCard && { lastCard: { imdb: state.lastCard.imdb, kp: state.lastCard.kp } }),
    ...(state.coverage.join() !== 'imdb,kp' && { sources: state.coverage }),
  };
}

// A valid media key for a test; throws on an invalid ID so a typo cannot pass silently.
export function key(type: MediaType, id: string | number): MediaKey {
  const parsed = parseMediaKey(type, id);
  if (!parsed) throw new Error('Invalid test media key ' + type + ':' + id);
  return parsed;
}

// The identity of film `id`, for session parts addressed by identity.
export function titleId(id: string | number, type: MediaType = 'movie'): MediaKeyId {
  return mediaKeyId(key(type, id));
}
