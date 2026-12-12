#!/usr/bin/env node
// builds sitemap.xml once every page is in place: the files under public/,
// the docs and the news included, and the pages the server renders from
// src/web/. a page is listed by its canonical address, so one that names
// another as canonical, as an older release's docs page or a moved one does,
// adds nothing of its own, and a page with none, as the 404 page, is left
// out. a page dated by article:modified_time carries it as its lastmod.
//
// usage: build-sitemap.js [public dir] [templates dir]
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { esc } = require(path.join(__dirname, "markdown.js"));

const ROOT = path.resolve(__dirname, "..", "..");
const SITE = "https://machlang.org";

function html(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return html(p); }
    return e.name.endsWith(".html") ? [p] : [];
  });
}

// every canonical address the pages name, with the latest day one is dated.
// a relative one is read from where the page is served, and a template's from
// the site's root. a canonical address whose own page names another, as a
// moved page in an older release's docs names that release's page, is
// followed to the end
function pages(pub, templates) {
  const files = html(pub).map((file) => [file, SITE + "/" + path.relative(pub, file).split(path.sep).join("/")])
    .concat(html(templates).map((file) => [file, null]));
  const named = new Map();
  const served = new Set();
  const dated = new Map();
  for (const [file, at] of files) {
    const text = fs.readFileSync(file, "utf8");
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(text);
    // a directory's index is served at the directory too
    const where = at ? [at].concat(at.endsWith("/index.html") ? [at.slice(0, -"index.html".length)] : []) : [];
    for (const w of where) { served.add(w); }
    if (!canonical) { continue; }
    const url = new URL(canonical[1], at || SITE + "/").href.replace(/#.*$/, "");
    if (!url.startsWith(SITE + "/")) { throw new Error(file + ": its canonical address " + url + " is not on " + SITE); }
    for (const w of at ? where : [url]) { served.add(w); named.set(w, url); }
    const modified = /<meta property="article:modified_time" content="(\d{4}-\d{2}-\d{2})"/.exec(text);
    if (modified) { dated.set(url, modified[1]); }
  }
  const found = new Map();
  for (let url of named.values()) {
    const seen = new Set();
    while (named.has(url) && named.get(url) !== url) {
      if (seen.has(url)) { throw new Error("the canonical addresses from " + url + " go round"); }
      seen.add(url);
      url = named.get(url);
    }
    // a chain that ends at a page with no canonical address of its own lists nothing
    if (!named.has(url) && served.has(url)) { continue; }
    if (!named.has(url)) { throw new Error("a page names " + url + " as canonical, and no page is served there"); }
    found.set(url, dated.get(url) || null);
  }
  return found;
}

function sitemap(found) {
  const urls = Array.from(found.keys()).sort();
  const entries = urls.map((url) => "  <url>\n    <loc>" + esc(url) + "</loc>\n" + (found.get(url) ? "    <lastmod>" + found.get(url) + "</lastmod>\n" : "") + "  </url>").join("\n");
  return '<?xml version="1.0" encoding="utf-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + entries + "\n</urlset>\n";
}

function build(pub, templates) {
  const found = pages(pub, templates);
  fs.writeFileSync(path.join(pub, "sitemap.xml"), sitemap(found));
  return found;
}

if (require.main === module) {
  const pub = path.resolve(process.argv[2] || path.join(ROOT, "public"));
  const templates = path.resolve(process.argv[3] || path.join(ROOT, "src", "web"));
  try {
    const found = build(pub, templates);
    console.log(`listed ${found.size} pages in ${path.join(pub, "sitemap.xml")}`);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { build, pages, sitemap };
