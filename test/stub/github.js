#!/usr/bin/env node
// a stand-in for the github endpoints the catalog and llms refreshes read, for
// checking the server without reaching github: GET /entries.json answers a
// mach-ecosystem listing read from a file on every request, so a test can
// merge an entry by rewriting it, and POST /graphql answers repository
// metadata for the aliases the query names. under /mach/api and /mach/raw it
// answers mach's latest release, MACH_TAG, published long ago, and
// doc/language at its tag from test/stub/language/. POST /mach/releases/<tag>
// publishes a release now and makes it the latest, so a test can make one
// appear while the server runs. under /bench/api it answers mach-bench's latest
// release, BENCH_TAG, whose results.json asset downloads from /bench/download/
// through a redirect to /bench/blob/, as github's storage answers it, from
// test/stub/bench/results.json. POST /bench/releases/<tag> publishes a release
// now whose results.json is test/stub/bench/interleaved.json, the same records
// with the runs interleaved, and makes it the latest. ?results=<name> serves
// test/stub/bench/<name>.json in its place. the listing and the downloads need
// no token,
// and the blob refuses a request that carries one, as the storage host would.
// every other route requires the bearer token given.
// usage: node test/stub/github.js <port> <token> <listing.json>
// it logs one line per request to stdout, so a test can count the calls.
"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const MACH_TAG = "v6.10.0";
// the release github marks as the latest, and when it was published
let latest = { tag_name: MACH_TAG, published_at: "2026-09-28T05:48:18Z" };
const LANGUAGE = path.join(__dirname, "language");
// the tags doc/language is served at: MACH_TAG and every release published since
const RELEASED = new Set([MACH_TAG]);

// mach-bench's latest release, and the results.json each release serves
let bench_latest = { tag: "v0.6.1", published: "2026-12-12T02:00:56Z" };
const BENCH_DIR = path.join(__dirname, "bench");
const BENCH_RESULTS = new Map([["v0.6.1", path.join(BENCH_DIR, "results.json")]]);

const REPOS = {
  "briar-systems/mach": { stars: 137, forks: 5, pushed: "2026-09-27T10:33:26Z", license: { spdxId: "MIT", name: "MIT License" }, release: { tagName: "v6.6.0", publishedAt: "2026-09-28T05:48:18Z" } },
  "briar-systems/hedge": { stars: 1234, forks: 9, pushed: "2026-09-20T00:00:00Z", license: { spdxId: "NOASSERTION", name: "Other" }, release: null },
  "someone/zeta": { stars: 12, forks: 1, pushed: "2025-01-02T03:04:05Z", license: null, release: { tagName: "v0.1.0", publishedAt: "2025-01-01T00:00:00Z" } },
};

function repository(owner, name) {
  const key = `${owner}/${name}`;
  const r = REPOS[key];
  if (!r) { return null; }
  return {
    nameWithOwner: key,
    stargazerCount: r.stars,
    forkCount: r.forks,
    pushedAt: r.pushed,
    owner: { login: owner },
    licenseInfo: r.license,
    latestRelease: r.release,
  };
}

// mach's latest release, doc/language's listing and its files, or null for anything else
function mach(url) {
  const json = (value) => ({ type: "application/json", body: JSON.stringify(value) });
  if (url === "/mach/api/releases/latest") {
    return json({ ...latest, name: latest.tag_name, draft: false, prerelease: false, assets: [] });
  }
  const listed = /^\/mach\/api\/contents\/doc\/language\?ref=(.+)$/.exec(url);
  if (listed && RELEASED.has(listed[1])) {
    const files = fs.readdirSync(LANGUAGE).map((name) => ({ name, path: `doc/language/${name}`, type: "file" }));
    return json([...files, { name: "images", path: "doc/language/images", type: "dir" }]);
  }
  const m = /^\/mach\/raw\/([^/]+)\/doc\/language\/([A-Za-z0-9_.-]+)$/.exec(url);
  if (m && RELEASED.has(m[1]) && fs.existsSync(path.join(LANGUAGE, m[2]))) {
    return { type: "text/plain; charset=utf-8", body: fs.readFileSync(path.join(LANGUAGE, m[2])) };
  }
  return null;
}

// mach-bench's latest release and its results, as { status, headers, body }, or null
function bench(req, base) {
  const url = req.url;
  const refused = { status: 401, headers: { "content-type": "application/json" }, body: '{"message":"Bad credentials"}' };
  const published = /^\/bench\/releases\/(v\d+\.\d+\.\d+)(?:\?results=([a-z]+))?$/.exec(url);
  if (req.method === "POST") {
    if (req.headers.authorization !== `bearer ${TOKEN}`) { return refused; }
    if (!published) { return { status: 404, headers: {}, body: "" }; }
    bench_latest = { tag: published[1], published: new Date().toISOString().replace(/\.\d+Z$/, "Z") };
    const file = path.join(BENCH_DIR, `${published[2] || "interleaved"}.json`);
    if (!fs.existsSync(file)) { return { status: 404, headers: {}, body: "" }; }
    BENCH_RESULTS.set(published[1], file);
    return { status: 204, headers: {}, body: "" };
  }
  if (url === "/bench/api/releases/latest") {
    if (req.headers.authorization !== `bearer ${TOKEN}`) { return refused; }
    const tag = bench_latest.tag;
    const asset = (name) => ({ name, browser_download_url: `${base}/bench/download/${tag}/${name}` });
    const release = { tag_name: tag, published_at: bench_latest.published, html_url: `https://github.com/briar-systems/mach-bench/releases/tag/${tag}`, assets: [asset("summary.md"), asset("results.json")] };
    return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(release) };
  }
  const download = /^\/bench\/download\/([^/]+)\/results\.json$/.exec(url);
  if (download && BENCH_RESULTS.has(download[1])) {
    return { status: 302, headers: { location: `${base}/bench/blob/${download[1]}/results.json?sig=${"s".repeat(900)}` }, body: "" };
  }
  const blob = /^\/bench\/blob\/([^/]+)\/results\.json\?sig=/.exec(url);
  if (blob && BENCH_RESULTS.has(blob[1])) {
    if (req.headers.authorization) { return { status: 400, headers: { "content-type": "text/plain" }, body: "authorization is not accepted here" }; }
    return { status: 200, headers: { "content-type": "application/octet-stream" }, body: fs.readFileSync(BENCH_RESULTS.get(blob[1])) };
  }
  return null;
}

let TOKEN;

function main() {
  const port = Number(process.argv[2]);
  const token = process.argv[3];
  TOKEN = token;
  const listing = process.argv[4];
  http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      console.log(`${req.method} ${req.url}`);
      if (req.url.startsWith("/bench/")) {
        const answer = bench(req, `http://${req.headers.host}`) || { status: 404, headers: {}, body: "" };
        res.writeHead(answer.status, answer.headers);
        res.end(answer.body);
        return;
      }
      if (req.method === "GET" && req.url === "/entries.json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(fs.readFileSync(listing));
        return;
      }
      if ((req.method === "GET" || req.method === "POST") && req.url.startsWith("/mach/")) {
        if (req.headers.authorization !== `bearer ${token}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end('{"message":"Bad credentials"}');
          return;
        }
        const published = /^\/mach\/releases\/(v\d+\.\d+\.\d+)$/.exec(req.url);
        if (req.method === "POST") {
          if (published) {
            latest = { tag_name: published[1], published_at: new Date().toISOString().replace(/\.\d+Z$/, "Z") };
            RELEASED.add(published[1]);
          }
          res.writeHead(published ? 204 : 404);
          res.end();
          return;
        }
        const answer = mach(req.url);
        res.writeHead(answer ? 200 : 404, { "content-type": answer ? answer.type : "text/plain" });
        res.end(answer ? answer.body : "404: Not Found");
        return;
      }
      if (req.method === "POST" && req.url === "/graphql") {
        if (req.headers.authorization !== `bearer ${token}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end('{"message":"Bad credentials"}');
          return;
        }
        let query;
        try { query = JSON.parse(Buffer.concat(chunks).toString()).query; } catch (e) { query = null; }
        if (typeof query !== "string") {
          res.writeHead(400);
          res.end();
          return;
        }
        const data = {};
        const errors = [];
        const re = /(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g;
        let m;
        while ((m = re.exec(query))) {
          data[m[1]] = repository(m[2], m[3]);
          if (!data[m[1]]) { errors.push({ type: "NOT_FOUND", path: [m[1]] }); }
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(errors.length ? { data, errors } : { data }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  }).listen(port, "127.0.0.1");
}

main();
