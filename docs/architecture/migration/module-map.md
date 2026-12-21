# Module map

Why: ADRs [0013](../../adr/0013-documentation-ownership.md), [0015](../../adr/0015-application-structure.md), [0022](../../adr/0022-ports-by-kind.md).

Use this index to find the owner before changing code. Plugin paths are relative to `src/`. Test and script paths start at the repository root. The [layer guide](../guides/layers.md) defines permitted imports.

| Responsibility | Module |
|---|---|
| Composition root and host start | `bootstrap.ts` |
| Scores, sources, ratings, media keys, selection | `domain/value_objects/score.ts`, `rating_source.ts`, `ratings.ts`, `media_key.ts`, `source_selection.ts` |
| Card observations and accepted lookup scores | `domain/value_objects/card_observation.ts`, `rating_changes.ts` |
| Freshness, retry window and their durations | `domain/value_objects/lifetime.ts`, `ratings_policy.ts` |
| A title's ratings and their transitions | `domain/entities/rated_title.ts` |
| Ports by kind and their errors | `application/ports/external/ratings_source.ts`, `repositories/title_repository.ts`, `system/{clock,scheduler,diagnostics,cancel,lifecycle,channel,query_engine,dispatch}.ts`, `errors/port_error.ts` |
| Memory, unreadable marks, write order, title store, request sharing, reset epoch, view delivery, cancellation, diagnostic events | `application/session/title_memory.ts`, `title_roles.ts`, `flows.ts`, `lookup_admission.ts`, `preload_scope.ts`, `unreadable_titles.ts`, `persistence_order.ts`, `title_store.ts`, `title_recovery.ts`, `title_updates.ts`, `refresh_queue.ts`, `lookup_holds.ts`, `lookup_priority.ts`, `cache_epoch.ts`, `listener_delivery.ts`, `interest.ts`, `diagnostic_events.ts` |
| Scenarios | `application/use_cases/ratings/show_poster_ratings.ts`, `observe_card.ts`, `refresh_title_ratings.ts`, `clear_ratings_cache.ts`, `track_poster_ratings.ts`, `tracking.ts`, `track_dependencies.ts`, `prefetch_window.ts`, `preload_ratings.ts` |
| Shared request and response models | `application/dto/poster_query.ts`, `title_ratings.ts` |
| Public contract and its implementation | `application/contracts/poster_ratings.ts`, `application/facade/poster_ratings_service.ts`, `application/mappers/*` |
| Object graph | `application/composition/compose_poster_ratings.ts` |
| CUB query, transport and decoding | `infrastructure/external/cub/cub_detail_url.ts`, `cub_transport.ts`, `automatic_transport.ts`, `transport_budget.ts`, `retry_after.ts`, `source_pause.ts`, `cancellation.ts`, `fetch_transport.ts`, `cub_request.ts`, `cub_title_payload.ts`, `ratings_source.ts` |
| IndexedDB connection, eviction and stored record v1 | `infrastructure/repositories/indexeddb/indexeddb_connection.ts`, `stored_titles_limit.ts`, `indexeddb_title_repository.ts`, `schema/ratings_v1.ts` |
| Browser clock, timers, diagnostics, queries, dispatch, state machines and signal channels | `infrastructure/system/*` |
| Lampa globals, readiness, CUB settings, catalogs, events, card payloads and visibility | `presentation/lampa/host/*` |
| Upcoming rows, grid visibility and the active horizontal list | `presentation/lampa/host/catalog_window.ts`, `catalog_rows.ts`, `observe_cards.ts` |
| Active title and torrent sidebar | `presentation/lampa/host/active_title.ts`, `lampa_views.ts`, `presentation/lampa/views/torrent_ratings_view.ts` |
| Feed response identity and per-screen metadata | `presentation/lampa/host/feed_index.ts`, `feed_snapshots.ts`, `feed_cards.ts` |
| Displayed sources and Lampa markup | `presentation/lampa/sources/displayed_sources.ts`, `presentation/lampa/markup/lampa_markup.ts` |
| Badge and detail view models, DOM drawing, styles, plugin markers | `presentation/lampa/presenters/*`, `presentation/lampa/views/*` |
| Settings screen and interface translations | `presentation/lampa/settings/settings_screen.ts`, `settings_translations.ts` |
| Lampa event wiring, view selection and the lifetime of a subscription | `presentation/lampa/controllers/poster_controller.ts`, `rating_targets.ts`, `rating_bindings.ts`, `detail_handoff.ts`, `list_preload.ts` |
| Shared artwork and installed extension icon | [Brand assets](../../../assets/brand/), `presentation/lampa/settings/extension_icon.ts` |
| Release notes, asset integrity, Pages channels and delivery | [Release tooling](../../../scripts/release/), [site template](../../../site/index.html), [workflow](../../../.github/workflows/delivery.yml) |
| Executable specifications and shared fakes | `tests/unit/{domain,application,presentation,types,scripts}/`, `tests/integration/` (with `application/` for the composed graph and `scripts/` for the repository check commands), `tests/fixtures/`, browser HTML in `tests/fixtures/browser/` |

The moves to this structure kept the database name, version, store, keys and fields, and the settings keys.

The [delivery guide](../../delivery.md) maps CI jobs to checks. PR policy lives in `scripts/ci/`, coverage in `scripts/coverage/`, suite ownership in `scripts/testing/`, and visual comparisons in `tests/integration/browser/visual_regression/`.
