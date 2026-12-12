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

// rounds half up as the server does
const fixed = (x) => (Math.floor(x * 100 + 0.5) / 100).toFixed(2) + "x";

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

// independent model of the redesigned page: every language in every run
// normalized to that run's reference column (lower is faster)
function model(doc) {
  const records = doc.records;
  const subject = records.find((r) => r.role === "subject").lang;
  const reference = records.find((r) => r.reference).lang;
  const titles = new Map(records.map((r) => [r.lang, r.title]));
  const runs = [...new Set(records.map((r) => r.run))];
  const byRun = [...records].sort((a, b) => runs.indexOf(a.run) - runs.indexOf(b.run));
  // the page's language order, then any other language in the order the records first hold it
  const ORDER = ["c", "mach", "cpp", "rust", "zig", "go", "hare"];
  const firstSeen = [...new Set(byRun.map((r) => r.lang))];
  const rank = (l) => (ORDER.includes(l) ? ORDER.indexOf(l) : ORDER.length + firstSeen.indexOf(l));
  const langs = [...firstSeen].sort((a, b) => rank(a) - rank(b));
  // the column a language's overview header names: its reference column, else its first
  const shown = new Map(langs.map((l) => [l, byRun.find((r) => r.lang === l && r.reference) || byRun.find((r) => r.lang === l)]));
  const short = (r) => (r.label && r.label.toLowerCase() !== r.title.toLowerCase() ? r.label : r.variant);
  const times = new Map(records.map((r) => [`${r.run}|${r.lang}|${r.variant}|${r.kernel}`, r.absent ? null : r.ns]));
  const columns = [...new Set(records.map((r) => `${r.run}|${r.lang}|${r.variant}`))].map((c) => c.split("|"));
  const kernels = [...new Map(records.map((r) => [r.kernel, r])).values()];
  const refCol = (run) => {
    const rec = records.find((r) => r.run === run && r.reference);
    return [rec.run, rec.lang, rec.variant];
  };
  function mean(col, base, admits) {
    const logs = kernels
      .filter(admits)
      .map((k) => [times.get(`${col.join("|")}|${k.kernel}`), times.get(`${base.join("|")}|${k.kernel}`)])
      .filter(([a, b]) => a && b)
      .map(([a, b]) => Math.log(a / b));
    return logs.length ? Math.exp(logs.reduce((x, y) => x + y, 0) / logs.length) : null;
  }
  return { subject, reference, langs, shown, short, titles, runs, columns, kernels, times, refCol, mean };
}

function checkOverview(page, doc) {
  const m = model(doc);
  assert.match(page, /<h1 id="perf-title" class="visually-hidden">Performance<\/h1>/);
  // embedded json parses cleanly and holds every run
  const jsonMatch = page.match(/<script type="application\/json" id="perf-data">(.*?)<\/script>/);
  assert.ok(jsonMatch, "embedded perf-data json");
  const payload = JSON.parse(jsonMatch[1]);
  assert.equal(payload.runs.length, m.runs.length);
  assert.equal(payload.kernels.length, m.kernels.length);
  // language columns appear in the page's language order, each header two lines:
  // the title, then its column's compiler and flags, the reference's tagged (ref)
  assert.ok(!page.includes("#lang-") && !page.includes("id=\"lang-"), "no language marks");
  let at = 0;
  for (const lang of m.langs) {
    const col = m.shown.get(lang);
    const sub = m.short(col) + (col.reference ? " (ref)" : "");
    const hdr = `<th scope="col" class="perf-lang-col${lang === m.subject ? " is-subject" : col.reference ? " is-base" : ""}"><span class="perf-col-title">${m.titles.get(lang)}</span><span class="perf-col-sub">${sub}</span></th>`;
    const found = page.indexOf(hdr, at);
    assert.ok(found > at, `${lang} column header in order`);
    at = found;
  }
  // every run's row holds each language's geomean in the page's default tier
  // against the run's reference, the reference's own column or else the language's fastest variant
  const tier = page.match(/"defaults":\{"tier":"([^"]*)"/)[1];
  assert.equal(tier, "codegen", "the page opens on code generation");
  const inTier = (k) => k.tier === tier;
  const rows = [...page.matchAll(/<tr class="perf-run-row[^"]*" data-run="([^"]*)">(.*?)<\/tr>/g)];
  assert.deepEqual(rows.map((r) => r[1]), m.runs, "a row for every run, in order");
  const logs = new Map(m.langs.map((l) => [l, []]));
  for (const [, run, row] of rows) {
    const ref = m.refCol(run);
    const cells = [...row.matchAll(/<td class="perf-ov-cell[^"]*">(.*?)<\/td>/g)].map((c) => c[1]);
    assert.equal(cells.length, m.langs.length, `${run}: a cell for every language`);
    m.langs.forEach((lang, i) => {
      const own = lang === ref[1] ? [ref] : m.columns.filter(([r, l]) => r === run && l === lang);
      const values = own.map((c) => m.mean(c, ref, inTier)).filter((v) => v !== null);
      if (!values.length) {
        assert.ok(cells[i].includes('<span class="perf-na">-</span>'), `${run}: ${lang} is not measured`);
        return;
      }
      const value = Math.min(...values);
      logs.get(lang).push(Math.log(value));
      assert.ok(cells[i].startsWith(`<div class="perf-ov-nums"><span class="perf-ov-val">${fixed(value)}</span>`),
        `${run}: ${lang} ${fixed(value)}`);
    });
  }
  // the geomean across the runs that measured each language, with their count when that is not every run
  const foot = page.match(/<tr class="perf-geomean-row">.*?<\/tr>/)[0];
  const feet = [...foot.matchAll(/<td class="perf-ov-cell[^"]*">(.*?)<\/td>/g)].map((c) => c[1]);
  assert.ok(foot.includes('<td class="perf-ov-cell is-best">'), "the lowest geomean across runs is starred");
  m.langs.forEach((lang, i) => {
    const seen = logs.get(lang);
    if (!seen.length) {
      assert.ok(feet[i].includes('<span class="perf-na">-</span>'), `${lang} in no run`);
      return;
    }
    const value = Math.exp(seen.reduce((x, y) => x + y, 0) / seen.length);
    assert.ok(feet[i].includes(`<span class="perf-ov-val">${fixed(value)}</span>`), `${lang} across runs ${fixed(value)}`);
    if (seen.length < m.runs.length) {
      assert.ok(feet[i].includes(`<span class="perf-ov-cov">${seen.length}/${m.runs.length} runs</span>`), `${lang} in ${seen.length} runs`);
    }
  });
  return m;
}

function checkKernel(page, m, run, lang, variant, kernel, baseCol) {
  const base = baseCol || m.refCol(run);
  const mine = m.times.get(`${run}|${lang}|${variant}|${kernel}`);
  const ref = m.times.get(`${base.join("|")}|${kernel}`);
  // three significant figures, in the unit that suits it
  const time = (ns) => {
    const units = [" ns", " us", " ms", " s"];
    let v = ns;
    let u = 0;
    for (; v >= 999.5 && u < units.length - 1; u++) { v /= 1000; }
    const places = v >= 99.95 ? 0 : v >= 9.995 ? 1 : 2;
    return (Math.floor(v * 10 ** places + 0.5) / 10 ** places).toFixed(places) + units[u];
  };
  assert.ok(page.includes(`<th scope="row" class="perf-sticky">${kernel}</th>`), `kernel row ${kernel}`);
  assert.ok(page.includes(`<span class="perf-cell-time">${time(mine)}</span><span class="perf-cell-ratio">${fixed(mine / ref)}</span>`),
    `${kernel} ${lang} ${time(mine)} ${fixed(mine / ref)}`);
}

test("the languages fixture is marked fabricated and holds several languages", () => {
  assert.match(LANGUAGES.fixture, /fabricated/);
  const key = (r) => JSON.stringify(r);
  const real = new Set(RESULTS.records.map(key));
  assert.ok(RESULTS.records.every((r) => LANGUAGES.records.some((x) => key(x) === key(r))), "the real records are all kept");
  const added = new Set(LANGUAGES.records.filter((r) => !real.has(key(r))).map((r) => r.lang));
  assert.deepEqual([...added].sort(), ["go", "rust", "zig"]);
  assert.equal(model(LANGUAGES).langs.length, 5);
});

test("the page shows all runs side by side and the selected run's benchmark table", SERVER, async () => {
  await ready();
  const res = await get("/performance/");
  assert.equal(res.status, 200);
  assert.equal(res.headers["cache-control"], "no-cache");
  const page = res.body;
  const m = checkOverview(page, RESULTS);
  assert.match(page, /mach-bench v0\.6\.1<\/a> · 2026-12-12<\/span>/);
  assert.match(page, /2 runs · 2 targets · 38 benchmarks/);
  assert.match(page, /<a href="\/performance\/" aria-current="page">performance<\/a>/);
  assert.ok(!page.includes("nav-badge"), "the nav has no badge");
  assert.match(page, /<h2 id="perf-run-title">Linux x86-64 · gcc<span class="chip perf-isa-chip">baseline<\/span><\/h2>/);
  checkKernel(page, m, GCC, "mach", "release", "tag_dispatch");
});

test("a run or target query selects that run", SERVER, async () => {
  await ready();
  const page = (await get(`/performance/?target=${MACOS_TARGET}`)).body;
  assert.match(page, /<h2 id="perf-run-title">macOS Arm64 · clang<span class="chip perf-isa-chip">baseline<\/span><\/h2>/);
  checkKernel(page, model(RESULTS), MACOS, "mach", "release", "tag_dispatch");
  assert.ok(page.includes("<code>macos-15</code>"));
});

test("a baseline query re-normalizes the selected run", SERVER, async () => {
  await ready();
  const m = model(RESULTS);
  const page = (await get(`/performance/?run=${encodeURIComponent(GCC)}&ref=c%3AO2`)).body;
  assert.ok(page.includes("cc -O2 (1.00x)"), "C -O2 is the active baseline");
  checkKernel(page, m, GCC, "mach", "release", "tag_dispatch", [GCC, "c", "O2"]);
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
  const m = checkOverview(page, INTERLEAVED);
  checkKernel(page, m, GCC, "mach", "release", "tag_dispatch");
  assert.match(page, /mach-bench v0\.6\.2<\/a>/);
});

test("every measured language is shown side by side, with partial coverage and absent kernels marked", STUB, async () => {
  await ready("v0.6.2");
  await publish("v0.6.3", "languages");
  const page = (await get("/performance/")).body;
  const m = checkOverview(page, LANGUAGES);
  assert.deepEqual(m.langs, ["c", "mach", "rust", "zig", "go"]);
  // zig was measured on one of two runs, so its cross-run geomean covers that run and says so
  assert.ok(page.includes('<span class="perf-ov-cov">1/2 runs</span>'), "partial coverage is stated honestly");
  const linux = (await get(`/performance/?run=${encodeURIComponent(GCC)}`)).body;
  assert.match(linux, /<h2 id="perf-run-title">Linux x86-64 · gcc/);
  checkKernel(linux, m, GCC, "rust", "release", "result_chain");
  checkKernel(linux, m, GCC, "zig", "ReleaseFast", "result_chain");
  assert.ok(linux.includes('title="not expressible in Go">n/a</span>'), "go's absent kernel is marked");
  // the fixture holds go ahead of rust, and the toolchains and baseline choices still follow the page's language order
  const tools = [...linux.match(/<dl class="perf-toolchains">.*?<\/dl>/)[0].matchAll(/<dt>([^<]*)<\/dt>/g)].map((t) => t[1]);
  assert.deepEqual(tools, ["C", "mach", "Rust", "Zig", "Go"]);
  const choices = [...linux.match(/<select name="ref" data-pick-ref>.*?<\/select>/)[0].matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((o) => o[1]);
  assert.deepEqual(choices, ["C (cc -O2)", "C (cc -O3) · ref", "mach", "Rust (cargo --release)", "Zig (zig -O ReleaseFast)", "Go (go build)"]);
  // the benchmark table leads with the baseline and its language's other variant, then the page's language order
  const heads = [...linux.match(/<table class="perf-bench-table".*?<\/thead>/)[0].matchAll(/<span class="perf-col-title">([^<]*)<\/span><span class="perf-col-sub">([^<]*)<\/span>/g)].map((h) => `${h[1]} ${h[2]}`);
  assert.deepEqual(heads, ["C cc -O3 (1.00x)", "C cc -O2", "mach release", "Rust cargo --release", "Zig zig -O ReleaseFast", "Go go build"]);
  // every group row stars its lowest geomean, as the geomean row does
  const groups = [...linux.matchAll(/<tr class="perf-grp-row" data-group="[^"]*">(.*?)<\/tr>/g)].map((g) => g[1]);
  assert.ok(groups.length > 1, "the tables have group rows");
  for (const row of groups) {
    const vals = [...row.matchAll(/<td class="perf-grp-val( is-best)?">([^<]*)<\/td>/g)];
    const nums = vals.filter((v) => v[2] !== "-").map((v) => parseFloat(v[2]));
    const best = Math.min(...nums);
    // printed values are rounded, so the bounds allow one hundredth either way
    vals.filter((v) => v[2] !== "-").forEach((v) => {
      const value = parseFloat(v[2]);
      if (value === best) { assert.ok(v[1], `the group's lowest ${v[2]} is starred`); }
      if (value > best * 1.005 + 0.01) { assert.ok(!v[1], `${v[2]} is not starred`); }
    });
  }
});

test("every bar is on the fixed 3x scale, and one past it is drawn full and clipped with its number in full", STUB, async () => {
  await ready("v0.6.3");
  const page = (await get("/performance/")).body;
  const m = model(LANGUAGES);
  const table = page.match(/<table class="perf-runs-table" style="--ref-at:([^"]*)">.*?<\/table>/);
  assert.equal(table[1], "33.33%", "the reference mark sits at 1x on a 3x scale");
  const go = m.langs.indexOf("go");
  const rows = [...table[0].matchAll(/<tr class="perf-(?:run|geomean)-row[^"]*"[^>]*>(.*?)<\/tr>/g)].map((r) => r[1]);
  assert.equal(rows.length, 3, "two runs and the geomean row");
  for (const row of rows) {
    const cells = [...row.matchAll(/<td class="perf-ov-cell[^"]*">(.*?)<\/td>/g)].map((c) => c[1]);
    const value = parseFloat(cells[go].match(/<span class="perf-ov-val">([^<]*)x<\/span>/)[1]);
    assert.ok(value > 3, `go reads ${value}x, past the scale`);
    assert.match(cells[go], /<span class="perf-micro-bar is-clipped" style="width:100\.00%"><\/span>/);
    const mach = cells[m.langs.indexOf("mach")];
    const ratio = parseFloat(mach.match(/<span class="perf-ov-val">([^<]*)x<\/span>/)[1]);
    const width = parseFloat(mach.match(/<span class="perf-micro-bar is-subject" style="width:([^%]*)%"><\/span>/)[1]);
    assert.ok(Math.abs(width - ratio / 3 * 100) < 0.5, `mach's ${ratio}x bar is ${width}% of the scale`);
  }
  // the run's tier cards share the scale: the same mark, go clipped, and an axis ending at 3.0x
  const linux = (await get(`/performance/?run=${encodeURIComponent(GCC)}`)).body;
  const cards = [...linux.matchAll(/<div class="perf-bars" style="--ref-at:([^"]*)">(.*?)<\/div><\/div><\/div>/g)];
  assert.equal(cards.length, 2, "a card for each tier");
  for (const [, at, card] of cards) {
    assert.equal(at, "33.33%");
    assert.ok(card.endsWith('<span style="left:33.33%">1.0x</span><span>3.0x</span>'), "the axis ends at the scale");
  }
  assert.match(cards.find((c) => c[2].includes("is-clipped"))[2], /<span class="perf-bar-fill is-clipped" style="width:100\.00%"><\/span>/);
});
