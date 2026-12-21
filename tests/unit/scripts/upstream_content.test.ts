import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blobIndex, publishedLink } from '../../../scripts/ci/upstream_content';

const file = { type: 'blob', mode: '100644', path: 'index.html', sha: 'a'.repeat(40) };
const index = (...tree: unknown[]) => blobIndex(JSON.stringify({ truncated: false, tree }));

test('Git links, broken entries and duplicate paths cannot stand in for regular files', () => {
  for (const invalid of [{ mode: '120000' }, { type: 'tree' }, { sha: '../blob' }, { sha: 1 }, { path: 3 }]) {
    assert.equal(index({ ...file, ...invalid }).size, 0, JSON.stringify(invalid));
  }
  assert.equal(index(file, file, file).size, 0);
  assert.equal(index(null, { ...file, mode: '100755' }).get(file.path), file.sha);
  assert.equal(blobIndex('{"truncated":false}').size, 0);
});

const url = 'https://lampaplugins.github.io/store/cardify.js';
const listing = { name: 'Cardify', link: url };
const catalog = (...groups: unknown[]) => JSON.stringify({ secuses: true, results: groups });

test('only an unambiguous Cardify link from the grouped catalog counts', () => {
  const valid = { results: [null, { name: 'Other' }, listing] };
  assert.equal(publishedLink(catalog({ results: [] }, valid)), url);
  assert.equal(publishedLink(catalog(valid, valid)), null);
  for (const input of ['{}', '{"secuses":true}', catalog(valid, null), catalog({}), catalog({ results: [listing, listing] })]) {
    assert.equal(publishedLink(input), null);
  }
});

test('reject malformed or credential-bearing store links without following them', () => {
  for (const link of ['https://invalid:port/x', 'https://user@host/x', 'javascript:noop', ' https://host/x', 'https://host/x\ny']) {
    assert.equal(publishedLink(catalog({ results: [{ ...listing, link }] })), null, link);
  }
});
