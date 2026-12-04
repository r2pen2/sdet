# WL-33: Lifecycle tests: tasks

Don't start until Joe approves. The ids in brackets are requirements.

## r2pen2/sdet (WL-34, WL-35)

- [ ] **1.** Set up the repo: `package.json` (`@r2pen2/sdet`), README (what a suite is and how to call the
  workflow), a CLAUDE.md, node 24, Playwright. Tag `v1`. [R1.1]
- [ ] **2.** Runner and target: run id, URL map, collection prefix, cleanup stack that always runs, and a refusal to
  write unprefixed data on `pr`. Unit tests. [R1.1, R2.1, R3.1, R3.2]
- [ ] **3.** Reports: job summary and the sticky PR comment. [R4.1, R4.2, R4.4]
- [ ] **4.** Reusable workflow `lifecycle.yml` with `target`, `pr`, `urls`, `suites` and `runs-on`, plus a sample
  suite that checks `/health` and runs in this repo's own CI. [R1.1, R1.4]
- [ ] **5.** Stripe helpers: a test-key guard, `ensureTestConnectedAccount()`, `expireSession()`,
  `replayEvent(eventId, whsec, url)`, and a cleanup that refunds and deletes. [R2.2, R5.7, R5.8]
- [ ] **6.** Firestore helper (prefixed reads and writes, self-hosted only) and a Playwright browser helper.
  [R1.4, R3.1]

## WL-Universe (WL-36, on PR #135's branch)

- [ ] **7.** QA env from GitHub: write the wl-events QA env from secrets in the QA deploy, plus a per-PR Stripe
  webhook endpoint created on deploy and deleted on cleanup. No hand edits on the host.
- [ ] **8.** Suite `tests/lifecycle/wl-events.spec.mjs` covering R5.1–R5.8.
- [ ] **9.** Add the `lifecycle` job to `qa-preview.yml`, after deploy, on the self-hosted runner, for PRs that
  change wl-events or room01890, and make it a required check. [R1.2, R5.9]
- [ ] **10.** Run it green on PR #135, then merge #135.

## Schedules (WL-37)

- [ ] **11.** `lifecycle-nightly.yml` in WL-Universe (prod, prodSafe suites), plus Plane-ticket and metrics reporting
  in sdet. [R1.3, R2.3, R4.3]
