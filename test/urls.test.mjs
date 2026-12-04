import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeUrls } from "../scripts/urls.mjs";

test("array of deployments, as WL-Universe's QA deploy emits it", () => {
  const input = JSON.stringify([
    { app: "wl-events", project: "qa-pr-7-wl-events", url: "https://pr-7-wl-events.joed.dev", liveness: "x" },
    { app: "room01890", url: "https://pr-7-room01890.joed.dev" },
  ]);
  assert.deepEqual(normalizeUrls(input), {
    "wl-events": "https://pr-7-wl-events.joed.dev",
    room01890: "https://pr-7-room01890.joed.dev",
  });
});

test("{deployments: [...]} and {app: url} and empty", () => {
  assert.deepEqual(normalizeUrls('{"deployments":[{"app":"a","url":"u"}]}'), { a: "u" });
  assert.deepEqual(normalizeUrls('{"a":"https://a"}'), { a: "https://a" });
  assert.deepEqual(normalizeUrls(""), {});
  assert.deepEqual(normalizeUrls("  "), {});
  assert.deepEqual(normalizeUrls("[]"), {});
  assert.deepEqual(normalizeUrls("null"), {});
});

test("rejects bad input", () => {
  assert.throws(() => normalizeUrls("not json"), /not JSON/);
  assert.throws(() => normalizeUrls('[{"app":"a"}]'), /need string/);
  assert.throws(() => normalizeUrls('{"a":1}'), /must be a string/);
  assert.throws(() => normalizeUrls('"x"'), /must be/);
});
