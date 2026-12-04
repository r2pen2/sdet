#!/usr/bin/env node
// Normalises the `urls` input to {app: url}. Accepts [{app, url, ...}] (as WL-Universe's QA deploy emits it),
// {deployments: [...]}, or {app: url}. Empty input means {}.
// CLI: reads $URLS_INPUT and prints the normalised JSON on one line.

import { pathToFileURL } from "node:url";

export function normalizeUrls(input) {
  const text = typeof input === "string" ? input.trim() : "";
  if (!text) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`urls is not JSON: ${e.message}`);
  }
  if (data && !Array.isArray(data) && Array.isArray(data.deployments)) data = data.deployments;
  const out = {};
  if (Array.isArray(data)) {
    for (const d of data) {
      if (!d || typeof d.app !== "string" || typeof d.url !== "string") {
        throw new Error(`urls entries need string "app" and "url": ${JSON.stringify(d)}`);
      }
      out[d.app] = d.url;
    }
    return out;
  }
  if (data && typeof data === "object") {
    for (const [app, url] of Object.entries(data)) {
      if (typeof url !== "string") throw new Error(`urls.${app} must be a string`);
      out[app] = url;
    }
    return out;
  }
  if (data === null) return {};
  throw new Error("urls must be a JSON array of {app,url} or an object {app: url}");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    console.log(JSON.stringify(normalizeUrls(process.env.URLS_INPUT)));
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
