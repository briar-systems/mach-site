#!/usr/bin/env node
// builds the news from news/, one markdown file per item named
// <yyyy>-<mm>-<dd>-<slug>.md, opening with its front matter. each item is
// rendered through markdown.js, the docs' renderer, to /news/<slug>/, and the
// list of them to /news/ and to /news/kind/<kind>/ for each kind. the atom feed
// is /news/feed.xml, and the latest items are written into the home page
// between its news markers. adding an item is adding a file.
//
// usage: build-news.js [news dir] [public dir]
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const md = require(path.join(__dirname, "markdown.js"));
const { esc } = md;

const ROOT = path.resolve(__dirname, "..", "..");
const SITE = "https://machlang.org";
const REPO = "https://github.com/briar-systems/mach";
const PUBLISHER = "Briar Systems";
// the image a page shares when its item names none
const IMAGE = "/assets/mach_512.png";
// how many items the home page shows
const LATEST = 2;
// what an item may be, as its kind is written and as the list names it
const KINDS = { release: "releases", article: "articles" };
// addresses under /news/ that are not items
const RESERVED = new Set(["kind"]);
const KEYS = {
  title: true,
  date: true,
  summary: true,
  kind: true,
  author: false,
  tags: false,
  updated: false,
  image: false,
};
const HOME_OPEN = "<!-- news: written by .github/scripts/build-news.js from news/ -->";
const HOME_CLOSE = "<!-- /news -->";

// when an item was published or updated, a day or a second of one in utc: as
// written, its day, and the second it stands for, a day's first
function moment(value, key, where) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T00:00:00Z" : value;
  const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at) ? new Date(at) : null;
  if (!d || isNaN(d) || d.toISOString().replace(".000", "") !== at) { throw new Error(where + ": " + key + " is a date written yyyy-mm-dd or yyyy-mm-ddThh:mm:ssZ, not " + value); }
  return { written: value, day: at.slice(0, 10), at };
}

// the front matter: one `key: value` a line between two `---` lines, each key
// one of KEYS, and tags a comma-separated list
function front(text, where) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) { throw new Error(where + ": an item opens with its front matter between two --- lines"); }
  const meta = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([a-z]+):\s*(.*?)\s*$/.exec(line);
    if (!kv) { throw new Error(where + ": a front matter line is `key: value`, not " + line); }
    const [, key, value] = kv;
    if (!(key in KEYS)) { throw new Error(where + ": " + key + " is no front matter key: " + Object.keys(KEYS).join(", ")); }
    if (key in meta) { throw new Error(where + ": " + key + " is given twice"); }
    if (value === "") { throw new Error(where + ": " + key + " is empty"); }
    meta[key] = value;
  }
  for (const key of Object.keys(KEYS)) {
    if (KEYS[key] && !(key in meta)) { throw new Error(where + ": the front matter names its " + key); }
  }
  return { meta, body: text.slice(m[0].length) };
}

// where a link in an item may point: a heading of the item, a path of this
// site, written as /path or in full, or another address in full. base is
// what a path of the site is served under, empty on the site and the site's
// address in the feed, whose readers hold no page to resolve it from
function linker(base) {
  return (target, where) => {
    if (/^#[a-z0-9$-]+$/.test(target)) { return target; }
    if (/^\/(?!\/)/.test(target)) { return base + target; }
    if (target === SITE || target.startsWith(SITE + "/")) { return base + (target.slice(SITE.length) || "/"); }
    if (/^https?:\/\/[^/]/.test(target)) { return target; }
    throw new Error(where + ": a link is a heading of the item (#part), a path of the site (/docs/) or a full address, not " + target);
  };
}

// one item, read, checked and rendered
function item(dir, file) {
  const name = /^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/.exec(file);
  if (!name) { throw new Error(file + ": an item is named <yyyy>-<mm>-<dd>-<slug>.md, its slug lowercase words joined by dashes"); }
  const [, day, slug] = name;
  if (RESERVED.has(slug)) { throw new Error(file + ": /news/" + slug + "/ is taken by the list"); }
  const { meta, body } = front(fs.readFileSync(path.join(dir, file), "utf8").replace(/\r/g, ""), file);
  const date = moment(meta.date, "date", file);
  if (date.day !== day) { throw new Error(file + ": the date in its name is " + day + " and its front matter says " + meta.date); }
  if (!(meta.kind in KINDS)) { throw new Error(file + ": kind is one of " + Object.keys(KINDS).join(", ") + ", not " + meta.kind); }
  let updated = meta.updated ? moment(meta.updated, "updated", file) : date;
  if (updated.written === updated.day ? updated.day < day : updated.at < date.at) { throw new Error(file + ": updated, " + updated.written + ", is before its date"); }
  // an update given as the day of a timed item is no earlier than the item
  if (updated.at < date.at) { updated = date; }
  const tags = meta.tags ? meta.tags.split(",").map((t) => t.trim()) : [];
  if (tags.some((t) => t === "")) { throw new Error(file + ": tags is a list of names joined by commas"); }
  if (meta.image && !/^(\/(?!\/)|https:\/\/)/.test(meta.image)) { throw new Error(file + ": image is a path of the site or an https address, not " + meta.image); }
  const page = md.render(body, file, linker(""), { titled: false });
  for (const target of md.targets(body)) {
    if (target.startsWith("#") && !page.ids.has(target.slice(1))) { throw new Error(file + ": links to " + target + ", which is no heading in it"); }
  }
  return {
    file,
    slug,
    title: meta.title,
    date,
    updated,
    summary: meta.summary,
    kind: meta.kind,
    author: meta.author || null,
    tags,
    image: meta.image || null,
    url: "/news/" + slug + "/",
    html: page.html,
    feedHtml: md.render(body, file, linker(SITE), { titled: false }).html,
  };
}

// every item, newest first, the newer of one moment's items by name
function load(dir) {
  const items = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort().reverse().map((f) => item(dir, f));
  items.sort((a, b) => (a.date.at < b.date.at ? 1 : a.date.at > b.date.at ? -1 : 0));
  const seen = new Set();
  for (const it of items) {
    if (seen.has(it.slug)) { throw new Error(it.file + ": another item takes /news/" + it.slug + "/"); }
    seen.add(it.slug);
  }
  return items;
}

// a day as people read it, as 12 december 2026
function readable(date) {
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const [y, m, d] = date.split("-").map(Number);
  return d + " " + months[m - 1] + " " + y;
}

function absolute(url) {
  return /^https?:/.test(url) ? url : SITE + url;
}

// the head, header and footer every news page shares, around what the page
// adds to the head and its body
function shell(head, body) {
  return `<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
${head}
        <meta name="theme-color" content="#000000" />
        <link rel="alternate" type="application/atom+xml" href="/news/feed.xml" title="mach news" />
        <link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt" />
        <link rel="icon" type="image/svg+xml" href="/assets/mach-tile.svg" />
        <link rel="icon" type="image/png" sizes="32x32" href="/assets/mach_32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/assets/mach_16.png" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Courier+Prime:ital,wght@0,400;0,700;1,400&display=swap" />
        <link rel="stylesheet" href="/nav.css" />
        <link rel="stylesheet" href="/style.css" />
    </head>
    <body>
        <svg style="display: none" aria-hidden="true">
            <symbol id="mark" viewBox="0 0 64 64">
                <path d="M48.27 23.49 L6.00 0.32 L6.00 8.88 L44.66 30.06 A11.5 11.5 0 0 1 48.27 23.49 Z M48.27 40.51 L6.00 63.68 L6.00 55.12 L44.66 33.94 A11.5 11.5 0 0 0 48.27 40.51 Z" />
                <circle cx="56" cy="32" r="5.5" />
            </symbol>
            <symbol id="icon-arrow" viewBox="0 0 24 24">
                <path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2"></path>
            </symbol>
        </svg>

        <nav class="nav">
            <div class="nav-inner">
                <a href="/" class="brand">
                    <svg class="mark" aria-hidden="true"><use href="#mark" /></svg>
                    <span>mach</span>
                </a>
                <div class="nav-links">
                    <a href="/docs/">docs</a>
                    <a href="/playground/">playground</a>
                    <a href="/ecosystem/">ecosystem</a>
                    <a href="/performance/">performance</a>
                    <a href="/news/" aria-current="page">news</a>
                    <a href="${REPO}/blob/main/CHANGELOG.md" target="_blank" rel="noopener" class="nav-extra">changelog</a>
                    <div class="nav-icons">
                        <a href="https://discord.com/invite/dfWG9NhGj7" target="_blank" rel="noopener" class="nav-icon" aria-label="Mach on Discord" title="Discord">
                            <svg aria-hidden="true"><use href="/assets/icons.svg#discord" /></svg>
                        </a>
                        <a href="${REPO}" target="_blank" rel="noopener" class="nav-icon" aria-label="Mach on GitHub" title="GitHub">
                            <svg aria-hidden="true"><use href="/assets/icons.svg#github" /></svg>
                        </a>
                    </div>
                </div>
            </div>
        </nav>

        <div class="page" tabindex="-1" autofocus>
${body}

            <footer class="bar">
                <div class="wrap bar-inner">
                    <span class="bar-brand"><svg class="mark" aria-hidden="true"><use href="#mark" /></svg>mach</span>
                    <span class="bar-links">
                        <a href="/docs/">docs</a>
                        <a href="/playground/">playground</a>
                        <a href="/ecosystem/">ecosystem</a>
                        <a href="/performance/">performance</a>
                        <a href="/news/">news</a>
                        <a href="${REPO}" target="_blank">github</a>
                        <a href="https://discord.com/invite/dfWG9NhGj7" target="_blank">discord</a>
                        <a href="${REPO}/releases" target="_blank">releases</a>
                    </span>
                    <span>&copy; 2026 Briar Systems LLC · MIT License</span>
                </div>
            </footer>
        </div>
    </body>
</html>
`;
}

// the tags a page is shared by: its title, description and image under open
// graph and twitter's names
function sharing({ type, title, description, url, image, wide }) {
  return [
    `        <meta property="og:type" content="${type}" />`,
    `        <meta property="og:site_name" content="mach" />`,
    `        <meta property="og:title" content="${esc(title)}" />`,
    `        <meta property="og:description" content="${esc(description)}" />`,
    `        <meta property="og:url" content="${esc(url)}" />`,
    `        <meta property="og:image" content="${esc(absolute(image))}" />`,
    `        <meta name="twitter:card" content="${wide ? "summary_large_image" : "summary"}" />`,
    `        <meta name="twitter:title" content="${esc(title)}" />`,
    `        <meta name="twitter:description" content="${esc(description)}" />`,
    `        <meta name="twitter:image" content="${esc(absolute(image))}" />`,
  ].join("\n");
}

// the line over an item's title: its kind and its day
function dateline(it) {
  return `<span class="news-kind">${it.kind}</span><time datetime="${it.date.written}">${readable(it.date.day)}</time>`;
}

// one item as the lists show it
function entry(it, heading) {
  return `                    <article class="news-item">
                        <p class="news-dateline">${dateline(it)}</p>
                        <${heading} class="news-item-title"><a href="${it.url}">${esc(it.title)}</a></${heading}>
                        <p class="news-summary">${esc(it.summary)}</p>
                    </article>`;
}

// the list: every item, or one kind's
function list(items, kind) {
  const shown = kind ? items.filter((it) => it.kind === kind) : items;
  const url = kind ? "/news/kind/" + kind + "/" : "/news/";
  const title = kind ? "mach news: " + KINDS[kind] : "mach news";
  const description = kind
    ? "Every Mach " + (kind === "release" ? "release announcement" : "article") + ", newest first."
    : "News from the Mach programming language: release announcements, technical writeups and design pieces.";
  const chip = (to, label, on) => `<a class="eco-chip" href="${to}"${on ? ' aria-current="true"' : ""}>${label}</a>`;
  const chips = [chip("/news/", "all", !kind)].concat(Object.keys(KINDS).map((k) => chip("/news/kind/" + k + "/", KINDS[k], k === kind))).join("\n                            ");
  const head = [
    `        <title>${esc(title)}</title>`,
    `        <meta name="description" content="${esc(description)}" />`,
    // an empty list is not one to find in search
    shown.length ? `        <link rel="canonical" href="${SITE}${url}" />` : `        <meta name="robots" content="noindex" />`,
    sharing({ type: "website", title, description, url: SITE + url, image: IMAGE, wide: false }),
  ].join("\n");
  const body = `            <main class="news">
                <section class="wrap news-wrap" aria-labelledby="news-title">
                    <header class="news-head">
                        <div class="section-head">
                            <p class="label">news</p>
                            <h1 id="news-title" class="news-title">${kind ? KINDS[kind][0].toUpperCase() + KINDS[kind].slice(1) : "News"}</h1>
                        </div>
                        <div class="news-head-links">
                            <nav class="news-kinds" aria-label="Filter by kind">
                            ${chips}
                            </nav>
                            <a class="more more-muted" href="/news/feed.xml">atom feed</a>
                        </div>
                    </header>
                    <div class="news-list">
${shown.length ? shown.map((it) => entry(it, "h2")).join("\n") : '                    <p class="prose">Nothing here yet.</p>'}
                    </div>
                </section>
            </main>`;
  return shell(head, body);
}

// the article's structured data, for search engines
function ld(it) {
  const author = it.author ? { "@type": "Person", name: it.author } : { "@type": "Organization", name: PUBLISHER, url: SITE + "/" };
  const data = {
    "@context": "https://schema.org",
    "@type": it.kind === "release" ? "NewsArticle" : "Article",
    headline: it.title,
    description: it.summary,
    datePublished: it.date.written,
    dateModified: it.updated.written,
    author,
    publisher: { "@type": "Organization", name: PUBLISHER, url: SITE + "/", logo: { "@type": "ImageObject", url: SITE + "/assets/mach_512.png" } },
    image: absolute(it.image || IMAGE),
    mainEntityOfPage: SITE + it.url,
    url: SITE + it.url,
  };
  if (it.tags.length) { data.keywords = it.tags.join(", "); }
  // a < in a string would let the text close the script
  return JSON.stringify(data, null, 2).replace(/</g, "\\u003c").split("\n").map((l) => "        " + l).join("\n");
}

// one item's page, with the items either side of it
function article(it, newer, older) {
  const head = [
    `        <title>${esc(it.title)} · mach news</title>`,
    `        <meta name="description" content="${esc(it.summary)}" />`,
    `        <link rel="canonical" href="${SITE}${it.url}" />`,
    sharing({ type: "article", title: it.title, description: it.summary, url: SITE + it.url, image: it.image || IMAGE, wide: !!it.image }),
    `        <meta property="article:published_time" content="${it.date.written}" />`,
    `        <meta property="article:modified_time" content="${it.updated.written}" />`,
    it.tags.map((t) => `        <meta property="article:tag" content="${esc(t)}" />`).join("\n"),
    `        <script type="application/ld+json">\n${ld(it)}\n        </script>`,
  ].filter((l) => l !== "").join("\n");
  const step = (cls, label, to) => (to
    ? `<a class="news-step ${cls}" href="${to.url}" rel="${cls === "older" ? "prev" : "next"}"><span class="news-step-label">${label}</span><span class="news-step-title">${esc(to.title)}</span></a>`
    : "<span></span>");
  const byline = [it.author ? "by " + esc(it.author) : null, it.updated.day !== it.date.day ? `updated <time datetime="${it.updated.written}">${readable(it.updated.day)}</time>` : null].filter(Boolean);
  const tags = it.tags.length ? `\n                        <ul class="news-tags" aria-label="Tags">${it.tags.map((t) => `<li class="chip">${esc(t)}</li>`).join("")}</ul>` : "";
  const body = `            <main class="news">
                <article class="wrap news-article">
                    <header class="news-article-head">
                        <p class="news-dateline"><a href="/news/">news</a><span class="news-sep">/</span>${dateline(it)}</p>
                        <h1 class="news-title">${esc(it.title)}</h1>
                        <p class="lede">${esc(it.summary)}</p>${byline.length ? `\n                        <p class="note">${byline.join(" · ")}</p>` : ""}${tags}
                    </header>
                    <div class="news-body">
${it.html}
                    </div>
                    <nav class="news-steps" aria-label="More news">${step("older", "Older", older)}${step("newer", "Newer", newer)}</nav>
                </article>
            </main>`;
  return shell(head, body);
}

// an atom feed of every item, its whole text in each entry. its time is its
// newest item's, so the same items always make the same feed
function feed(items) {
  const updated = items.reduce((max, it) => (it.updated.at > max ? it.updated.at : max), "1970-01-01T00:00:00Z");
  const entries = items.map((it) => `  <entry>
    <id>${SITE}${it.url}</id>
    <title>${esc(it.title)}</title>
    <link rel="alternate" type="text/html" href="${SITE}${it.url}"/>
    <published>${it.date.at}</published>
    <updated>${it.updated.at}</updated>
    <author><name>${esc(it.author || PUBLISHER)}</name></author>
    <category term="${it.kind}"/>
${it.tags.map((t) => `    <category term="${esc(t)}"/>`).join("\n")}${it.tags.length ? "\n" : ""}    <summary>${esc(it.summary)}</summary>
    <content type="html">${esc(it.feedHtml)}</content>
  </entry>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${SITE}/news/</id>
  <title>mach news</title>
  <subtitle>Release announcements, technical writeups and design pieces from the Mach programming language.</subtitle>
  <link rel="self" type="application/atom+xml" href="${SITE}/news/feed.xml"/>
  <link rel="alternate" type="text/html" href="${SITE}/news/"/>
  <icon>${SITE}/assets/mach_64.png</icon>
  <updated>${updated}</updated>
  <author><name>${PUBLISHER}</name></author>
${entries}
</feed>
`;
}

// the items the home page shows: the newest, with the last place kept for the
// newest article, which releases would otherwise push out within days
function latest(items) {
  const newest = items.slice(0, LATEST);
  const article = items.find((it) => it.kind === "article");
  if (!article || newest.includes(article)) { return newest; }
  return [...newest.slice(0, LATEST - 1), article];
}

// the home page's news: the latest items between its markers, or nothing
// there when there are none
function home(html, items) {
  const open = html.indexOf(HOME_OPEN);
  const close = html.indexOf(HOME_CLOSE);
  if (open < 0 || close < open) { throw new Error("the home page holds no `" + HOME_OPEN + "` ... `" + HOME_CLOSE + "` for its news"); }
  const shown = latest(items);
  const section = shown.length ? `
                <section class="section wrap news-latest" aria-labelledby="news-latest-title">
                    <div class="showcase-head">
                        <div class="section-head">
                            <p class="label">news</p>
                            <h2 id="news-latest-title">Latest</h2>
                        </div>
                        <a href="/news/" class="more">all news <svg aria-hidden="true"><use href="#icon-arrow" /></svg></a>
                    </div>
                    <div class="news-list news-list-latest">
${shown.map((it) => entry(it, "h3").replace(/^ {4}/gm, "        ")).join("\n")}
                    </div>
                </section>
                ` : "";
  return html.slice(0, open + HOME_OPEN.length) + section + html.slice(close);
}

// every page of the news into out, the public directory, and its newest items
// into out's home page
function build(dir, out) {
  const items = load(dir);
  const news = path.join(out, "news");
  fs.rmSync(news, { recursive: true, force: true });
  fs.mkdirSync(news, { recursive: true });
  fs.writeFileSync(path.join(news, "index.html"), list(items, null));
  for (const kind of Object.keys(KINDS)) {
    fs.mkdirSync(path.join(news, "kind", kind), { recursive: true });
    fs.writeFileSync(path.join(news, "kind", kind, "index.html"), list(items, kind));
  }
  items.forEach((it, n) => {
    fs.mkdirSync(path.join(news, it.slug), { recursive: true });
    fs.writeFileSync(path.join(news, it.slug, "index.html"), article(it, items[n - 1] || null, items[n + 1] || null));
  });
  fs.writeFileSync(path.join(news, "feed.xml"), feed(items));
  const index = path.join(out, "index.html");
  fs.writeFileSync(index, home(fs.readFileSync(index, "utf8"), items));
  return items;
}

if (require.main === module) {
  const dir = path.resolve(process.argv[2] || path.join(ROOT, "news"));
  const out = path.resolve(process.argv[3] || path.join(ROOT, "public"));
  try {
    const items = build(dir, out);
    console.log(`built ${items.length} news item${items.length === 1 ? "" : "s"} into ${path.join(out, "news")}`);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { build, load, item, front, feed, home, KINDS, SITE, HOME_OPEN, HOME_CLOSE };
