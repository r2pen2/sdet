import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MARKER,
  loadResults,
  isFailed,
  renderMarkdown,
  upsertPrComment,
  ticketFailures,
  failingSuites,
  trimRaw,
  main,
} from "../scripts/report.mjs";

const fx = (name) => new URL(`./fixtures/${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const ctx = { target: "pr", pr: "7", runId: "sdet-1-1", runUrl: "https://gh/run/1", sha: "abcdef123", commandOutcome: "failure" };

/** A fake fetch: routes "METHOD path" to handlers, records calls. */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const u = new URL(url);
    const key = `${opts.method ?? "GET"} ${u.pathname}`;
    calls.push({ key, url, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : undefined });
    const h = routes[key];
    if (!h) return { ok: false, status: 404, text: async () => `no route ${key}`, json: async () => ({}) };
    const data = typeof h === "function" ? h(u, opts) : h;
    return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
  };
  return { impl, calls };
}

test("isFailed: command outcome, missing results, failing tests", () => {
  const passing = loadResults(fx("passing.xml"));
  const failing = loadResults(fx("failing.xml"));
  assert.equal(isFailed(passing, "success"), false);
  assert.equal(isFailed(passing, "failure"), true);
  assert.equal(isFailed(failing, "success"), true);
  assert.equal(isFailed(null, "success"), true);
  assert.equal(loadResults(path.join(os.tmpdir(), "does-not-exist.xml")), null);
});

test("renders a summary with suites, failures, skips and notes", () => {
  const results = loadResults(fx("failing.xml"));
  const md = renderMarkdown(results, { ...ctx, failed: true });
  assert.match(md, /^## Integration tests failed/);
  assert.match(md, /PR #7/);
  assert.match(md, /\*\*4 passed, 4 failed, 2 skipped\*\* of 10 tests/);
  assert.match(md, /\| wl-events \| 2 \| 2 \| 2 \|/);
  assert.match(md, /\*\*checkout › buys a spot\*\* \(wl-events\.integration\.test\.mjs\)/);
  assert.match(md, /> registration should be paid/);
  assert.match(md, /Did not run: a hook or the test around it failed first/);
  assert.match(md, /<summary>Raw error<\/summary>/);
  assert.match(md, /skipped on prod: prod uses a live key/);
  assert.match(md, /todo one: todo/);
  assert.match(md, /availability reports 2 spots: event: https:\/\/pr-1-wl-events/);
  assert.doesNotMatch(md, new RegExp(MARKER));
});

test("renders a passing run and a run with no results", () => {
  const md = renderMarkdown(loadResults(fx("passing.xml")), { ...ctx, commandOutcome: "success", failed: false });
  assert.match(md, /^## Integration tests passed/);
  assert.doesNotMatch(md, /### Failures/);
  const none = renderMarkdown(null, { ...ctx, failed: true });
  assert.match(none, /failed before reporting any tests/);
  const empty = renderMarkdown(null, { ...ctx, commandOutcome: "success", failed: true });
  assert.match(empty, /must write JUnit XML to `\$SDET_RESULTS`/);
});

test("trimRaw caps long errors", () => {
  const long = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  const t = trimRaw(long);
  assert.equal(t.split("\n").length, 41);
  assert.match(t, /trimmed\)$/);
  assert.equal(trimRaw("short"), "short");
});

test("PR comment: updates the one with the marker", async () => {
  const { impl, calls } = fakeFetch({
    "GET /repos/o/r/issues/7/comments": [{ id: 1, body: "other" }, { id: 2, body: `${MARKER}\nold` }],
    "PATCH /repos/o/r/issues/comments/2": {},
  });
  const how = await upsertPrComment({ fetchImpl: impl, token: "t", repo: "o/r", pr: "7", body: "new" });
  assert.equal(how, "updated");
  assert.equal(calls[1].body.body, `${MARKER}\nnew`);
  assert.equal(calls[0].headers.Authorization, "Bearer t");
});

test("PR comment: creates one when none has the marker", async () => {
  const { impl, calls } = fakeFetch({
    "GET /repos/o/r/issues/7/comments": [{ id: 1, body: "other" }],
    "POST /repos/o/r/issues/7/comments": {},
  });
  assert.equal(await upsertPrComment({ fetchImpl: impl, token: "t", repo: "o/r", pr: "7", body: "b" }), "created");
  assert.equal(calls[1].key, "POST /repos/o/r/issues/7/comments");
});

const planeRoutes = (issues) => ({
  "GET /api/v1/workspaces/main/projects/": { results: [{ id: "p0", identifier: "XX" }, { id: "p1", identifier: "WL" }], next_page_results: false },
  "GET /api/v1/workspaces/main/projects/p1/labels/": { results: [{ id: "l1", name: "sdet" }] },
  "GET /api/v1/workspaces/main/projects/p1/states/": { results: [{ id: "s-open", group: "started" }, { id: "s-done", group: "completed" }] },
  "GET /api/v1/workspaces/main/projects/p1/issues/": { results: issues, next_page_results: false },
  "POST /api/v1/workspaces/main/projects/p1/issues/i2/comments/": { id: "c1" },
  "POST /api/v1/workspaces/main/projects/p1/issues/": { id: "new" },
});
const planeArgs = { base: "https://plane.example", key: "k", workspace: "main", project: "WL", repoName: "WL-Universe", runUrl: "https://gh/run/1" };

test("Plane: comments on the open sdet ticket for the suite", async () => {
  const { impl, calls } = fakeFetch(
    planeRoutes([
      { id: "i1", name: "[sdet] WL-Universe wl-events: old", labels: ["l1"], state: "s-done" },
      { id: "i2", name: "[sdet] WL-Universe wl-events: failing", labels: ["l1"], state: "s-open" },
      { id: "i3", name: "[sdet] WL-Universe wl-events-extra: x", labels: ["l1"], state: "s-open" },
    ]),
  );
  const done = await ticketFailures({ fetchImpl: impl, ...planeArgs, failures: [{ suite: "wl-events", summary: "1 of 2 <failed>" }] });
  assert.deepEqual(done, [{ suite: "wl-events", action: "commented", id: "i2" }]);
  const post = calls.find((c) => c.key.endsWith("/i2/comments/"));
  assert.match(post.body.comment_html, /1 of 2 &lt;failed&gt;/);
  assert.equal(post.headers["X-API-Key"], "k");
});

test("Plane: creates a labelled ticket when none is open", async () => {
  const { impl, calls } = fakeFetch(
    planeRoutes([
      { id: "i1", name: "[sdet] WL-Universe wl-events: old", labels: ["l1"], state: "s-done" },
      { id: "i3", name: "[sdet] WL-Universe wl-events-extra: x", labels: ["l1"], state: "s-open" },
      { id: "i4", name: "[sdet] WL-Universe wl-events: unlabelled", labels: [], state: "s-open" },
    ]),
  );
  const done = await ticketFailures({ fetchImpl: impl, ...planeArgs, failures: [{ suite: "wl-events", summary: "x" }] });
  assert.equal(done[0].action, "created");
  const post = calls.find((c) => c.key === "POST /api/v1/workspaces/main/projects/p1/issues/");
  assert.equal(post.body.name, "[sdet] WL-Universe wl-events: integration tests failing on prod");
  assert.deepEqual(post.body.labels, ["l1"]);
});

test("failingSuites names each failing suite, or the whole run when nothing was reported", () => {
  const f = failingSuites(loadResults(fx("failing.xml")), "failure");
  assert.deepEqual(f.map((x) => x.suite), ["b", "c", "wl-events"]);
  assert.match(f[2].summary, /^2 of 6 tests failed: buys a spot \(registration should be paid\)/);
  assert.deepEqual(failingSuites(null, "failure").map((x) => x.suite), ["integration"]);
});

test("main: writes the summary and the failed output; no network for push runs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdet-"));
  const summary = path.join(dir, "summary.md");
  const output = path.join(dir, "output");
  const r = await main({
    SDET_RESULTS: fx("passing.xml"),
    SDET_TARGET: "prod",
    COMMAND_OUTCOME: "success",
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_OUTPUT: output,
    GITHUB_EVENT_NAME: "push",
  });
  assert.equal(r.failed, false);
  assert.equal(fs.readFileSync(output, "utf8"), "failed=false\n");
  assert.match(fs.readFileSync(summary, "utf8"), /Integration tests passed/);
});
