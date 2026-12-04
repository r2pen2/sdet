// sdet's self-test: a passing suite that checks the env the reusable workflow hands to the caller's command.
import { test } from "node:test";
import assert from "node:assert/strict";

test("SDET_TARGET is pr or prod", () => {
  assert.ok(["pr", "prod"].includes(process.env.SDET_TARGET), process.env.SDET_TARGET);
});

test("SDET_URLS is normalised to {app: url}", () => {
  assert.deepEqual(JSON.parse(process.env.SDET_URLS), JSON.parse(process.env.SELFTEST_EXPECT_URLS ?? "{}"));
});

test("SDET_RUN_ID is sdet-<run_id>-<attempt>", (t) => {
  assert.match(process.env.SDET_RUN_ID, /^sdet-\d+-\d+$/);
  t.diagnostic(`run id: ${process.env.SDET_RUN_ID}`);
});

test("SDET_RESULTS is a path and SDET_PR matches the target", () => {
  assert.ok(process.env.SDET_RESULTS);
  if (process.env.SDET_TARGET === "prod") assert.equal(process.env.SDET_PR ?? "", "");
});

test("a skipped test is reported as skipped", { skip: "on purpose" }, () => {});
