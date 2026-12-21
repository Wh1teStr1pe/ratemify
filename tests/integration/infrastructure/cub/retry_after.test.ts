import { test } from 'node:test';
import assert from 'node:assert/strict';
import { httpFailure, retryAfter } from '../../../../src/infrastructure/external/cub/retry_after';

test('Retry-After accepts seconds and HTTP dates, never numeric junk or relative dates', () => {
  const now = Date.UTC(2026, 11, 17, 0, 0, 0);
  assert.equal(retryAfter(' 12 ', now), 12000);
  assert.equal(retryAfter('Thu, 17 Dec 2026 00:01:00 GMT', now), 60000);
  assert.equal(retryAfter('Wed, 16 Dec 2026 00:00:00 GMT', now), 0);
  for (const invalid of [undefined, null, false, '1.5', 'next 12', 'in 120 seconds', '-2', '99999999999999999999']) {
    assert.equal(retryAfter(invalid, now), undefined);
  }
  assert.equal(httpFailure(429, () => { throw Error('CORS'); }).kind, 'rate_limited');
});

test('a malformed HTTP date cannot pause all titles until a date invented by the browser', () => {
  const now = Date.UTC(2026, 0, 1);
  for (const header of [
    'Bad, 31 Dec 2026 23:59:59 GMT', 'Mon, 17 Dec 2026 00:01:00 GMT',
    'Tue, 31 Feb 2026 00:01:00 GMT', 'Fri, 01 Jan 2027 24:00:00 GMT',
    'Thursday, 31-Feb-26 00:00:00 GMT', 'Tue Feb 31 00:01:00 2026',
    'Thu, 17 Dec 2026 00:00:00 UTC', 'Thu, 17 Dec 2026 00:00:00 GMT extra',
    'thursday, 17-Dec-26 00:01:00 GMT', 'Thu Dec 7 00:01:00 2026',
  ]) assert.equal(retryAfter(header, now), undefined, header);
});

test('obsolete HTTP dates use GMT and the rolling 50-year cutoff for two-digit years', () => {
  const now = Date.UTC(2026, 11, 17);
  assert.equal(retryAfter('Thursday, 17-Dec-26 00:01:00 GMT', now), 60000);
  assert.equal(retryAfter('Sun Nov  6 08:49:37 2050', now), Date.UTC(2050, 10, 6, 8, 49, 37) - now);
  assert.equal(retryAfter('Sunday, 06-Nov-50 08:49:37 GMT', now), Date.UTC(2050, 10, 6, 8, 49, 37) - now);
  assert.equal(retryAfter('Thursday, 17-Dec-76 00:00:00 GMT', now), Date.UTC(2076, 11, 17) - now);
  assert.equal(retryAfter('Friday, 17-Dec-76 00:00:01 GMT', now), 0);
  assert.equal(retryAfter('Sunday, 06-Nov-94 08:49:37 GMT', now), 0);
});
