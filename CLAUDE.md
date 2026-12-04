# sdet

Orchestration only for integration tests on the glados stack. Read README.md first: it holds the contract.

## Rules

- **Integration tests are service-level only (Joe, 4 Dec 2026).** They check how deployed services talk to each
  other: HTTP APIs, what one service writes and another reads, guards, documented errors. They never simulate a
  user: no browser or Playwright, no test accounts on third parties (e.g. Stripe connected accounts), no test
  payments, and no secrets read off the host. Callers' suites must follow this; sdet's README says so too.
- **No test helpers, no app knowledge.** Tests and their helpers (targets, service clients) live in the
  repo they test, e.g. WL-Universe `tests/integration/`. sdet only runs a caller's command and reports.
- **The contract is binding within v1:** the inputs of `.github/workflows/integration.yml`, the `SDET_*` env names
  (`SDET_TARGET`, `SDET_PR`, `SDET_URLS`, `SDET_RUN_ID`, `SDET_RESULTS`), the JUnit handoff and the PR-comment
  marker `<!-- sdet-integration -->`. Adding an optional input is fine; renaming or removing anything is a `v2`.
- **Zero runtime dependencies.** The scripts use Node built-ins only (the JUnit parser is a small tokenizer).
- **Report side effects are best effort.** A failed PR comment or Plane call is a warning; the job's result comes
  from the command and the tests only.
- Never print secrets (`PLANE_API_KEY`, tokens).
- Callers pin `@v1`; moving the tag is Joe's call. Don't tag or move tags unless asked.

## Layout

- `.github/workflows/integration.yml`: the reusable workflow.
- `.github/workflows/self-test.yml`: calls it on sdet with `selftest/passing` (must pass) and `selftest/failing`
  (must fail).
- `scripts/report.mjs`, `scripts/junit.mjs`, `scripts/urls.mjs`, with unit tests in `test/` (`npm test`).
- `test/fixtures/*.xml` are real node:test junit output (Node 24), with paths anonymised.
- `docs/specs/`: specs (WL-33).

Git: Conventional Commits. The default branch is `master`.
