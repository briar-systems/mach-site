// a TextMate grammar run over a listing, rendered with the site's token
// classes. it covers what mach-vscode's mirl and masc grammars use: match,
// begin and end rules, captures with their own patterns, repository includes
// and a leading \G. lines are matched one at a time, as TextMate does.
(function () {
  "use strict";

  // a scope's class is the one its longest listed prefix names. a scope with
  // none takes the class of the rule around it
  const CLASSES = [
    ["comment", "cmt"],
    ["string", "str"],
    ["constant.character", "str"],
    ["constant.numeric", "num"],
    ["constant.language", "kw"],
    ["keyword.control.directive", "deco"],
    ["keyword.operator", ""],
    ["keyword", "kw"],
    ["storage.modifier.secret", "ct"],
    ["storage.type.primitive", "type"],
    ["storage.type.vector", "type"],
    ["storage", "kw"],
    ["support.function.builtin", "kw"],
    ["entity.name.type", "type"],
    ["entity.name.function.decorator", "deco"],
    ["entity.other.attribute-name", "deco"],
    ["entity.name", "fn"],
  ];

  function classOf(scope) {
    let best = null;
    for (const entry of CLASSES) {
      if ((scope === entry[0] || scope.startsWith(entry[0] + ".")) && (!best || entry[0].length > best[0].length)) { best = entry; }
    }
    return best ? best[1] : null;
  }

  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // a pattern as a RegExp, compiled once. \G anchors it where the last match ended
  function compiled(cache, source) {
    let re = cache.get(source);
    if (!re) {
      const anchored = source.startsWith("\\G");
      re = new RegExp(anchored ? source.slice(2) : source, anchored ? "dy" : "dg");
      re.anchored = anchored;
      cache.set(source, re);
    }
    return re;
  }

  // a rule's patterns with every include resolved, as match and begin rules
  function flatten(grammar, patterns, out, seen) {
    for (const p of patterns || []) {
      if (p.include) {
        const target = grammar.repository[p.include.slice(1)];
        if (target && !seen.has(target)) {
          seen.add(target);
          if (target.match || target.begin) { out.push(target); } else { flatten(grammar, target.patterns, out, seen); }
        }
      } else if (p.match || p.begin) {
        out.push(p);
      } else {
        flatten(grammar, p.patterns, out, seen);
      }
    }
    return out;
  }

  function create(grammar) {
    const cache = new Map();
    const flat = new Map();
    const rulesOf = (owner) => {
      let rules = flat.get(owner);
      if (!rules) { rules = flatten(grammar, owner.patterns, [], new Set()); flat.set(owner, rules); }
      return rules;
    };

    function exec(source, line, pos, anchor) {
      const re = compiled(cache, source);
      if (re.anchored && pos !== anchor) { return null; }
      re.lastIndex = pos;
      return re.exec(line);
    }

    function paint(classes, from, to, cls) {
      if (!cls) { return; }
      for (let i = from; i < to; i++) { classes[i] = cls; }
    }

    // a match's capture groups, each painted with its scope or tokenized by
    // its own patterns
    function capture(classes, m, captures) {
      if (!captures) { return; }
      for (const n of Object.keys(captures)) {
        const span = m.indices[Number(n)];
        if (!span || span[0] === span[1]) { continue; }
        const cap = captures[n];
        if (cap.name) { paint(classes, span[0], span[1], classOf(cap.name)); }
        if (cap.patterns) {
          const inner = line(m.input.slice(span[0], span[1]), [{ rule: cap, at: -1 }]);
          for (let i = 0; i < inner.classes.length; i++) { if (inner.classes[i]) { classes[span[0] + i] = inner.classes[i]; } }
        }
      }
    }

    // one line's class per character, from the open begin rules `stack`,
    // which the line leaves as it finds them at its end. each entry is
    // { rule, at }, `at` being where on its line an empty begin matched
    function line(text, stack) {
      const classes = new Array(text.length).fill(null);
      let pos = 0;
      let anchor = 0;
      while (pos <= text.length) {
        const top = stack[stack.length - 1].rule;
        let best = null;
        if (top.end) {
          const m = exec(top.end, text, pos, anchor);
          if (m) { best = { m, end: true }; }
        }
        for (const r of rulesOf(top)) {
          const m = exec(r.match || r.begin, text, pos, anchor);
          if (m && (!best || m.index < best.m.index)) { best = { m, rule: r }; }
        }
        const around = stack.map((e) => (e.rule.name ? classOf(e.rule.name) : null)).filter(Boolean).pop() || null;
        const until = best ? best.m.index : text.length;
        paint(classes, pos, until, around);
        if (!best) { break; }
        const m = best.m;
        let looped = false;
        const stop = m.index + m[0].length;
        if (best.end) {
          paint(classes, m.index, stop, around);
          capture(classes, m, top.endCaptures || top.captures);
          const opened = stack.pop();
          looped = m[0].length === 0 && opened.at === pos;
        } else {
          const r = best.rule;
          paint(classes, m.index, stop, r.name ? classOf(r.name) || around : around);
          capture(classes, m, r.begin ? r.beginCaptures || r.captures : r.captures);
          if (r.begin) { stack.push({ rule: r, at: m[0].length === 0 ? pos : -1 }); }
        }
        // an empty match that opened or closed nothing, or closed what an
        // empty match opened, would match again here
        if (looped || (stop === pos && !best.end && !best.rule.begin)) {
          pos++;
          anchor = -1;
        } else {
          pos = stop;
          anchor = stop;
        }
      }
      return { classes, stack };
    }

    // the text as html, each run of one class in a span
    function highlight(text) {
      const stack = [{ rule: grammar, at: -1 }];
      return text.split("\n").map((t) => {
        const classes = line(t, stack).classes;
        let out = "";
        let i = 0;
        while (i < t.length) {
          let j = i + 1;
          while (j < t.length && classes[j] === classes[i]) { j++; }
          out += classes[i] ? '<span class="' + classes[i] + '">' + esc(t.slice(i, j)) + "</span>" : esc(t.slice(i, j));
          i = j;
        }
        return out;
      }).join("\n");
    }

    return { highlight };
  }

  const api = { create, classOf };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    self.machTextmate = api;
  }
})();
