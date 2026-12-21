# Ratemify architecture

The plugin shows IMDb, Kinopoisk and TMDB ratings on Lampa posters, feed entries, detail pages and torrent sidebars. The shared cache holds IMDb and Kinopoisk scores. The TMDB average comes from the current card. It follows Clean Architecture with tactical DDD: dependencies point inward, the domain models what the plugin knows about a title, and technologies sit behind application-owned ports. The distributed artifact is one browser script built from `src/bootstrap.ts`.

| Question | Reference |
|---|---|
| Where does a new file, DTO, port or rule belong? | [Layers and placement](docs/architecture/guides/layers.md) |
| Who owns the queue, subscriptions and traffic policy? | [Concurrency](docs/architecture/guides/threading.md), [ADR 0044](docs/adr/0044-browser-adapters.md) |
| What is a rated title, and which rules does it enforce? | [Domain model](docs/architecture/guides/domain.md) |
| Which imports are allowed? | [Executable rules](.dependency-cruiser.cjs) and [checks](docs/architecture/guides/checks.md) |
| How does this map to the reference architecture? | [Canon map](docs/architecture/canon-map.md) |
| Why is it built this way? | [Decision log](docs/adr/README.md) |
| How are changes verified? | [Development rules](AGENTS.md) and [testing](docs/architecture/guides/testing.md) |

## Layers

```text
presentation   ─► application/contracts ◄─ application/facade ─► use_cases ─► session ─► ports ─► domain
composition    ─► facade, use_cases, session, ports
infrastructure ─► application/ports ─► domain
domain:           services ─► entities ─► value_objects
bootstrap      ─► every production layer
```

```text
src/
  bootstrap.ts                            composition root: picks adapters, starts the UI
  domain/
    value_objects/                        Score, MediaKey, RatingSource, Ratings, CardObservation, SourceSelection, lifetime, RatingsPolicy
    services/                             rules spanning several entities (none yet)
    entities/                             RatedTitle: one title's ratings; methods change the title itself
  application/
    contracts/                            the public, import-free contract that presentation uses
    facade/                               implements the contract on top of the use cases
    mappers/                              contract shapes to and from application models
    dto/                                  PosterQuery request and TitleRatings response models
    use_cases/ratings/                    show, observe, refresh, clear, track and preload
    session/                              title store, recovery, ordered writes, per-title mailboxes, admission, reset epoch, preload scopes
    ports/{external,repositories,system}/ RatingsSource, RatedTitleRepository, Clock, Scheduler, Diagnostics
    ports/errors/                         the shared base of typed port failures
    composition/                          builds the object graph from ports
  infrastructure/
    external/cub/                         CUB query shape, transport and payload decoding
    repositories/indexeddb/               connection, eviction and the versioned schema
    system/                               browser clock, diagnostics, subscription channels, lifecycle, query and dispatch adapters
  presentation/lampa/
    sources/                              the one registry of displayed sources
    markup/                               Lampa markup shared by host and views
    host/                                 Lampa globals, readiness, CUB settings, events, card payloads and visibility
    presenters/                           view models for posters and detail rows
    views/                                DOM drawing, styles and plugin markers
    settings/                             the plugin's settings screen
    controllers/                          binds catalog views and mounted feed entries to the ratings service
tests/{unit,integration,fixtures}/        executable specifications and shared fixtures
```

Presentation sees only `application/contracts`. Use cases depend on the domain and on ports, never on a technology, and return response models, never entities. Each adapter implements one port and cannot import an adapter of another folder; the system adapters share `infrastructure/system/`. Only bootstrap knows every concrete class, and `composePosterRatings` is the only place that wires the application. The [layer guide](docs/architecture/guides/layers.md) lists every allowed edge, and dependency-cruiser rejects any other.

## Invariants

- A rated title is changed only through its own methods, which change that instance; readers get a read-only view, and only the title store persists it. [Domain](docs/architecture/guides/domain.md)
- A score missing from a lookup is unknown and never erases a known score. A failed lookup keeps known scores and their freshness.
- A cache reset advances one epoch. Work started in an earlier epoch cannot write to the cache or reach a view. [Concurrency](docs/architecture/guides/threading.md)
- A stored record that could not be read is not overwritten until a later read succeeds or the cache is reset.
- The plugin changes only its own badges, marker classes and stylesheet in the host DOM. [Rendering](docs/architecture/guides/rendering.md)
- IndexedDB v1 records and saved settings stay readable across releases. [Migration](docs/architecture/migration/plan.md)

## Glossary

**Rated title** is the plugin's knowledge about one TMDB title: its scores, freshness, retry window, the last scores its cards showed and the sources its freshness covers. **Media key** is a TMDB media type and ID. **Card score** is a score the current Lampa card carries. **Lookup** asks CUB for a title's scores. **Enrichment** is the setting that allows lookups. **Freshness** is the moment until which known scores are current. **Retry window** delays the next lookup after a failure. **Epoch** is the period between two cache resets. **Cardify** is a Lampa theme with its own detail layout.

## Documentation

[AGENTS.md](AGENTS.md) holds contributor rules. The [architecture index](docs/architecture/README.md) leads to the guides, the [module map](docs/architecture/migration/module-map.md) and the [canon map](docs/architecture/canon-map.md). The [decision log](docs/adr/README.md) records why the boundaries are where they are.
