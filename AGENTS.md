# Development rules

Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing the plugin. Locate the affected module in the [module map](docs/architecture/migration/module-map.md), then follow the relevant [topic guide](docs/architecture/README.md).

- Write all repository text in English, including this file, documentation, code comments, UI strings, and commit messages. Translations belong in the settings catalog and installation catalogs. Generate translated READMEs with `bun scripts/release/readmes.ts .`.
- Every change must strictly follow all five SOLID principles, including changes to plugin code, tests, build scripts and repository checks. Apply the [SOLID review](docs/architecture/guides/checks.md#solid-review) before committing and after every fix. Resolve violations before proceeding.
- Write plugin source in strict TypeScript. Treat unknown Lampa and CUB payloads as `unknown` and validate them at the adapter boundary.
- Use `bun run typecheck` to check core, browser, test and script types, Bun for tests and browser builds, and a single IIFE file named `ratemify.js` for distribution.
- Use Lampa's DOM and settings API for presentation and IndexedDB for persistent ratings.
- Record changes to architectural boundaries in an ADR, in the same commit as the import rules, and update the relevant guide and tests.
- Presentation may depend on its own layer and `application/contracts/` only. Domain rules belong in the domain; scenarios belong in use cases.
- Read the [layer guide](docs/architecture/guides/layers.md) before placing new code. Wire use cases in `application/composition/` and pick adapters in `src/bootstrap.ts`.
- Follow the [type ownership rules](docs/architecture/guides/layers.md#where-code-belongs) for use-case DTOs, port contracts, external payloads and versioned storage schemas.
- Run the [architecture check](docs/architecture/guides/checks.md) when changing imports or boundaries. Use Conventional Commits.
- Repository checks in `scripts/checks/` follow the same rules: a pure rule and a thin command per check, typed, tested and never importing the plugin. See the [toolchain guide](docs/architecture/guides/tooling.md#repository-checks).
- Include an [architecture audit](docs/architecture/guides/checks.md#architecture-audit) in every code review, including follow-up reviews after fixes. Report its findings alongside the behavioral test results.

## Mandatory SOLID review

- **Single responsibility.** Give each module one reason to change and each resource one owner.
- **Open/closed.** Keep extension points at the boundary that owns the variation. Adding an adapter must preserve unrelated policies.
- **Liskov substitution.** Verify that every implementation and test double preserves its contract, including failure, cancellation, ordering and cleanup.
- **Interface segregation.** Give each consumer only the operations it needs. Make required completion and failure handling explicit in its types.
- **Dependency inversion.** Define abstractions in the consuming layer and inject concrete implementations at composition boundaries.

Check import boundaries with prek. Trace the affected behavior across layers and report any remaining limitations alongside the test results.

## Review checklist

1. One reason to change: the change serves one actor.
2. Dependencies point inward and the import check passes.
3. A port carries no technology: no `IDB*`, `XMLHttpRequest` or `Lampa` types in its signature.
4. Titles are addressed by `MediaKey`, or `MediaKeyId` inside the session, never by a plain string.
5. A port has at most seven members, and a port with several implementations has a contract test that covers failures.
6. A failure crossing a port is typed and has a `code()`.
7. A recovered failure is reported once, where it is handled.

Do not name modules `common`, `helpers` or `utils`, raise an architecture threshold in [thresholds.ts](tests/integration/architecture/thresholds.ts), use time, timers, logging or browser globals in domain or application code, keep module state in any plugin module, return an entity from a use case, add a domain service for a single entity, or write a rated title anywhere but the title store.

## Test-driven development

- Use TDD for every feature and bug fix. First run a behavioral test and observe it fail for the intended reason. Implement the smallest change that passes, then refactor with the tests green.
- For a bug fix, first write a test that reproduces the bug as the user sees it. For a feature, first write tests for the requested behavior.
- If no honest test is possible, say so in the report and the commit. Do not write a weak test that would pass without the change.
- In the commit message of a feature or fix, state how the test failed before the change (`Red before: ...`) and that it passes after.
- A refactor changes structure only, with its tests unchanged. If it adapts test support to a changed type, the commit message names that support. A change of behaviour goes into its own `fix` or `feat` commit with its red test.
- A test added for existing behaviour is a characterization test: say so in the commit and prove it by breaking the rule it pins and watching it fail.
- Run the touched tests while working. The pre-commit hook runs the fast checks, the commit-msg hook checks the message, and the pre-push hook runs the full suite; install them with `prek install` and do not bypass them.
- Place isolated tests of rules and use cases in `tests/unit/`. Place tests that exercise collaborating production components or real adapter contracts in `tests/integration/`.
- Follow the [test layout](docs/architecture/guides/testing.md#test-layout). Keep test code under root `tests/`. Use snake_case names and `*.test.ts` for Bun, `*.pw.ts` for Playwright visual regression. Register new locations in `scripts/testing/suite_registry.ts` together with their CI and discovery tests.
- Keep shared test data in `tests/fixtures/builders/`, controlled implementations in `tests/fixtures/fakes/` and browser setup in `tests/fixtures/browser/`. Unit tests must remain isolated even through transitive imports.
- Run `bun run test` and `bun run test:visual-regression` for full verification. Browser integration uses controlled host markup. Reserve E2E for actual Lampa.
- For a regression, reproduce the failure through the affected entry point. The hooks run the fast suites on commit and the full suite on push.

## Responsive UI verification

Always test multiple viewport sizes when a change can affect what fits on screen. This includes layout, text or translations, fonts, icons, new or conditional controls, focus and navigation, asynchronous content, and viewport-dependent rendering or loading. Apply the matrix to the affected surfaces only. Changes with no visual or viewport impact, such as internal cache logic or documentation edits, do not require this matrix.

Use real browser viewport dimensions in CSS pixels. Test every listed size for the affected form factors. For shared layouts, cover all rows. Also check both sides of any changed breakpoint.

| Form factor | Viewports |
|---|---|
| Phone portrait | 320×568, 360×640, 390×844, 412×915, 480×800 |
| Tablet portrait | 768×1024, 820×1180, 1024×1366 |
| Small landscape | 568×320, 600×338, 640×360, 640×480, 720×405, 768×432, 800×450, 800×600, 854×480, 960×540 |
| HD and compact desktops | 1024×576, 1024×768, 1152×648, 1280×720, 1280×800, 1280×1024, 1360×768, 1366×768, 1440×900, 1536×864, 1600×900, 1680×1050 |
| Full HD to QHD | 1920×1080, 1920×1200, 2048×1152, 2560×1440, 2560×1600 |
| Ultrawide | 2560×1080, 3440×1440, 3840×1080, 3840×1600, 5120×1440, 5120×2160 |
| 4K to 8K | 3840×2160, 4096×2160, 5120×2880, 7680×4320 |

- For Lampa, exercise Small (90%), Normal (100%) and Larger (105%) at each applicable size. Use Lampa's minimum font size. Test both standard and Cardify layouts where supported. For the installation site, include browser zoom and text reflow.
- Vary text independently of Lampa interface size and display density. At each applicable viewport and Lampa size, test 85%, 100%, 105%, 110%, 115%, 120%, 125%, 130%, 150%, 175% and 200% text. Include the X5 profile (1920×1080 display, 1280×720 CSS pixels, DPR 1.5, 115% text). Record browser text scaling separately from physical Android font scaling.
- Preserve the original layout through 130% on standard cards. At larger sizes and on narrow surfaces, let complete scores wrap without clipping, overlapping host controls or moving content on focus. Check the first score of every wrapped line against the leading edge and compare the same content at the same scale before and after the change.
- Check representative scaled displays in addition to native viewports. Include 125%, 150%, 175%, 200%, 250% and 300% where applicable. Record the effective CSS viewport and pixel ratio. A diagonal in inches alone cannot determine either value.
- Exercise relevant states before, during and after focus changes, loading and optional controls appearing or disappearing. Check long labels, large counts, clipping, overlap, unintended movement and restoration. Keep regression tests for failures.
- Report the tested resolutions, scales, themes and limitations. Label physical captures and emulations separately. Keep paired screenshots of distinct outcomes outside the repository unless requested or needed as test baselines.

## Pull requests and local review

- Start from the current main branch. Use a short-lived branch named `<type>/<issue-number>/<kebab-case-description>`. Only the repository owner may omit the issue number. The verified Dependabot identity uses its own branch namespace.
- Open a draft pull request. Link the matching repository issue on its own line with `Closes #123` or `Refs #123`. Use a Conventional Commit title that preserves the largest version change. For features and fixes, record the observed failure and passing evidence on separate lines starting with `Red before:` and `Green after:`. Keep these lines outside comments and code examples.
- Review locally before requesting a merge. Check the entire diff, new files, architecture, access scopes, data flow, asynchronous ownership, failure recovery, cache, proxy behavior, rendering and compatibility. Reproduce each actionable finding with a failing test. Review each fix and the affected contracts again until no new actionable findings remain. Finish with a fresh review of the complete change and tests on the final revision. Record unverified cases.
- AI review integrations are disabled by design. Only humans decide whether to merge ordinary pull requests. A separate policy allows verified Dependabot development patches and allowlisted minor updates after successful checks, as defined in the delivery guide. Use squash only. Keep the final title and body consistent with the checked PR. Resolve discussion threads and wait for `ci / required`. Never bypass branch protection. Never delete local work or worktrees automatically.
- Preserve full line, statement, function and branch coverage separately for plugin and tooling. Never add ignore directives or weaken a threshold to hide a failure. Review the [delivery guide](docs/delivery.md) before changing checks or publishing. A Stable release always requires a separate manual decision.

## GitHub contributions

Use [CONTRIBUTING.md](CONTRIBUTING.md) for issues and pull requests, including submissions through APIs and the CLI. Keep the required fields, types and label conventions consistent with the checked-in forms and PR template. When editing, preserve existing evidence and unrelated metadata. Use the repository skills [`$issue`](.agents/skills/issue/SKILL.md) and [`$pr`](.agents/skills/pr/SKILL.md) for drafting, creation and edits.
