#!/usr/bin/env node
// check every link in the given markdown files (default the llms templates
// build-llms.js writes to out/llms). a link is a markdown link target or a bare url
// in prose, outside code. @MACH_VERSION@ is read as MACH_VERSION from the
// environment, which a file carrying it needs. machlang.org urls resolve against
// this checkout, fragments included, and a path hedge.toml routes to the
// application counts as served. a file or a directory of a github repository
// at a ref is looked up in one listing of that ref's tree, since github
// throttles a burst of page fetches. every other url must answer 2xx over http
// after redirects. exits 1 on any failure.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { VERSION, mapText } = require("./build-llms.js");

const SITE_HOST = "machlang.org";
const CONCURRENCY = 8;
const ATTEMPTS = 3;
const TIMEOUT_MS = 20000;

// every url a markdown document links, in first-seen order
function links(md) {
  const found = [];
  const add = (u) => {
    const url = u.replace(/[.,;:!?]+$/, "");
    if (!found.includes(url)) { found.push(url); }
  };
  mapText(md, (seg) => {
    for (const m of seg.matchAll(/\]\(([^)\s]+)\)/g)) { add(m[1]); }
    for (const m of seg.replace(/\]\([^)\s]+\)/g, "]").matchAll(/https?:\/\/[^\s<>()"'`]+/g)) { add(m[0]); }
    return seg;
  });
  return found;
}

// the file a machlang.org path serves from the checkout
function localFile(root, pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/+/, "");
  if (rel === "" || rel.endsWith("/")) { rel += "index.html"; }
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep)) { return null; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) { return path.join(file, "index.html"); }
  return file;
}

const idCache = new Map();
function ids(file) {
  if (!idCache.has(file)) {
    // every id attribute in the page, which is all an anchor can name
    const html = fs.readFileSync(file, "utf8");
    idCache.set(file, new Set(Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1])));
  }
  return idCache.get(file);
}

// the literal paths hedge.toml routes to the application rather than to public/
const routeCache = new Map();
function appRoutes(root) {
  if (!routeCache.has(root)) {
    const toml = fs.readFileSync(path.join(root, "..", "hedge.toml"), "utf8");
    const paths = new Set();
    for (const block of toml.split(/^\[\[route\]\]$/m).slice(1)) {
      const route = block.split(/^\[/m)[0];
      const p = /^path = "([^"*]+)"$/m.exec(route);
      const service = /^service = "([^"]+)"$/m.exec(route);
      if (p && service && service[1] !== "files") { paths.add(p[1]); }
    }
    routeCache.set(root, paths);
  }
  return routeCache.get(root);
}

function checkLocal(root, url) {
  if (appRoutes(root).has(url.pathname)) { return null; }
  const file = localFile(root, url.pathname);
  if (!file || !fs.existsSync(file)) { return `no file in the checkout for ${url.pathname}`; }
  const frag = decodeURIComponent(url.hash.slice(1));
  if (frag && file.endsWith(".html") && !ids(file).has(frag)) { return `no id "${frag}" in ${path.relative(root, file)}`; }
  return null;
}

async function request(url, method) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { method, redirect: "follow", signal: ctl.signal, headers: { "User-Agent": "machlang.org link check" } });
    await res.body?.cancel();
    return res.status;
  } finally {
    clearTimeout(timer);
  }
}

async function checkRemote(url) {
  let last = "";
  for (let i = 0; i < ATTEMPTS; i++) {
    try {
      let status = await request(url, "HEAD");
      // some hosts refuse or mishandle HEAD, so confirm a failure with GET
      if (status >= 400) { status = await request(url, "GET"); }
      if (status >= 200 && status < 300) { return null; }
      last = `http ${status}`;
      if (status < 500 && status !== 429) { return last; }
    } catch (e) {
      last = e.name === "AbortError" ? "timed out" : e.message;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
  return last;
}

// the repository, ref and path a github.com link to a file or a directory
// names, or null for any other url. a ref is read as one path segment
function repoPath(url) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|tree)\/([^/]+)\/(.+)$/.exec(url);
  if (!m) { return null; }
  return { owner: m[1], repo: m[2], ref: m[3], path: decodeURIComponent(m[4]).replace(/\/+$/, "") };
}

// every path in a repository at a ref, or null when github's listing is
// refused or cut short, which leaves its links to be fetched
async function listTree(at) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const headers = { "User-Agent": "machlang.org link check", Accept: "application/vnd.github+json" };
  if (token) { headers.Authorization = `Bearer ${token}`; }
  for (let i = 0; i < ATTEMPTS; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`https://api.github.com/repos/${at.owner}/${at.repo}/git/trees/${encodeURIComponent(at.ref)}?recursive=1`, { signal: ctl.signal, headers });
      if (res.ok) {
        const listing = await res.json();
        return listing.truncated ? null : new Set(listing.tree.map((entry) => entry.path));
      }
      await res.body?.cancel();
      if (res.status < 500 && res.status !== 429) { return null; }
    } catch (e) {
      // retried below
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
  return null;
}

const trees = new Map();
async function checkRepoPath(at, url) {
  const key = `${at.owner}/${at.repo}@${at.ref}`;
  if (!trees.has(key)) { trees.set(key, listTree(at)); }
  const paths = await trees.get(key);
  if (!paths) { return checkRemote(url); }
  return paths.has(at.path) ? null : `no ${at.path} in ${key}`;
}

async function check(root, urls) {
  const failures = [];
  const queue = [...urls];
  const remote = new Map();
  async function worker() {
    for (let u = queue.shift(); u !== undefined; u = queue.shift()) {
      let url;
      try {
        url = new URL(u);
      } catch {
        failures.push({ url: u, why: "not an absolute url" });
        continue;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") { failures.push({ url: u, why: `unsupported scheme ${url.protocol}` }); continue; }
      let why;
      if (url.hostname === SITE_HOST) {
        why = checkLocal(root, url);
      } else {
        // fragments do not reach the server, so one request covers every anchor on a page
        const key = url.href.replace(/#.*$/, "");
        const at = repoPath(key);
        if (!remote.has(key)) { remote.set(key, at ? checkRepoPath(at, key) : checkRemote(key)); }
        why = await remote.get(key);
      }
      if (why) { failures.push({ url: u, why }); }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return failures;
}

async function main() {
  const root = path.resolve(__dirname, "..", "..", "public");
  const files = process.argv.slice(2);
  const built = path.resolve(__dirname, "..", "..", "out", "llms");
  const targets = files.length ? files : ["llms.txt.in", "llms-full.txt.in"].map((f) => path.join(built, f));
  const urls = [];
  for (const f of targets) {
    let md = fs.readFileSync(f, "utf8");
    if (md.includes(VERSION)) {
      if (!/^\d+\.\d+\.\d+$/.test(process.env.MACH_VERSION || "")) { throw new Error(`${f} carries ${VERSION}: set MACH_VERSION to a release, such as 6.7.0`); }
      md = md.replaceAll(VERSION, process.env.MACH_VERSION);
    }
    for (const u of links(md)) { if (!urls.includes(u)) { urls.push(u); } }
  }
  const failures = await check(root, urls);
  for (const f of failures) { console.error(`broken: ${f.url} (${f.why})`); }
  console.log(`checked ${urls.length} links in ${targets.map((t) => path.basename(t)).join(", ")}: ${failures.length} broken`);
  if (failures.length) { process.exit(1); }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`error: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { links, localFile, checkLocal, repoPath };
