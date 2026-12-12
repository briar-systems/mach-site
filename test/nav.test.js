// run with: node --test test/nav.test.js
// every page carries one header: the markup of nav.css's, with the same brand,
// links and icons, and nothing styling it but nav.css. the header never
// scrolls, so everything a page shows under it sits in the one .page.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const docs = require("../.github/scripts/build-docs.js");
const news = require("../.github/scripts/build-news.js");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

// each page, where the site serves it, and the link its header marks as current
function pages() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "mach-nav-"));
  try {
    docs.build(path.join(__dirname, "guide"), out);
    fs.writeFileSync(path.join(out, "index.html"), read("public/index.html"));
    news.build(path.join(__dirname, "news"), out);
    return [
      { name: "home", at: "/", html: read("public/index.html"), current: null },
      { name: "not found", at: "/", html: read("public/404.html"), current: null },
      { name: "playground", at: "/playground/", html: read("public/playground/index.html"), current: "playground" },
      { name: "ecosystem", at: "/ecosystem/", html: read("src/web/ecosystem.html"), current: "ecosystem" },
      { name: "performance", at: "/performance/", html: read("src/web/performance.html"), current: "performance" },
      { name: "docs", at: "/docs/", html: fs.readFileSync(path.join(out, "types.html"), "utf8"), current: "docs" },
      { name: "news", at: "/news/", html: fs.readFileSync(path.join(out, "news", "index.html"), "utf8"), current: "news" },
      { name: "a news item", at: "/news/second-item/", html: fs.readFileSync(path.join(out, "news", "second-item", "index.html"), "utf8"), current: "news" },
      { name: "docs of an older release", at: "/docs/7.3/", html: fs.readFileSync(path.join(out, "7.3", "types.html"), "utf8"), current: "docs" },
    ];
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

function header(html) {
  const found = html.match(/<nav class="nav">[\s\S]*?<\/nav>/);
  assert.ok(found, "the page has a header");
  return found[0];
}

// the header as every page must hold it: without the page's own tools and its
// current mark, each link resolved from where the page sits, and the brand
// mark and the icons named whether drawn inline or from a file
function shared(page) {
  return header(page.html)
    .replace(/<div class="nav-tools">[\s\S]*?<\/div>\s*(?=<div class="nav-links">)/, "")
    .replace(/ aria-current="page"/g, "")
    .replace(/<svg class="mark" aria-hidden="true"><use href="#mark" \/><\/svg>|<img class="mark" src="[^"]*assets\/mach\.svg" alt="" width="18" height="18">/, "<mark>")
    .replace(/<use href="(?:#icon-|[^"#]*assets\/icons\.svg#)([a-z]+)" \/>/g, "<use $1>")
    .replace(/href="([^"]*)"/g, (whole, href) => (/^https?:/.test(href) ? whole : 'href="' + new URL(href, "https://site" + page.at).pathname.replace(/index\.html$/, "") + '"'))
    .replace(/>\s+</g, "><");
}

test("every page carries the same header", () => {
  const all = pages();
  for (const page of all.slice(1)) {
    assert.equal(shared(page), shared(all[0]), page.name);
  }
  assert.match(shared(all[0]), /^<nav class="nav"><div class="nav-inner"><a href="\/" class="brand"><mark><span>mach<\/span><\/a><div class="nav-links"><a href="\/docs\/">docs<\/a><a href="\/playground\/">playground<\/a><a href="\/ecosystem\/">ecosystem<\/a><a href="\/performance\/">performance<\/a><a href="\/news\/">news<\/a>/);
});

test("a page marks its own link and no other", () => {
  for (const page of pages()) {
    const marked = Array.from(header(page.html).matchAll(/aria-current="page">([^<]+)</g), (m) => m[1]);
    assert.deepEqual(marked, page.current ? [page.current] : [], page.name);
  }
});

test("nav.css styles the header and no other stylesheet does", () => {
  for (const page of pages()) {
    assert.match(page.html, /<link rel="stylesheet" href="[^"]*nav\.css"/, page.name);
  }
  for (const sheet of ["public/style.css", "public/docs/docs.css", "public/assets/playground/playground.css"]) {
    const rules = read(sheet).match(/\.(nav|nav-inner|nav-links|nav-icons?|nav-tools|nav-extra|brand)(?![\w-])[^{};]*\{|--nav-(h|gutter|tools-h|total)\s*:/g);
    assert.deepEqual(rules, null, sheet);
  }
});

test("everything under the header sits in the page that scrolls", () => {
  for (const page of pages()) {
    const body = page.html.slice(page.html.indexOf("</nav>") + 6);
    assert.match(body, /^\s*<(div|main) class="page[ "]/, page.name);
    // the site's footer scrolls with it
    if (body.includes('<footer class="bar">')) { assert.match(body, /<footer class="bar">[\s\S]*?<\/footer>\s*<\/div>/, page.name); }
  }
});
