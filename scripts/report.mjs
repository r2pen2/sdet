#!/usr/bin/env node
// Reports an integration-test run from the JUnit file the caller's command wrote:
//   - a job summary ($GITHUB_STEP_SUMMARY)
//   - on target pr, one sticky PR comment (marker below), updated in place
//   - on a scheduled target prod run that failed, one Plane ticket per repo+suite, opened or commented on
// It writes `failed=true|false` to $GITHUB_OUTPUT. The side effects are best effort: a failure to comment or
// ticket is a warning, never a reason to hide the test result.

import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { readJUnit, groupBySuite } from "./junit.mjs";

export const MARKER = "<!-- sdet-integration -->";
const MAX_FAILURES = 20;
const MAX_RAW_LINES = 40;
const MAX_RAW_CHARS = 3000;

/** Reads the results file. Returns null when the command wrote nothing. */
export function loadResults(file) {
  if (!file || !fs.existsSync(file)) return null;
  const xml = fs.readFileSync(file, "utf8");
  if (!xml.trim()) return null;
  const { cases, notes, durationMs } = readJUnit(xml);
  return { cases, notes, durationMs, suites: groupBySuite(cases) };
}

/** True when the run failed: the command failed, no results were written, or a test failed. */
export function isFailed(results, commandOutcome) {
  if (commandOutcome && commandOutcome !== "success") return true;
  if (!results || results.cases.length === 0) return true;
  return results.cases.some((c) => c.status === "failed");
}

const secs = (s) => (s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(s < 10 ? 2 : 1)}s`);
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

export function trimRaw(raw) {
  let lines = raw.split("\n");
  let cut = false;
  if (lines.length > MAX_RAW_LINES) {
    lines = lines.slice(0, MAX_RAW_LINES);
    cut = true;
  }
  let out = lines.join("\n");
  if (out.length > MAX_RAW_CHARS) {
    out = out.slice(0, MAX_RAW_CHARS);
    cut = true;
  }
  return cut ? `${out}\n… (trimmed)` : out;
}

/** First line of a failure message, in plain words. */
function plain(c) {
  if (c.kind === "cancelledByParent") return "Did not run: a hook or the test around it failed first.";
  const first = (c.message || c.raw || "failed").split("\n").find((l) => l.trim()) ?? "failed";
  return first.trim();
}

/**
 * Renders the report as markdown.
 * ctx: { target, pr, runId, runUrl, sha, repo, commandOutcome, failed }
 */
export function renderMarkdown(results, ctx) {
  const out = [];
  const verdict = ctx.failed ? "failed" : "passed";
  out.push(`## Integration tests ${verdict}`);
  const bits = [`Target: \`${ctx.target || "?"}\``];
  if (ctx.target === "pr" && ctx.pr) bits.push(`PR #${ctx.pr}`);
  if (ctx.runId) bits.push(`run \`${ctx.runId}\``);
  if (ctx.sha) bits.push(`commit \`${ctx.sha.slice(0, 7)}\``);
  if (ctx.runUrl) bits.push(`[logs](${ctx.runUrl})`);
  out.push("", bits.join(" · "));

  if (!results || results.cases.length === 0) {
    out.push(
      "",
      ctx.commandOutcome === "success"
        ? "The command succeeded but reported no tests: it must write JUnit XML to `$SDET_RESULTS`."
        : `The command ${ctx.commandOutcome === "skipped" ? "never ran (an earlier step failed)" : "failed before reporting any tests"}. See the logs.`,
    );
    return out.join("\n") + "\n";
  }

  const all = results.cases;
  const count = (st) => all.filter((c) => c.status === st).length;
  const total = results.durationMs != null ? results.durationMs / 1000 : results.suites.reduce((a, g) => a + g.seconds, 0);
  out.push(
    "",
    `**${count("passed")} passed, ${count("failed")} failed, ${count("skipped")} skipped** of ${all.length} tests in ${secs(total)}.`,
  );
  if (ctx.commandOutcome && ctx.commandOutcome !== "success" && count("failed") === 0) {
    out.push("", "No test failed, but the command itself failed. See the logs.");
  }

  out.push("", "| Suite | Passed | Failed | Skipped | Time |", "|---|---:|---:|---:|---:|");
  for (const g of results.suites) {
    out.push(`| ${cell(g.suite)} | ${g.passed} | ${g.failed} | ${g.skipped} | ${secs(g.seconds)} |`);
  }

  const failures = all.filter((c) => c.status === "failed");
  if (failures.length) {
    out.push("", "### Failures");
    for (const c of failures.slice(0, MAX_FAILURES)) {
      const where = [...c.path, c.name].filter(Boolean).join(" › ");
      out.push("", `**${cell(where)}** (${cell(suiteOfName(c))})`, "", `> ${cell(plain(c))}`);
      if (c.raw) {
        out.push("", "<details><summary>Raw error</summary>", "", "```", trimRaw(c.raw).replace(/```/g, "ˋˋˋ"), "```", "", "</details>");
      }
    }
    if (failures.length > MAX_FAILURES) out.push("", `… and ${failures.length - MAX_FAILURES} more failures. See the logs.`);
  }

  const skipped = all.filter((c) => c.status === "skipped");
  if (skipped.length) {
    out.push("", "<details><summary>Skipped</summary>", "");
    for (const c of skipped) {
      const why = c.kind === "todo" ? "todo" : c.message && c.message !== "true" ? c.message : "";
      out.push(`- ${[...c.path, c.name].filter(Boolean).join(" › ")}${why ? `: ${why}` : ""}`);
    }
    out.push("", "</details>");
  }

  const noted = all.filter((c) => c.notes.length);
  if (noted.length || results.notes.length) {
    out.push("", "### Notes");
    for (const n of results.notes) out.push(`- ${n}`);
    for (const c of noted) {
      for (const n of c.notes) out.push(`- ${[...c.path, c.name].filter(Boolean).join(" › ")}: ${n}`);
    }
  }
  return out.join("\n") + "\n";
}

function suiteOfName(c) {
  return c.file ? c.file.split(/[\\/]/).pop() : c.path[0] || "tests";
}

// ---------- GitHub: the sticky PR comment ----------

async function gh(fetchImpl, api, token, method, path, body) {
  const res = await fetchImpl(`${api}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text().catch(() => "")}`.slice(0, 500));
  return res.status === 204 ? null : res.json();
}

/** Updates the PR comment that holds MARKER, or creates it. Returns "updated" or "created". */
export async function upsertPrComment({ fetchImpl = fetch, api = "https://api.github.com", token, repo, pr, body }) {
  const text = `${MARKER}\n${body}`;
  for (let page = 1; ; page++) {
    const comments = await gh(fetchImpl, api, token, "GET", `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    const mine = comments.find((c) => typeof c.body === "string" && c.body.includes(MARKER));
    if (mine) {
      await gh(fetchImpl, api, token, "PATCH", `/repos/${repo}/issues/comments/${mine.id}`, { body: text });
      return "updated";
    }
    if (comments.length < 100) break;
  }
  await gh(fetchImpl, api, token, "POST", `/repos/${repo}/issues/${pr}/comments`, { body: text });
  return "created";
}

// ---------- Plane: a ticket per repo+suite on scheduled prod failures ----------

async function plane(fetchImpl, base, key, method, path, body) {
  const res = await fetchImpl(`${base}/api/v1${path}`, {
    method,
    headers: { "X-API-Key": key, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Plane ${method} ${path}: ${res.status} ${(await res.text().catch(() => "")).slice(0, 300)}`);
  return res.json();
}

/** Lists every item of a Plane list endpoint, following its cursor pagination. */
async function planeAll(fetchImpl, base, key, path) {
  const items = [];
  let cursor = null;
  for (let guard = 0; guard < 50; guard++) {
    const sep = path.includes("?") ? "&" : "?";
    const data = await plane(fetchImpl, base, key, "GET", `${path}${sep}per_page=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (Array.isArray(data)) return data;
    items.push(...(data.results ?? []));
    if (!data.next_page_results || !data.next_cursor) break;
    cursor = data.next_cursor;
  }
  return items;
}

export const ticketPrefix = (repoName, suite) => `[sdet] ${repoName} ${suite}`;

const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Opens or updates one Plane ticket per failing suite. A ticket matches when it's open (state group not
 * completed/cancelled), has the `sdet` label and its name starts with `[sdet] <repo> <suite>`.
 * Returns [{ suite, action: "commented"|"created", id }].
 */
export async function ticketFailures({ fetchImpl = fetch, base, key, workspace, project, repoName, failures, runUrl }) {
  const ws = `/workspaces/${encodeURIComponent(workspace)}`;
  const projects = await planeAll(fetchImpl, base, key, `${ws}/projects/`);
  const proj = projects.find((p) => p.identifier === project);
  if (!proj) throw new Error(`Plane project ${project} not found in workspace ${workspace}`);
  const pp = `${ws}/projects/${proj.id}`;

  const labels = await planeAll(fetchImpl, base, key, `${pp}/labels/`);
  let label = labels.find((l) => l.name === "sdet");
  if (!label) label = await plane(fetchImpl, base, key, "POST", `${pp}/labels/`, { name: "sdet", color: "#e5484d" });

  const states = await planeAll(fetchImpl, base, key, `${pp}/states/`);
  const closed = new Set(states.filter((s) => s.group === "completed" || s.group === "cancelled").map((s) => s.id));
  const issues = await planeAll(fetchImpl, base, key, `${pp}/issues/`);
  const idOf = (x) => (x && typeof x === "object" ? x.id : x);

  const done = [];
  for (const f of failures) {
    const prefix = ticketPrefix(repoName, f.suite);
    const open = issues.find(
      (i) =>
        typeof i.name === "string" &&
        (i.name === prefix || i.name.startsWith(`${prefix}:`) || i.name.startsWith(`${prefix} `)) &&
        (i.labels ?? []).some((l) => idOf(l) === label.id) &&
        !closed.has(idOf(i.state)),
    );
    const html = `<p>${escapeHtml(f.summary)}</p>${runUrl ? `<p><a href="${escapeHtml(runUrl)}">Run logs</a></p>` : ""}`;
    if (open) {
      await plane(fetchImpl, base, key, "POST", `${pp}/issues/${open.id}/comments/`, { comment_html: html });
      done.push({ suite: f.suite, action: "commented", id: open.id });
    } else {
      const created = await plane(fetchImpl, base, key, "POST", `${pp}/issues/`, {
        name: `${prefix}: integration tests failing on prod`,
        description_html: html,
        labels: [label.id],
      });
      done.push({ suite: f.suite, action: "created", id: created?.id });
    }
  }
  return done;
}

/** Per failing suite: a one-paragraph plain summary for the ticket. */
export function failingSuites(results, commandOutcome) {
  if (!results || results.cases.length === 0) {
    return [{ suite: "integration", summary: `The integration command ${commandOutcome === "success" ? "reported no tests" : "failed before reporting any tests"}.` }];
  }
  const list = results.suites
    .filter((g) => g.failed > 0)
    .map((g) => ({
      suite: g.suite,
      summary: `${g.failed} of ${g.cases.length} tests failed: ${g.cases
        .filter((c) => c.status === "failed")
        .slice(0, 5)
        .map((c) => `${c.name} (${plain(c)})`)
        .join("; ")}`,
    }));
  if (list.length === 0) list.push({ suite: "integration", summary: "No test failed, but the integration command failed." });
  return list;
}

// ---------- main ----------

function notice(kind, msg) {
  console.log(`::${kind}::${msg.replace(/\r?\n/g, " ")}`);
}

export async function main(env = process.env) {
  const results = loadResults(env.SDET_RESULTS);
  const commandOutcome = env.COMMAND_OUTCOME || "";
  const failed = isFailed(results, commandOutcome);
  const server = env.GITHUB_SERVER_URL || "https://github.com";
  const repo = env.GITHUB_REPOSITORY || "";
  const runUrl = repo && env.GITHUB_RUN_ID ? `${server}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : "";
  const ctx = {
    target: env.SDET_TARGET,
    pr: env.SDET_PR,
    runId: env.SDET_RUN_ID,
    runUrl,
    sha: env.SDET_SHA || env.GITHUB_SHA || "",
    repo,
    commandOutcome,
    failed,
  };
  const md = renderMarkdown(results, ctx);
  console.log(md);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, md);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `failed=${failed}\n`);

  if (env.SDET_TARGET === "pr" && env.SDET_PR) {
    if (!env.GITHUB_TOKEN) notice("warning", "No GITHUB_TOKEN; skipping the PR comment.");
    else {
      try {
        const how = await upsertPrComment({
          api: env.GITHUB_API_URL || "https://api.github.com",
          token: env.GITHUB_TOKEN,
          repo,
          pr: env.SDET_PR,
          body: md,
        });
        console.log(`PR comment ${how}.`);
      } catch (e) {
        notice("warning", `Could not update the PR comment (the caller must grant pull-requests: write): ${e.message}`);
      }
    }
  }

  if (failed && env.SDET_TARGET === "prod" && env.GITHUB_EVENT_NAME === "schedule") {
    if (!env.PLANE_API_KEY) notice("notice", "PLANE_API_KEY is not set; skipping the Plane ticket.");
    else {
      try {
        const done = await ticketFailures({
          base: (env.PLANE_URL || "https://plane.joed.dev").replace(/\/+$/, ""),
          key: env.PLANE_API_KEY,
          workspace: env.PLANE_WORKSPACE_SLUG || "main",
          project: env.PLANE_PROJECT || "WL",
          repoName: repo.split("/").pop() || repo,
          failures: failingSuites(results, commandOutcome),
          runUrl,
        });
        for (const d of done) console.log(`Plane ticket for ${d.suite}: ${d.action}.`);
      } catch (e) {
        notice("warning", `Could not open or update the Plane ticket: ${e.message}`);
      }
    }
  }
  return { failed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
