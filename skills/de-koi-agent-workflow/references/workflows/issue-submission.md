# Issue Submission Workflow Card

Use this card when drafting or filing a GitHub bug report or feature request for `The-Koi-Pond/De-Koi`.

## Bug vs Feature Routing

Pick the matching repository template before writing:

- **Bug, regression, broken check, or usability defect** -> `.github/ISSUE_TEMPLATE/issue_report.md` (default title
  prefix `[Issue]: `, label `bug`).
- **New capability, workflow improvement, or enhancement** -> `.github/ISSUE_TEMPLATE/feature_request.md` (default
  title prefix `[Feature]: `, label `enhancement`).

Run a duplicate check against open and recently closed issues in `The-Koi-Pond/De-Koi` first. If an existing issue
covers the same problem, recommend commenting on or updating that issue instead of opening a duplicate.

## Visible-Facts-Only Intake

- State only observed, verified facts in Summary, Expected behavior, Actual behavior, Steps to reproduce, and
  Environment.
- Do not fabricate root causes, guessed stack traces, or unverified reproduction steps.
- If you add a short diagnostic hypothesis, place it under `Additional context` and explicitly label it as an
  unverified hypothesis.
- Mark only the `Impact area` / `Expected owner or impact area` checkboxes you actually observed or verified; leave
  uncertain items unchecked.

## Screenshot and Log Attachment Gate

- Redact API keys, bearer/OAuth tokens, cookies, private chat transcripts, and unnecessary machine-local paths from all
  logs and screenshots.
- Never reference local `scratch/` file paths in a GitHub issue body.
- If visual proof strengthens the report, capture screenshots locally in `scratch/` and confirm how they will be
  uploaded or attached to GitHub before referencing them in `Logs, screenshots, or video`.

## Template and Live Labels Gate

- Preserve all required headings from `.github/ISSUE_TEMPLATE/issue_report.md` or
  `.github/ISSUE_TEMPLATE/feature_request.md`.
- Uncheck the intentional template-check trap box (`- [ ] I DID NOT read this template and provide the requested details.`)
  only after every requested section has been filled honestly.
- Check live repository labels before applying any extra labels beyond `bug` or `enhancement`; never invent nonexistent
  label names.
- Never include AI/tool/provider authorship wording in the issue title, body, or labels.

## Draft-vs-Post Approval Rule

- Always present the complete drafted title, labels, duplicate-check note, and Markdown body for user approval first.
- Do not run `gh issue create` or post external GitHub text until the user explicitly approves submitting it.
