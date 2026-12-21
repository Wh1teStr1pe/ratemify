# 0046. Classify root tests by path and enforce their boundaries

Status: Accepted
Date: 2026-12-21

## Context

ADR 0028 tied the architecture checks to the old test locations. Moving a unit test could bypass an import rule. The runner inferred browser ownership from imports and process isolation from path depth. Both can change without changes to the behavior under test.

## Decision

ADR 0046 amends ADR 0028. The dependency-cruiser import rules scan src, scripts and tests. Unit tests cannot reach adapters, composition, bootstrap, integration, full-host scenarios or browser fixtures even through re-exports. Only tests can import both tooling and plugin modules.

The registry in scripts/testing owns executable directories and runner selection. Check the Git index for invalid locations, naming and unassigned or ambiguous tests on commit and push. Apply the same rules in CI. Isolate integration files by process and run pixel comparisons with Playwright separately. Keep full-host E2E reserved until there is an executable host suite.

The thresholds check compares the old ceiling with the new file across the move. An accepted decision whose status gains a documented amendment can follow a Git-confirmed rename of a test source from src/tests into tests. Only Markdown destinations may follow these moves. The prose, labels and previous status protections remain frozen.

## Alternatives

Keeping placeholders in src/tests would leave duplicate discovery paths. Inferring a suite from a library import would make a type-only change affect CI.

## Consequences

New suites need explicit paths and CI coverage. Test data and fakes live in tests/fixtures. Maintenance commands own process startup while the integration scenarios own browser and adapter lifetimes. See the [testing guide](../architecture/guides/testing.md).
