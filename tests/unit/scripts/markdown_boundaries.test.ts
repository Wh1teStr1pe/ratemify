import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headingAnchors, htmlAnchors } from '../../../scripts/checks/doc_links/markdown_prose';
import { layersFromRules } from '../../../scripts/checks/layers/documented_layers';
import { writtenAdrLines } from '../../../scripts/checks/change_set';
import { bunPinMismatches } from '../../../scripts/checks/bun/pinned_bun';
import { commitMessageProblems } from '../../../scripts/checks/commit_message/commit_message';

test('malformed numeric references cannot crash documentation checks', () => {
  const anchors = headingAnchors('---\n# A&#66;&#x43;\n# &#99999999;\n# &custom;');
  assert.ok(anchors.has('abc'));
  assert.ok(anchors.has('99999999'));
  assert.ok(anchors.has('custom'));
  assert.deepEqual([...htmlAnchors("<a name='one'></a><b id=two>")], ['one', 'two']);
});

test('missing configuration values and incomplete revert text produce useful diagnostics', () => {
  assert.deepEqual(layersFromRules([{ name: 'boundary-missing' }]), []);
  assert.equal(writtenAdrLines({ changes: () => [], filesIn: () => [], before: () => 'gone', after: () => null }, 'gone'), '');
  assert.match(bunPinMismatches({ packageManager: 'bun@1.2.3' }, '')[0]!, /none/);
  assert.equal(commitMessageProblems('Revert "fix"\n\nThis reverts commit abcdef1, reversing').length, 1);
});

test('hidden comments never synthesize an anchor name by concatenating tokens', () => {
  assert.deepEqual([...htmlAnchors('<a na<!--gap-->me="forged"></a>')], []);
  assert.ok(headingAnchors('# <<i>em>Title</em>').has('title'));
});
