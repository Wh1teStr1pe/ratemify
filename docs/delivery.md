# Publishing Ratemify

Use [CI/CD](https://github.com/Wh1teStr1pe/ratemify/actions/workflows/delivery.yml) on `main`. A push publishes Preview after verification. Ordinary pull requests run checks without publication. To publish Stable, choose **Run workflow**, select **main**, enable **Publish the next stable version from main** and confirm. You can also start the release from a local checkout with GitHub CLI.

```sh
gh workflow run delivery.yml --ref main -f release=true
```

Check the proposed version in the preceding main run. The manual run verifies the selected commit again. It refuses to release a stale revision. A dispatch without the release flag can restore the Pages site without publishing another version.

## Versions and notes

[git-cliff](https://git-cliff.org/docs/configuration/bump/) reads the full history and matching release tags on this branch. The first release is `v1.0.0`. After that, the largest relevant change since the preceding tag determines the increment. Follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) and [SemVer](https://semver.org/).

| Change | Example | Next version from v1.2.3 |
| --- | --- | --- |
| Incompatible change | `feat!: change the settings format` or a `BREAKING CHANGE:` footer | v2.0.0 |
| New feature | `feat(feed): show ratings` | v1.3.0 |
| Fix, performance improvement or revert | `fix(cache): preserve the latest score` | v1.2.4 |
| Docs, tests, tooling or chores alone | `docs: explain installation` | No release |

The [configuration](../cliff.toml) excludes internal scopes for CI, checks, hooks and architecture. Use a product commit for a user-facing dependency fix. The tag is the release version. Each [GitHub Release](https://github.com/Wh1teStr1pe/ratemify/releases) carries the plugin, SHA-256 file, runtime CycloneDX inventory and generated `CHANGELOG.md`. The release text covers that version. The cumulative [changelog](https://wh1testr1pe.github.io/ratemify/CHANGELOG.md) is a release asset served on Pages. Generating it outside the source tree avoids automated commits to main.

The Pages build checks the release against its tag and its original checksum before publishing it under the current filename. Releases made before the rename contain `poster-ratings.js`. Only `ratemify.js` is published on Pages. Users of the previous Pages site must edit the installed URL once.

Pages uses the shared [brand assets](../assets/brand/) and three covers from [site/posters](../site/posters/). The release script copies only the listed files and resolves the brand URLs under the project site. The plugin bundles the monogram without downloading any images.

The installation page and GitHub guides share 14 [translation catalogs](../site/i18n/). Edit these files and run `bun scripts/release/readmes.ts .` to regenerate the English README and the guides in [docs/i18n](i18n/). The repository tests compare every generated guide to the committed copy. Keep the four setting names consistent with Lampa. Only the web strings are embedded in Pages. The URL parameter `?lang=fr` takes precedence over a saved language and browser preferences. Without a supported language the page uses English.

Each README loads its six [WebP screenshots](../assets/screenshots/) from a directory named for its language. Keep the same left-to-right sequence in every guide, including Hebrew. Use the catalog, grid, standard detail, Cardify detail, feed and settings in that order. The gallery belongs only in the GitHub guides. Keep screenshots out of Pages and the plugin bundle.

Capture at 1920 × 1080 with a fixed set of titles, poster artwork, focus and ratings. The browser captures use an isolated Lampa session with catalog fixtures. The Cardify captures use the Ugoos AM9 Pro with temporary localized text in the open view. These examples illustrate the extension and do not test language switching on the device. Check each locale for clipping, incorrect translations and personal data. Confirm the order IMDb, KP, TMDB, omitting unavailable sources.

Preview the next version locally in a fresh output directory.

```sh
out=$(mktemp -d)
bun scripts/release/prepare.ts . "$out/candidate"
ls "$out/candidate"
```

## Pull requests and checks

The [contribution guide](../CONTRIBUTING.md) describes the forms and PR sections. The pull-request job checks visible section content and template order on PR edits, including TDD evidence for features and fixes. Verified Dependabot branches retain their generated descriptions.

[Issue format](../.github/workflows/issues.yml) validates the latest issue on creation, reopening, edits and changes to labels or type. Recheck a specific issue manually on main by number. The workflow reads repository files and issue metadata. It cannot change or close issues. A numbered PR checks the same form against the issue returned by GitHub at check time, including when a bot submission did not trigger an issue event. Editing an issue alone does not rerun PR checks. Rerun the failed PR check after correcting an issue.

[PR labels](../.github/workflows/labels.yml) runs on open, reopen and head updates for same-repository branches with writable PR tokens. Fork and Dependabot events use the daily reconciliation at 04:29 UTC. Run it manually on main to synchronize all open PRs targeting main sooner. Both paths use [path rules](../.github/labeler.yml) through GitHub's API. Keep this workflow metadata-only. It has write access to PRs and must never check out the head, evaluate contributor text or run code from the PR.

The [CI/CD workflow](../.github/workflows/delivery.yml) uses separate GitHub jobs for independent responsibilities. Shared checkout and tool steps are pinned by commit. The resulting jobs run in parallel where their dependencies permit it.

| Group | Jobs and behavior |
| --- | --- |
| Quality | `lint` runs typed Oxlint and rejects warnings. `typecheck` checks all TypeScript projects. `repository` runs prek, architecture and commit checks. `workflows` checks Actions, shell steps and permissions. `pull-request` verifies the title, TDD evidence, branch identity, issue and version impact. |
| Security | `secrets` runs Gitleaks. `dependencies` runs Bun Audit and OSV-Scanner. `codeql` scans JavaScript and TypeScript. High and critical findings and failed scanners block delivery. |
| Build | `plugin` reproduces the checked-in browser bundle and uploads its bytes and digest. |
| Test | `unit`, `integration`, `architecture`, `browser` and `visual-regression` produce JUnit reports. Browser jobs compare the build artifact to the checkout. Playwright Test records expected, actual and diff images and retains a trace on failure. |
| Report | `coverage` measures an isolated instrumented tree. `diff-coverage` runs diff-cover against the event base. Both require 100 percent coverage. |
| CI | `required` evaluates all 15 direct checks even if a dependency fails or is skipped. A failed gate prevents release, deployment and bot merges. |
| Release | `package` produces the candidate, changelog, version and CycloneDX SBOM. `stable` runs only for a manual release with a new version. |
| Publish | `pages-build` preserves Stable from the immutable release and assembles Preview from the checked candidate. `pages-deploy` deploys the site. `smoke` validates the public HTTPS response bytes. |
| Dependencies | `merge-eligible` verifies the exact signed bot commit and a single eligible development update. `refresh-preview` dispatches a main check without a release after the bot merge. No PR code runs in either job. |

The [coverage page](https://wh1testr1pe.github.io/ratemify/coverage/) reflects the last successful Pages build from main. Each README links to it through a badge showing covered lines divided by executable lines across both scopes. The Actions summary shows the counts for lines, statements, functions and branches in each scope, including on a coverage shortfall. Percentages are truncated to two decimal places. The gate compares exact counts.

Pages publishes only the `public/` directory of the same run's coverage artifact. The machine-readable reports stay in the seven-day artifact. The smoke check compares the deployed overview and badge with their build digests.

Protect main with a ruleset. Dismiss stale approvals when new commits arrive. Require an up-to-date branch, squash PR, resolved conversations, the GitHub Actions status `ci / required` and CodeQL merge protection for high or critical alerts. Block deletion and force pushes. No second human approval is required for a solo maintainer. The maintainer reviews ordinary merges manually. GitHub removes the source branch after a merge. The owner exception only covers the optional issue number. See the [contribution rules](../AGENTS.md#pull-requests-and-local-review).

The comparison of the PR manifest to the base manifest requires the same dependency keys, exactly one increasing stable version within the same nonzero major, no changes to any other manifest field and only package.json and bun.lock in the diff. A patch to one direct devDependency is eligible except for TypeScript and @types/node. Only knip, oxlint, fake-indexeddb, fast-check and happy-dom also qualify for minor updates. Mixed upgrades, version ranges, 0.x packages, runtime dependencies, Actions, other minor updates and all major changes require manual review.

Dependabot waits three days for routine Bun patches and seven for minor versions before proposing updates. Its cooldown does not delay security updates. The merge job verifies both revisions against the checked event and defers outdated branches to a fresh CI run. The protected branch still enforces the final up-to-date check.

## Maintenance

The [maintenance workflow](../.github/workflows/maintenance.yml) runs only on main. Choose a suite in **Run workflow** to reproduce a schedule without deploying. Times below are local to Yekaterinburg (UTC+5). GitHub may delay scheduled runs.

| When | Suite | Checks |
| --- | --- | --- |
| Daily at 09:17 | daily | Lampa and Cardify revisions, dependency advisories, online zizmor, workflow syntax, Stable, Preview and release mirror downloads and browser startup |
| Tuesdays at 09:37 | weekly | CodeQL, history scan, OpenSSF Scorecard without public publication, 25,000 model sequences, incremental Stryker in five parallel jobs, current and previous Chromium, release provenance and rebuild |
| First of each month at 10:17 | monthly | Fresh mutation analysis by layer and a simulated 100,000-row Chromium endurance run |

### Upstream revision checks

Daily runs two independent jobs, `compatibility / lampa` and `compatibility / cardify`. Each resolves the upstream main branch once and reads file bytes at that commit through the GitHub API. Both jobs read regular files from a complete Git tree. Neither executes downloaded code.

- [Lampa](https://github.com/yumata/lampa) tracks `app.min.js`, `css/app.css`, `index.html`, `vender/navigator/navigator.js` and the twelve Segoe UI files referenced by the stylesheet (regular, Light, SemiBold and Bold in WOFF, TTF and EOT). Review this list when the stylesheet changes its font sources.
- [Cardify](https://github.com/lampaplugins/store) tracks `cardify.js` and the published address in `extensions.json`. The digest for `extensions.json#Cardify.link` covers the UTF-8 bytes of the decoded link with no trailing newline. The monitor never visits the link. Moving the entry between groups or editing other plugins does not change the digest. A missing, duplicate or invalid Cardify entry produces a warning.

The summaries have two states.

- Green means every tracked SHA-256 matches the [reviewed baseline](../.github/ci/upstream-revisions.json). Other commits in the same repository do not change this result.
- Yellow means a file changed or could not be verified. The job emits a warning and succeeds. Check the file table, comparison link and digests in the run summary. A warning does not block delivery or establish incompatibility.

To check locally, sign in with GitHub CLI and run either command from the repository root.

```sh
bun scripts/ci/check_upstream.ts lampa
```

```sh
bun scripts/ci/check_upstream.ts cardify
```

After reviewing and testing an upstream change, update that project's full commit and all its SHA-256 values together in a pull request. Never advance the baseline on a failed lookup. The comparison does not certify browser behavior.

### Weekly and monthly checks

The root project uses one direct browser dependency, `@playwright/test`. Run its local CLI with `bun run playwright install chromium`. The weekly compatibility job installs a separate browser from the lockfile in `.github/ci/compat` in a temporary directory. When upgrading the main browser, refresh this pin to the previous Playwright minor line and test both engines against the current runner.

Use the printed `RATINGS_SEED` with `RATINGS_EXTENDED=1` to reproduce model failures. The weekly jobs split the domain, session layer (two parts), use cases and CUB into five sets. The CUB job runs `bun run test:cub` against the adapters. The other four jobs keep the domain, application and transport contract checks. A detected mutation stops its own test process at the first failure. The regular CI test jobs still run all tests. Each has its own incremental cache and report. The workflow tests verify that every weekly target belongs to exactly one job. Mutation runs have a 30-minute cap per job. A timeout is an incomplete run. Inspect survivors for observable behavior and add regression tests or document equivalence. The command runner uses targeted suites per layer. Its scores depend on those suites. The monthly run distributes all production TypeScript files across ten fresh jobs. Domain checks include the application scenarios. The IndexedDB connection has a dedicated job for its real deadlines. Both presentation jobs run the host, feed, poster and detail suites, while bootstrap builds the instrumented script before running browser probes. A workflow test checks that each file belongs to exactly one job. The endurance run uses fake network and storage and samples retained resources every 500 rows. It never contacts CUB.

Schedule TypeScript and Node type major upgrades as dedicated migrations. Dependabot still proposes their minor and patch versions. Before moving compiler lines, verify the compiler API used by repository checks, the type-aware linter and strict type checking. Align Node declarations with the runtime in mise.toml. Other major updates stay visible for manual review. All updates to TypeScript and @types/node require manual review.

Enable Dependabot alerts and security updates separately from its weekly version checks. Review the [GitHub schedule limits](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) if a schedule stops.

## Security boundaries

- The [secure use reference](https://docs.github.com/en/actions/reference/security/secure-use) recommends full commit pins and minimum token permissions. PR tests use read access. CodeQL receives only the extra security event permission. The bot merge and follow-up dispatch jobs use separate, limited tokens. Privileged jobs never run package installation or project code. They consume artifacts from the same workflow run.
- The [workflow](../.github/workflows/delivery.yml) checks the selected SHA against main before release and site assembly. Only the main branch can deploy through the Pages environment. Keep GitHub release immutability enabled.
- [Dependabot](https://docs.github.com/en/code-security/reference/supply-chain-security/supported-ecosystems-and-repositories) checks Actions and the text Bun lockfile. Review its pull requests normally. The dependency audit checks known advisories, while the lockfile test rejects unexpected sources and missing integrity hashes.
- [Syft](https://github.com/anchore/syft) inventories runtime dependencies from the lockfile. The workflow checks that the inventory contains every direct production dependency. The inventory describes dependency resolution and does not measure which code survived bundling.

The root overrides pin minimatch and qs because the Stryker 10.1.1 toolchain resolves vulnerable versions. These are development dependencies. The minimatch override crosses a major version. Check `bun why minimatch` and `bun why qs` whenever the graph changes, since Bun applies these pins across the project. Remove each override when upstream permits a patched resolution. Recheck the frozen install, advisory scans, mutation target set and browser build after removal.

## Verify and recover

Download the latest stable file to an empty directory and verify both integrity and [build provenance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

```sh
repo=Wh1teStr1pe/ratemify
dir=$(mktemp -d)
gh release download --repo "$repo" --dir "$dir" -p ratemify.js -p ratemify.js.sha256
(cd "$dir" && shasum -a 256 -c ratemify.js.sha256)
gh attestation verify "$dir/ratemify.js" --repo "$repo"
```

- A failed check blocks publishing. Fix the commit or rerun a transient failure.
- If the release exists and Pages failed, rerun the failed jobs or dispatch without the release flag. Inspect drafts before retrying interrupted uploads.
- [Immutable releases](https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/immutable-releases) protect published files and tags. For a regression, revert the change with a release-worthy commit, run checks and publish a new patch. Never move a published tag.
- Test both URLs on the target device. Verify actual ratings, one request per title and a warm reload. Browser fixtures cannot establish reachability from the TV.

## Reviewing mutations

Every weekly and monthly mutation job includes `review.json` next to the original Stryker HTML and JSON. Start with `pending`. Keep the original result for comparison. To repeat the review from the repository root after a mutation run, use the following command.

```sh
jq -e --slurpfile rules .github/ci/reviewed-mutants.json -f .github/ci/mutation-review.jq reports/mutation/mutation.json
```

- `ignored` records three Stryker exclusions with inline reasons. The cleanup handlers already tolerate missing callbacks, and ending the browser capability check with an empty catch also returns undefined.
- `equivalent` lists survivors matching the reviewed cases in [reviewed-mutants.json](../.github/ci/reviewed-mutants.json). Stryker executes these cases and records their original outcomes. A line directive would also suppress the opposite replacements, which tests detect. The review matches the file, unique source context, expression, operator and replacement. Changed or ambiguous cases stay pending.
- `pending` lists all other survivors. Review the observation that should change, reproduce it with a failing test and rerun the affected shard. Revisit exclusions when a cleanup or fallback contract changes. The review never rewrites Stryker results or changes its score.
