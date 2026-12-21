# Architecture decisions

Read the [map](../../ARCHITECTURE.md) for the current implementation. Each accepted decision records a choice and its consequences. For a new decision use the next number, status, date, context, decision, alternatives and consequences. Use status `proposed` during review; record `accepted` on adoption and link a superseding ADR when the decision changes. An accepted ADR's status only gains links to the ADRs that amend it, and the commit that adds a link also adds or edits an ADR, other than the amended one, that names both the amended and the linked ADR in lines it writes, outside its status ([0036](0036-adr-links-tied-to-their-records.md), [0039](0039-adr-links-named-in-the-record.md), [0041](0041-adr-rules-read-written-lines.md)). ADRs 0001, 0017, 0018, 0019, 0021 and 0022 lack sections the template asks for; only 0001 predates it ([0033](0033-corrected-adr-records.md)).

| Decision | Canon decisions ([map](../architecture/canon-map.md)) | Status |
|---|---|---|
| [0001 · Route presentation through a use-case contract](0001-presentation-use-case-boundary.md) | D3, D25, D27 | Accepted; location superseded by 0015, delay by 0018 |
| [0002 · One package with checked layer boundaries](0002-package-and-layers.md) | D2, D19 | Accepted |
| [0003 · Model ratings and media identity as values](0003-domain-values.md) | D4, D5–D5c | Superseded by 0014 |
| [0004 · Route explicit cache reset through application](0004-cache-reset.md) | D6, D6a–D6c, D22 | Accepted; amended by 0015 |
| [0005 · Own source and repository contracts in application](0005-ports-and-adapters.md) | D6, D7, D10 | Accepted |
| [0006 · Assemble host dependencies in bootstrap](0006-lampa-and-bootstrap.md) | D8, D9, D16 | Accepted; amended by 0015 and 0021 |
| [0007 · Keep data contracts with their owner](0007-schemas-and-dtos.md) | D11–D15 | Accepted; amended by 0016 |
| [0008 · Render inside the existing host layout](0008-host-rendering.md) | D18 | Accepted |
| [0009 · Share work by media key](0009-request-lifecycle.md) | D20, D21 | Accepted; amended by 0018 |
| [0010 · Test policy, adapter contracts and the shipped bundle](0010-test-boundaries.md) | D17 | Accepted |
| [0011 · Check imports at commit time](0011-executable-checks.md) | D23, D26 | Accepted; amended by 0019, 0026, 0027, 0028 and 0029 |
| [0012 · Preserve installed data across module changes](0012-compatible-migration.md) | D24 | Accepted |
| [0013 · Keep architecture and contributor instructions in the repository](0013-documentation-ownership.md) | D1, D28 | Accepted |
| [0014 · Model a rated title as an entity](0014-rated-title-entity.md) | D5, D5b | Accepted; transition style superseded by 0020 |
| [0015 · Structure the application around scenarios and a public contract](0015-application-structure.md) | D6, D8, D12 | Accepted |
| [0016 · Type failures at ports and report them once](0016-typed-errors-and-diagnostics.md) | D14, D15 | Accepted; amended by 0023 |
| [0017 · Keep each limit with its owner](0017-constants-and-policies.md) | D13 | Accepted |
| [0018 · Run the view lifecycle in the application through Clock and Scheduler](0018-clock-scheduler-lifecycle.md) | D10, D20 | Accepted |
| [0019 · Check the full layer matrix and module size](0019-architecture-checks.md) | D23, D26, D27 | Accepted; amended by 0023, 0025, 0027 and 0028 |
| [0020 · Apply the DDD roles strictly](0020-strict-ddd-roles.md) | D5b, D12 | Accepted; amended by 0037 |
| [0021 · Compose once and give each collaborator a narrow role](0021-composition-and-narrow-roles.md) | D9, D25 | Accepted |
| [0022 · Group ports and adapters by kind and keep the core pure](0022-ports-by-kind.md) | D6, D7, D14 | Accepted |
| [0023 · Report every recovered failure and widen the executable checks](0023-failure-reporting-and-check-scope.md) | D14, D15, D23, D25 | Accepted |
| [0024 · Record which sources a stored title's freshness covers](0024-source-coverage-in-stored-titles.md) | D11, D24 | Accepted |
| [0025 · Enforce boundaries by types and executable rules](0025-boundaries-by-types-and-rules.md) | D5, D6, D7, D23, D25 | Accepted; amended by 0033 |
| [0026 · Pin Bun and run the checks in staged Git hooks](0026-pinned-bun-and-staged-hooks.md) | D23, D26 | Accepted; amended by 0029 |
| [0027 · Check repository rules with small tested scripts and standard tools](0027-repository-checks.md) | D23, D26, D27, D28 | Accepted; amended by 0029 and 0035 |
| [0028 · Check the DDD roles, thresholds and boundary records on every commit](0028-architecture-rules-in-hooks.md) | D5b, D12, D23, D25, D26 | Accepted; amended by 0029, 0031, 0032, 0033 and 0036 |
| [0029 · Make the repository checks hold for deletions, renames and their own changes](0029-checks-that-cannot-be-skipped.md) | D23, D26, D27 | Accepted; amended by 0031 and 0036 |
| [0030 · Record the exceptions the reviews kept](0030-recorded-exceptions.md) | D5b, D12, D25 | Accepted; amended by 0033 |
| [0031 · Check each pushed commit and guard the hook configuration](0031-pushed-commits-and-hook-configuration.md) | D23, D26, D27 | Accepted; amended by 0034 |
| [0032 · Check the DDD roles through the type checker](0032-roles-checked-through-the-type-checker.md) | D5b, D12, D23, D25 | Accepted; amended by 0037 and 0040 |
| [0033 · Correct the records of earlier ADRs](0033-corrected-adr-records.md) | D27 | Accepted; amended by 0038 |
| [0034 · Decide which pushed commits are checked by ancestry](0034-pushed-commits-by-ancestry.md) | D23, D26, D27 | Accepted |
| [0035 · Allow repository check rules only paths, URLs and the TypeScript parser](0035-pure-check-rules-by-allowlist.md) | D23, D27 | Accepted |
| [0036 · Tie ADR status links and boundary ADRs to what they record](0036-adr-links-tied-to-their-records.md) | D23, D27 | Accepted; amended by 0039 |
| [0037 · Let domain services read entities, and check the roles a review got past](0037-domain-services-read-entities.md) | D5b, D12, D23, D25 | Accepted; amended by 0040 |
| [0038 · Show the amendments of ADRs 0032 and 0033 in the status lines](0038-amendments-shown-in-status.md) | D27 | Accepted |
| [0039 · Explain a status link by an ADR that names both ends, and a boundary by new text](0039-adr-links-named-in-the-record.md) | D23, D27 | Accepted; amended by 0041 |
| [0040 · Read types, not names, in the type-checker rules](0040-type-rules-read-types.md) | D5b, D12, D23, D25 | Accepted; amended by 0042 |
| [0041 · Read only the lines a commit writes when an ADR explains a link or a boundary](0041-adr-rules-read-written-lines.md) | D23, D27 | Accepted |
| [0042 · Keep the type-checker rules free of false hits and copied factories](0042-type-rules-without-false-hits.md) | D5b, D12, D23, D25 | Accepted |
| [0043 · Select the CUB transport and order shared lookups](0043-cub-transport-and-priority.md) | D6, D7, D10, D13, D17, D25 | Accepted, amended by 0044 |
| [0044 · Resolve browser modules at adapter boundaries](0044-browser-adapters.md) | D6, D7, D10, D13, D17, D25 | Accepted |
| [0045 · Share the Ratemify monogram with Lampa](0045-shared-monogram.md) | D16, D18, D25 | Accepted |
| [0046 · Classify root tests by path and enforce their boundaries](0046-test-layout.md) | D17, D23, D26 | Accepted |
