// run with: node --test test/performance.test.js
// it checks the header badge's reading of /performance.json. against a running
// server image whose performance settings point at test/stub/github.js, started
// before the server, it also checks the page and the json the server draws
// from the stub's mach-bench release, test/stub/bench/results.json, which the
// stub serves only through a redirect that must not carry the token:
//   SITE_URL=http://127.0.0.1:8080 node --test test/performance.test.js
// given the stub too, it last publishes a release whose results.json holds the
// same records with the runs interleaved, test/stub/bench/interleaved.json, and
// checks the page draws it the same:
//   GITHUB_STUB=http://127.0.0.1:18212 STUB_TOKEN=test-token
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { badgeOf } = require("../public/assets/badge.js");

const SITE_URL = process.env.SITE_URL;
const SERVER = { skip: SITE_URL ? false : "set SITE_URL to check a running server" };
const GITHUB_STUB = process.env.GITHUB_STUB;
const STUB = { skip: SITE_URL && GITHUB_STUB ? false : "set SITE_URL and GITHUB_STUB to publish a release" };
const RESULTS = JSON.parse(fs.readFileSync(path.join(__dirname, "stub", "bench", "results.json"), "utf8"));
const INTERLEAVED = JSON.parse(fs.readFileSync(path.join(__dirname, "stub", "bench", "interleaved.json"), "utf8"));
// the stub's release, and the two runs its results hold
const RELEASE = "v0.6.1";
const MACOS = "macos-15 clang baseline";
const GCC = "ubuntu-latest gcc baseline";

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

test("the badge reads the headline and nothing else", () => {
  const doc = { release: "v0.6.1", headline: { tier: "workload", language: "mach", against: "cc -O3", runs: 10, geomean: 1.0292 } };
  assert.equal(badgeOf(doc).text, "1.03x");
  assert.match(badgeOf(doc).title, /mach's workload time over C's \(cc -O3\), geomean of 10 runs in mach-bench v0\.6\.1/);
  assert.equal(badgeOf({ release: null, headline: null }), null);
  assert.equal(badgeOf(null), null);
  assert.equal(badgeOf({ headline: { geomean: "1.03" } }), null);
});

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

// the headline the json serves for `release`
async function checkHeadline(release) {
  const res = await get("/performance.json");
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "application/json; charset=utf-8");
  const doc = JSON.parse(res.body);
  const want = Math.sqrt(geomean(MACOS, (r) => r.tier === "workload") * geomean(GCC, (r) => r.tier === "workload"));
  assert.equal(doc.release, release);
  assert.deepEqual({ ...doc.headline, geomean: undefined }, { tier: "workload", language: "mach", against: "cc -O3", runs: 2, geomean: undefined });
  assert.ok(Math.abs(doc.headline.geomean - want) < 0.0001, `${doc.headline.geomean} against ${want}`);
}

// the page's headline and every run's tier and group geomeans
function checkMeans(page) {
  const headline = Math.sqrt(geomean(MACOS, (r) => r.tier === "workload") * geomean(GCC, (r) => r.tier === "workload"));
  assert.match(page, new RegExp(`<p class="perf-figure">${fixed(headline).replace(".", "\\.")}</p>`));
  for (const run of [MACOS, GCC]) {
    for (const [name, admits] of [["idioms", (r) => r.tier === "workload"], ["codegen", (r) => r.tier === "codegen"], ["array loops", (r) => r.group === "array loops"], ["general codegen", (r) => r.group === "general codegen"]]) {
      const line = `${run}: mach ${name} ${fixed(geomean(run, admits))}`;
      assert.ok(page.includes(`title="${line}"`), line);
    }
  }
}

// a run's times for tag_dispatch, as summary.md prints them: 68.54 us, 74.23 us, 117.95 us, 1.59x
const TAG_DISPATCH = /<th scope="row">tag_dispatch<\/th><td class="perf-group">idioms<\/td><td class="perf-num">68\.54 us<\/td><td class="perf-num">74\.23 us<\/td><td class="perf-num">117\.95 us<\/td><td class="perf-num perf-shade-s2">1\.59x<\/td>/;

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

test("the json carries the headline across every run", SERVER, async () => {
  await ready();
  await checkHeadline(RELEASE);
});

test("the page draws every run's tier and group geomeans", SERVER, async () => {
  await ready();
  const res = await get("/performance/");
  assert.equal(res.status, 200);
  assert.equal(res.headers["cache-control"], "no-cache");
  const page = res.body;
  checkMeans(page);
  assert.match(page, /mach-bench v0\.6\.1<\/a>, published 2026-12-12 · 2 runs on 2 hosts · mach 8\.1\.0, std 10\.9\.0/);
  assert.match(page, /<a href="\/performance\/" aria-current="page">performance/);
});

test("a host filter leaves the other hosts out", SERVER, async () => {
  await ready();
  const page = (await get("/performance/?host=macos-15")).body;
  assert.ok(page.includes(`title="${MACOS}: mach idioms`));
  assert.ok(!page.includes(`title="${GCC}: mach idioms`));
  assert.match(page, /<option value="macos-15" selected>/);
});

test("a run's detail lists every kernel's times and ratio", SERVER, async () => {
  await ready();
  const page = (await get("/performance/?run=ubuntu-latest+gcc+baseline&tier=workload")).body;
  assert.match(page, /<caption>times per call, and each language's over C's reference<\/caption>/);
  assert.match(page, TAG_DISPATCH);
  assert.ok(!page.includes(">f32_saxpy<"), "the tier filter leaves codegen kernels out");
});

test("a release whose runs' records are interleaved is drawn the same", STUB, async () => {
  await ready();
  const published = await new Promise((resolve, reject) => {
    const req = http.request(new URL("/bench/releases/v0.6.2", GITHUB_STUB), { method: "POST", headers: { authorization: `bearer ${process.env.STUB_TOKEN}` } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject);
    req.end();
  });
  assert.equal(published, 204);
  await ready("v0.6.2");
  await checkHeadline("v0.6.2");
  const page = (await get("/performance/")).body;
  checkMeans(page);
  assert.match(page, /mach-bench v0\.6\.2<\/a>, published \d{4}-\d\d-\d\d · 2 runs on 2 hosts · mach 8\.1\.0, std 10\.9\.0/);
  assert.match((await get("/performance/?run=ubuntu-latest+gcc+baseline&tier=workload")).body, TAG_DISPATCH);
});
