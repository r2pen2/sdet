// Reads the JUnit XML that node:test's junit reporter writes, into a flat list of test cases.
// Zero dependencies: the XML is small and regular, so a tiny tokenizer is enough.

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

/** Parses XML into { name, attrs, children } elements; comments become { comment }, text becomes { text }. */
export function parseXml(xml) {
  const root = { name: "#root", attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  const top = () => stack[stack.length - 1];
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) {
      pushText(top(), xml.slice(i));
      break;
    }
    if (lt > i) pushText(top(), xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      const stop = end === -1 ? xml.length : end;
      top().children.push({ comment: xml.slice(lt + 4, stop).trim() });
      i = stop + 3;
    } else if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      const stop = end === -1 ? xml.length : end;
      top().children.push({ text: xml.slice(lt + 9, stop) });
      i = stop + 3;
    } else if (xml.startsWith("<?", lt) || xml.startsWith("<!", lt)) {
      const end = xml.indexOf(">", lt);
      i = end === -1 ? xml.length : end + 1;
    } else {
      // Find the closing '>' outside quotes: node writes unescaped '>' inside attribute values.
      let j = lt + 1;
      let quote = null;
      for (; j < xml.length; j++) {
        const c = xml[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      const body = xml.slice(lt + 1, j);
      i = j + 1;
      if (body.startsWith("/")) {
        const name = body.slice(1).trim();
        while (stack.length > 1 && stack.pop().name !== name);
        continue;
      }
      const selfClosing = body.endsWith("/");
      const inner = selfClosing ? body.slice(0, -1) : body;
      const name = inner.match(/^[^\s/]+/)?.[0] ?? "";
      const attrs = {};
      for (const m of inner.slice(name.length).matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        attrs[m[1]] = decodeEntities(m[2] ?? m[3] ?? "");
      }
      const el = { name, attrs, children: [] };
      top().children.push(el);
      if (!selfClosing) stack.push(el);
    }
  }
  return root;
}

function pushText(el, raw) {
  if (raw.trim()) el.children.push({ text: decodeEntities(raw) });
}

const TOTALS = /^(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)$/;

/**
 * Turns parsed JUnit into { cases, notes, durationMs }; notes are diagnostics outside any test.
 * Each case: { name, path: [suite names], file, seconds, status: passed|failed|skipped, message, raw, notes: [] }.
 * Comments that aren't node's totals are t.diagnostic() lines; they attach to the test case before them.
 */
export function readJUnit(xml) {
  const root = parseXml(xml);
  const cases = [];
  const notes = [];
  let durationMs = null;
  const walk = (el, path) => {
    let last = null;
    for (const child of el.children) {
      if (child.comment !== undefined) {
        const total = child.comment.match(TOTALS);
        if (total) {
          if (total[1] === "duration_ms") durationMs = Number(total[2]);
        } else if (child.comment) {
          const note = decodeEntities(child.comment);
          if (last) last.notes.push(note);
          else notes.push(note);
        }
        continue;
      }
      if (!child.name) continue;
      if (child.name === "testsuite") {
        walk(child, [...path, child.attrs.name ?? ""]);
        last = null;
      } else if (child.name === "testsuites" || child.name === "#root") {
        walk(child, path);
      } else if (child.name === "testcase") {
        last = toCase(child, path);
        cases.push(last);
      }
    }
  };
  walk(root, []);
  return { cases, notes, durationMs };
}

function toCase(el, path) {
  const failure = el.children.find((c) => c.name === "failure" || c.name === "error");
  const skipped = el.children.find((c) => c.name === "skipped");
  const status = failure ? "failed" : skipped ? "skipped" : "passed";
  const detail = failure ?? skipped;
  const raw = failure ? failure.children.filter((c) => c.text !== undefined).map((c) => c.text).join("").trim() : "";
  return {
    name: el.attrs.name ?? "",
    path,
    file: el.attrs.file ?? "",
    seconds: Number(el.attrs.time) || 0,
    status,
    kind: detail?.attrs.type ?? "",
    message: (detail?.attrs.message ?? el.attrs.failure ?? "").trim(),
    raw,
    notes: [],
  };
}

/** The suite a case belongs to: its file name without `.test.mjs` (and `.integration`), else its outer suite. */
export function suiteOf(c) {
  if (c.file) {
    const base = c.file.split(/[\\/]/).pop();
    return base.replace(/(\.integration)?\.test\.[cm]?[jt]s$/, "").replace(/\.[cm]?[jt]s$/, "");
  }
  return c.path[0] || "tests";
}

/** Groups cases by suite: [{ suite, passed, failed, skipped, seconds, cases }] in first-seen order. */
export function groupBySuite(cases) {
  const groups = new Map();
  for (const c of cases) {
    const key = suiteOf(c);
    if (!groups.has(key)) groups.set(key, { suite: key, passed: 0, failed: 0, skipped: 0, seconds: 0, cases: [] });
    const g = groups.get(key);
    g[c.status] += 1;
    g.seconds += c.seconds;
    g.cases.push(c);
  }
  return [...groups.values()];
}
