// the performance page's figures on hover and focus. the server puts each
// mark's figures in its title, which a browser without this shows as it is.
// with it, a title becomes a tooltip that leads with the figure, and a picker
// applies as soon as it changes.
(function () {
  "use strict";

  // a mark's title as the tooltip's lines: the figure first, then the rest
  function linesOf(title) {
    var lines = title.split("\n");
    if (lines.length > 1) {
      return { figure: lines[lines.length - 1], rest: lines.slice(0, -1) };
    }
    var at = title.lastIndexOf(": ");
    if (at < 0) { return { figure: title, rest: [] }; }
    return { figure: title.slice(at + 2), rest: [title.slice(0, at)] };
  }

  function start() {
    var root = document.querySelector(".perf");
    if (!root) { return; }
    var tip = document.createElement("div");
    tip.className = "perf-tip";
    tip.hidden = true;
    tip.setAttribute("role", "tooltip");
    document.body.appendChild(tip);

    Array.prototype.forEach.call(root.querySelectorAll(".perf-dot[title], .perf-cell[title], .perf-k-row[title]"), function (mark) {
      mark.setAttribute("data-tip", mark.title);
      if (!mark.hasAttribute("aria-label") && !mark.querySelector(".visually-hidden")) {
        mark.setAttribute("aria-label", mark.title.split("\n").join(", "));
      }
      mark.removeAttribute("title");
    });

    function show(mark) {
      var parts = linesOf(mark.getAttribute("data-tip"));
      tip.textContent = "";
      var figure = document.createElement("strong");
      figure.textContent = parts.figure;
      tip.appendChild(figure);
      parts.rest.forEach(function (line) {
        var row = document.createElement("span");
        row.textContent = line;
        tip.appendChild(row);
      });
      tip.hidden = false;
      var box = mark.getBoundingClientRect();
      var width = tip.offsetWidth;
      var height = tip.offsetHeight;
      var left = Math.min(Math.max(8, box.left + box.width / 2 - width / 2), window.innerWidth - width - 8);
      var top = box.top - height - 8;
      if (top < 8) { top = box.bottom + 8; }
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    }

    function hide() { tip.hidden = true; }

    function markOf(target) {
      return target && target.closest ? target.closest("[data-tip]") : null;
    }

    root.addEventListener("pointerover", function (e) {
      var mark = markOf(e.target);
      if (mark) { show(mark); }
    });
    root.addEventListener("pointerout", function (e) {
      var mark = markOf(e.target);
      if (mark && !mark.contains(e.relatedTarget)) { hide(); }
    });
    root.addEventListener("focusin", function (e) {
      var mark = markOf(e.target);
      if (mark) { show(mark); } else { hide(); }
    });
    root.addEventListener("focusout", hide);
    document.querySelector(".page").addEventListener("scroll", hide, { passive: true });

    Array.prototype.forEach.call(root.querySelectorAll(".perf-pick"), function (form) {
      form.classList.add("perf-live");
      form.addEventListener("change", function () { form.submit(); });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
