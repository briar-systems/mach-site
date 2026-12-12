// the markdown the site's pages are written in, and the one renderer for it:
// mach's guide (build-docs.js) and the news (build-news.js) both go through
// here, each with its own rule for where a link may point. headings,
// paragraphs, fenced code highlighted by its language, lists, pipe tables and
// a quote that opens with a bold label as a callout. anything else is a
// mistake in the source and is refused
"use strict";

const path = require("node:path");
const highlight = require(path.resolve(__dirname, "..", "..", "public", "assets", "highlight.js"));

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// a heading's anchor: its text in lowercase, words joined by dashes
function slug(text) {
  return text.toLowerCase().replace(/`/g, "").replace(/[^a-z0-9$]+/g, "-").replace(/^-+|-+$/g, "");
}

// text outside links: code spans as written, then bold and emphasis
function spans(text) {
  let out = "";
  for (const part of text.split(/(`[^`]+`)/)) {
    if (part.length > 1 && part[0] === "`" && part[part.length - 1] === "`") {
      out += "<code>" + esc(part.slice(1, -1)) + "</code>";
      continue;
    }
    out += esc(part)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  }
  return out;
}

// inline markdown: links first, since a link's text may hold a code span and a
// code span may hold a bracket, then everything between them
function inline(text, at) {
  const link = /\[((?:`[^`]*`|[^\]`])+)\]\(([^)\s]+)\)/g;
  // a code span's own brackets never open a link
  const coded = [];
  for (const m of text.matchAll(/`[^`]+`/g)) { coded.push([m.index, m.index + m[0].length]); }
  const inCode = (at) => coded.some(([a, b]) => at > a && at < b);
  let out = "";
  let from = 0;
  for (const m of text.matchAll(link)) {
    if (inCode(m.index)) { continue; }
    const to = at.href(m[2], at.where);
    out += spans(text.slice(from, m.index));
    out += '<a href="' + esc(to) + '"' + (/^https?:/.test(to) ? ' target="_blank" rel="noopener"' : "") + ">" + spans(m[1]) + "</a>";
    from = m.index + m[0].length;
  }
  return out + spans(text.slice(from));
}

function code(lang, text) {
  let body = esc(text);
  if (lang === "mach") { body = highlight.tokenize(text); }
  else if (lang === "toml") { body = highlight.toml(text); }
  return '<pre class="code"><code>' + body + "</code></pre>";
}

function cells(row) {
  return row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

// one page's markdown as html. href(target, where) is the address a link is
// served at, or throws when the source may not link there. a titled page opens
// with its # title and the paragraph under it, its lead, which are returned
// apart from the body. an untitled one, whose title is kept elsewhere, holds
// no # heading
function render(markdown, where, href, { titled = true } = {}) {
  const at = { where, href };
  const lines = markdown.replace(/\r/g, "").split("\n");
  const out = [];
  const headings = [];
  const ids = new Set();
  let title = null;
  let lead = null;
  let i = 0;
  const blank = (l) => l.trim() === "";
  const starts = (l) => /^(#{1,4} |```|> |[-*] |\d+\. |\|)/.test(l);

  function list(indent) {
    const ordered = /^\s*\d+\. /.test(lines[i]);
    const marker = ordered ? /^\s*\d+\. / : /^\s*[-*] /;
    const items = [];
    while (i < lines.length && marker.test(lines[i]) && lines[i].search(/\S/) === indent) {
      let text = lines[i].replace(marker, "");
      i++;
      let nested = "";
      while (i < lines.length && !blank(lines[i]) && lines[i].search(/\S/) > indent) {
        if (/^\s*([-*]|\d+\.) /.test(lines[i])) { nested += list(lines[i].search(/\S/)); }
        else { text += " " + lines[i].trim(); i++; }
      }
      items.push("<li>" + inline(text, at) + nested + "</li>");
    }
    return (ordered ? "<ol>" : "<ul>") + items.join("") + (ordered ? "</ol>" : "</ul>");
  }

  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    const h = /^(#{1,4}) (.+)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const text = h[2].trim();
      if (level === 1) {
        if (!titled) { throw new Error(where + ": the title is kept apart from the text, which holds no # heading"); }
        if (title !== null) { throw new Error(where + ": a page has one # heading"); }
        title = text;
      } else {
        const id = slug(text);
        if (ids.has(id)) { throw new Error(where + ": two headings read `" + text + "`"); }
        ids.add(id);
        if (level <= 3) { headings.push({ id, text: text.replace(/`/g, ""), level }); }
        out.push("<h" + level + ' id="' + id + '">' + inline(text, at) + "</h" + level + ">");
      }
      i++;
    } else if (line.startsWith("```")) {
      // the language, and on mach what the guide's readme lets a fence say of
      // the block: `fragment`, or `error <text>` when the compiler refuses it
      const fence = /^(\S*)(?:\s+(\S+)(?:\s+(.+))?)?$/.exec(line.slice(3).trim());
      const [, lang, mark, expect] = fence;
      const marked = mark === undefined || (lang === "mach" && ((mark === "fragment" && !expect) || (mark === "error" && expect)));
      if (!marked) {
        throw new Error(where + ": a code block opens with its language, and a mach block may add `fragment` or `error <text>`: " + line);
      }
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) { body.push(lines[i]); i++; }
      if (i === lines.length) { throw new Error(where + ": a code block is never closed"); }
      i++;
      out.push(code(lang, body.join("\n")));
    } else if (line.startsWith("> ")) {
      const quoted = [];
      while (i < lines.length && lines[i].startsWith(">")) { quoted.push(lines[i].replace(/^> ?/, "")); i++; }
      const m = /^\*\*([^*]+?):?\*\*:?\s*(.*)$/.exec(quoted.join(" "));
      // a quote with no bold label is the same callout, unlabelled
      if (m) { out.push('<div class="callout note"><span class="callout-label">' + esc(m[1]) + "</span><p>" + inline(m[2], at) + "</p></div>"); }
      else { out.push('<div class="callout note"><p>' + inline(quoted.join(" "), at) + "</p></div>"); }
    } else if (/^\s*([-*]|\d+\.) /.test(line)) {
      out.push(list(line.search(/\S/)));
    } else if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) { rows.push(lines[i]); i++; }
      if (rows.length < 2 || !/^\|[\s:|-]+\|$/.test(rows[1].trim())) { throw new Error(where + ": a table needs a header row and a rule under it"); }
      const head = cells(rows[0]).map((c) => "<th>" + inline(c, at) + "</th>").join("");
      const body = rows.slice(2).map((r) => "<tr>" + cells(r).map((c) => "<td>" + inline(c, at) + "</td>").join("") + "</tr>").join("\n");
      out.push('<div class="table-wrap"><table>\n<thead><tr>' + head + "</tr></thead>\n<tbody>\n" + body + "\n</tbody>\n</table></div>");
    } else {
      const para = [];
      while (i < lines.length && !blank(lines[i]) && !starts(lines[i])) { para.push(lines[i].trim()); i++; }
      const text = para.join(" ");
      // the paragraph under the title is the page's lead
      if (titled && lead === null && out.length === 0) { lead = text; }
      else { out.push("<p>" + inline(text, at) + "</p>"); }
    }
  }
  if (titled && title === null) { throw new Error(where + ": a page opens with its # title"); }
  if (titled && lead === null) { throw new Error(where + ": a page's title is followed by its lead paragraph"); }
  return { title, lead, leadHtml: lead === null ? null : inline(lead, at), html: out.join("\n\n"), headings, ids };
}

// every link target in markdown prose, outside its code
function targets(markdown) {
  const prose = markdown.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]+`/g, "");
  return Array.from(prose.matchAll(/\]\(([^)\s]+)\)/g), (m) => m[1]);
}

module.exports = { render, targets, esc, slug };
