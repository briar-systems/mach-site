// progressive enhancement for /performance/. the server renders the complete
// page for the query string so every link works without javascript. this
// script reads the embedded snapshot json and updates the overview, run
// summary and benchmark tables in place while keeping the query string synced.
(function () {
  "use strict";

  var DETAIL_SCALE_MAX = 3.0;
  var SYS_NAMES = { linux: "Linux", darwin: "macOS", windows: "Windows", freebsd: "FreeBSD" };
  var ARCH_NAMES = { x86_64: "x86-64", aarch64: "Arm64", riscv64: "RISC-V 64" };
  var TIER_TITLES = { workload: "Real workloads", codegen: "Code generation" };
  var TIER_PROSE = {
    workload: "Full workloads such as parsing, regex matching, compression and simulation, written idiomatically in each language and built at release settings.",
    codegen: "Identical low-level kernels in every language with matching algorithms and memory layouts, isolating compiler code generation from libraries and idioms.",
  };
  var TIER_SHORT = {
    workload: "Idiomatic whole-program workloads built at release settings.",
    codegen: "Identical kernels in every language to isolate compiler codegen.",
  };

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) { node.className = cls; }
    if (text != null) { node.textContent = text; }
    return node;
  }

  function formatTarget(target) {
    var idx = target.indexOf("-");
    if (idx < 0) { return target; }
    var sys = target.slice(0, idx);
    var arch = target.slice(idx + 1);
    return (SYS_NAMES[sys] || sys) + " " + (ARCH_NAMES[arch] || arch);
  }

  function tierTitle(tier) { return TIER_TITLES[tier] || tier; }
  function tierProse(tier) { return TIER_PROSE[tier] || ""; }
  function tierShort(tier) { return TIER_SHORT[tier] || ""; }

  // rounds half up as the server's text.put_fixed does, so both renderings print the same digits
  function fixed(v, places) {
    var scale = Math.pow(10, places);
    return (Math.floor(Math.max(v, 0) * scale + 0.5) / scale).toFixed(places);
  }

  function formatRatio(v) { return fixed(v, 2) + "x"; }

  function formatTime(ns) {
    if (ns === -1) { return "n/a"; }
    if (ns == null || ns <= 0) { return "-"; }
    // three significant figures, as the server's text.put_duration prints
    var units = [" ns", " us", " ms", " s"];
    var v = ns;
    var u = 0;
    for (; v >= 999.5 && u < units.length - 1; u++) { v /= 1000; }
    return fixed(v, v >= 99.95 ? 0 : v >= 9.995 ? 1 : 2) + units[u];
  }

  function labelDiffers(col) {
    return col.label && col.label.toLowerCase() !== col.title.toLowerCase();
  }

  function shortLabel(col) {
    return labelDiffers(col) ? col.label : col.variant;
  }

  function colKey(col) { return col.lang + ":" + col.variant; }

  function niceAxisMax(m) {
    if (m <= 1.35) { return 1.5; }
    if (m <= 1.85) { return 2.0; }
    if (m <= 2.35) { return 2.5; }
    if (m <= 2.85) { return 3.0; }
    if (m <= 3.85) { return 4.0; }
    return Math.ceil(m);
  }

  function kernelInRun(run, k) {
    for (var i = 0; i < run.cols.length; i++) {
      if (run.cols[i].ns[k] !== null) { return true; }
    }
    return false;
  }

  function pairMean(data, run, ci, bi, tier, groupIdx) {
    var sum = 0;
    var n = 0;
    var total = 0;
    var a = run.cols[ci].ns;
    var b = run.cols[bi].ns;
    for (var k = 0; k < data.kernels.length; k++) {
      var kern = data.kernels[k];
      if (tier && kern.tier !== tier) { continue; }
      if (groupIdx != null && kern.group !== groupIdx) { continue; }
      if (!kernelInRun(run, k)) { continue; }
      total++;
      if (a[k] > 0 && b[k] > 0) {
        if (ci !== bi) { sum += Math.log(a[k] / b[k]); }
        n++;
      }
    }
    var value = 0;
    if (n > 0) { value = ci === bi ? 1.0 : Math.exp(sum / n); }
    return { value: value, n: n, total: total };
  }

  function langColumnInRun(data, run, lang, tier) {
    var refIdx = run.ref;
    if (run.cols[refIdx] && run.cols[refIdx].lang === lang) { return refIdx; }
    var best = -1;
    var bestVal = Infinity;
    for (var c = 0; c < run.cols.length; c++) {
      if (run.cols[c].lang !== lang) { continue; }
      var m = pairMean(data, run, c, refIdx, tier, null);
      if (m.n > 0 && m.value < bestVal) {
        best = c;
        bestVal = m.value;
      } else if (best < 0) {
        best = c;
      }
    }
    return best;
  }

  // a language's place left to right: data.langs comes in the server's order, compare.LANG_ORDER
  function langRank(data, lang) {
    for (var i = 0; i < data.langs.length; i++) {
      if (data.langs[i].lang === lang) { return i; }
    }
    return data.langs.length;
  }

  // the base first, its language's other variants next, then the rest in language order
  function orderedCols(data, run, baseIdx) {
    var baseLang = run.cols[baseIdx].lang;
    var same = [];
    var rest = [];
    for (var c = 0; c < run.cols.length; c++) {
      if (c === baseIdx) { continue; }
      (run.cols[c].lang === baseLang ? same : rest).push(c);
    }
    rest.sort(function (a, b) {
      return langRank(data, run.cols[a].lang) - langRank(data, run.cols[b].lang) || a - b;
    });
    return [baseIdx].concat(same, rest);
  }

  function colsBySpeed(data, run, baseIdx, tier) {
    var items = run.cols.map(function (_, idx) {
      return { idx: idx, mean: pairMean(data, run, idx, baseIdx, tier, null) };
    });
    items.sort(function (a, b) {
      if (a.mean.n > 0 && b.mean.n === 0) { return -1; }
      if (a.mean.n === 0 && b.mean.n > 0) { return 1; }
      if (a.mean.n > 0 && b.mean.n > 0 && a.mean.value !== b.mean.value) {
        return a.mean.value - b.mean.value;
      }
      return a.idx - b.idx;
    });
    return items;
  }

  function distinctField(runs, key) {
    var seen = {};
    var out = [];
    runs.forEach(function (r) {
      if (r[key] && !seen[r[key]]) {
        seen[r[key]] = true;
        out.push(r[key]);
      }
    });
    return out;
  }

  function buildQuery(data, state) {
    var params = new URLSearchParams();
    if (state.run) { params.set("run", state.run); }
    if (state.tier && state.tier !== data.defaults.tier) { params.set("tier", state.tier); }
    if (state.level && state.level !== data.defaults.level) { params.set("level", state.level); }
    if (state.mode && state.mode !== data.defaults.mode) { params.set("mode", state.mode); }
    if (state.ref) { params.set("ref", state.ref); }
    var s = params.toString();
    return s ? "?" + s : "";
  }

  function detectPlatformSync() {
    var p = (
      (navigator.userAgentData && navigator.userAgentData.platform) ||
      navigator.platform ||
      navigator.userAgent ||
      ""
    ).toLowerCase();
    var ua = (navigator.userAgent || "").toLowerCase();
    var os = p.indexOf("win") > -1 ? "windows"
      : p.indexOf("mac") > -1 ? "darwin"
      : p.indexOf("freebsd") > -1 ? "freebsd"
      : "linux";
    var arch = "";
    if (/arm64|aarch64/.test(ua) || /arm64|aarch64/.test(p)) { arch = "aarch64"; }
    else if (/riscv64/.test(ua) || /riscv64/.test(p)) { arch = "riscv64"; }
    else if (os !== "darwin" && /x86_64|x86-64|win64|wow64|x64|amd64/.test(ua + " " + p)) { arch = "x86_64"; }
    return { os: os, arch: arch };
  }

  function pickForPlatform(runs, plat) {
    if (plat.arch) {
      var exact = runs.find(function (r) { return r.target === plat.os + "-" + plat.arch; });
      if (exact) { return exact; }
    }
    var byOs = runs.find(function (r) { return r.target.indexOf(plat.os + "-") === 0; });
    if (byOs) { return byOs; }
    return runs.find(function (r) { return r.target === "linux-x86_64"; }) || runs[0];
  }

  function start(root, data) {
    var levels = distinctField(data.runs, "level");
    var modes = distinctField(data.runs, "mode");
    var overviewHost = root.querySelector("#perf-overview");
    var runHost = root.querySelector("#run");
    if (!overviewHost || !runHost) { return; }
    // the server's note, kept across redraws
    var note = overviewHost.querySelector(".perf-ov-note");

    var state = {
      tier: data.defaults.tier,
      level: data.defaults.level,
      mode: data.defaults.mode,
      run: "",
      ref: "",
      benchTier: "all",
      benchGroup: "all",
      sort: "suite",
      display: "both",
    };
    var userPickedRun = false;

    function syncFromLocation() {
      var params = new URLSearchParams(location.search || "");
      var tier = params.get("tier") || data.defaults.tier;
      state.tier = data.tiers.indexOf(tier) >= 0 ? tier : data.defaults.tier;
      var level = params.get("level") || data.defaults.level;
      state.level = (level === "all" || levels.indexOf(level) >= 0) ? level : data.defaults.level;
      var mode = params.get("mode") || data.defaults.mode;
      state.mode = modes.indexOf(mode) >= 0 ? mode : data.defaults.mode;

      var wantRun = params.get("run") || "";
      var wantTarget = params.get("target") || "";
      var picked = data.runs.find(function (r) { return r.name === wantRun; });
      if (picked) {
        userPickedRun = true;
        if (!params.get("level") && !matchesFilter(picked)) { state.level = picked.level; }
      } else if (wantTarget) {
        userPickedRun = true;
        picked = data.runs.find(function (r) { return matchesFilter(r) && r.target === wantTarget; })
          || data.runs.find(function (r) { return r.target === wantTarget; });
      }
      if (!picked) {
        var matching = data.runs.filter(matchesFilter);
        picked = pickForPlatform(matching.length ? matching : data.runs, detectPlatformSync());
      }
      state.run = picked.name;
      var wantRef = params.get("ref") || "";
      var hasRef = picked.cols.some(function (c) { return colKey(c) === wantRef; });
      state.ref = hasRef && wantRef !== colKey(picked.cols[picked.ref]) ? wantRef : "";
    }

    function matchesFilter(run) {
      if (state.level && state.level !== "all" && run.level !== state.level) { return false; }
      if (state.mode && run.mode !== state.mode) { return false; }
      return true;
    }

    function currentRun() {
      return data.runs.find(function (r) { return r.name === state.run; }) || data.runs[0];
    }

    function currentBaseIndex(run) {
      if (state.ref) {
        for (var i = 0; i < run.cols.length; i++) {
          if (colKey(run.cols[i]) === state.ref) { return i; }
        }
      }
      return run.ref;
    }

    function pushUrl() {
      var next = location.pathname + buildQuery(data, state);
      history.replaceState(null, "", next);
    }

    function renderOverview() {
      overviewHost.textContent = "";

      var controls = el("div", "perf-controls");
      var tierGroup = el("div", "perf-chips");
      tierGroup.setAttribute("role", "group");
      tierGroup.setAttribute("aria-label", "Benchmark tier");
      data.tiers.forEach(function (t) {
        var count = data.kernels.filter(function (k) { return k.tier === t; }).length;
        var a = el("a", "eco-chip");
        a.href = "/performance/" + buildQuery(data, Object.assign({}, state, { tier: t }));
        a.setAttribute("data-tier", t);
        if (t === state.tier) { a.setAttribute("aria-current", "true"); }
        a.appendChild(document.createTextNode(tierTitle(t)));
        a.appendChild(el("span", "eco-count", String(count)));
        tierGroup.appendChild(a);
      });
      controls.appendChild(tierGroup);

      if (levels.length > 1 || modes.length > 1) {
        var right = el("div", "perf-chips perf-chips-right");
        if (levels.length > 1) {
          right.appendChild(el("span", "perf-chips-label", "isa"));
          levels.concat(["all"]).forEach(function (lv) {
            var a = el("a", "eco-chip", lv);
            a.href = "/performance/" + buildQuery(data, Object.assign({}, state, { level: lv, run: "", ref: "" }));
            a.setAttribute("data-level", lv);
            if (lv === state.level) { a.setAttribute("aria-current", "true"); }
            right.appendChild(a);
          });
        }
        if (modes.length > 1) {
          right.appendChild(el("span", "perf-chips-label", "mode"));
          modes.forEach(function (mv) {
            var a = el("a", "eco-chip", mv);
            a.href = "/performance/" + buildQuery(data, Object.assign({}, state, { mode: mv, run: "", ref: "" }));
            a.setAttribute("data-mode", mv);
            if (mv === state.mode) { a.setAttribute("aria-current", "true"); }
            right.appendChild(a);
          });
        }
        controls.appendChild(right);
      }
      overviewHost.appendChild(controls);

      var shownRuns = data.runs.filter(matchesFilter);
      var maxRatio = 1.25;
      var matrix = shownRuns.map(function (run) {
        var cells = data.langs.map(function (l) {
          var ci = langColumnInRun(data, run, l.lang, state.tier);
          if (ci < 0) { return null; }
          var m = pairMean(data, run, ci, run.ref, state.tier, null);
          if (m.n === 0) { return null; }
          if (m.value > maxRatio) { maxRatio = m.value; }
          return { ci: ci, value: m.value, n: m.n, total: m.total, isBase: ci === run.ref, isSubj: data.subject === l.lang };
        });
        return { run: run, cells: cells };
      });
      var scaleMax = maxRatio * 1.08;
      var tickPct = fixed(100 / scaleMax, 2) + "%";
      var showIsa = state.level === "all" && levels.length > 1;

      var ovBar = el("div", "perf-ov-bar");
      if (tierProse(state.tier)) {
        ovBar.appendChild(el("p", "note perf-ov-desc", tierProse(state.tier)));
      }
      ovBar.appendChild(el("p", "perf-scale-cue", "relative runtime \u00b7 lower is faster"));
      overviewHost.appendChild(ovBar);

      var panel = el("div", "panel perf-runs-panel");
      var wrap = el("div", "perf-table-wrap");
      var table = el("table", "perf-runs-table");
      table.style.setProperty("--ref-at", tickPct);

      var thead = el("thead");
      var headRow = el("tr");
      var thRun = el("th", "perf-sticky", "run");
      thRun.scope = "col";
      headRow.appendChild(thRun);
      var thMach = el("th", null, "machine");
      thMach.scope = "col";
      headRow.appendChild(thMach);
      data.langs.forEach(function (l) {
        var cls = "perf-lang-col";
        if (data.subject === l.lang) { cls += " is-subject"; }
        else if (l.reference) { cls += " is-base"; }
        var th = el("th", cls);
        th.scope = "col";
        th.appendChild(el("span", "perf-col-title", l.title));
        th.appendChild(el("span", "perf-col-sub", shortLabel(l) + (l.reference ? " (ref)" : "")));
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);
      table.appendChild(thead);

      var tbody = el("tbody");
      var logSums = data.langs.map(function () { return 0; });
      var seenCounts = data.langs.map(function () { return 0; });

      matrix.forEach(function (row) {
        var run = row.run;
        var rowMin = Infinity;
        row.cells.forEach(function (cell, li) {
          if (cell) {
            logSums[li] += Math.log(cell.value);
            seenCounts[li]++;
            if (cell.value < rowMin) { rowMin = cell.value; }
          }
        });
        var tr = el("tr", "perf-run-row" + (run.name === state.run ? " is-selected" : ""));
        tr.setAttribute("data-run", run.name);

        var th = el("th", "perf-sticky");
        th.scope = "row";
        var a = el("a", "perf-run-link");
        a.href = "/performance/" + buildQuery(data, Object.assign({}, state, { run: run.name, ref: "" })) + "#run";
        a.appendChild(el("span", "perf-run-target", formatTarget(run.target)));
        if (run.setup || showIsa) {
          var subParts = [];
          if (run.setup) { subParts.push(run.setup); }
          if (showIsa) { subParts.push(run.level); }
          a.appendChild(el("span", "perf-run-sub", subParts.join(" \u00b7 ")));
        }
        th.appendChild(a);
        tr.appendChild(th);
        tr.appendChild(el("td", "perf-machine", run.cpu || run.host));

        row.cells.forEach(function (cell) {
          var td = el("td", "perf-ov-cell" + (cell && cell.value <= rowMin * 1.005 ? " is-best" : ""));
          if (cell) {
            var nums = el("div", "perf-ov-nums");
            nums.appendChild(el("span", "perf-ov-val", formatRatio(cell.value)));
            if (cell.n < cell.total) {
              nums.appendChild(el("span", "perf-ov-cov", cell.n + "/" + cell.total));
            }
            td.appendChild(nums);
            var track = el("span", "perf-micro-track");
            var barCls = "perf-micro-bar" + (cell.isSubj ? " is-subject" : cell.isBase ? " is-base" : "");
            var bar = el("span", barCls);
            bar.style.width = fixed(cell.value / scaleMax * 100, 2) + "%";
            track.appendChild(bar);
            td.appendChild(track);
          } else {
            td.appendChild(el("span", "perf-na", "-"));
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);

      if (shownRuns.length > 1) {
        var tfoot = el("tfoot");
        var ftr = el("tr", "perf-geomean-row");
        var fth = el("th", "perf-sticky", "geomean");
        fth.scope = "row";
        ftr.appendChild(fth);
        ftr.appendChild(el("td", "perf-machine", "across " + shownRuns.length + " runs"));
        var footMin = Infinity;
        data.langs.forEach(function (l, li) {
          if (seenCounts[li] === shownRuns.length) { footMin = Math.min(footMin, Math.exp(logSums[li] / shownRuns.length)); }
        });
        // a geomean over the runs that measured the language, starred only when that is all of them
        data.langs.forEach(function (l, li) {
          var complete = seenCounts[li] === shownRuns.length;
          var td = el("td", "perf-ov-cell" + (complete && Math.exp(logSums[li] / shownRuns.length) <= footMin * 1.005 ? " is-best" : ""));
          if (seenCounts[li] > 0) {
            var gm = Math.exp(logSums[li] / seenCounts[li]);
            var gmNums = el("div", "perf-ov-nums");
            gmNums.appendChild(el("span", "perf-ov-val", formatRatio(gm)));
            if (!complete) { gmNums.appendChild(el("span", "perf-ov-cov", seenCounts[li] + "/" + shownRuns.length + " runs")); }
            td.appendChild(gmNums);
            var track = el("span", "perf-micro-track");
            var barCls = "perf-micro-bar" + (data.subject === l.lang ? " is-subject" : l.reference ? " is-base" : "");
            var bar = el("span", barCls);
            bar.style.width = fixed(gm / scaleMax * 100, 2) + "%";
            track.appendChild(bar);
            td.appendChild(track);
          } else {
            td.appendChild(el("span", "perf-na", "-"));
          }
          ftr.appendChild(td);
        });
        tfoot.appendChild(ftr);
        table.appendChild(tfoot);
      }

      wrap.appendChild(table);
      panel.appendChild(wrap);
      overviewHost.appendChild(panel);
      if (note) { overviewHost.appendChild(note); }
    }

    function renderSummaryCard(run, baseIdx, tier) {
      var sorted = colsBySpeed(data, run, baseIdx, tier);
      var total = 0;
      var maxV = 1.0;
      sorted.forEach(function (s) {
        if (s.mean.total > total) { total = s.mean.total; }
        if (s.mean.n > 0 && s.mean.value > maxV) { maxV = s.mean.value; }
      });
      if (total === 0) { return null; }
      var axisMax = niceAxisMax(maxV);
      var refPct = fixed(100 / axisMax, 2) + "%";
      var baseCol = run.cols[baseIdx];
      var baseSub = labelDiffers(baseCol)
        ? baseCol.title + " \u00b7 " + baseCol.label
        : baseCol.title;

      var card = el("div", "panel perf-card");
      var head = el("div", "panel-head perf-card-head");
      head.appendChild(el("span", null, tierTitle(tier) + " (" + total + ")"));
      head.appendChild(el("span", "perf-card-sub", "geomean vs " + baseSub + " \u00b7 lower is faster"));
      card.appendChild(head);
      if (tierShort(tier)) {
        card.appendChild(el("p", "perf-card-desc", tierShort(tier)));
      }

      var bars = el("div", "perf-bars");
      bars.style.setProperty("--ref-at", refPct);

      sorted.forEach(function (s) {
        var col = run.cols[s.idx];
        var isSubj = data.subject && col.lang === data.subject;
        var rowCls = "perf-bar-row" + (isSubj ? " is-subject" : s.idx === baseIdx ? " is-base" : "");
        var row = el("div", rowCls);
        var who = el("div", "perf-bar-who");
        who.appendChild(el("span", "perf-bar-lang", col.title));
        who.appendChild(el("span", "perf-bar-var", shortLabel(col)));
        row.appendChild(who);

        var track = el("div", "perf-bar-track");
        if (s.mean.n > 0) {
          var fill = el("span", "perf-bar-fill");
          fill.style.width = fixed(s.mean.value / axisMax * 100, 2) + "%";
          track.appendChild(fill);
        }
        row.appendChild(track);

        var num = el("div", "perf-bar-num");
        if (s.mean.n > 0) {
          num.appendChild(document.createTextNode(formatRatio(s.mean.value)));
          if (s.mean.n < s.mean.total) {
            num.appendChild(el("span", "perf-bar-cov", s.mean.n + "/" + s.mean.total));
          }
        } else {
          num.appendChild(el("span", "perf-na", "-"));
        }
        row.appendChild(num);
        bars.appendChild(row);
      });

      var axis = el("div", "perf-bar-axis");
      axis.setAttribute("aria-hidden", "true");
      axis.appendChild(el("span", null, "0x"));
      var mid = el("span", null, "1.0x");
      mid.style.left = refPct;
      axis.appendChild(mid);
      axis.appendChild(el("span", null, fixed(axisMax, 1) + "x"));
      bars.appendChild(axis);

      card.appendChild(bars);
      return card;
    }

    function renderBenchBar(run) {
      var bar = el("div", "perf-bench-bar");
      bar.setAttribute("data-bench-bar", "");

      var left = el("div", "perf-chips");
      left.appendChild(el("span", "perf-chips-label", "show"));
      var allBtn = el("button", "eco-chip", "all tiers");
      allBtn.type = "button";
      allBtn.setAttribute("data-bench-tier", "all");
      allBtn.setAttribute("aria-pressed", state.benchTier === "all" ? "true" : "false");
      left.appendChild(allBtn);
      data.tiers.forEach(function (t) {
        var b = el("button", "eco-chip", tierTitle(t));
        b.type = "button";
        b.setAttribute("data-bench-tier", t);
        b.setAttribute("aria-pressed", state.benchTier === t ? "true" : "false");
        left.appendChild(b);
      });

      var availGroups = data.groups.filter(function (g, gi) {
        if (state.benchTier !== "all" && g.tier !== state.benchTier) { return false; }
        return data.kernels.some(function (k, ki) { return k.group === gi && kernelInRun(run, ki); });
      });
      if (availGroups.length > 1) {
        left.appendChild(el("span", "perf-chips-label", "group"));
        var ga = el("button", "eco-chip", "all");
        ga.type = "button";
        ga.setAttribute("data-bench-group", "all");
        ga.setAttribute("aria-pressed", state.benchGroup === "all" ? "true" : "false");
        left.appendChild(ga);
        availGroups.forEach(function (g) {
          var gb = el("button", "eco-chip", g.name);
          gb.type = "button";
          gb.setAttribute("data-bench-group", g.name);
          gb.setAttribute("aria-pressed", state.benchGroup === g.name ? "true" : "false");
          left.appendChild(gb);
        });
      }
      bar.appendChild(left);

      var right = el("div", "perf-chips perf-chips-right");
      var sortLabel = el("label", "eco-sort perf-select");
      sortLabel.appendChild(el("span", "label", "sort"));
      var sortSel = el("select");
      sortSel.setAttribute("data-bench-sort", "");
      [
        ["suite", "suite order"],
        ["slowest", "highest ratio"],
        ["fastest", "lowest ratio"],
        ["name", "name"],
      ].forEach(function (opt) {
        var o = el("option", null, opt[1]);
        o.value = opt[0];
        if (state.sort === opt[0]) { o.selected = true; }
        sortSel.appendChild(o);
      });
      sortLabel.appendChild(sortSel);
      right.appendChild(sortLabel);

      var modeGroup = el("div", "perf-chips");
      [["both", "time + ratio"], ["ratio", "ratio"], ["time", "time"]].forEach(function (m) {
        var b = el("button", "eco-chip", m[1]);
        b.type = "button";
        b.setAttribute("data-bench-display", m[0]);
        b.setAttribute("aria-pressed", state.display === m[0] ? "true" : "false");
        modeGroup.appendChild(b);
      });
      right.appendChild(modeGroup);

      bar.appendChild(right);
      return bar;
    }

    function renderTierTable(run, baseIdx, cols, tier) {
      var check = pairMean(data, run, baseIdx, baseIdx, tier, null);
      if (check.total === 0) { return null; }

      // the column a ratio sort reads: the subject's unless it is the base, else the first other
      var sortCol = cols.find(function (ci) {
        return ci !== baseIdx && data.subject && run.cols[ci].lang === data.subject;
      });
      if (sortCol == null) { sortCol = cols.length > 1 ? cols[1] : cols[0]; }

      var block = el("div", "perf-tier-block");
      block.setAttribute("data-tier-block", tier);

      var top = el("div", "perf-tier-top");
      var titleBox = el("div");
      titleBox.appendChild(el("h3", null, tierTitle(tier)));
      if (tierProse(tier)) { titleBox.appendChild(el("p", "note", tierProse(tier))); }
      top.appendChild(titleBox);
      top.appendChild(el("p", "perf-scale-cue", check.total + " benchmarks \u00b7 lower is faster"));
      block.appendChild(top);

      var panel = el("div", "panel perf-bench-panel");
      var wrap = el("div", "perf-table-wrap");
      var tableCls = "perf-bench-table";
      if (state.display === "ratio") { tableCls += " perf-mode-ratio"; }
      else if (state.display === "time") { tableCls += " perf-mode-time"; }
      var table = el("table", tableCls);
      table.style.setProperty("--ref-at", fixed(100 / DETAIL_SCALE_MAX, 2) + "%");

      var thead = el("thead");
      var htr = el("tr");
      var thBench = el("th", "perf-sticky", "benchmark");
      thBench.scope = "col";
      htr.appendChild(thBench);
      cols.forEach(function (ci) {
        var col = run.cols[ci];
        var isSubj = data.subject && col.lang === data.subject;
        var th = el("th", "perf-col-head" + (isSubj ? " is-subject" : ci === baseIdx ? " is-base" : ""));
        th.scope = "col";
        th.appendChild(el("span", "perf-col-title", col.title));
        th.appendChild(el("span", "perf-col-sub", shortLabel(col) + (ci === baseIdx ? " (1.00x)" : "")));
        htr.appendChild(th);
      });
      thead.appendChild(htr);
      table.appendChild(thead);

      var tbody = el("tbody");

      function appendKernelRow(k, grpName) {
        var rowMin = Infinity;
        cols.forEach(function (ci) {
          var ns = run.cols[ci].ns[k];
          if (ns > 0 && ns < rowMin) { rowMin = ns; }
        });
        var baseNs = run.cols[baseIdx].ns[k];
        var tr = el("tr", "perf-kern-row");
        tr.setAttribute("data-group", grpName);
        var th = el("th", "perf-sticky", data.kernels[k].name);
        th.scope = "row";
        tr.appendChild(th);

        cols.forEach(function (ci) {
          var col = run.cols[ci];
          var ns = col.ns[k];
          var isSubj = data.subject && col.lang === data.subject;
          var cls = "perf-cell";
          if (ns > 0 && ns <= rowMin * 1.005) { cls += " is-best"; }
          if (isSubj) { cls += " is-subject"; }
          else if (ci === baseIdx) { cls += " is-base"; }
          var td = el("td", cls);
          if (ns > 0) {
            var nums = el("div", "perf-cell-nums");
            nums.appendChild(el("span", "perf-cell-time", formatTime(ns)));
            if (baseNs > 0) {
              var ratio = ns / baseNs;
              var pct = ratio / DETAIL_SCALE_MAX * 100;
              var over = pct > 100;
              if (over) { pct = 100; }
              nums.appendChild(el("span", "perf-cell-ratio", formatRatio(ratio)));
              td.appendChild(nums);
              var track = el("span", "perf-cell-track");
              var bar = el("span", "perf-cell-bar" + (over ? " is-clipped" : ""));
              bar.style.width = fixed(pct, 2) + "%";
              track.appendChild(bar);
              td.appendChild(track);
            } else {
              td.appendChild(nums);
            }
          } else if (ns === -1) {
            var na = el("span", "perf-na", "n/a");
            na.title = col.satOut || (col.why && col.why[k]) || "not expressible in " + col.title;
            td.appendChild(na);
          } else {
            td.appendChild(el("span", "perf-na", "-"));
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }

      var matchingKernels = [];
      for (var k = 0; k < data.kernels.length; k++) {
        var kern = data.kernels[k];
        if (kern.tier !== tier || !kernelInRun(run, k)) { continue; }
        var gname = data.groups[kern.group].name;
        if (state.benchGroup !== "all" && gname !== state.benchGroup) { continue; }
        matchingKernels.push(k);
      }
      if (matchingKernels.length === 0) { return null; }

      if (state.sort === "suite") {
        data.groups.forEach(function (grp, gi) {
          if (grp.tier !== tier) { return; }
          if (state.benchGroup !== "all" && grp.name !== state.benchGroup) { return; }
          var inGroup = matchingKernels.filter(function (ki) { return data.kernels[ki].group === gi; });
          if (inGroup.length === 0) { return; }
          var gtr = el("tr", "perf-grp-row");
          gtr.setAttribute("data-group", grp.name);
          var gth = el("th", "perf-sticky", grp.name);
          gth.scope = "row";
          gtr.appendChild(gth);
          // the group's lowest geomean is starred, as the geomean row's is
          var gms = cols.map(function (ci) { return pairMean(data, run, ci, baseIdx, tier, gi); });
          var gmin = Math.min.apply(null, gms.filter(function (gm) { return gm.n > 0; }).map(function (gm) { return gm.value; }));
          gms.forEach(function (gm) {
            var best = gm.n > 0 && gm.value <= gmin * 1.005;
            gtr.appendChild(el("td", "perf-grp-val" + (best ? " is-best" : ""), gm.n > 0 ? formatRatio(gm.value) : "-"));
          });
          tbody.appendChild(gtr);
          inGroup.forEach(function (ki) { appendKernelRow(ki, grp.name); });
        });
      } else {
        matchingKernels.sort(function (a, b) {
          if (state.sort === "name") {
            return data.kernels[a].name.localeCompare(data.kernels[b].name);
          }
          var ra = run.cols[sortCol].ns[a] > 0 && run.cols[baseIdx].ns[a] > 0
            ? run.cols[sortCol].ns[a] / run.cols[baseIdx].ns[a] : -1;
          var rb = run.cols[sortCol].ns[b] > 0 && run.cols[baseIdx].ns[b] > 0
            ? run.cols[sortCol].ns[b] / run.cols[baseIdx].ns[b] : -1;
          if (ra < 0 && rb < 0) { return a - b; }
          if (ra < 0) { return 1; }
          if (rb < 0) { return -1; }
          return state.sort === "slowest" ? rb - ra : ra - rb;
        });
        matchingKernels.forEach(function (ki) {
          appendKernelRow(ki, data.groups[data.kernels[ki].group].name);
        });
      }

      table.appendChild(tbody);

      var tfoot = el("tfoot");
      var ftr = el("tr", "perf-geomean-row");
      var fth = el("th", "perf-sticky", "geomean");
      fth.scope = "row";
      ftr.appendChild(fth);
      var means = cols.map(function (ci) { return pairMean(data, run, ci, baseIdx, tier, null); });
      var footMin = Math.min.apply(null, means.filter(function (tm) { return tm.n > 0; }).map(function (tm) { return tm.value; }));
      means.forEach(function (tm) {
        var best = tm.n > 0 && tm.value <= footMin * 1.005;
        ftr.appendChild(el("td", "perf-grp-val" + (best ? " is-best" : ""), tm.n > 0 ? formatRatio(tm.value) : "-"));
      });
      tfoot.appendChild(ftr);
      table.appendChild(tfoot);

      wrap.appendChild(table);
      panel.appendChild(wrap);
      block.appendChild(panel);
      return block;
    }

    function renderRun() {
      var run = currentRun();
      var baseIdx = currentBaseIndex(run);
      runHost.textContent = "";

      var head = el("div", "perf-run-head");
      var titleCol = el("div", "section-head");
      titleCol.appendChild(el("p", "label", "run breakdown"));
      var h2 = el("h2");
      h2.id = "perf-run-title";
      h2.appendChild(document.createTextNode(formatTarget(run.target) + (run.setup ? " \u00b7 " + run.setup : "")));
      h2.appendChild(el("span", "chip perf-isa-chip", run.level));
      titleCol.appendChild(h2);

      var note = el("p", "note");
      note.appendChild(el("code", null, run.host));
      var tail = (run.cpu ? " \u00b7 " + run.cpu : "")
        + " \u00b7 best of " + run.rounds + " rounds of " + run.reps + " reps";
      note.appendChild(document.createTextNode(tail));
      titleCol.appendChild(note);
      head.appendChild(titleCol);

      var form = el("form", "perf-toolbar");
      form.method = "get";
      form.action = "/performance/#run";

      var runLabel = el("label", "eco-sort perf-select");
      runLabel.appendChild(el("span", "label", "run"));
      var runSel = el("select");
      runSel.name = "run";
      runSel.setAttribute("data-pick-run", "");
      data.runs.forEach(function (other) {
        var text = formatTarget(other.target)
          + (other.setup ? " \u00b7 " + other.setup : "")
          + (levels.length > 1 ? " \u00b7 " + other.level : "");
        var o = el("option", null, text);
        o.value = other.name;
        if (other.name === run.name) { o.selected = true; }
        runSel.appendChild(o);
      });
      runLabel.appendChild(runSel);
      form.appendChild(runLabel);

      var refLabel = el("label", "eco-sort perf-select");
      refLabel.appendChild(el("span", "label", "baseline"));
      var refSel = el("select");
      refSel.name = "ref";
      refSel.setAttribute("data-pick-ref", "");
      run.cols.forEach(function (col, ci) {
        var text = col.title
          + (labelDiffers(col) ? " (" + col.label + ")" : "")
          + (col.reference ? " \u00b7 ref" : "");
        var o = el("option", null, text);
        o.value = colKey(col);
        if (ci === baseIdx) { o.selected = true; }
        refSel.appendChild(o);
      });
      refLabel.appendChild(refSel);
      form.appendChild(refLabel);

      var apply = el("button", "btn perf-apply", "apply");
      apply.type = "submit";
      form.appendChild(apply);
      head.appendChild(form);
      runHost.appendChild(head);

      var summaries = el("div", "perf-summaries");
      data.tiers.forEach(function (t) {
        var card = renderSummaryCard(run, baseIdx, t);
        if (card) { summaries.appendChild(card); }
      });
      runHost.appendChild(summaries);

      var dl = el("dl", "perf-toolchains");
      var seenTool = {};
      run.cols.forEach(function (col) {
        // a language that sat the run out shows why in place of a toolchain
        var full = col.satOut ? "absent: " + col.satOut : col.toolchain + (col.components ? ", " + col.components : "");
        var key = col.lang + "|" + full;
        if (seenTool[key]) { return; }
        seenTool[key] = true;
        var item = el("div");
        item.appendChild(el("dt", null, col.title));
        item.appendChild(el("dd", null, full));
        dl.appendChild(item);
      });
      runHost.appendChild(dl);

      runHost.appendChild(renderBenchBar(run));

      var cols = orderedCols(data, run, baseIdx);
      var tiersWrap = el("div", "perf-tiers");
      tiersWrap.id = "perf-tiers";
      data.tiers.forEach(function (t) {
        if (state.benchTier !== "all" && t !== state.benchTier) { return; }
        var block = renderTierTable(run, baseIdx, cols, t);
        if (block) { tiersWrap.appendChild(block); }
      });
      runHost.appendChild(tiersWrap);
    }

    function renderAll() {
      renderOverview();
      renderRun();
    }

    // a selector for the focused control, so a redraw that replaces it can focus its successor
    var KEYED = ["data-tier", "data-level", "data-mode", "data-bench-tier", "data-bench-group", "data-bench-display"];
    var PLAIN = ["data-pick-run", "data-pick-ref", "data-bench-sort"];

    function focusKey() {
      var node = document.activeElement;
      if (!node || !root.contains(node)) { return null; }
      var i;
      for (i = 0; i < KEYED.length; i++) {
        if (node.hasAttribute(KEYED[i])) {
          return "[" + KEYED[i] + "=\"" + CSS.escape(node.getAttribute(KEYED[i])) + "\"]";
        }
      }
      for (i = 0; i < PLAIN.length; i++) {
        if (node.hasAttribute(PLAIN[i])) { return "[" + PLAIN[i] + "]"; }
      }
      var row = node.closest(".perf-run-row[data-run]");
      if (row) {
        return ".perf-run-row[data-run=\"" + CSS.escape(row.getAttribute("data-run")) + "\"] .perf-run-link";
      }
      return null;
    }

    function redraw(render) {
      var key = focusKey();
      render();
      if (!key) { return; }
      var next = root.querySelector(key);
      if (next) { next.focus({ preventScroll: true }); }
    }

    root.addEventListener("click", function (e) {
      var tierLink = e.target.closest("[data-tier]");
      if (tierLink) {
        e.preventDefault();
        state.tier = tierLink.getAttribute("data-tier");
        pushUrl();
        redraw(renderOverview);
        return;
      }
      var levelLink = e.target.closest("[data-level]");
      if (levelLink) {
        e.preventDefault();
        state.level = levelLink.getAttribute("data-level");
        if (!matchesFilter(currentRun())) {
          var first = data.runs.find(matchesFilter);
          if (first) {
            state.run = first.name;
            state.ref = "";
          }
        }
        pushUrl();
        redraw(renderAll);
        return;
      }
      var modeLink = e.target.closest("[data-mode]");
      if (modeLink) {
        e.preventDefault();
        state.mode = modeLink.getAttribute("data-mode");
        if (!matchesFilter(currentRun())) {
          var mfirst = data.runs.find(matchesFilter);
          if (mfirst) {
            state.run = mfirst.name;
            state.ref = "";
          }
        }
        pushUrl();
        redraw(renderAll);
        return;
      }
      var runRow = e.target.closest(".perf-run-row[data-run]");
      if (runRow) {
        e.preventDefault();
        userPickedRun = true;
        var nextRun = runRow.getAttribute("data-run");
        if (nextRun !== state.run) {
          state.run = nextRun;
          var picked = currentRun();
          if (state.ref && !picked.cols.some(function (c) { return colKey(c) === state.ref; })) {
            state.ref = "";
          }
          pushUrl();
          redraw(renderAll);
        }
        return;
      }
      var bTier = e.target.closest("[data-bench-tier]");
      if (bTier) {
        state.benchTier = bTier.getAttribute("data-bench-tier");
        state.benchGroup = "all";
        redraw(renderRun);
        return;
      }
      var bGrp = e.target.closest("[data-bench-group]");
      if (bGrp) {
        state.benchGroup = bGrp.getAttribute("data-bench-group");
        redraw(renderRun);
        return;
      }
      var bDisp = e.target.closest("[data-bench-display]");
      if (bDisp) {
        state.display = bDisp.getAttribute("data-bench-display");
        redraw(renderRun);
      }
    });

    root.addEventListener("change", function (e) {
      if (e.target.matches("[data-pick-run]")) {
        userPickedRun = true;
        state.run = e.target.value;
        var picked = currentRun();
        if (!matchesFilter(picked)) { state.level = picked.level; }
        if (state.ref && !picked.cols.some(function (c) { return colKey(c) === state.ref; })) {
          state.ref = "";
        }
        pushUrl();
        redraw(renderAll);
        return;
      }
      if (e.target.matches("[data-pick-ref]")) {
        var run = currentRun();
        var val = e.target.value;
        state.ref = val === colKey(run.cols[run.ref]) ? "" : val;
        pushUrl();
        redraw(renderRun);
        return;
      }
      if (e.target.matches("[data-bench-sort]")) {
        state.sort = e.target.value;
        redraw(renderRun);
      }
    });

    root.addEventListener("submit", function (e) {
      if (e.target.classList.contains("perf-toolbar")) { e.preventDefault(); }
    });

    window.addEventListener("popstate", function () {
      syncFromLocation();
      redraw(renderAll);
    });

    syncFromLocation();
    root.classList.add("is-live");
    renderAll();

    // refine the architecture where the browser exposes high-entropy client hints
    if (!userPickedRun && navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      navigator.userAgentData.getHighEntropyValues(["architecture", "platform"]).then(function (hints) {
        if (userPickedRun) { return; }
        var p = (hints.platform || "").toLowerCase();
        var os = p.indexOf("win") > -1 ? "windows"
          : p.indexOf("mac") > -1 ? "darwin"
          : p.indexOf("freebsd") > -1 ? "freebsd"
          : "linux";
        var a = (hints.architecture || "").toLowerCase();
        var arch = a === "arm" ? "aarch64" : a === "x86" ? "x86_64" : a === "riscv" ? "riscv64" : "";
        var matching = data.runs.filter(matchesFilter);
        var refined = pickForPlatform(matching.length ? matching : data.runs, { os: os, arch: arch });
        if (refined && refined.name !== state.run) {
          state.run = refined.name;
          redraw(renderAll);
        }
      }).catch(function () {});
    }
  }

  function boot() {
    var root = document.querySelector("[data-perf]");
    if (!root) { return; }
    var embedded = document.getElementById("perf-data");
    var data = null;
    try { data = embedded ? JSON.parse(embedded.textContent) : null; } catch (e) { data = null; }
    if (!data || !data.runs || !data.runs.length) { return; }
    start(root, data);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
