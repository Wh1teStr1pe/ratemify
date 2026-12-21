# Layers and placement

Why: ADRs [0002](../../adr/0002-package-and-layers.md), [0005](../../adr/0005-ports-and-adapters.md), [0016](../../adr/0016-typed-errors-and-diagnostics.md), [0017](../../adr/0017-constants-and-policies.md), [0015](../../adr/0015-application-structure.md), [0020](../../adr/0020-strict-ddd-roles.md), [0021](../../adr/0021-composition-and-narrow-roles.md), [0022](../../adr/0022-ports-by-kind.md), [0025](../../adr/0025-boundaries-by-types-and-rules.md), [0032](../../adr/0032-roles-checked-through-the-type-checker.md), [0033](../../adr/0033-corrected-adr-records.md), [0037](../../adr/0037-domain-services-read-entities.md), [0040](../../adr/0040-type-rules-read-types.md), [0042](../../adr/0042-type-rules-without-false-hits.md).

The source entry is `src/bootstrap.ts`. Bun bundles it into the standalone browser script at the repository root. dependency-cruiser enforces the table below; the [executable rules](../../../.dependency-cruiser.cjs) are the source of truth.

| Location | Responsibility | May import |
| --- | --- | --- |
| `domain/value_objects/` | Immutable values, their invariants and their own rules | Value objects |
| `domain/services/` | Rules that span several entities; each exported function takes two entities or a collection of them. None exist yet | Services, entities, value objects |
| `domain/entities/` | Identity with owned state transitions; a method changes only its own instance and takes no other one | Entities, value objects |
| `application/ports/{external,repositories,system}/` | What the application needs from each kind of technology, and its typed errors | Ports of the same kind; external and repositories also `ports/errors` and value objects, repositories also entities |
| `application/ports/errors/` | The shared base of typed port failures | Nothing |
| `application/dto/` | Request and response models shared by two or more use cases | DTOs, value objects |
| `application/session/` | Application state outside the domain: title memory, unreadable marks, persistence order, title store, refresh queue, cache epoch | Session, ports, entities, value objects |
| `application/use_cases/<context>/` | One scenario per file; returns response models, never entities | Use cases, session, DTOs, ports, domain |
| `application/contracts/` | The public contract for presentation | Nothing |
| `application/mappers/` | Pure conversions between contract shapes and application models | Mappers, contracts, DTOs, value objects, domain services |
| `application/facade/` | Implements the public contract with the use cases | Facade, contracts, mappers, DTOs, use cases |
| `application/composition/` | Builds the application object graph from ports | Composition, facade, use cases, session, ports, DTOs, contracts, value objects |
| `infrastructure/external/cub/` | CUB transport, query shape and payload decoding | Same adapter, external ports, `ports/errors`, value objects |
| `infrastructure/repositories/indexeddb/` | IndexedDB connection, eviction and the versioned schema | Same adapter, repository ports, `ports/errors`, entities, value objects |
| `infrastructure/system/` | Browser clock, timers and console | Same adapter, system ports |
| `presentation/lampa/sources/` | The one registry of displayed sources: labels, setting names, card fields, native score classes | Sources, contracts |
| `presentation/lampa/markup/` | Lampa's markup that host and views both rely on | Markup |
| `presentation/lampa/host/` | Lampa globals, readiness, events, card payloads, visibility and CUB settings | Host, sources, markup, contracts |
| `presentation/lampa/presenters/` | View models from displayed ratings | Presenters, sources, contracts |
| `presentation/lampa/views/` | DOM drawing, styles and the plugin's own markers | Views, sources, markup, presenter view model types |
| `presentation/lampa/settings/` | Settings, preferences and extension branding | Settings, sources, host, contracts. Only `extension_icon.ts` can read `assets/brand/mark.svg`, and its only other local import is `extension_name.ts` ([0045](../../adr/0045-shared-monogram.md)). |
| `presentation/lampa/controllers/` | Binds visible cards to the ratings service | Controllers, sources, markup, host, presenters, views, settings, contracts |
| `bootstrap.ts` | Composition root: picks the adapters and starts the UI | Every production layer |
| Root `tests/` | Executable specifications and shared fixtures | Integration tests may use plugin and tooling. Unit tests cannot reach adapters, composition, bootstrap, integration, E2E or browser fixtures. |

Only adapters, ports, the composition, bootstrap and tests may implement a port, also through an object literal typed as the port. Only the IndexedDB adapter restores a title or reads its state, and no module keeps state at the top level: no collection that can change, closure or object holding one. Only the composition, bootstrap and the session itself create the session objects shared by the page. Only the title store and the composition may import `application/ports/repositories/`: the title store is the single writer of rated titles. No production module may import tests, and domain and application code may import neither npm packages nor Node built-ins. A test rejects time, timers, randomness, logging and browser globals in domain and application code, so they arrive only through ports.

## DDD roles

- An **entity** has an identity and a lifecycle. Its methods change its own state; it never returns a new copy of itself. `RatedTitle` is the only entity.
- A **value object** is immutable and owns the rules about itself, such as `RatingsPolicy` computing freshness or `MediaKey` deciding which card ID is a TMDB ID.
- A **domain service** holds a rule that belongs to no single entity or value, typically spanning several entities. There is none yet; do not move single-entity rules there.
- A **repository** loads and saves entities. `RatedTitleRepository` returns `RatedTitle`; the title store wraps it with memory and ordering. Readers get a read-only `RatedTitleView` from `peek`. Tracking and preload use `TitleReadiness` to decide whether to retry a read. `TitleRecords` provides mutable titles through `acquire` and `current`. Only the card observer needs `TitleObservations.finishRecovery`.
- **Identity** is typed: a `MediaKey` comes only from `parseMediaKey`, and session parts address titles by `MediaKeyId`, never by a plain string.
- A **use case** orchestrates: it loads an entity, calls its methods, saves it and returns a response model (`TitleRatings`). It holds no business rule and never hands out an entity. A use case that serves a view sends its results through an output boundary (`RatingsView`).

## Where code belongs

| A change is triggered by… | Owner |
|---|---|
| A score, media key or other value invariant | A value object in `domain/value_objects/` |
| A rule about one title's ratings over time | A method of `RatedTitle` |
| A rule spanning several entities | A function in `domain/services/` |
| A user-visible scenario | A use case in `application/use_cases/<context>/`. Keep its own request and response types beside it |
| A model that two use cases share | `application/dto/`. Extract it when the second use case needs it |
| A technology the application needs | A port in `application/ports/<kind>/`, an adapter in `infrastructure/<kind>/`, wired in bootstrap |
| What presentation sends and receives | `application/contracts/`. Map it in `application/mappers/` |
| A remote or stored format | The owning adapter: `cub/cub_title_payload.ts` or `indexeddb/schema/` |
| A Lampa field, event, global or markup | `presentation/lampa/host/` |
| How ratings look | A presenter's view model and its view |

Name a module after its responsibility. `common`, `helper(s)` and `util(s)` fail the import check.

## Dependency injection

`application/composition/compose_poster_ratings.ts` builds the whole application from ports. `bootstrap.ts` only picks the concrete adapters, calls it and starts the presentation; tests call the same function with fakes. Each collaborator receives the narrowest role it needs, for example `EpochTickets` instead of the whole epoch, so only the reset use case can start a new epoch. There is no container and no service locator.

## Session adapters

The lifecycle graph, display priorities, list scopes and cache ownership belong to the application. Bootstrap selects Robot3, Query Core, p-queue and Signals through application-owned system ports. The CUB transport owns HTTP metadata, its monotonic token bucket and the route circuit. The presentation only receives displayed ratings and tracking handles. No package types enter the core. See [ADR 0044](../../adr/0044-browser-adapters.md).
