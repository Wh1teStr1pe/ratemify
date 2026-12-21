import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lampaCubConnection } from '../../../src/presentation/lampa/host/lampa_cub_connection';

class UnusedRequest {
  native() {}
}

const host = (manifest: { cub_domain?: unknown }, key: () => unknown) =>
  ({ Manifest: manifest, TMDB: { key }, Storage: { field: (name: string) => name === 'tmdb_lang' ? 'en' : 'other' }, Reguest: UnusedRequest });

test('the CUB connection reads the domain and API key Lampa provides', () => {
  const connection = lampaCubConnection(host({ cub_domain: 'cub.example' }, () => 'secret'));
  assert.deepEqual([connection.domain(), connection.apiKey(), connection.language()], ['cub.example', 'secret', 'en']);
});

test('a domain or API key that is not a string counts as missing', () => {
  const connection = lampaCubConnection(host({ cub_domain: 42 }, () => ({ key: 'object' })));
  assert.deepEqual([connection.domain(), connection.apiKey()], ['', '']);
});

test('without the Lampa manifest or TMDB settings the domain and key are missing, not defaulted', () => {
  const bare = { Storage: { field: () => undefined }, Reguest: UnusedRequest };
  const connection = lampaCubConnection(bare);
  assert.deepEqual([connection.domain(), connection.apiKey()], ['', '']);
  assert.equal(lampaCubConnection({ ...bare, TMDB: {} }).apiKey(), '');
  assert.equal(lampaCubConnection(host({ cub_domain: 'CUB.Example' }, () => 'Key')).domain(), 'CUB.Example');
  assert.ok(lampaCubConnection(bare).createRequest() instanceof UnusedRequest);
});

test('only an active custom proxy or malformed endpoint forces the host transport', () => {
  for (const [endpoint, enabled, expected] of [
    [null, true, false], [undefined, true, false], ['  ', true, false], [{}, false, true],
    ['proxy', true, true], ['proxy', false, false], ['proxy', 'false', false], ['proxy', undefined, true],
  ] as const) {
    const fields: Record<string, unknown> = { tmdb_proxy_api: endpoint, proxy_tmdb: enabled };
    const storage = { field: (name: string) => fields[name] };
    assert.equal(lampaCubConnection({ Storage: storage, Reguest: UnusedRequest }).useHost(), expected);
  }
});
