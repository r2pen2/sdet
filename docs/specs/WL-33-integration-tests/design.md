# WL-33: Integration tests: design

See [requirements.md](requirements.md).

**Principle (Joe, 4 Dec 2026):** integration tests live in the repo they test. sdet holds **orchestration only**: when
and where tests run, against what, and how results are reported. It holds no test helpers and no knowledge of any
app.

> **Revised 4 Dec 2026 (Joe): service-level only.** Integration tests check service-to-service interactions, never
> a simulated user. The browser helper, the Stripe test connected account, test payments and reading secrets off
> the host, described below for WL-Universe, are **dropped**. The suite talks to the preview's services over HTTP
> only. See requirements R5. The sdet side (contract, workflow, reporting) is unchanged.

## Where things live

```
r2pen2/sdet: orchestration only                    r2pen2/WL-Universe: the tests
├─ .github/workflows/integration.yml ◄── calls ─── .github/workflows/qa-preview.yml   job "integration", after deploy
│    run the caller's test command                 .github/workflows/integration-nightly.yml   schedule, target prod
│    against a target, then report                 tests/integration/
└─ scripts/report.mjs                                ├─ lib/target.mjs     reads SDET_* env, prefix, run id, cleanup
     job summary, sticky PR comment,                 ├─ lib/stripe.mjs     test keys only, test connected account,
     Plane ticket on scheduled failure               │                     expire session, replay event
                                                     ├─ lib/firestore.mjs  prefixed reads/writes (glados runner)
                                                     ├─ lib/browser.mjs    Playwright
                                                     └─ wl-events.integration.test.mjs   the 10-step suite
```

## The contract between sdet and a calling repo

Two agents build the two sides in parallel, so both must hold to exactly this.

**Calling** (from WL-Universe):

```yaml
integration:
  needs: [detect, deploy]
  uses: r2pen2/sdet/.github/workflows/integration.yml@v1
  with:
    target: pr                  # pr | prod
    pr: ${{ github.event.pull_request.number }}
    urls: ${{ needs.deploy.outputs.deployed }}   # JSON: [{app,url},...] as devops emits it, or {app:url}
    command: npm run integration  # run from the repo root
    runs-on: '["self-hosted","glados"]'          # JSON array; default '["ubuntu-latest"]'
    node-version: "24"
  secrets: inherit
```

**What the workflow does:**
1. Checks out the caller's repo at the commit under test.
2. Sets up Node, runs `npm ci`, and installs Playwright browsers if the caller's `package.json` depends on
   `playwright`.
3. Runs `command` with this env:
   - `SDET_TARGET`, `SDET_PR`
   - `SDET_URLS`, normalised to `{app: url}`
   - `SDET_RUN_ID`: `sdet-<github.run_id>-<run_attempt>`
   - `SDET_RESULTS`: the path where the command must write a JUnit XML file
4. Reports from that XML even if the command failed: a job summary; on `pr`, a sticky PR comment (marker
   `<!-- sdet-integration -->`); on scheduled `prod` failures, a Plane ticket opened or updated (label `sdet`, one per
   repo+suite) using the caller's `PLANE_API_KEY` secret.
5. Fails the job if the command failed or any test failed.

**The caller's command** writes JUnit to `$SDET_RESULTS`. WL-Universe's `integration` script:
`node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit
--test-reporter-destination=$SDET_RESULTS 'tests/integration/*.test.mjs'`. (Quote the glob: Node 24 rejects a bare
directory argument.)

**Additions made while building sdet (additive, nothing above changed):**
- The caller must grant `permissions: contents: read, pull-requests: write`; GitHub refuses to start a called job
  that asks for more than its caller grants.
- Optional inputs `plane-project` (default `WL`) and `expect-failure` (sdet's self-test only), and an output
  `result` (`passed` | `failed`). Optional variables `PLANE_URL` and `PLANE_WORKSPACE_SLUG`.
- WL-Universe's QA deploy job exposes its JSON as `outputs.deployments`, not `outputs.deployed`; either shape works.

Pinning: sdet tags `v1`. Changes that keep this contract move the `v1` tag; a change that breaks it becomes `v2`.

## WL-Universe side

- **`lib/target.mjs`:** `target()` returns `{ kind, pr, urls, runId, prefix }`. `prefix` is `qa-pr-<n>-` on `pr` and
  `""` on `prod`. It also provides a cleanup stack, `defer(fn)`, that always runs in `after()`.
- **`lib/stripe.mjs`:** refuses non-test keys.
  - `ensureTestConnectedAccount()`: one account per environment, tagged `metadata.sdet=true`. It's created through
    the API with test data, so charges are enabled immediately and nobody has to onboard it. Because the platform
    supplies the details, this **test-only** account uses `requirement_collection: application`; Heidi's real
    account stays Standard. Checkout is a direct charge either way.
  - `expireSession()`, which fires the real `checkout.session.expired` webhook.
  - `replayEvent(eventId, whsec, url)`: fetches the real event and re-signs it.
- **`lib/firestore.mjs`:** runs on the glados runner with the wladminportal service account. On `pr` it refuses any
  collection without the prefix.
- **`lib/browser.mjs`:** Playwright. Exactly one test pays through the hosted Stripe Checkout page (card 4242), with
  retries. Stripe warns that automating that page can be brittle; if it blocks the automation, that step falls back
  to confirming payment through the API and says so in the results.
- **Test events** are written straight into the PR's prefixed `events-R01` and removed during cleanup.

### QA env from GitHub, not by hand

The QA preview reads `/opt/services/data/app-env/qa/wl-events.env`. The QA deploy writes it from GitHub secrets: the
`WL_EVENTS_STRIPE_SECRET_KEY` test key, plus a webhook secret for a **per-PR Stripe Connect webhook endpoint** that
the deploy creates (URL `https://pr-<n>-wl-events.joed.dev/v1/webhooks/stripe`) and the PR cleanup deletes. The
accounts map points room01890 at the sdet test connected account.

## Schedules (WL-37)

WL-Universe gets `integration-nightly.yml`, which calls the same workflow with `target: prod`. Suites decide what's
safe to do on prod. The wl-events suite runs its payment steps only while prod uses a test key; after WL-31 it
checks `/health` and availability only. sdet's report step opens or updates the Plane ticket on failure.

## Risks

- **Brittle hosted Checkout automation:** contained to one test, with retries and the API fallback.
- **Self-hosted runner load:** suites run one at a time per PR, with a 10-minute timeout.
- **The test account is set up differently from Heidi's** (who supplies the details): documented. WL-31 includes
  one real onboarding done by hand.
