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

### R5. First suite: wl-events checkout (WL-36)

The 10-step test from PR #135, automated:

- **R5.1** Set up an open event with a future start, capacity 2 and a ticket price of $20.
- **R5.2** Availability reports 2 spots left.
- **R5.3** Buy 1 spot through the real site and Stripe Checkout with test card 4242. The buyer lands on "You're in".
- **R5.4** The registration is `paid` with quantity 1 and amount 2000 cents. The counter is `{held: 0, paid: 1}`. The
  payment sits on the connected account with no application fee.
- **R5.5** The confirmation email was sent once (`confirmationSentAt` is set).
- **R5.6** Buying the last spot works; the next attempt returns 409 "sold out".
- **R5.7** An abandoned checkout releases its hold when the session expires.
- **R5.8** Replaying a processed webhook changes nothing (`duplicate: true`).
- **R5.9** PR #135 SHALL NOT merge until this suite passes on its QA preview.
