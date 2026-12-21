# 0028. Check the DDD roles, thresholds and boundary records on every commit

Status: Accepted, amended by [0031](0031-pushed-commits-and-hook-configuration.md) and [0029](0029-checks-that-cannot-be-skipped.md), then by [0036](0036-adr-links-tied-to-their-records.md), then by [0032](0032-roles-checked-through-the-type-checker.md) and [0033](0033-corrected-adr-records.md), then by [0046](0046-test-layout.md)
Date: 2026-12-07

## Context

The import graph and the metric tests left several rules of ADRs 0020, 0023 and 0025 to review: use cases return DTOs, value objects are immutable, the public contract has no code, every port with an adapter has a contract test, and unit tests stay isolated. A threshold could be raised in the same commit that needed it, a boundary rule could change without an ADR, and a new layer could be added to the rules without the layer guide.

## Decision

- dependency-cruiser rejects a unit test that imports an adapter, the composition, bootstrap, an integration test or the browser support.
- [`architecture_rules.test.ts`](../../tests/integration/architecture/rules.test.ts) checks the syntax tree: exported use case signatures do not name the entity or its state; value objects are readonly data, not classes; domain and application modules keep no `let`, unfrozen literal or shared instance at the top level; `application/contracts/` declares only types; every port that an adapter names is named by a `*_contract.test.ts`.
- The thresholds live in [`architecture_thresholds.ts`](../../tests/integration/architecture/thresholds.ts). A new one limits the paths through a function to 18. A hook rejects a commit that raises or removes a threshold.
- A hook rejects a commit that changes `.dependency-cruiser.cjs` without an ADR in the same commit, and one that adds a layer to the rules that the layer guide does not name.
- The fast pre-commit tests include the new rules.

## Alternatives

ESLint plugins express some of these rules, but add a second parser and configuration for checks that are a few lines against the TypeScript compiler API already used by the metrics. A rule that only names the files, such as the ADR one, stays a script so that it sees the staged change.

## Consequences

Each rule was shown to fail on a planted violation. Two top-level literals are now frozen, and the system ports contract test names `Clock` and `Diagnostics`. An intended threshold increase needs the hook disabled for that commit, which a reviewer sees.
