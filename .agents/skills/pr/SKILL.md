---
name: pr
description: Draft, open or edit GitHub pull requests for Wh1teStr1pe/ratemify using the repository template and verification policy. Use for PR titles and descriptions, including requests in Russian.
---

# Ratemify pull requests

Read AGENTS.md, CONTRIBUTING.md and .github/pull_request_template.md in the repository. Accept natural language or hints such as `$pr create` and `$pr edit 42`. Keep previews local. For a hypothetical draft use the provided facts and mark unverified details. Verify live metadata before publishing. This skill covers PR metadata only.

- Identify the actual base, head and head SHA. For a new PR, compare the pushed branch with main and check for an existing PR for that head. Flag unpublished work. For edits, load the current PR including fork identity. Change only requested fields. A title-only edit preserves the body, branch, labels and review state. Report any unrelated policy gaps separately.
- Derive a Conventional Commit title from the complete change and commit history. Preserve the largest release impact and any breaking change. Keep the description in English.
- Preserve the order and spelling of the level-two template headings, including optional sections. Fill the template with the observable outcome, motivation, approach and real verification. On a numbered branch, use its issue number and confirm the referenced object is an issue in this repository. Check the referenced issue against its form before publication. Put its link on a separate line under Related issues. Choose Closes for completed work and Refs for partial work. An owner on an unnumbered branch may omit that section.
- For features and fixes, put observed results on separate visible lines beginning with `Red before:` and `Green after:` under Verification. Report missing evidence explicitly and seek it before claiming readiness. Record known limitations, architecture findings and UI comparisons when applicable.
- For requested publication, use the GitHub connector or gh with an explicit repository. Open a draft by default. Check for concurrent edits before updating a PR. Verify the resulting title, body, head SHA, base and draft status and return the URL. If creation times out, look up the exact head repository, branch and base before retrying. Return the URL of an existing match.
- Do not infer permission to push commits, request review, merge or release from a request to prepare a PR.
