# WL-33: Lifecycle tests: design

See [requirements.md](requirements.md).

## Where things live

```
r2pen2/sdet (new, public, topic glados)        r2pen2/WL-Universe (and later other repos)
├─ .github/workflows/lifecycle.yml  ◄─ calls ── .github/workflows/qa-preview.yml   (job "lifecycle", after deploy)
├─ src/runner.mjs     run suites, summary       .github/workflows/lifecycle-nightly.yml (schedule, target prod)
├─ src/target.mjs     pr vs prod URLs, prefix   tests/lifecycle/wl-events.spec.mjs  (the suite)
├─ src/report.mjs     summary, PR comment,
│                     Plane ticket, metrics
├─ src/helpers/stripe.mjs   test keys only
├─ src/helpers/firestore.mjs (self-hosted only)
├─ src/helpers/browser.mjs  Playwright
└─ src/helpers/cleanup.mjs  undo stack
```

Suites import the helpers as a package pinned to a tag: `"@r2pen2/sdet": "github:r2pen2/sdet#v1"`. This works the
same way app repos already call devops' reusable workflows by tag.

## Runner

The Node built-in test runner (`node --test`), with Playwright for the browser steps. A suite file exports
`meta = { app, prodSafe, needs: ["stripe", "firestore", "browser"] }` and ordered `test()` steps. The runner:

1. Reads the target: `SDET_TARGET`, `SDET_PR`, and `SDET_URLS` (JSON from devops' deploy output, e.g.
   `{"room01890":"https://pr-135-room01890.joed.dev","wl-events":"https://pr-135-wl-events.joed.dev"}`).
2. Gives the suite a context: URLs, a run id (`sdet-<run>-<attempt>`), the collection prefix, and a `cleanup.defer(fn)`
   stack that always runs.
3. Writes the summary, the sticky PR comment, and on scheduled failures, Plane and metrics.

## Reusable workflow `lifecycle.yml`

Inputs: `target`, `pr`, `urls`, `suites` (glob), `runs-on` (default `ubuntu-latest`, or `self-hosted,glados`).
It's called with `secrets: inherit`, so a repo's own secrets (e.g. `WL_EVENTS_STRIPE_SECRET_KEY`) reach its suite.

## How the hard parts are done

- **Paying:** one happy path (R5.3) goes through the hosted Stripe Checkout page in Playwright with card 4242, the
  only way to test what a buyer sees. Stripe warns this can be brittle, so it gets retries and a long timeout, and
  only one test uses the page. Everything else runs through the API: holds, sold-out, and expiry, using Stripe's
  "expire session" call, which fires the real `checkout.session.expired` webhook.
- **The duplicate webhook (R5.8):** fetch the real `checkout.session.completed` event from Stripe (Events API), sign
  it with the webhook secret, and post it to wl-events again.
- **Test connected account:** `ensureTestConnectedAccount()` finds or creates one account per environment, tagged
  `metadata.sdet=true`. It's created through the API with test data so charges are enabled immediately, with no
  hosted onboarding. That needs the platform to collect the details (`requirement_collection: application`) for
  this **test-only** account; Heidi's real account stays Standard. Checkout behaves the same for both, since it's a
  direct charge either way.
- **Seeing private data (R5.4, R5.5):** the suite runs on the **self-hosted glados runner**, which already deploys
  the QA previews and has the wladminportal service account there. The Firestore helper reads the PR-prefixed
  collections only and refuses unprefixed ones on `pr`. No test-only endpoints are added to wl-events.
- **Test events:** created straight in the PR's prefixed `events-R01` collection, deleted on cleanup.

## Fix needed in WL-Universe: QA env from GitHub, not by hand

The QA preview reads `/opt/services/data/app-env/qa/wl-events.env`, which today would have to be written by hand.
Following the "app config in GitHub secrets" rule, `scripts/qa/deploy-pr.mjs` (or the qa-preview workflow) will write
the wl-events QA env from `WL_EVENTS_STRIPE_SECRET_KEY` and a QA webhook secret
(`WL_EVENTS_QA_STRIPE_WEBHOOK_SECRET`). A second Stripe Connect webhook endpoint is registered for the QA wildcard
host. The accounts map is filled with the sdet test connected account.

QA preview hostnames are per PR (`pr-135-wl-events.joed.dev`), but a Stripe webhook has a fixed URL. Plan: one fixed
QA endpoint, `qa-wl-events.joed.dev/v1/webhooks/stripe`, routed by Traefik to whichever preview owns the session.
wl-events puts `metadata.pr` on each session, and the receiving preview forwards events that belong to another PR.
**Simpler alternative:** register a webhook endpoint per PR when the preview deploys, and delete it on cleanup.
Recommended, because the API makes both calls easy.

## Schedules (WL-37)

`lifecycle-nightly.yml` in each repo calls the same workflow with `target: prod` and only the `prodSafe` suites. The
wl-events suite is `prodSafe` only while prod runs on test keys. After WL-31 it skips its payment steps on prod and
checks availability and `/health` only. Failures open or update a Plane ticket (label `sdet`, one per suite), and
the result goes into a Prometheus/Loki line that Grafana can graph.

## Risks

- **Brittle hosted Checkout automation:** contained to one test, with retries. If Stripe blocks it, fall back to
  confirming the PaymentIntent through the API for that step and say so in the summary.
- **Self-hosted runner load:** suites are serial per PR and time out at 10 minutes.
- **The test account's settings differ from Heidi's** (who collects the details): documented. WL-31 includes one
  manual real onboarding.
