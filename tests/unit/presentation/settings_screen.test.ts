import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LampaHost } from '../../../src/presentation/lampa/host/lampa_host';
import { registerSettings } from '../../../src/presentation/lampa/settings/settings_screen';

type Param = Parameters<LampaHost['SettingsApi']['addParam']>[0];
type Component = Parameters<LampaHost['SettingsApi']['addComponent']>[0];

const settingsHost = (stored: Record<string, unknown>, noty?: string[]) => {
  const params: Param[] = [];
  const components: Component[] = [];
  const host = {
    SettingsApi: { addComponent: (component: Component) => { components.push(component); }, addParam: (param: Param) => { params.push(param); } },
    Storage: { field: (key: string) => stored[key] },
    ...(noty ? { Noty: { show: (message: string) => { noty.push(message); } } } : {}),
  };
  return { host, params, components };
};

test('settings and failure notifications follow the interface language independently of TMDB', async () => {
  const messages: string[] = [];
  const stored = { language: 'ru', tmdb_lang: 'en', poster_ratings_kp: false };
  const { host, params, components } = settingsHost(stored, messages);
  const read = registerSettings(host, () => {}, async () => { throw new Error('blocked'); });
  const labels = () => [components[0]!.name, ...params.map(p => p.field.name)];
  assert.deepEqual(labels().slice(0, 3), [
    'Ratemify',
    '\u041f\u043e\u043a\u0430\u0437\u044b\u0432\u0430\u0442\u044c IMDb',
    '\u041f\u043e\u043a\u0430\u0437\u044b\u0432\u0430\u0442\u044c \u041a\u0438\u043d\u043e\u043f\u043e\u0438\u0441\u043a',
  ]);
  assert.ok(labels().slice(1).every(label => /[\u0400-\u04ff]/.test(label)));
  assert.equal(labels()[3], '\u041e\u0431\u043d\u043e\u0432\u043b\u044f\u0442\u044c \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u0438 \u0447\u0435\u0440\u0435\u0437 CUB');
  stored.language = 'es-MX';
  assert.deepEqual(labels(), ['Ratemify', 'Mostrar IMDb', 'Mostrar Kinopoisk',
    'Actualizar puntuaciones con CUB', 'Borrar la caché de puntuaciones']);
  params[3]!.onChange();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(messages, ['No se pudo borrar la caché de puntuaciones.']);
  assert.deepEqual(read(), { imdb: true, kp: false, enrich: true });
  assert.equal(components.length, 1);
});

test('each language uses a short section name and a matching pair of source toggles', () => {
  const stored = { language: 'en' };
  const { host, params, components } = settingsHost(stored);
  registerSettings(host, () => {}, async () => {});
  for (const language of ['en', 'ru', 'uk', 'be', 'zh', 'pt', 'bg', 'he', 'cs', 'ro', 'fr', 'pl', 'lt', 'es']) {
    stored.language = language;
    assert.equal(components[0]!.name, 'Ratemify', language);
    const [imdb, kp] = [params[0]!.field.name, params[1]!.field.name];
    assert.match(imdb, /^\S+ IMDb$/, language);
    assert.equal(kp.split(' ')[0], imdb.split(' ')[0], language);
    assert.equal(kp.split(' ').length, 2, language);
  }
});

test('all Lampa 3.5.3 locales have complete settings and unknown languages fall back to English', async () => {
  const stored: Record<string, unknown> = { language: 'en' };
  const messages: string[] = [];
  const { host, params, components } = settingsHost(stored, messages);
  registerSettings(host, () => {}, async () => { throw new Error('blocked'); });
  const labels = async () => {
    params[3]!.onChange();
    await new Promise(resolve => setTimeout(resolve, 0));
    return [components[0]!.name, ...params.map(p => p.field.name), messages.pop()!];
  };
  const english = await labels();
  for (const code of ['ru', 'uk', 'be', 'zh', 'pt_BR', 'bg', 'he', 'cs', 'ro', 'fr', 'pl', 'lt', 'es']) {
    stored.language = code;
    const translated = await labels();
    assert.equal(translated[0], 'Ratemify', code);
    assert.ok(translated.slice(1).every((text, i) => text.trim() && text !== english[i + 1]), code);
    for (const [index, brand] of [[1, 'IMDb'], [3, 'CUB']] as const) assert.ok(translated[index]!.includes(brand), code);
  }
  for (const code of [undefined, 'unknown', '__proto__', 'constructor', {}, null]) {
    stored.language = code;
    assert.deepEqual(await labels(), english);
  }
});

test('the settings are toggles named after the plugin and on by default', () => {
  const { host, params } = settingsHost({});
  registerSettings(host, () => undefined, async () => undefined);
  assert.deepEqual(params.map(({ param }) => param), [
    { name: 'poster_ratings_imdb', type: 'trigger', default: true },
    { name: 'poster_ratings_kp', type: 'trigger', default: true },
    { name: 'poster_ratings_enrich', type: 'trigger', default: true },
    { name: 'poster_ratings_clear', type: 'button' },
  ]);
  assert.deepEqual(params.slice(0, 3).map(({ field }) => field.name), ['Show IMDb', 'Show Kinopoisk', 'Update ratings via CUB']);
});

test('a setting stored as false or "false" turns its source off, anything else leaves it on', () => {
  const { host } = settingsHost({ poster_ratings_imdb: false, poster_ratings_kp: 'false', poster_ratings_enrich: 'true', imdb: true });
  const preferences = registerSettings(host, () => undefined, async () => undefined);
  assert.deepEqual(preferences(), { imdb: false, kp: false, enrich: true });
});

test('a setting that is not stored counts as on', () => {
  const { host } = settingsHost({ imdb: false, kp: 'false', enrich: false });
  assert.deepEqual(registerSettings(host, () => undefined, async () => undefined)(), { imdb: true, kp: true, enrich: true });
});

test('a toggle reports the change after Lampa has stored the new value', async () => {
  const { host, params } = settingsHost({});
  let changes = 0;
  registerSettings(host, () => { changes += 1; }, async () => undefined);
  params[0]?.onChange();
  assert.equal(changes, 0);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(changes, 1);
});

test('clearing the cache that fails tells the user, and a clear that works says nothing', async () => {
  const messages: string[] = [];
  const { host, params } = settingsHost({}, messages);
  let fail = false;
  registerSettings(host, () => undefined, () => fail ? Promise.reject(new Error('blocked')) : Promise.resolve());
  params[3]?.onChange();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(messages, []);
  fail = true;
  params[3]?.onChange();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(messages, ['Could not clear cached ratings.']);
});

test('the settings screen is the plugin component, with its name, icon and clear button', () => {
  const { host, params, components } = settingsHost({});
  registerSettings(host, () => undefined, async () => undefined);
  assert.equal(components.length, 1);
  const component = components[0]!;
  assert.equal(component.component, 'poster_ratings');
  assert.equal(component.name, 'Ratemify');
  assert.match(component.icon, /class="ratemify-mark"/);
  assert.match(component.icon, /fill="currentColor"/);
  assert.deepEqual(params.map(param => [param.component, param.field.name]).slice(3), [['poster_ratings', 'Clear cached ratings']]);
});

test('turning CUB off is read like any other setting', () => {
  const { host } = settingsHost({ poster_ratings_enrich: false });
  assert.equal(registerSettings(host, () => undefined, async () => undefined)().enrich, false);
});

test('without Lampa notifications a failed clear is written to the console, and with them it is not', async () => {
  const warned: unknown[] = [];
  const warn = console.warn;
  console.warn = (...values: unknown[]) => { warned.push(...values); };
  try {
    for (const noty of [undefined, [] as string[]]) {
      const { host, params } = settingsHost({}, noty);
      registerSettings(host, () => undefined, () => Promise.reject(new Error('blocked')));
      params[3]?.onChange();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  } finally { console.warn = warn; }
  assert.deepEqual(warned, ['Could not clear cached ratings.']);
});

const stable = 'https://wh1testr1pe.github.io/ratemify/ratemify.js';
const preview = 'https://wh1testr1pe.github.io/ratemify/preview/ratemify.js';

test('Extensions shows Ratemify after a URL-only install and uses the same brand in Settings', () => {
  for (const [url, name] of [[stable, 'Ratemify'], [preview, 'Ratemify Preview']] as const) {
    const installed: { url: string; status: number; name?: string } = { url, status: 1 };
    const { host, components } = settingsHost({ language: 'es' });
    let saves = 0;
    const Plugins = { get: () => [installed], save: () => { saves++; } };
    registerSettings({ ...host, Plugins }, () => {}, async () => {});
    assert.equal(installed.name, name);
    assert.equal(components[0]!.name, 'Ratemify');
    registerSettings({ ...host, Plugins }, () => {}, async () => {});
    assert.equal(saves, 1);
  }
});

test('the brand replaces prior default labels once and preserves custom names and unrelated URLs', () => {
  for (const name of ['Lampa Poster Ratings', 'Puntuaciones', 'Ratings', '']) {
    const installed = { name, url: stable, status: 1 };
    const unrelated = { name: 'Ratings', url: stable + '.other' };
    const { host } = settingsHost({ language: 'es-MX' });
    let saves = 0;
    const Plugins = { get: () => [null, 1, {}, unrelated, installed], save: () => { saves++; } };
    const start = () => registerSettings({ ...host, Plugins }, () => {}, async () => {});
    start();
    assert.equal(installed.name, 'Ratemify');
    assert.equal(unrelated.name, 'Ratings');
    start();
    installed.name = 'My list';
    start();
    assert.equal(installed.name, 'My list');
    assert.equal(saves, 1);
  }
});

test('an unsuccessful save leaves a URL-only registration unchanged', () => {
  const installed = { url: stable, status: 1 };
  let saves = 0;
  const Plugins = { get: () => [installed], save() { saves++; throw Error('blocked'); } };
  registerSettings({ ...settingsHost({}).host, Plugins }, () => {}, async () => {});
  assert.equal(saves, 1);
  assert.deepEqual(installed, { url: stable, status: 1 });
});

test('missing or read-only extension metadata leaves native settings available', () => {
  const url = stable;
  const installed = { name: 'Ratings', url };
  let saves = 0;
  for (const get of [() => null, () => [], () => [{ url: 2 }], () => [installed],
    () => [Object.freeze({ ...installed })], () => { throw Error('unavailable'); }]) {
    const { host, components } = settingsHost({ language: 'es' });
    registerSettings({ ...host, Plugins: { get, save() { saves++; throw Error('blocked'); } } }, () => {}, async () => {});
    assert.equal(components[0]!.name, 'Ratemify');
    assert.equal(installed.name, 'Ratings');
  }
  assert.equal(saves, 1);
});

test('a running Preview leaves a disabled Stable registration alone', () => {
  const { host } = settingsHost({ language: 'es' });
  const plugin = { name: 'Ratings', status: 0, url: stable };
  let saved = false;
  registerSettings({ ...host, Plugins: { get: () => [plugin], save() { saved = true; } } }, () => {}, async () => {});
  assert.equal(saved, false);
});

test('invalid registries are rejected before looking up the user language or calling foreign methods', () => {
  const reads: string[] = [];
  for (const registry of [[], [null], [{ url: stable, name: 7 }],
    { find: () => reads.push('find') }]) {
    const { host } = settingsHost({});
    registerSettings({ ...host, Storage: { field: name => reads.push(name) },
      Plugins: { get: () => registry, save: () => reads.push('save') } }, () => {}, async () => {});
    assert.deepEqual(reads, []);
  }
});

test('switching a channel updates the built-in label and skips an earlier disabled entry', () => {
  const disabled = { url: stable, name: 'Ratings', status: 0 };
  const enabled = { url: preview, name: 'Ratemify', status: 1 };
  let saves = 0;
  const Plugins = { get: () => [disabled, enabled], save: () => { saves++; } };
  const start = () => registerSettings({ ...settingsHost({}).host, Plugins }, () => {}, async () => {});
  start();
  assert.equal(enabled.name, 'Ratemify Preview');
  enabled.url = stable;
  start();
  assert.equal(enabled.name, 'Ratemify');
  assert.equal(disabled.name, 'Ratings');
  assert.equal(saves, 2);
});

test('a throwing registry getter cannot prevent the settings screen from opening', () => {
  const { host, components } = settingsHost({});
  registerSettings({ ...host, get Plugins(): never { throw Error('unavailable'); } }, () => {}, async () => {});
  assert.equal(components[0]!.name, 'Ratemify');
});
