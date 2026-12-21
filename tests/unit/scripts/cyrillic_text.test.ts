import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cyrillicPaths, cyrillicPositions, englishProblems } from '../../../scripts/checks/english/cyrillic_text';

test('Cyrillic letters are reported by line and column, other scripts and symbols are not', () => {
  assert.deepEqual(cyrillicPositions('English only\n\u0421\u043C\u043E\u0442\u0440\u044E this\nok — ✓ é'), [{ line: 2, column: 1 }]);
  assert.deepEqual(cyrillicPositions('a\nb \u0401\n'), [{ line: 2, column: 3 }]);
});

test('letters of the extended Cyrillic blocks count too', () => {
  for (const letter of ['\u1C80', '\u1D2B', '\u1D78', '\uFE2E', '\u{1E030}', '\u{1E08F}']) assert.deepEqual(cyrillicPositions('x' + letter), [{ line: 1, column: 2 }], letter);
});

test('a path with Cyrillic in any directory or file name is reported', () => {
  assert.deepEqual(cyrillicPaths(['docs/readme.md', 'docs/\u0440\u0443\u0441/readme.md', 'docs/\u0441\u043A\u0440\u0438\u043D.png', 'img/\u{1E030}']),
    ['docs/\u0440\u0443\u0441/readme.md', 'docs/\u0441\u043A\u0440\u0438\u043D.png', 'img/\u{1E030}']);
});

test('only localized string values in the settings translations and their bundle may use Cyrillic', () => {
  const catalog = 'src/presentation/lampa/settings/settings_translations.ts';
  const encode = (text: string) => new TextEncoder().encode(text);
  for (const path of [catalog, 'ratemify.js']) {
    assert.deepEqual(englishProblems(path, encode('  ru: "\u0410",\n  uk: "\u0406",\n  bg: "\u0411",\n  be: "\u040e"')), []);
    for (const line of ['en: "\u0410",', '// \u0410', 'ru: "a", // \u0410', 'ru: "\u0410"; run()', 'const x = "\u0410";']) {
      assert.equal(englishProblems(path, encode(line)).length, 1, line);
    }
    assert.deepEqual(englishProblems(path, new Uint8Array([0xff])), [path + ': not UTF-8']);
  }
  assert.equal(englishProblems('other/settings_translations.ts', encode('ru: "\u0410",')).length, 1);
});

test('a file that is not UTF-8 is reported once, and a UTF-8 file by each line with Cyrillic', () => {
  assert.deepEqual(englishProblems('a.bin', new Uint8Array([0x66, 0xff, 0x0a])), ['a.bin: not UTF-8']);
  assert.deepEqual(englishProblems('a.md', new TextEncoder().encode('fine\nx \u0434\n')), ['a.md:2:3']);
  assert.deepEqual(englishProblems('a.md', new TextEncoder().encode('fine\n')), []);
});

test('localized install text is allowed only in named catalogs and translated guides', () => {
  const value = new TextEncoder().encode('\u0422');
  for (const locale of ['ru', 'be', 'uk', 'bg']) {
    for (const path of ['site/i18n/' + locale + '.json', 'docs/i18n/README.' + locale + '.md']) {
      assert.deepEqual(englishProblems(path, value), []);
      assert.deepEqual(englishProblems(path, new Uint8Array([0xff])), [path + ': not UTF-8']);
    }
  }
  for (const path of ['site/i18n/en.json', 'site/i18n/ru.json.ts', 'docs/i18n/README.md', 'README.md']) {
    assert.equal(englishProblems(path, value).length, 1);
  }
});
