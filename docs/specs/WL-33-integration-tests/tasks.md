# WL-33: Integration tests: tasks

Approved by Joe on 4 Dec 2026, with the change that tests and helpers live in WL-Universe and sdet is orchestration
only. The ids in brackets are requirements. The contract between the two repos is in design.md; both sides must
match it exactly.

## r2pen2/sdet: orchestration (WL-34)

- [ ] **1.** README (what sdet does, how to call it, the contract), CLAUDE.md, and a `package.json` for the report
  script only. [R1.1]
- [ ] **2.** `.github/workflows/integration.yml` (`workflow_call`) as in the contract:
  - checkout, node, `npm ci`, Playwright if the caller uses it
  - run `command` with the `SDET_*` env
  - always report; fail the job on failures
  [R1.1, R1.2, R1.4]
- [ ] **3.** `scripts/report.mjs`: JUnit → job summary; the sticky PR comment; on scheduled prod failures, a Plane
  ticket opened or updated (label `sdet`). Unit tests with sample JUnit files. [R4.1–R4.4]
- [ ] **4.** Self-test: a workflow in sdet that calls `integration.yml` on itself with a tiny passing suite and a
  failing one, to check reporting and exit codes. Tag `v1`. [R1.1]

## r2pen2/WL-Universe: the tests (WL-35, WL-36, on PR #135's branch)

- [ ] **5.** `tests/integration/lib/`: `target.mjs`, `stripe.mjs`, `firestore.mjs` and `browser.mjs`, as in the design,
  with unit tests for the guards (test keys only, prefix required on `pr`). [R2.1–R2.3, R3.1, R3.2]
- [ ] **6.** QA env from GitHub: the QA deploy writes the wl-events QA env from secrets, creating a per-PR Stripe
  webhook endpoint on deploy and deleting it on cleanup. No hand edits on the host.
- [ ] **7.** `tests/integration/wl-events.integration.test.mjs` covering R5.1–R5.8, and an `npm run integration` script.
- [ ] **8.** An `integration` job in `qa-preview.yml` calling `r2pen2/sdet/.github/workflows/integration.yml@v1` on the
  glados runner, for PRs that change wl-events or room01890. [R1.2, R5.9]
- [ ] **9.** Green on PR #135, then merge #135.

## Schedules (WL-37)

- [ ] **10.** `integration-nightly.yml` in WL-Universe (target prod), and check that sdet's failure ticketing works.
  [R1.3, R2.3, R4.3]
