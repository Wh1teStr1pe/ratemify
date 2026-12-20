# Contributing to Ratemify

## Open an issue

[Choose a form](https://github.com/Wh1teStr1pe/ratemify/issues/new/choose) for a single problem or outcome. Search open issues first. Follow the [security policy](SECURITY.md) for sensitive reports. Remove account data, keys and private addresses from logs and screenshots.

| Type | When to use it | What helps |
| --- | --- | --- |
| [Bug](.github/ISSUE_TEMPLATE/01-bug.yml) | Something behaves incorrectly | Affected screen, remote keys, expected and actual behavior, frequency, regression history and environment. Use Unknown when a version is unavailable. |
| [Feature](.github/ISSUE_TEMPLATE/02-feature.yml) | A new user capability | Describe the problem, a concrete use case and a successful outcome. |
| [Task](.github/ISSUE_TEMPLATE/03-task.yml) | Research, infrastructure or maintenance | Define the goal, scope, observable acceptance criteria and verification plan. |

For a layout problem include Cardify status, resolution, interface scale and text scale if known. A photo helps when the issue only occurs on a TV.

The forms set the issue type and one of `bug`, `enhancement` or `technical`. When creating issues through the CLI or API, use the same fields and check the resulting type and labels. GitHub may omit fields when the caller lacks write access.

### Validate an issue

For an API submission, save a JSON object with `title`, `type`, `labels` and `body`. Use the type and classification label from one form. Additional area and priority labels are welcome. Write each answer under the exact `###` heading in form order. Use `####` for notes inside an answer. Skip any unused optional fields. Use the exact dropdown choices and leave uncertain values at Unknown.

```sh
bun scripts/ci/check_issue.ts < issue.json
```

To check a published issue, substitute its number for 36.

```sh
gh api repos/Wh1teStr1pe/ratemify/issues/36 | bun scripts/ci/check_issue.ts
```

GitHub accepts API submissions before Actions runs. The read-only [Issue format workflow](.github/workflows/issues.yml) reports problems after submission. Correct the existing issue and check the new run. Numbered PRs also check the referenced issue when the PR checks run.

### Triage

- Use [area labels](.github/labeler.yml) to identify affected components. GitHub Actions synchronizes these labels on PRs from the changed paths. Fork and Dependabot PRs receive these labels on the next daily or manual reconciliation. Apply them manually to issues.
- Use `performance`, `regression`, `research` or `refactoring` to qualify work. Use `documentation` for guide changes.
- Use `needs reproduction` or `needs information` to flag missing evidence. If marking a `duplicate` manually, link to the original.
- Describe the impact. Maintainers set one priority when needed. Use `priority: critical` for widespread loss of functionality, `priority: high` for a blocked core scenario, `priority: medium` for a problem with a workaround or `priority: low` for minor polish.

## Submit a pull request

Start from current main and follow the [development rules](AGENTS.md). Name the branch `<type>/<issue-number>/<kebab-case-description>`. Only the owner may omit the number. Follow the [toolchain guide](docs/architecture/guides/tooling.md) for dependencies and hooks.

1. Reproduce the problem with a failing test, implement the smallest correction and review the complete diff. Run the relevant tests and the [architecture audit](docs/architecture/guides/checks.md#architecture-audit).
2. Open a draft against main. Use an English [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/) title preserving the largest release impact.
3. Fill out the [PR template](.github/pull_request_template.md). Describe the outcome under Summary, why it matters under Motivation, the approach under Changes and actual checks under Verification. Keep all level-two headings in template order, including optional sections when used. Use level-three headings for extra notes. Replace prompts with visible prose.
4. Under Related issues, put `Closes #123` to finish an issue or `Refs #123` for partial work on a separate line using the branch number. An owner on an unnumbered branch may omit the section.
5. For features and fixes, include separate lines starting with `Red before:` and `Green after:` under Verification. Describe the observed failure and the passing checks. Examples in comments or code blocks do not count.
6. Include the architecture audit in the review. Document compatibility and recovery risks where relevant. For visual changes provide before and after comparisons and link the [responsive verification](AGENTS.md#responsive-ui-verification) results. Separate emulation and physical captures. Identify anything unverified.

Reviewers check the evidence. CI checks the format and the proposed squash message. See [delivery](docs/delivery.md#pull-requests-and-checks) for required checks, manual merge decisions and the Dependabot exception.
