# Changing architecture and persisted formats

Why: ADRs [0012](../../adr/0012-compatible-migration.md), [0024](../../adr/0024-source-coverage-in-stored-titles.md).

The current implementation has a public contract, a rated-title entity, isolated adapters and IndexedDB v1. Use the [module map](module-map.md) when moving existing behavior.

1. Identify the affected consumer, import boundary and compatibility surface. For a new architectural boundary, record the decision and update the graph rule.
2. Capture the original behavior through its public entry. For stored data, seed the old store, key and record independently of the current writer. For UI behavior, use a representative Lampa or Cardify fixture.
3. Implement the transition inside the owning adapter or use case. A directory move preserves the database name, version, store, fields and keys. For a real format change, version the codec and design the IndexedDB upgrade from each supported prior version.
4. Verify old reads, new writes, reset behavior and the affected surface. Rebuild the bundle, run the [checks](../guides/tooling.md) and update the guides and map in the same change.

For rendering, visibility or request-scheduling migrations, compare scrolling and request counts before and after on the same target WebView using the [host procedure](../guides/testing.md). Record unresolved device checks separately.

Settings also survive a bundle update. Preserve `poster_ratings_imdb`, `poster_ratings_kp` and `poster_ratings_enrich`, including saved boolean and string false values. When changing preference keys or decoding, test an already configured host.

The independent [v1 compatibility fixture](../../../tests/integration/infrastructure/indexeddb/indexeddb.test.ts) checks the repository-level record format. Changes to media identity or key generation also require an old record seeded under its original key and read through the public lookup workflow. A future version upgrade needs its own fixture and test before release.
