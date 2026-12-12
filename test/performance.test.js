// run with: node --test test/performance.test.js
// it checks the fixtures against what mach-bench published, and, against a
// running server image whose performance settings point at test/stub/github.js,
// started before the server, the page the server draws from the stub's
// mach-bench release, test/stub/bench/results.json, which the stub serves only
// through a redirect that must not carry the token:
//   SITE_URL=http://127.0.0.1:8080 node --test test/performance.test.js
// given the stub too, it publishes a release whose results.json holds the same
// records with the runs interleaved, test/stub/bench/interleaved.json, and
// checks the page draws it the same, then one from test/stub/bench/languages.json,
// whose rust, zig and go records are fabricated, and checks every language:
//   GITHUB_STUB=http://127.0.0.1:18212 STUB_TOKEN=test-token
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const SITE_URL = process.env.SITE_URL;
const SERVER = { skip: SITE_URL ? false : "set SITE_URL to check a running server" };
const GITHUB_STUB = process.env.GITHUB_STUB;
const STUB = { skip: SITE_URL && GITHUB_STUB ? false : "set SITE_URL and GITHUB_STUB to publish a release" };
const RESULTS = JSON.parse(fs.readFileSync(path.join(__dirname, "stub", "bench", "results.json"), "utf8"));
const INTERLEAVED = JSON.parse(fs.readFileSync(path.join(__dirname, "stub", "bench", "interleaved.json"), "utf8"));
const LANGUAGES = JSON.parse(fs.readFileSync(path.join(__dirname, "stub", "bench", "languages.json"), "utf8"));
// the stub's release, and the two runs its results hold
const RELEASE = "v0.6.1";
const MACOS = "macos-15 clang baseline";
const GCC = "ubuntu-latest gcc baseline";
const MACOS_TARGET = "darwin-aarch64";
const LINUX_TARGET = "linux-x86_64";

function get(urlPath) {
  return new Promise((resolve, reject) => {
    http.get(new URL(urlPath, SITE_URL), (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    }).on("error", reject);
  });
}

// the refresh runs once the server starts, so the results appear shortly after
async function ready(release = RELEASE) {
  for (let i = 0; i < 100; i++) {
    const health = await get("/healthz");
    if (health.body.includes(`performance_version ${release}\n`)) { return; }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail(`the performance results of ${release} never appeared`);
}

// mach's geomean against the run's reference column over the kernels a filter admits
function geomean(run, admits) {
  const records = RESULTS.records.filter((r) => r.run === run && admits(r));
  const reference = new Map(records.filter((r) => r.reference).map((r) => [r.kernel, r.ns]));
  const ratios = records.filter((r) => r.lang === "mach" && !r.absent).map((r) => r.ns / reference.get(r.kernel));
  return Math.exp(ratios.reduce((sum, x) => sum + Math.log(x), 0) / ratios.length);
}

const fixed = (x) => x.toFixed(2) + "x";

test("the fixture's geomeans are the ones mach-bench 0.6.1 published", () => {
  // summary.md of mach-bench v0.6.1, for the two runs the fixture holds
  assert.equal(fixed(geomean(MACOS, (r) => r.tier === "workload")), "0.91x");
  assert.equal(fixed(geomean(GCC, (r) => r.tier === "workload")), "1.33x");
  assert.equal(fixed(geomean(MACOS, (r) => r.tier === "codegen")), "1.08x");
  assert.equal(fixed(geomean(GCC, (r) => r.group === "array loops")), "0.84x");
});

test("the bare path redirects to the page with its query", SERVER, async () => {
  const res = await get("/performance?host=macos-15");
  assert.equal(res.status, 301);
  assert.equal(res.headers.location, "/performance/?host=macos-15");
});

test("the interleaved fixture holds the same records with the runs interleaved", () => {
  const key = (r) => JSON.stringify(r);
  assert.deepEqual(INTERLEAVED.records.map(key).sort(), RESULTS.records.map(key).sort());
  // a run gains a column after another run's records began, which a reader
  // taking the records in order could not place contiguously
  const seen = new Set();
  let late = false;
  for (let i = 1; i < INTERLEAVED.records.length; i++) {
    const r = INTERLEAVED.records[i];
    const column = `${r.run}/${r.lang}/${r.variant}`;
    if (!seen.has(column) && INTERLEAVED.records.slice(0, i).some((p) => p.run !== r.run) && INTERLEAVED.records.slice(0, i).some((p) => p.run === r.run)) { late = true; }
    seen.add(column);
  }
  assert.ok(late, "no run gains a column after another run's records");
});

// the comparisons the page should draw from a document, worked out here apart
// from the server: mach's time over each language's within one run, the run
// and variant on a target being the ones where the language does best against
// mach over the workload tier at the baseline level
function model(doc) {
  const records = doc.records;
  const subject = records.find((r) => r.role === "subject").lang;
  const reference = records.find((r) => r.reference).lang;
  const titles = new Map(records.map((r) => [r.lang, r.title]));
  // the languages after the reference's in the order the runs hold them, each
  // run in the order the records first name it
  const runs = [...new Set(records.map((r) => r.run))];
  const byRun = [...records].sort((a, b) => runs.indexOf(a.run) - runs.indexOf(b.run));
  const langs = [reference, ...new Set(byRun.map((r) => r.lang).filter((l) => l !== reference && l !== subject))];
  const targets = [...new Set(records.map((r) => r.target))];
  const times = new Map(records.map((r) => [`${r.run}|${r.lang}|${r.variant}|${r.kernel}`, r.absent ? null : r.ns]));
  const columns = [...new Set(records.map((r) => `${r.run}|${r.lang}|${r.variant}`))].map((c) => c.split("|"));
  const kernels = [...new Map(records.map((r) => [r.kernel, r])).values()];
  const mine = (run) => columns.find(([r, l]) => r === run && l === subject);
  function mean(run, other, admits) {
    const own = mine(run);
    const logs = kernels.filter(admits).map((k) => [times.get(`${own.join("|")}|${k.kernel}`), times.get(`${other.join("|")}|${k.kernel}`)])
      .filter(([a, b]) => a && b).map(([a, b]) => Math.log(a / b));
    return logs.length ? Math.exp(logs.reduce((x, y) => x + y, 0) / logs.length) : null;
  }
  const runOf = new Map(records.map((r) => [r.run, r]));
  function pair(target, lang) {
    let best = null;
    for (const col of columns) {
      const run = runOf.get(col[0]);
      if (col[1] !== lang || run.target !== target || run.level !== "baseline" || !mine(col[0])) { continue; }
      const value = mean(col[0], col, (k) => k.tier === "workload");
      if (value !== null && (best === null || value > best.value)) { best = { value, run: col[0], column: col }; }
    }
    return best;
  }
  const cells = new Map();
  for (const t of targets) { for (const l of langs) { cells.set(`${t}|${l}`, pair(t, l)); } }
  const overall = new Map(langs.map((l) => {
    const found = targets.map((t) => cells.get(`${t}|${l}`)).filter(Boolean);
    return [l, { value: Math.exp(found.reduce((x, p) => x + Math.log(p.value), 0) / found.length), targets: found.length }];
  }));
  return { subject, langs, titles, targets, cells, overall, times, mine };
}

const speed = (ratio) => Math.abs(Math.log(ratio)) < 0.005 ? "even" : ratio < 1 ? `${(1 / ratio).toFixed(2)}x faster` : `${ratio.toFixed(2)}x slower`;
const PLAIN = { [MACOS_TARGET]: "macOS Arm64", [LINUX_TARGET]: "Linux x86-64" };

// the overview's row for every language, and every target's cell
function checkComparisons(page, doc) {
  const m = model(doc);
  assert.match(page, /<h1 id="perf-title">How fast is mach\?<\/h1>/);
  let at = 0;
  for (const lang of m.langs) {
    const whole = m.overall.get(lang);
    const [figure, word] = speed(whole.value).split(" ");
    const row = `<span class="perf-lang">${m.titles.get(lang)}</span><span class="perf-sub">on ${whole.targets}`;
    const found = page.indexOf(row);
    assert.ok(found > at, `${lang}'s overview row, in order`);
    at = found;
    const rest = page.slice(found, page.indexOf("</div></div>", found));
    assert.ok(rest.includes(`<b class="perf-big">${figure}</b><span class="perf-word">${word}</span>`), `${lang}: ${speed(whole.value)}`);
    for (const target of m.targets) {
      const cell = m.cells.get(`${target}|${lang}`);
      if (!cell) { continue; }
      const title = `title="${PLAIN[target]}, mach against ${m.titles.get(lang)}: ${speed(cell.value)}"`;
      assert.ok(rest.includes(title), `the ${lang} row's ${target} dot`);
      assert.ok(page.includes(`#kernels" ${title}><span class="perf-track perf-track-cell">`), `the ${lang} ${target} cell`);
    }
  }
  return m;
}

// a kernel's row in the kernel view: its times and mach's speed against the language
function checkKernel(page, m, target, lang, kernel) {
  const cell = m.cells.get(`${target}|${lang}`);
  const own = m.mine(cell.run).join("|");
  const mine = m.times.get(`${own}|${kernel}`);
  const other = m.times.get(`${cell.column.join("|")}|${kernel}`);
  const us = (ns) => `${(ns / 1000).toFixed(2)} us`;
  const title = `title="${kernel}&#10;mach ${us(mine)}&#10;${m.titles.get(lang)} ${us(other)}&#10;${speed(mine / other)}"`;
  assert.ok(page.includes(title), title);
}

test("the languages fixture is marked fabricated and holds several languages", () => {
  assert.match(LANGUAGES.fixture, /fabricated/);
  const key = (r) => JSON.stringify(r);
  const real = new Set(RESULTS.records.map(key));
  assert.ok(RESULTS.records.every((r) => LANGUAGES.records.some((x) => key(x) === key(r))), "the real records are all kept");
  const added = new Set(LANGUAGES.records.filter((r) => !real.has(key(r))).map((r) => r.lang));
  assert.deepEqual([...added].sort(), ["go", "rust", "zig"]);
  assert.equal(model(LANGUAGES).langs.length, 4);
});

test("the page compares mach with C on every target, and a kernel's times", SERVER, async () => {
  await ready();
  const res = await get("/performance/");
  assert.equal(res.status, 200);
  assert.equal(res.headers["cache-control"], "no-cache");
  const page = res.body;
  const m = checkComparisons(page, RESULTS);
  assert.match(page, /mach-bench v0\.6\.1<\/a>, published 2026-12-12<\/span>/);
  assert.match(page, /<span>2 runs on 2 targets<\/span><span>38 kernels<\/span>/);
  assert.match(page, /<a href="\/performance\/" aria-current="page">performance<\/a>/);
  assert.ok(!page.includes("nav-badge"), "the nav has no badge");
  // the kernel view opens on the first target against the first language
  assert.match(page, /<h2 id="perf-kernels-title">macOS Arm64, against C<\/h2>/);
  checkKernel(page, m, MACOS_TARGET, "c", "tag_dispatch");
});

test("a target and language pick the kernel view", SERVER, async () => {
  await ready();
  const page = (await get(`/performance/?target=${LINUX_TARGET}&lang=c`)).body;
  assert.match(page, /<h2 id="perf-kernels-title">Linux x86-64, against C<\/h2>/);
  assert.match(page, /<option value="linux-x86_64" selected>Linux x86-64<\/option>/);
  checkKernel(page, model(RESULTS), LINUX_TARGET, "c", "tag_dispatch");
  assert.ok(page.includes("Timed together on <code>ubuntu-latest</code>"));
});

test("a variant asked for narrows its language", SERVER, async () => {
  await ready();
  const page = (await get(`/performance/?target=${LINUX_TARGET}&variant=c%3AO2`)).body;
  assert.match(page, /<details class="perf-advanced" open>/);
  assert.ok(page.includes("C (<code>cc -O2</code>) built with"), "the pair is C's -O2");
});

async function publish(tag, results) {
  const status = await new Promise((resolve, reject) => {
    const query = results ? `?results=${results}` : "";
    const req = http.request(new URL(`/bench/releases/${tag}${query}`, GITHUB_STUB), { method: "POST", headers: { authorization: `bearer ${process.env.STUB_TOKEN}` } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject);
    req.end();
  });
  assert.equal(status, 204);
  await ready(tag);
}

test("a release whose runs' records are interleaved is drawn the same", STUB, async () => {
  await ready();
  await publish("v0.6.2");
  const page = (await get("/performance/")).body;
  const m = checkComparisons(page, INTERLEAVED);
  checkKernel(page, m, MACOS_TARGET, "c", "tag_dispatch");
  assert.match(page, /mach-bench v0\.6\.2<\/a>, published \d{4}-\d\d-\d\d<\/span>/);
});

test("every measured language is compared, the reference's first", STUB, async () => {
  await ready("v0.6.2");
  await publish("v0.6.3", "languages");
  const page = (await get("/performance/")).body;
  const m = checkComparisons(page, LANGUAGES);
  assert.equal(m.langs[0], "c");
  assert.deepEqual([...m.langs].sort(), ["c", "go", "rust", "zig"]);
  // zig was measured on one target only, and its other cell says so
  assert.ok(page.includes('<span class="perf-lang">Zig</span><span class="perf-sub">on 1 of 2 targets'));
  const go = (await get(`/performance/?target=${LINUX_TARGET}&lang=go`)).body;
  assert.match(go, /<h2 id="perf-kernels-title">Linux x86-64, against Go<\/h2>/);
  checkKernel(go, m, LINUX_TARGET, "go", "result_chain");
  assert.ok(go.includes("not expressible in one of them"), "go's absent kernel is marked");
});
