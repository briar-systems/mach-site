#!/usr/bin/env node
// builds the docs pages from mach's guide, the markdown under doc/guide in the
// mach repository. each release carries its own, and fetch-guide.js lays them
// out as <guides>/<version>/: nav.json names the groups and the order, and
// <page>.md is one page. every release is built under <out>/<major.minor>/,
// and the newest also at <out>/ itself, each page inside the one shell they
// share and each directory with search.js, the index the search palette reads.
//
// usage: build-docs.js [guides dir] [output dir]
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const SITE = "https://machlang.org";
const REPO = "https://github.com/briar-systems/mach";
// where the guide sits in the mach repository, which its relative links start from
const GUIDE = "doc/guide";
const md = require(path.join(__dirname, "markdown.js"));
const { esc, slug } = md;

// what a link in the guide points at. the sources are read on github too, so
// a page of the guide and a file of the repository are relative paths, and a
// page of this site is its full address
function link(target, where) {
  const [, to, hash = ""] = /^([^#]*)(#.*)?$/.exec(target);
  if (to === "") { return { kind: "anchor", hash }; }
  const page = /^([a-z0-9-]+)\.md$/.exec(to);
  if (page) { return { kind: "page", page: page[1], hash }; }
  if (to.startsWith("../")) {
    const file = path.posix.normalize(GUIDE + "/" + to);
    if (file.startsWith("..")) { throw new Error(where + ": " + target + " leaves the repository"); }
    return { kind: "repo", file: file.replace(/\/$/, ""), hash };
  }
  if (to === SITE || to.startsWith(SITE + "/")) { return { kind: "site", path: to.slice(SITE.length) || "/", hash }; }
  if (/^https?:\/\//.test(to)) { return { kind: "web", url: to, hash }; }
  throw new Error(where + ": a link is a page of the guide (types.md), a path in the mach repository (../language/types.md) or a full address, not " + target);
}

// a link as the pages are served
function href(target, where, ref) {
  const to = link(target, where);
  if (to.kind === "anchor") { return to.hash; }
  if (to.kind === "page") { return to.page + ".html" + to.hash; }
  if (to.kind === "repo") { return REPO + "/blob/" + ref + "/" + to.file + to.hash; }
  if (to.kind === "site") { return to.path + to.hash; }
  return to.url + to.hash;
}

// a page of the guide, whose links open the mach repository at ref
function render(markdown, where, ref = "main") {
  return md.render(markdown, where, (target, at) => href(target, at, ref));
}

// a release's place in the menu and in the address: its major and minor
function minor(version) {
  return version.split(".").slice(0, 2).join(".");
}

// newest first
function newer(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
}

// one page. at.docs leads from the page to /docs/ and at.site to the site's
// root, both relative, as the shell's links are from wherever the page sits
function page(at, guide, group, entry, prev, next) {
  const { docs, site, guides, latest } = at;
  const icons = site + "assets/icons.svg";
  const sidebar = guide.groups.map((g) => [
    '        <div class="nav-group">',
    '          <div class="nav-group-label">' + esc(g.group) + "</div>",
    g.pages.map((p) => '          <a class="nav-link' + (p.slug === entry.slug ? " active" : "") + '" href="' + p.slug + '.html">' + esc(p.title) + "</a>").join("\n"),
    "        </div>",
  ].join("\n")).join("\n");
  const toc = entry.headings.length
    ? ['    <nav class="toc" aria-label="On this page">', '      <div class="toc-title">On this page</div>']
      .concat(entry.headings.map((h) => "      <a" + (h.level === 3 ? ' class="sub"' : "") + ' href="#' + h.id + '">' + esc(h.text) + "</a>"))
      .concat(["    </nav>"]).join("\n")
    : "";
  const step = (cls, label, to) => (to ? '<a class="' + cls + '" href="' + to.slug + '.html"><span class="pn-label">' + label + '</span><span class="pn-title">' + esc(to.title) + "</span></a>" : "<span></span>");
  const plain = entry.lead.replace(/`/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*/g, "");
  // this page in another release, or that release's first page when it has none
  const there = (other) => (other === latest ? docs : docs + minor(other.version) + "/") + (other.slugs.has(entry.slug) ? entry.slug : "index") + ".html";
  const menu = guides.map((other) => '            <a href="' + there(other) + '"' + (other === guide ? ' aria-current="true"' : "") + ">v" + other.version + (other === latest ? " <span>latest</span>" : "") + "</a>").join("\n");
  const stale = guide === latest ? "" : '      <div class="callout version-note"><p>This is the guide for Mach ' + guide.version + '. <a href="' + there(latest) + '">The latest is ' + latest.version + ".</a></p></div>\n";
  // one address stands for a page: the newest release's, wherever it exists
  const canonical = latest.slugs.has(entry.slug) ? '\n  <link rel="canonical" href="' + SITE + "/docs/" + entry.slug + '.html">' : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>mach docs: ${esc(entry.title)}</title>
  <meta name="description" content="${esc(plain)}">${canonical}
  <link rel="icon" type="image/svg+xml" href="${site}assets/mach-tile.svg">
  <link rel="icon" type="image/png" sizes="32x32" href="${site}assets/mach_32.png">
  <link rel="stylesheet" href="${site}nav.css">
  <link rel="stylesheet" href="${docs}docs.css">
  <link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">
  <link rel="alternate" type="text/plain" href="/llms-full.txt" title="llms-full.txt">
</head>
<body>

  <nav class="nav">
    <div class="nav-inner">
      <a href="${site}index.html" class="brand">
        <img class="mark" src="${site}assets/mach.svg" alt="" width="18" height="18">
        <span>mach</span>
      </a>
      <div class="nav-tools">
        <button class="menu-toggle" aria-label="Toggle navigation"><span></span></button>
        <details class="version-menu">
          <summary class="badge" aria-label="The release this guide describes">v${guide.version}</summary>
          <div class="version-list">
${menu}
          </div>
        </details>
        <button class="search-trigger" aria-label="Search the docs">
          <span class="st-text">Search</span><span class="kbd">Ctrl K</span>
        </button>
      </div>
      <div class="nav-links">
        <a href="${docs}index.html" aria-current="page">docs</a>
        <a href="${site}playground/">playground</a>
        <a href="${site}ecosystem/">ecosystem</a>
        <a href="${site}performance/">performance</a>
        <a href="${site}news/">news</a>
        <a href="${REPO}/blob/main/CHANGELOG.md" target="_blank" rel="noopener" class="nav-extra">changelog</a>
        <div class="nav-icons">
          <a href="https://discord.com/invite/dfWG9NhGj7" target="_blank" rel="noopener" class="nav-icon" aria-label="Mach on Discord" title="Discord">
            <svg aria-hidden="true"><use href="${icons}#discord" /></svg>
          </a>
          <a href="${REPO}" target="_blank" rel="noopener" class="nav-icon" aria-label="Mach on GitHub" title="GitHub">
            <svg aria-hidden="true"><use href="${icons}#github" /></svg>
          </a>
        </div>
      </div>
    </div>
  </nav>

  <div class="page" tabindex="-1" autofocus>
  <div class="docs-layout">
    <aside class="sidebar">
      <nav>
${sidebar}
      </nav>
    </aside>

    <main class="content">
${stale}      <div class="breadcrumb"><a href="index.html">Docs</a><span class="sep">/</span>${esc(group)}<span class="sep">/</span>${esc(entry.title)}</div>
      <h1>${esc(entry.title)}</h1>
      <p class="lead">${entry.leadHtml}</p>

${entry.html}

      <div class="page-nav">${step("prev", "Previous", prev)}${step("next", "Next", next)}</div>
    </main>

${toc}
  </div>

  <footer class="bar">
    <div class="bar-inner">
      <span class="bar-brand"><img src="${site}assets/mach-tile.svg" alt="" width="18" height="18">mach v${esc(guide.version)}</span>
      <span class="bar-links">
        <a href="${site}index.html">home</a>
        <a href="${site}playground/">playground</a>
        <a href="${site}ecosystem/">ecosystem</a>
        <a href="${site}performance/">performance</a>
        <a href="${site}news/">news</a>
        <a href="${REPO}" target="_blank">github</a>
        <a href="https://discord.com/invite/dfWG9NhGj7" target="_blank">discord</a>
        <a href="${REPO}/releases" target="_blank">releases</a>
      </span>
      <span>&copy; 2026 Briar Systems LLC · MIT License</span>
    </div>
  </footer>
  </div>

  <div class="palette" aria-hidden="true">
    <div class="palette-box" role="dialog" aria-label="Search the docs">
      <div class="palette-head">
        <span class="palette-prompt">/</span>
        <input class="palette-input" type="text" placeholder="Search the docs" aria-label="Search the docs">
      </div>
      <div class="palette-list"></div>
    </div>
  </div>

  <script src="search.js" defer></script>
  <script src="${docs}docs.js" defer></script>
</body>
</html>
`;
}

// one release's guide: every page in nav order under its group, read and
// rendered, with its links into the mach repository opening at ref
function load(src, ref) {
  const nav = JSON.parse(fs.readFileSync(path.join(src, "nav.json"), "utf8"));
  const listed = new Set();
  const groups = nav.groups.map((g) => ({
    group: g.group,
    pages: g.pages.map((name) => {
      listed.add(name + ".md");
      const markdown = fs.readFileSync(path.join(src, name + ".md"), "utf8");
      return Object.assign({ slug: name, markdown }, render(markdown, name + ".md", ref));
    }),
  }));
  for (const file of fs.readdirSync(src)) {
    if (file.endsWith(".md") && file !== "README.md" && !listed.has(file)) { throw new Error(file + " is in no group of nav.json"); }
  }
  const guide = { groups, moved: nav.moved || {}, slugs: new Set(groups.flatMap((g) => g.pages).map((p) => p.slug)) };
  checkLinks(guide);
  return guide;
}

// every link between pages names a page that exists and, with a #, a heading on it
function checkLinks(guide) {
  const pages = guide.groups.flatMap((g) => g.pages);
  const ids = new Map(pages.map((p) => [p.slug, p.ids]));
  for (const p of pages) {
    for (const target of md.targets(p.markdown)) {
      const to = link(target, p.slug + ".md");
      if (to.kind !== "page" && to.kind !== "anchor") { continue; }
      const name = to.kind === "page" ? to.page : p.slug;
      if (!ids.has(name)) { throw new Error(p.slug + ".md links to " + name + ".md, which is no page"); }
      if (to.hash && !ids.get(name).has(to.hash.slice(1))) { throw new Error(p.slug + ".md links to " + name + to.hash + ", which is no heading there"); }
    }
  }
}

// the releases a guides directory holds, newest first
function versions(guides) {
  const found = fs.readdirSync(guides).filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort(newer);
  if (!found.length) { throw new Error(guides + " holds no guide: fetch-guide.js lays each release's out there as <version>/"); }
  const minors = found.map(minor);
  const twice = minors.find((m, n) => minors.indexOf(m) !== n);
  if (twice) { throw new Error(guides + " holds two releases of " + twice + ", and one address stands for both"); }
  return found;
}

// one release's pages, its retired addresses and its search index, in one directory
function write(at, guide, out) {
  const flat = guide.groups.flatMap((g) => g.pages.map((p) => ({ group: g.group, entry: p })));
  fs.mkdirSync(out, { recursive: true });
  flat.forEach((item, n) => {
    const prev = n > 0 ? flat[n - 1].entry : null;
    const next = n + 1 < flat.length ? flat[n + 1].entry : null;
    fs.writeFileSync(path.join(out, item.entry.slug + ".html"), page(at, guide, item.group, item.entry, prev, next));
  });
  // a page that was folded into another leaves its address behind, pointing at where it went
  for (const old of Object.keys(guide.moved)) {
    const to = guide.moved[old];
    fs.writeFileSync(path.join(out, old + ".html"), '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>mach docs: moved</title>\n  <link rel="canonical" href="' + to + '">\n  <meta http-equiv="refresh" content="0; url=' + to + '">\n</head>\n<body>\n  <p>This page moved to <a href="' + to + '">' + to + "</a>.</p>\n</body>\n</html>\n");
  }
  const index = flat.map((item) => ({
    title: item.entry.title,
    group: item.group,
    url: item.entry.slug + ".html",
    sections: item.entry.headings.map((h) => ({ title: h.text, id: h.id })),
  }));
  fs.writeFileSync(path.join(out, "search.js"), "// generated by .github/scripts/build-docs.js. do not edit.\nwindow.machDocs = " + JSON.stringify(index) + ";\n");
}

// every release under guides, each a version directory. refs names the branch
// a release's links into the repository open at where that is not its tag, as
// a guide read from a branch before its release has no tag to open.
// versions.json lists the releases built, newest first: the server reads it to
// tell when mach has a release these pages do not hold
function build(guides, out, refs = {}) {
  const loaded = versions(guides).map((version) => Object.assign(load(path.join(guides, version), refs[version] || "v" + version), { version }));
  const latest = loaded[0];
  for (const guide of loaded) {
    write({ docs: "../", site: "../../", guides: loaded, latest }, guide, path.join(out, minor(guide.version)));
  }
  write({ docs: "", site: "../", guides: loaded, latest }, latest, out);
  fs.writeFileSync(path.join(out, "versions.json"), JSON.stringify(loaded.map((guide) => guide.version)) + "\n");
  return loaded;
}

if (require.main === module) {
  const guides = path.resolve(process.argv[2] || path.join(ROOT, "out", "guide"));
  const out = path.resolve(process.argv[3] || path.join(ROOT, "public", "docs"));
  try {
    const refs = fs.existsSync(path.join(guides, "refs.json")) ? JSON.parse(fs.readFileSync(path.join(guides, "refs.json"), "utf8")) : {};
    const loaded = build(guides, out, refs);
    console.log(`built the guide of ${loaded.map((g) => g.version).join(", ")} into ${out}`);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { render, load, build, versions, minor, slug, link, REPO, SITE };
