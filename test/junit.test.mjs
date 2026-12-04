import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readJUnit, groupBySuite, suiteOf, parseXml, decodeEntities } from "../scripts/junit.mjs";

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("reads node:test's junit output: statuses, nesting, files", () => {
  const { cases, durationMs } = readJUnit(fixture("failing.xml"));
  assert.equal(cases.length, 10);
  assert.equal(durationMs, 60.6521);
  const by = Object.fromEntries(cases.map((c) => [c.name, c]));
  assert.deepEqual(by["deep pass"].path, ["outer", "inner"]);
  assert.equal(by["deep pass"].status, "passed");
  assert.equal(by["buys a spot"].status, "failed");
  assert.equal(by["buys a spot"].message, "registration should be paid\n\n1 !== 2");
  assert.match(by["buys a spot"].raw, /AssertionError/);
  assert.equal(by["skipped on prod"].status, "skipped");
  assert.equal(by["skipped on prod"].message, "prod uses a live key");
  assert.equal(by["todo one"].kind, "todo");
  assert.equal(by["never runs"].kind, "cancelledByParent");
  assert.equal(by["c.test.mjs"].status, "failed");
  assert.equal(by["throws"].message, "boom\nline2");
  // Names with entities and an unescaped '>' inside the attribute.
  assert.ok(cases.some((c) => c.name.startsWith("top level <ok> & ")));
});

test("attaches t.diagnostic() comments to the test before them", () => {
  const { cases } = readJUnit(fixture("failing.xml"));
  const c = cases.find((x) => x.name === "availability reports 2 spots");
  assert.deepEqual(c.notes, ["event: https://pr-1-wl-events.joed.dev/v1/events/abc"]);
  const passing = readJUnit(fixture("passing.xml"));
  assert.deepEqual(passing.cases.find((x) => x.name === "diag").notes, ["stripe: cs_test_123 https://x.y/z"]);
  assert.deepEqual(passing.cases.find((x) => x.name === "t").notes, ["inside note"]);
});

test("groups by suite file", () => {
  const groups = groupBySuite(readJUnit(fixture("failing.xml")).cases);
  assert.deepEqual(
    groups.map((g) => [g.suite, g.passed, g.failed, g.skipped]),
    [
      ["b", 2, 1, 0],
      ["c", 0, 1, 0],
      ["wl-events", 2, 2, 2],
    ],
  );
});

test("suiteOf strips the test suffixes and falls back to the outer suite", () => {
  assert.equal(suiteOf({ file: "/x/tests/integration/wl-events.integration.test.mjs", path: [] }), "wl-events");
  assert.equal(suiteOf({ file: "C:\\x\\a.test.js", path: [] }), "a");
  assert.equal(suiteOf({ file: "", path: ["outer"] }), "outer");
  assert.equal(suiteOf({ file: "", path: [] }), "tests");
});

test("parser handles CDATA, comments and entities", () => {
  const root = parseXml('<?xml version="1.0"?><a x="1 &amp; 2"><b><![CDATA[<raw>]]></b><!-- hi --></a>');
  const a = root.children[0];
  assert.equal(a.attrs.x, "1 & 2");
  assert.equal(a.children[0].children[0].text, "<raw>");
  assert.equal(a.children[1].comment, "hi");
  assert.equal(decodeEntities("&#10;&#x41;&lt;"), "\nA<");
});

test("empty testsuites gives no cases", () => {
  assert.deepEqual(readJUnit("<testsuites></testsuites>").cases, []);
});
