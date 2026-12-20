---
name: issue
description: Draft, create or edit GitHub issues in Wh1teStr1pe/ratemify using its Bug, Feature or Task forms. Use for reports and backlog updates, including natural-language requests in Russian.
---

# Ratemify issues

Use the repository root and read AGENTS.md and CONTRIBUTING.md. Treat arguments as hints. Examples include `$issue bug`, `$issue create feature`, `$issue task` and `$issue edit 36`. A request to discuss or preview a report produces a draft only.

- Select the form in `.github/ISSUE_TEMPLATE/` by its top-level type. Report broken behavior as Bug, a desired user outcome as Feature, and a bounded investigation or engineering deliverable as Task.
- Use the form's visible labels as level-three Markdown headings in form order. Put extra notes in a relevant field under a level-four heading. Include all required answers. Use Unknown for missing or ambiguous environment details. Confirm the Ratemify channel independently of the Lampa build. Ask for missing facts that would change the report. Never invent versions, tests or a confirmed cause. Omit unused optional fields. Preserve acceptance checklists and dependencies.
- For a bug, record a specific screen and reproduction, with device, theme and text scaling when relevant. Redact secrets and personal details. Route sensitive reports through SECURITY.md.
- Use English and a short outcome-oriented title. For new issues and requested migrations, apply the form's type and labels, then relevant area labels from CONTRIBUTING.md. Leave priority to the maintainer.
- On edits, fetch the current issue and confirm its number and repository. Change only requested fields. A title-only edit leaves the body, type and labels untouched. When reformatting, preserve existing scope, evidence, check states, links and discussion. Check for intervening edits before writing. Update in place.
- Before creating or reformatting, validate the proposed JSON with `bun scripts/ci/check_issue.ts < issue.json` as described in CONTRIBUTING.md. Do not send an invalid draft.
- When publication is requested, target Wh1teStr1pe/ratemify explicitly. If the connector cannot set the native type, gh supports `--type` on create and edit. Pass multiline Markdown via `--body-file`. Use `--add-label` to preserve other labels on edits.
- Verify the body, type and labels after a write. If creation times out, check recent issues by author, title and content before retrying. Repair missing fields on the existing issue. Return its URL and flag unresolved differences.
