// the performance badge in the header: mach's headline ratio against C from
// mach-bench's latest results, as /performance.json serves it. any failure
// leaves the badge empty, and an empty badge is not drawn.
(function () {
  "use strict";

  var URL = "/performance.json";

  // the badge's text and its title, or null when the document has no headline
  function badgeOf(doc) {
    var line = doc && doc.headline;
    if (!line || typeof line.geomean !== "number" || !isFinite(line.geomean) || line.geomean <= 0) { return null; }
    return {
      text: line.geomean.toFixed(2) + "x",
      title: line.language + "'s " + line.tier + " time over C's (" + line.against + "), geomean of " +
        line.runs + " runs in mach-bench " + doc.release + ". Lower is faster.",
    };
  }

  function apply(badge) {
    Array.prototype.forEach.call(document.querySelectorAll("[data-performance-badge]"), function (el) {
      el.textContent = badge.text;
      el.title = badge.title;
    });
  }

  function start() {
    if (typeof fetch !== "function") { return; }
    fetch(URL)
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(badgeOf)
      .then(function (badge) { if (badge) { apply(badge); } })
      .catch(function () {});
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { badgeOf: badgeOf };
  } else if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start);
    } else {
      start();
    }
  }
})();
