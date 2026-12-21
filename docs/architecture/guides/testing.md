# Testing

Why: ADRs [0010](../../adr/0010-test-boundaries.md), [0012](../../adr/0012-compatible-migration.md), [0023](../../adr/0023-failure-reporting-and-check-scope.md).

Use TDD. Reproduce a defect at the narrowest entry point that still exercises the failing contract, watch the test fail for the intended reason, then fix it. Rebuild the bundle and run every suite before committing.

| Level | Covers | Where |
|---|---|---|
| Domain unit | Value invariants, the merge and lifetime rules, catalog identity, every `RatedTitle` transition | `tests/unit/domain/` |
| Application unit | Each session part in isolation (memory, unreadable marks, write order, epoch, queue) and use cases with fake roles | `tests/unit/application/` |
| Application integration | The graph built by `composePosterRatings` with fake ports, a manual scheduler and a controlled clock: freshness, retries, reset during work, request sharing, view tracking, the visibility delay | `tests/integration/application/` |
| Presentation unit | Lampa card mapping | `tests/unit/presentation/` |
| Contract | The same scenarios, including typed failures, against every implementation of a port and its test fake: repositories, ratings sources, scheduler, clock and diagnostics | `title_repository_contract.test.ts`, `ratings_source_contract.test.ts`, `cub_transport_contract.test.ts`, `system_ports_contract.test.ts` |
| Integration | Use cases with the real CUB adapter, the CUB decoder, the IndexedDB adapter against an independently created v1 database, presenters with views on a DOM | `tests/integration/` |
| Browser | The shipped bundle in Chromium on offline Lampa and Cardify fixtures | `host_lifecycle.test.ts`, `detail_layout.test.ts`, `feed_ratings.test.ts`, `cache_recovery.test.ts`, `cub_transport.test.ts`, `cub_cancellation.test.ts`, `cub_scheduling.test.ts`, `catalog_rows.test.ts`, `feed_lifecycle.test.ts`, `settings_lifecycle.test.ts` |
| Tooling | Each repository check rule in isolation, and each command against a temporary git repository | `tests/unit/scripts/`, `tests/integration/scripts/` |
| Architecture | Import rules against real dependency-cruiser, the metrics and DDD rules of the syntax tree and of the type checker, each with planted violations, | `tests/integration/architecture/` |

## Test layout

[ADR 0046](../../adr/0046-test-layout.md) places tests at the repository root. Every executable test belongs to one suite in the [registry](../../../scripts/testing/suite_registry.ts). Imports have no effect on selection. Use snake_case stems. Keep contract tests next to their adapters with the suffix `_contract.test.ts`.

| Command | Scope |
|---|---|
| `bun run test unit` | Isolated tests under `tests/unit/` |
| `bun run test integration` | Application, infrastructure, presentation and script integrations |
| `bun run test architecture` | Import boundaries and static checks in `tests/integration/architecture/` |
| `bun run test browser` | Chromium with Lampa fixtures or the installation site |
| `bun run test:visual-regression` | Playwright pixel checks under `tests/integration/browser/visual_regression/` |

Use `bun run test:all` to run both engines as on push. The Bun runner executes all four Bun suites by default and isolates integration files in separate processes. Playwright owns `*.pw.ts` exclusively. Browser fixtures model the host. Full-host E2E remains [separate work](https://github.com/Wh1teStr1pe/ratemify/issues/24). The live and endurance scenarios are opt-in through `bun run smoke` and `bun run endurance` in Maintenance.

The three fixture directories hold data builders, fake implementations and browser setup. Shared fakes live in `tests/fixtures/fakes/`. [`core.ts`](../../../tests/integration/application/core.ts) calls the same `composePosterRatings` as bootstrap, so a test exercises the real collaboration with controlled ports.

The two cache recovery suites cover different failures. In Chromium, abort the first IndexedDB read transaction, update or reopen the poster, wait for the merged write to commit and reload the page. In the application graph, simulate more unreadable titles than the diagnostic limit while a poster or request still holds the first title. Verify the number of writes as well as the scores.

For CUB, compare the real bundle on direct and native routes with a film and series. Use a delayed local server for cancellation checks. Measure from mounting the new poster to starting its request and independently verify the old connections close. Keep the device cache isolated. Simulate a blocked route, missing cancellation support, late replies and rapid scrolling.

For full host acceptance, install the exact bundle on Lampa, visit at least two catalog sections, scroll away and back, then open the same title in details. Try both themes, both single-source preferences and a card without scores. Navigate away during the 300 ms delay and inspect request counts for repeated keys. Record the Lampa version, theme, WebView and cache state before reporting performance; browser fixtures do not establish on-device frame times.

Check all four combinations of Lampa's quality and episode marks on focused film and series cards, both standard and wide. Include a watched title so the progress panel appears. Verify the badge stays fixed, native marks remain visible when enabled and the original progress position returns without scores.

For catalogs, check the first visible frame while moving down themed lines, moving right to More and paging down the grid after opening More. Use a clipped scroll container, newly appended posters, a duplicated title, disabled enrichment, preference changes, and a row removed before its lookup. Distinguish missing source data from delayed rendering.

In the feed, check all seven category labels at all three interface scales. Compare the native labels before and after the bundle loads. Verify that scores on later pages appear in the first frame with a warm cache, that rapid scrolling does not repeat lookups, and that leaving the screen cancels queued feed work.

## Surviving mutants

A mutation run changes one rule at a time and runs the selected suites. A survivor needs a behavioral test or an explanation of equivalence under the relevant contract. The following historical examples are context for review. Only the exact entries in the [review policy](../../delivery.md#reviewing-mutations) are classified automatically. Rewrites that change only syntax are left out: an added `void 0`, a type assertion, a temporary variable, or `continue` for a `break` whose loop ends on the next pass anyway.

| Mutant | Why no test tells it apart |
|---|---|
| The refresh takes its baseline from the title in memory instead of the loaded one | The title store returns the title in memory when there is one |
| IndexedDB runs every upgrade step instead of those after the old version | There is one step, and it runs only from version 0 |
| The v1 decoder drops its type check of `retryAfter` | `retryNotBefore` rejects anything that is not a finite number |
| A settled title is shown with the card's scores instead of none | Observing the card has already put its scores into the title |
| The contract lists IMDb after Kinopoisk | Key order is not part of the contract; presentation has its own display order |
| The facade passes `keeps` a copy of the tracking that holds only `pending` | `keeps` takes a `PendingTracking`, which has nothing else |
| The facade passes the use case's ratings without mapping them | The domain and the contract name the same sources; a new domain source fails to compile until the mapper describes it |
| Eviction reads one key more, or goes on when nothing is in excess | The extra read deletes nothing |
| The poster badge goes first in its view instead of last | The badge is positioned absolutely above the native content, which a computed-style test pins |
| A detail score is found at any depth of its row | The plugin only adds scores as direct children of the row |
| The link check drops its test for a bare `#` and the backticks of headings | The empty-anchor check and the punctuation filter cover both |
| A changed file reported as a copy is read as a rename | git reports copies only with `-C`, which the checks never pass |
| dependency-cruiser's rule for check rules drops the optional `node:` prefix | dependency-cruiser reports `node:fs` as `fs` |

## Generated sequences

The integration suite runs 2,500 fast-check sequences with seed 421712. The independent model checks both listeners, cancellation, memory and the persisted record after each event. Reproduce failures using the seed and the minimal counterexample printed by fast-check. Keep the minimized scenario as a deterministic regression when fixing a failure.

## Failure injection and review

Run `bun test tests/integration/application` for the composed request graph. The `async_lifecycle` suite injects failures through the dispatch, request and timer ports and checks the public view and preload contracts. The `turnover` suite forces subscriber interleavings. Use `cub_transport_contract`, `indexeddb_connection` and `system_ports_contract` for adapter failures. Run browser suites individually after rebuilding, then run `bun run test` for the entire project. See the [resource ownership table](threading.md#completion-and-cancellation-contracts).

At each await or callback boundary, check who can finish the operation, who can still consume it, how the last interest leaves, and which events are legal after reset. Check both the waiting subscriber and the physical worker. Verify the next item and a subsequent attempt separately. A failure injector should preserve the contract of every unaffected port.

## Local diagnostics

Run this in the WebView DevTools console after the plugin loads.

```js
window.ratemifyMetrics()
```

The snapshot is read-only and covers the current page. Missing counters are zero. The plugin keeps the counters on the device and records no title IDs, URLs or credentials in them.

| Counter | Interpretation |
| --- | --- |
| `firstScoreMs` / `firstScoreSamples` | Mean time in milliseconds from tracking a view to delivering its first IMDb or Kinopoisk score. |
| `queueMs` / `queueSamples` | Mean time in milliseconds from requesting a refresh to starting the lookup. |
| `directAttempts`, `nativeAttempts` | Physical attempts on each route. A handoff counts once on each route. |
| `sourceProbes` | Checks that CUB accepts requests again after throttling. |
| `routeProbes` | Checks that the direct route works again after a connection failure. |
| `prefetchProbes` | Distant titles sampled after a series of unproductive lookups. |
| `backgroundUseful` | Fresh background results that changed a selected score. |
| `backgroundViewed` | Useful results followed by a foreground display of that title in the same active list. Each title counts once per batch. |

Only divide by positive sample counts. The ratio of `backgroundViewed` to `backgroundUseful` measures subsequent displays in the same list. It excludes later visits and does not measure viewing time.

## Coverage and visual baselines

Run the following from the root with dependencies and Chromium installed.

```sh
bun run lint
bun run test:visual-regression
bun run coverage
```

The ordinary test command tests the production bundle. The separate coverage run instruments every executable TypeScript module in the plugin and in `scripts/` in an isolated tree. Files under tests, type-only files and dependencies are outside those scopes. Workflow configuration and shell policies have explicit contract tests. Collect browser counters before closing and reloading pages. Merge the Bun and Chromium counters using the same Istanbul identities. Reject missing sources, mismatched identities and incomplete maps. Compare covered and total counts for all four metrics without rounding. Open `reports/coverage/public/index.html` for the overview and both HTML reports. Each scope must have executable lines. The same run generates LCOV, Cobertura and JSON outside the public directory.

Use the platform-specific images in `tests/integration/browser/visual_regression/baselines/` for Chromium on Linux and macOS. Review every diff before replacing a baseline. To deliberately regenerate local references, run:

```sh
bunx playwright test --update-snapshots=all
```

A focused mutation check can be run separately.

```sh
bun run mutation --force --mutate src/domain/value_objects/score.ts
```
