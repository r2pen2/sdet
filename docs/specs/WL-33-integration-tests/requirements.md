# WL-33: Integration tests for the glados stack: requirements

Plane: [WL-33](https://plane.joed.dev/main/browse/WL-33/), with WL-34 (sdet orchestration), WL-35 (WL-Universe
integration helpers), WL-36 (the wl-events suite that gates PR #135) and WL-37 (schedules and reporting).

## Goal

After a deploy, automated tests use the deployed system the way a customer would: across the site, the services,
Stripe and the database. They catch what unit tests and mocks can't. They run on every PR's QA preview before
merge, and on a schedule. Any repo on the glados stack can use them, not just WL-Universe.

## Terms

- **Suite:** a set of integration tests owned by the app repo it tests, e.g. WL-Universe
  `tests/integration/wl-events.integration.test.mjs`. Suites and their helpers live in that repo.
- **Target:** what a run tests: `pr` (a PR's QA preview: prefixed data, test-mode keys) or `prod`.
- **sdet:** the r2pen2/sdet repo: **orchestration only**. It decides when and where suites run, against what, and how
  results are reported. It holds no test helpers.

## Requirements

### R1. Running

- **R1.1** THE SYSTEM SHALL provide a reusable GitHub workflow that any r2pen2 repo can call with a target, a PR
  number (for `pr`), the deployed URLs and the suites to run.
- **R1.2** WHEN a PR's QA preview has deployed, the calling repo SHALL run its suites for the apps that PR changed,
  and a failure SHALL fail the PR's checks.
- **R1.3** THE SYSTEM SHALL support scheduled runs against `prod`, running only suites marked `prodSafe`.
- **R1.4** A suite SHALL be able to choose where it runs: GitHub-hosted, or the self-hosted glados runner when it
  needs private access (Firestore service accounts).

### R2. No human steps

- **R2.1** THE SYSTEM SHALL provision everything a suite needs through APIs (test data, Stripe test connected
  accounts) and SHALL clean up what it created, even when a test fails.
- **R2.2** Stripe helpers SHALL refuse to run with anything but test-mode keys (`sk_test_` / `rk_test_`).
- **R2.3** On `prod`, suites SHALL NOT create real charges or touch real customer records. A test that would do so
  SHALL be skipped unless prod is in Stripe test mode, which it is until WL-31.

### R3. Isolation

- **R3.1** On `pr`, every write SHALL go to the PR's prefixed collections (`qa-pr-<n>-…`), never to prod data.
- **R3.2** Runs SHALL NOT interfere with each other: each run SHALL use unique ids (a run id in event titles,
  emails and metadata).

### R4. Results

- **R4.1** Each run SHALL write a GitHub job summary: suites, steps, pass/fail, timings, and links to the objects it
  created (Stripe ids, URLs).
- **R4.2** On `pr`, THE SYSTEM SHALL keep one sticky PR comment with the latest result.
- **R4.3** WHEN a scheduled run fails, THE SYSTEM SHALL open or update a Plane ticket labelled `sdet`, and record
  the result where Grafana can show it.
- **R4.4** A failure SHALL say which step failed and why, in plain words, plus the raw error.

### R5. First suite: wl-events (WL-36), service level only

Revised 4 Dec 2026 (Joe): integration tests cover service-to-service interactions only, never a simulated user
flow. No browser, no Stripe test connected account, no test payments, no host secrets. This replaces the earlier
10-step user flow.

- **R5.1** wl-events `/health` responds on the PR's preview and reports its configuration, without secrets.
- **R5.2** A test event written through the preview's wl-cms is read correctly by wl-events (availability: on sale,
  capacity 2, 2 left). It's cleaned up afterwards.
- **R5.3** `/v1/checkout` rejects bad input with its documented errors.
- **R5.4** When Stripe refuses a checkout (or no key is configured), wl-events returns its documented error and the
  hold is released (availability is unchanged).
- **R5.5** `/v1/webhooks/stripe` rejects a bad signature.
- **R5.6** wl-cms `/site-models` refuses wl-events' private collections (403).
- **R5.7** PR #135 SHALL NOT merge until this suite passes on its QA preview.
