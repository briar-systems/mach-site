// run with: node --test test/news.test.js
// the news generator and the sitemap: what an item may hold and what is
// refused, the pages, feed and home page built from the items under
// test/news, the sitemap over them and the docs, and the same for the real
// items under news/.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const news = require("../.github/scripts/build-news.js");
const docs = require("../.github/scripts/build-docs.js");
const sitemap = require("../.github/scripts/build-sitemap.js");

const ROOT = path.resolve(__dirname, "..");
const FIXTURES = path.join(__dirname, "news");
const SITE = "https://machlang.org";

// a public directory holding the home page, the docs of test/guide and the
// news of dir, with the sitemap over them
function built(dir, fn) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "mach-news-"));
  try {
    fs.copyFileSync(path.join(ROOT, "public", "index.html"), path.join(out, "index.html"));
    docs.build(path.join(__dirname, "guide"), path.join(out, "docs"));
    const items = news.build(dir, out);
    sitemap.build(out, path.join(ROOT, "src", "web"));
    const read = (p) => fs.readFileSync(path.join(out, p), "utf8");
    return fn(read, items, out);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

// one item file in a directory of its own
function single(name, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mach-news-item-"));
  try {
    fs.writeFileSync(path.join(dir, name), text);
    return news.load(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const GOOD = "---\ntitle: T\ndate: 2026-01-02\nsummary: S.\nkind: article\n---\n\nBody.\n";

// well-formed xml: every tag closed in order, every reference one xml knows,
// and no bare < or & in text. returns the root element's name
function wellFormed(xml) {
  const body = xml.replace(/^<\?xml [^?]*\?>\s*/, "");
  const stack = [];
  let root = null;
  let i = 0;
  while (i < body.length) {
    const lt = body.indexOf("<", i);
    const text = body.slice(i, lt < 0 ? body.length : lt);
    assert.doesNotMatch(text, /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i, "a bare & in text");
    if (lt < 0) { break; }
    const gt = body.indexOf(">", lt);
    assert.ok(gt > 0, "a tag is never closed");
    const tag = body.slice(lt + 1, gt);
    const m = /^(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)$/.exec(tag);
    assert.ok(m, "a malformed tag: <" + tag + ">");
    assert.doesNotMatch(m[3], /&(?!(amp|lt|gt|quot|apos|#\d+);)/, "a bare & in an attribute");
    if (m[1]) {
      assert.equal(stack.pop(), m[2], "</" + m[2] + "> closes another element");
    } else if (!m[4]) {
      if (root === null) { root = m[2]; } else { assert.ok(stack.length, "a second root element"); }
      stack.push(m[2]);
    } else if (root === null) { root = m[2]; }
    i = gt + 1;
  }
  assert.deepEqual(stack, [], "elements left open");
  return root;
}

function meta(html, attr, name) {
  const m = new RegExp("<meta " + attr + '="' + name + '" content="([^"]*)"').exec(html);
  return m ? m[1] : null;
}

test("the items of one day are ordered by their times, not their names", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mach-news-times-"));
  try {
    for (const [slug, time] of [["mach-8-9-0", "02:30:30"], ["mach-8-10-0", "10:26:30"]]) {
      fs.writeFileSync(path.join(dir, "2026-01-02-" + slug + ".md"), GOOD.replace("date: 2026-01-02", "date: 2026-01-02T" + time + "Z"));
    }
    const items = news.load(dir);
    assert.deepEqual(items.map((it) => it.slug), ["mach-8-10-0", "mach-8-9-0"]);
    assert.match(news.feed(items), /<published>2026-01-02T02:30:30Z<\/published>/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("date: 2026-01-02", "date: 2026-01-02T25:00:00Z")), /yyyy-mm-dd/);
});

test("an item's front matter and name are checked, and what is wrong is named", () => {
  const [it] = single("2026-01-02-an-item.md", GOOD);
  assert.equal(it.slug, "an-item");
  assert.equal(it.url, "/news/an-item/");
  assert.equal(it.updated.at, "2026-01-02T00:00:00Z");
  assert.deepEqual(it.tags, []);
  assert.throws(() => single("an-item.md", GOOD), /<yyyy>-<mm>-<dd>-<slug>\.md/);
  assert.throws(() => single("2026-01-02-An_Item.md", GOOD), /<slug>/);
  assert.throws(() => single("2026-01-02-kind.md", GOOD), /taken by the list/);
  assert.throws(() => single("2026-01-03-an-item.md", GOOD), /the date in its name is 2026-01-03/);
  assert.throws(() => single("2026-01-02-an-item.md", "Body."), /front matter between two ---/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("summary: S.\n", "")), /names its summary/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("kind: article", "kind: article\nlayout: wide")), /layout is no front matter key/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("kind: article", "kind: post")), /kind is one of release, article/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("kind: article", "kind: article\nupdated: 2026-01-01")), /before its date/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("kind: article", "kind: article\nupdated: 2026-02-30")), /yyyy-mm-dd/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("kind: article", "kind: article\nimage: img.png")), /image is a path of the site/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("Body.", "# Heading\n\nBody.")), /no # heading/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("Body.", "[x](types.md)")), /a link is a heading of the item/);
  assert.throws(() => single("2026-01-02-an-item.md", GOOD.replace("Body.", "[x](#nowhere)")), /#nowhere, which is no heading/);
});

test("two items cannot take one address", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mach-news-twice-"));
  try {
    fs.writeFileSync(path.join(dir, "2026-01-02-same.md"), GOOD);
    fs.writeFileSync(path.join(dir, "2026-01-03-same.md"), GOOD.replace("2026-01-02", "2026-01-03"));
    assert.throws(() => news.load(dir), /another item takes \/news\/same\//);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an item renders in the site's design, highlighted, with its neighbours", () => {
  built(FIXTURES, (read, items) => {
    assert.deepEqual(items.map((it) => it.slug), ["third-item", "second-item", "first-item"]);
    const second = read("news/second-item/index.html");
    assert.match(second, /<link rel="stylesheet" href="\/style\.css" \/>/);
    assert.match(second, /<h1 class="news-title">The second item<\/h1>/);
    assert.match(second, /<pre class="code"><code><span class="kw">ret<\/span> a &lt; b;<\/code><\/pre>/);
    assert.match(second, /<a class="news-step older" href="\/news\/first-item\/" rel="prev">/);
    assert.match(second, /<a class="news-step newer" href="\/news\/third-item\/" rel="next">/);
    // the oldest has nothing older, and the newest nothing newer
    assert.doesNotMatch(read("news/first-item/index.html"), /news-step older/);
    assert.doesNotMatch(read("news/third-item/index.html"), /news-step newer/);
    const first = read("news/first-item/index.html");
    assert.match(first, /<a href="\/docs\/types\.html">link to the docs<\/a>/);
    assert.match(first, /<a href="\/playground\/">one in full<\/a>/);
    assert.match(first, /<a href="#a-part">the part<\/a>/);
    assert.match(first, /by Ada Example/);
    assert.match(first, /<li class="chip">design<\/li><li class="chip">types<\/li>/);
  });
});

test("an item's page carries its title, description, canonical address, sharing tags and structured data", () => {
  built(FIXTURES, (read) => {
    const third = read("news/third-item/index.html");
    assert.match(third, /<title>The third &lt;item&gt; &amp; more · mach news<\/title>/);
    assert.equal(meta(third, "name", "description"), "An article with its own image, updated after it was published.");
    assert.match(third, /<link rel="canonical" href="https:\/\/machlang\.org\/news\/third-item\/" \/>/);
    assert.match(third, /<link rel="alternate" type="application\/atom\+xml" href="\/news\/feed\.xml"/);
    assert.equal(meta(third, "property", "og:type"), "article");
    assert.equal(meta(third, "property", "og:title"), "The third &lt;item&gt; &amp; more");
    assert.equal(meta(third, "property", "og:url"), SITE + "/news/third-item/");
    // the item's own image, and otherwise the site's
    assert.equal(meta(third, "property", "og:image"), SITE + "/assets/mach_256.png");
    assert.equal(meta(third, "name", "twitter:card"), "summary_large_image");
    const second = read("news/second-item/index.html");
    assert.equal(meta(second, "property", "og:image"), SITE + "/assets/mach_512.png");
    assert.equal(meta(second, "name", "twitter:card"), "summary");
    assert.equal(meta(third, "property", "article:published_time"), "2026-03-05");
    assert.equal(meta(third, "property", "article:modified_time"), "2026-03-09");
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(third)[1]);
    assert.equal(ld["@type"], "Article");
    assert.equal(ld.headline, "The third <item> & more");
    assert.equal(ld.datePublished, "2026-03-05");
    assert.equal(ld.dateModified, "2026-03-09");
    assert.equal(ld.author.name, "Briar Systems");
    assert.doesNotMatch(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(third)[1], /</);
    const release = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(second)[1]);
    assert.equal(release["@type"], "NewsArticle");
    assert.deepEqual(JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read("news/first-item/index.html"))[1]).author, { "@type": "Person", name: "Ada Example" });
  });
});

test("the list holds every item newest first, and each kind's list only that kind", () => {
  built(FIXTURES, (read) => {
    const titles = (html) => Array.from(html.matchAll(/<h2 class="news-item-title"><a href="([^"]+)">/g), (m) => m[1]);
    const all = read("news/index.html");
    assert.deepEqual(titles(all), ["/news/third-item/", "/news/second-item/", "/news/first-item/"]);
    assert.match(all, /<a class="eco-chip" href="\/news\/" aria-current="true">all<\/a>/);
    assert.match(all, /<link rel="canonical" href="https:\/\/machlang\.org\/news\/" \/>/);
    assert.deepEqual(titles(read("news/kind/release/index.html")), ["/news/second-item/"]);
    assert.deepEqual(titles(read("news/kind/article/index.html")), ["/news/third-item/", "/news/first-item/"]);
    assert.match(read("news/kind/article/index.html"), /href="\/news\/kind\/article\/" aria-current="true">articles</);
  });
});

test("the feed is well-formed atom listing every item with its whole text", () => {
  built(FIXTURES, (read) => {
    const feed = read("news/feed.xml");
    assert.equal(wellFormed(feed), "feed");
    assert.match(feed, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
    assert.match(feed, /<link rel="self" type="application\/atom\+xml" href="https:\/\/machlang\.org\/news\/feed\.xml"\/>/);
    // its time is its newest item's, never the build's
    assert.match(feed, /^ {2}<updated>2026-03-09T00:00:00Z<\/updated>$/m);
    const ids = Array.from(feed.matchAll(/<entry>\s*<id>([^<]+)<\/id>/g), (m) => m[1]);
    assert.deepEqual(ids, ["third-item", "second-item", "first-item"].map((s) => SITE + "/news/" + s + "/"));
    for (const entry of feed.split("<entry>").slice(1)) {
      for (const tag of ["title", "published", "updated", "summary", "content", "author"]) { assert.match(entry, new RegExp("<" + tag + "[ >]"), tag); }
    }
    // a path of the site is written in full, for readers with no page to resolve it from
    assert.match(feed, /&lt;a href=&quot;https:\/\/machlang\.org\/docs\/types\.html&quot;/);
  });
});

test("the home page shows the newest items between its markers", () => {
  built(FIXTURES, (read) => {
    const home = read("index.html");
    const block = home.slice(home.indexOf(news.HOME_OPEN), home.indexOf(news.HOME_CLOSE));
    assert.deepEqual(Array.from(block.matchAll(/<h3 class="news-item-title"><a href="([^"]+)">/g), (m) => m[1]), ["/news/third-item/", "/news/second-item/"]);
    assert.match(block, /href="\/news\/" class="more">all news/);
    // building again changes nothing
    const again = news.home(home, news.load(FIXTURES));
    assert.equal(again, home);
  });
  assert.equal(news.home("a" + news.HOME_OPEN + "old" + news.HOME_CLOSE + "b", []), "a" + news.HOME_OPEN + news.HOME_CLOSE + "b");
  assert.throws(() => news.home("<main></main>", []), /holds no/);
});

test("the home page keeps its last place for the newest article", () => {
  const items = news.load(FIXTURES);
  const shown = (...kinds) => {
    const html = news.home(news.HOME_OPEN + news.HOME_CLOSE, items.map((it, i) => ({ ...it, kind: kinds[i] })));
    return Array.from(html.matchAll(/<h3 class="news-item-title"><a href="\/news\/([^"]+)\/">/g), (m) => m[1]);
  };
  assert.deepEqual(shown("release", "release", "article"), ["third-item", "first-item"]);
  assert.deepEqual(shown("article", "release", "article"), ["third-item", "second-item"]);
  assert.deepEqual(shown("release", "release", "release"), ["third-item", "second-item"]);
});

test("the sitemap lists each page once, by its canonical address", () => {
  built(FIXTURES, (read) => {
    const xml = read("sitemap.xml");
    assert.equal(wellFormed(xml), "urlset");
    const locs = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
    assert.equal(new Set(locs).size, locs.length);
    for (const url of ["/", "/news/", "/news/first-item/", "/news/third-item/", "/docs/types.html", "/ecosystem/", "/performance/"]) {
      assert.ok(locs.includes(SITE + url), url);
    }
    // an older release's docs name the newest as canonical
    assert.equal(locs.filter((l) => /\/docs\/\d/.test(l)).length, 0);
    assert.match(xml, /<loc>https:\/\/machlang\.org\/news\/third-item\/<\/loc>\n {4}<lastmod>2026-03-09<\/lastmod>/);
  });
});

test("a page with no canonical address of its own ends its chain unlisted, and one served nowhere is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mach-sitemap-"));
  const none = fs.mkdtempSync(path.join(os.tmpdir(), "mach-sitemap-web-"));
  try {
    fs.writeFileSync(path.join(dir, "a.html"), '<link rel="canonical" href="b.html">');
    fs.writeFileSync(path.join(dir, "b.html"), "<p>no canonical</p>");
    fs.writeFileSync(path.join(dir, "c.html"), '<link rel="canonical" href="https://machlang.org/c.html">');
    assert.deepEqual(Array.from(sitemap.pages(dir, none).keys()), [SITE + "/c.html"]);
    fs.writeFileSync(path.join(dir, "d.html"), '<link rel="canonical" href="gone.html">');
    assert.throws(() => sitemap.pages(dir, none), /no page is served there/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(none, { recursive: true, force: true });
  }
});

test("an empty kind's list is kept out of search", () => {
  built(path.join(ROOT, "news"), (read, items) => {
    for (const kind of Object.keys(news.KINDS)) {
      const html = read("news/kind/" + kind + "/index.html");
      if (items.some((it) => it.kind === kind)) { assert.match(html, /rel="canonical"/, kind); }
      else { assert.match(html, /<meta name="robots" content="noindex" \/>/, kind); assert.doesNotMatch(html, /rel="canonical"/, kind); }
    }
  });
});

test("robots.txt names the sitemap", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "public", "robots.txt"), "utf8"), /^Sitemap: https:\/\/machlang\.org\/sitemap\.xml$/m);
});

test("every item under news/ renders and is in the feed and the sitemap", () => {
  built(path.join(ROOT, "news"), (read, items) => {
    assert.ok(items.length > 0);
    const feed = read("news/feed.xml");
    const map = read("sitemap.xml");
    wellFormed(feed);
    for (const it of items) {
      const page = read("news/" + it.slug + "/index.html");
      assert.match(page, /<link rel="canonical" href="https:\/\/machlang\.org\/news\/[a-z0-9-]+\/" \/>/, it.file);
      for (const [attr, name] of [["name", "description"], ["property", "og:title"], ["property", "og:image"], ["name", "twitter:card"]]) {
        assert.ok(meta(page, attr, name), it.file + " " + name);
      }
      assert.ok(feed.includes("<id>" + SITE + it.url + "</id>"), it.file);
      assert.ok(map.includes("<loc>" + SITE + it.url + "</loc>"), it.file);
      assert.ok(read("news/index.html").includes('href="' + it.url + '"'), it.file);
    }
  });
});
