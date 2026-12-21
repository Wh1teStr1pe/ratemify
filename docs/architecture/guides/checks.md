# Architecture checks

Why: ADRs [0019](../../adr/0019-architecture-checks.md), [0023](../../adr/0023-failure-reporting-and-check-scope.md), [0025](../../adr/0025-boundaries-by-types-and-rules.md), [0028](../../adr/0028-architecture-rules-in-hooks.md), [0029](../../adr/0029-checks-that-cannot-be-skipped.md), [0030](../../adr/0030-recorded-exceptions.md), [0031](../../adr/0031-pushed-commits-and-hook-configuration.md), [0032](../../adr/0032-roles-checked-through-the-type-checker.md), [0033](../../adr/0033-corrected-adr-records.md), [0037](../../adr/0037-domain-services-read-entities.md), [0040](../../adr/0040-type-rules-read-types.md), [0042](../../adr/0042-type-rules-without-false-hits.md).

Install the Node.js, Bun, typos and Gitleaks versions `mise.toml` pins, and prek. From the repository root run:

```sh
bun install --frozen-lockfile
prek install
prek run architecture --all-files
```

The pre-commit hook runs dependency-cruiser on the plugin sources in `src` and the root `scripts` and `tests` trees. Run `bun run check:architecture` for the same graph check outside Git. New clones need their own hook installation.

The [configuration](../../../.dependency-cruiser.cjs) checks allowed local imports, production imports of tests, unresolved imports and cycles. Domain and application code may use language primitives and internal modules allowed by the layer guide. Importing Node built-ins or npm packages into those layers fails the check.

Bootstrap can wire any registered production layer. Its local imports must resolve inside those layers. Type-only imports and re-exports participate in the graph. When a project tsconfig is present, its path mappings are used for resolution. For example, a use case may import a repository interface from `application/ports`. Importing its IndexedDB implementation from `infrastructure` fails the check.

The hook checks both runtime and type-only imports. Presentation's only application entry is `application/contracts/`, which has zero outgoing imports; that also catches a domain type re-exported through it. Presentation imports of the domain, use cases, the facade, DTOs, ports and infrastructure fail the check. Inside presentation, views import only the types of presenters, their view models, and the host sees neither presenters nor views.

The hook rejects imports between adapters in both directions. It permits a use case to import from `application/dto/`. Reviewers verify that two distinct use cases share a shape before extracting a DTO. Session state cannot import use cases, and ports cannot import session state. The integration suite exercises both allowed and forbidden imports against the real dependency-cruiser configuration.

Inside the domain, value objects import only value objects, entities also import entities, and services also import entities and services. A production module named `common`, `helper(s)` or `util(s)` fails the check: name a module after its responsibility.

Every source module must belong to a registered location, including an isolated module with zero imports and zero importers. An isolated module inside a registered layer is valid.

A unit test may not import an adapter, the composition, bootstrap, an integration test, an E2E scenario or a browser fixture, including through re-exports: a test that needs them is an integration test. A commit that changes the configuration must add or update an ADR whose new lines name the import rules or dependency-cruiser, and every layer in its matrix must be named in the [layer guide](layers.md).

[`metrics.test.ts`](../../../tests/integration/architecture/metrics.test.ts) keeps each port interface to at most seven members, each production module to at most 150 lines, each module to at most 14 imported or re-exported modules and each function to at most 18 paths, counting `&&`, `||`, `??` and their assignment forms. The thresholds live in [`thresholds.ts`](../../../tests/integration/architecture/thresholds.ts); a hook rejects a commit that raises or removes one, and a test lets the other tests use a threshold only as the right side of `>` or as the length of a planted fixture, so no arithmetic loosens it. [`bundle_freshness.test.ts`](../../../tests/integration/scripts/build/bundle_freshness.test.ts) fails when the committed bundle differs from a fresh build. Only the title store module itself, the ports and the composition may import repository ports: the title store is the single writer of rated titles. Raise no threshold; split the module, the function or the port instead. The same test rejects an entity instance method that creates or returns a new entity, and time, timers, randomness, logging, the runtime (`process`, `Bun`) or browser globals in domain and application code.

[`rules.test.ts`](../../../tests/integration/architecture/rules.test.ts) checks the DDD roles: an exported use case signature does not name `RatedTitle`, its state or its view; value objects are readonly data, not classes; no plugin module keeps a `let`, a shared instance or an object or array literal that `Object.freeze` does not wrap at the top level, and a literal nested in a frozen one is frozen too, since freezing is shallow, and holds no instance created with `new`; `application/contracts/` declares only types; and every port that an adapter names has a `*_contract.test.ts` that uses its name in code, not only in a comment or a string. A repository check rule reaches neither `console` nor `process` nor `Bun` nor TypeScript's `sys`, and no check uses `globalThis`. Every rule in both files runs on the production sources and on planted sources that it must reject.

[`types.test.ts`](../../../tests/integration/architecture/types.test.ts) checks the roles through the type checker, which follows inferred types: a use case returns no type that reaches the entity, an entity method or getter neither takes, returns nor builds another instance of its class, a value object holds no array, map or set that can change, a port is an interface and counts the members it inherits, no top-level value holds state, however it is created: a value that can be called, a collection with mutators, an object with such a property, or a platform object with a setter or `abort` method, or a regular expression that is global or sticky, must be a function, a reference or a frozen literal of such values, spreads included, so a factory's closure, a frozen object holding a `Map`, an `AbortController`, a global regular expression or a static field that changes is rejected, an object literal typed as a port, frozen or not, appears only in adapters, ports, composition and bootstrap, only the IndexedDB adapter restores a title or reads its state, only the composition, bootstrap and the session name a session factory, a top-level function or static method whose awaited result holds state, however it is imported, copied, destructured, called or passed on (a use case may create the per-call `createInterest`), a function a domain service exports takes two entities or an array, tuple, set, map, iterable or record of them, and no port or session function takes a title as a string, optional, nullable or in an array or set, also destructured, named `id`, `key`, `media`, `title`, their plurals, or ending in `Id` or `Key`. Each rule also runs on a fixture that plants the violations it names, so a rule that stops matching fails.

Review responsibilities, runtime data validation, dependency injection and calls to browser globals during code review. The import graph only captures dependencies visible to static analysis. Follow the red, green, refactor cycle. For a focused iteration, run a single test file or filter by name. Run `bun run test unit`, then `bun run build` before `bun run test` and `bun run test:visual-regression`. Run `bun run typecheck` to check the inner layers with an ECMAScript-only library, the browser entry with DOM types, the test sources and the repository checks with their own configurations. Verify scrolling on the target TV separately.

The integration suite exercises the distributed bundle in headless Chromium on offline default and Cardify detail fixtures. After installing dependencies, run `bun run playwright install chromium` once. Rebuild the bundle before testing changes to its source.

## Architecture audit

In each review, trace the affected workflow from its entry point through the use case and its ports. For a project-wide review, cover each production layer. Use the [module map](../migration/module-map.md) and the relevant [ADRs](../../adr/README.md) to check these points:

- **Dependencies and wiring.** Run `bun run check:architecture` and `bun run typecheck`. Inspect the actual callers and bootstrap wiring. Presentation consumes the public contract, the core owns its abstractions, and concrete adapters meet in bootstrap.
- **Ownership.** Check where decisions and types live. The domain owns value invariants and rating transitions, the application owns scenarios, ordering and selection, and adapters own host events, wire payloads and storage schemas. Verify DTO placement against the [layer guide](layers.md#where-code-belongs).
- **Behavior at boundaries.** Apply the SOLID criteria below to the affected contracts. Trace the success and failure paths, including cancellation, stale results and persistence compatibility where applicable. Identify the tests that exercise those paths.

Report the reviewed scope, automated results, manual findings and any unverified behavior. For a confirmed defect, follow the repository's TDD workflow and repeat the affected checks after the fix.

## SOLID review

Each principle is checked on three tiers, as in the canon: a mechanical rule that fails the build, a metric with a baseline that may only decrease, and what only review can judge.

| Principle | Mechanical rule | Metric | Review |
|---|---|---|---|
| Single responsibility | Layer matrix and banned generic names | Module length ≤ 150 lines; fan-out ≤ 14 imports outside composition roots; ≤ 18 paths per function | Name the one actor that would ask to change the module: Lampa layout, rating rules, scenario orchestration, CUB transport or stored format |
| Open/closed | New sources fail to compile until the contract mappers, the presentation source registry and the v1 schema describe them | None | A new technology adds a port of its kind and an adapter; a new source edits only the places the compiler names |
| Liskov substitution | Every implementation of a port, including test fakes, passes the same contract test, failures included; a port with an adapter but no contract test fails the build | None | Timing and ordering that a contract test cannot express |
| Interface segregation | None | Port interfaces ≤ 7 members | Each consumer receives the narrowest role (`TitleLookup`, `EpochTickets`, `RefreshSubscriptions`) |
| Dependency inversion | Core free of time, logging and browser globals; no plugin module keeps module state; ports implemented only in adapters, ports, the composition, bootstrap and tests; adapters see only ports of their kind; the public contract declares only types | None | Bootstrap picks adapters; `composePosterRatings` wires the application |

### Exceptions

| Exception | Why | Removed when |
|---|---|---|
| The Lampa host reads the CUB settings | The CUB adapter must not see Lampa | The plugin has its own CUB settings |
| `composePosterRatingsParts` is exported | Tests observe the graph bootstrap builds | Tests can observe through the public contract alone |
| Composition roots skip the fan-out metric | They wire every collaborator | Never; they are the composition |
| `RatedTitle.restore` accepts a decoded state | The schema validates it first | A second storage format needs its own decoder |
| The track use case returns a plan and a tracking handle | Tracking a view has a lifetime; the handle carries no entity | Never; ratings still reach the view as `TitleRatings` |
| `wantsRatings` lives with `PosterQuery` | Moving it would raise the track use case above the fan-out threshold | The track use case is split |

Review the changes in responsibilities and the number of dependencies when a module grows. The import graph and TypeScript enforce structure. Contract tests enforce observable behavior. Review covers the domain meaning of operations, exception handling and ownership of state. Measure scrolling and repeat requests on a target device before making a performance claim.

## Completion audit for the ratings session

Review each step to convergence. Reproduce each behavioral finding with a failing test, apply the smallest fix, rerun the affected tests, then review the change again. A pass ends when it finds no new actionable defect. Record open limitations separately from passing results.

After the final step, audit the whole diff, including pre-existing working changes, against Clean Architecture, the DDD model, all five SOLID principles and the contracts above. Compare each selected pattern with its actual implementation, alternatives, maintained library APIs and the failure modes it is meant to prevent. Cover data flow, identity, request sharing, stale data, state machines, mailbox ordering, cancellation, backpressure, rate and burst control, recovery, adaptive warming, diagnostics and generated tests. Check for duplicate ownership, unnecessary abstractions and remaining conceptual risks. Re-run the complete suite and verify the shipped artifact on the target device with both themes and cold and warm caches. Keep device settings and the user's data intact.
