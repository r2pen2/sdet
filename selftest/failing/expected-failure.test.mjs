// sdet's self-test: a suite that must fail, so the self-test can check that failures fail the job.
import { test } from "node:test";
import assert from "node:assert/strict";

test("passes", () => {
  assert.deepEqual(JSON.parse(process.env.SDET_URLS), { a: "https://a.example" });
});

test("fails on purpose", () => {
  assert.equal(1, 2, "this failure is expected by sdet's self-test");
});
