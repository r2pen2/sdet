# sdet

Orchestration for integration tests on the glados stack. sdet decides **when and where** a repo's integration tests
run, **against what**, and **how the results are reported**. It holds no test helpers and knows nothing about any
app: the tests and their helpers live in the repo they test.

What's here:

- `.github/workflows/integration.yml`: a reusable workflow. It checks out the calling repo, runs its test command
  against a deployed target, and reports the result.
- `scripts/report.mjs`: turns the JUnit XML the command wrote into a job summary, a sticky PR comment and, on
  scheduled prod failures, a Plane ticket.
- `.github/workflows/self-test.yml`: calls `integration.yml` on sdet itself with a passing and a failing suite.

Spec: [docs/specs/WL-33-integration-tests](docs/specs/WL-33-integration-tests/design.md).


**What belongs in an integration test:** service-level interactions between deployed services (HTTP APIs, data one
service writes and another reads, guards, documented errors). Never a simulated user: no browser flows, no test
accounts on third parties, no test payments, no secrets read off the host.

## Calling it

```yaml
permissions:
  contents: read
  pull-requests: write          # required: the called job asks for it, even on prod runs

jobs:
  integration:
    needs: [detect, deploy]
    uses: r2pen2/sdet/.github/workflows/integration.yml@v1
    with:
      target: pr                  # pr | prod
      pr: ${{ github.event.pull_request.number }}
      urls: ${{ needs.deploy.outputs.deployments }}  # JSON: [{app,url},...] or {app:url}
      command: npm run integration  # run from the repo root
      runs-on: '["self-hosted","glados"]'            # JSON array; default '["ubuntu-latest"]'
      node-version: "24"
    secrets: inherit              # passes PLANE_API_KEY for prod failure tickets
```

### Inputs

| Input | Default | What it is |
|---|---|---|
| `target` | (required) | `pr` (a PR's QA preview) or `prod` |
| `pr` | `""` | The PR number. Required when `target` is `pr` |
| `urls` | `{}` | Deployed URLs as `[{"app","url",...}]` (extra keys are ignored) or `{"app": "url"}` |
| `command` | `npm run integration` | Runs the tests from the repo root, with bash. Must write JUnit XML to `$SDET_RESULTS` |
| `runs-on` | `["ubuntu-latest"]` | Runner labels, as a JSON array string |
| `node-version` | `24` | Node.js version |
| `plane-project` | `WL` | Plane project identifier for failure tickets |
| `expect-failure` | `false` | For sdet's own self-test: inverts the job's result. Callers leave it alone |

Secret: `PLANE_API_KEY` (optional; `secrets: inherit` passes it). Variables, read from the caller's repo or org:
`PLANE_URL` (default `https://plane.joed.dev`) and `PLANE_WORKSPACE_SLUG` (default `main`).

Output: `result`, `passed` or `failed`.

Permissions: the caller must grant `contents: read` and `pull-requests: write`. A called workflow can only narrow
the caller's token, so without `pull-requests: write` GitHub refuses to start the job.

### What the workflow does

1. Checks out the caller's repo at the commit under test (`github.sha`: on a PR that is the merge commit, the same one QA deployed), and sdet
   itself, at the commit the caller pinned, into `.sdet/`.
2. Sets up Node and runs `npm ci` (or `npm install` without a lockfile). If `package.json` depends on `playwright`
   or `@playwright/test`, it installs the Playwright browsers (with system deps on GitHub-hosted runners).
3. Runs `command` (10-minute timeout) with:
   - `SDET_TARGET`: `pr` or `prod`
   - `SDET_PR`: the PR number on `pr`, empty on `prod`
   - `SDET_URLS`: the `urls` input normalised to `{"app": "url"}` JSON
   - `SDET_RUN_ID`: `sdet-<github.run_id>-<github.run_attempt>`, for unique ids in test data
   - `SDET_RESULTS`: the path where the command must write a JUnit XML file
4. Always reports, even if the command failed:
   - a job summary: suites, pass/fail/skip counts, timings, each failure in plain words plus the raw error, and
     the tests' `t.diagnostic()` lines (use them for links to the objects a test created);
   - on `pr`, one sticky PR comment, found by the marker `<!-- sdet-integration -->` and updated in place;
   - on a failed `prod` run started by `schedule`, a Plane ticket per failing suite: an open ticket labelled `sdet`
     whose name starts with `[sdet] <repo> <suite>` gets a comment, else a new one is opened. `<repo>` is the
     repo name without the owner; `<suite>` is the test file's name without `.integration.test.mjs`. Without
     `PLANE_API_KEY` this is skipped with a notice.
5. Fails the job if the command failed, wrote no results, or any test failed.

### The command

node:test writes JUnit itself. Quote the glob: Node 24 does not accept a bare directory.

```sh
node --test --test-reporter=spec --test-reporter-destination=stdout \
  --test-reporter=junit --test-reporter-destination=$SDET_RESULTS 'tests/integration/*.test.mjs'
```

## Versioning

Callers pin `@v1`. A change that keeps the contract above (inputs, `SDET_*` env, the JUnit handoff, the marker)
moves the `v1` tag to the new commit:

```sh
git tag -f v1 <sha> && git push -f origin v1
```

A change that breaks it becomes `v2`.

## Developing

```sh
npm test          # unit tests for the report and urls scripts (fixtures in test/fixtures)
```

The self-test workflow runs on every push and PR.
