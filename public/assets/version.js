// advertised mach version. the page asks the github api for the latest release
// and shows it if the answer is a well-formed tag. any failure leaves the
// badges empty. populates every .badge-version span (prefixed with "v") and
// any [data-mach-version] element (raw token, e.g. the cli "mach info" line).
(function () {
  "use strict";

  var LATEST_URL = "https://api.github.com/repos/briar-systems/mach/releases/latest";
  var TAG = /^v(\d+\.\d+\.\d+)$/;

  // the version a release object carries, or null when it is not a plain vX.Y.Z tag
  function versionOf(release) {
    if (!release || typeof release.tag_name !== "string") { return null; }
    var m = TAG.exec(release.tag_name);
    return m ? m[1] : null;
  }

  function apply(version) {
    Array.prototype.forEach.call(
      document.querySelectorAll(".badge-version"),
      function (el) { el.textContent = "v" + version; }
    );
    Array.prototype.forEach.call(
      document.querySelectorAll("[data-mach-version]"),
      function (el) { el.textContent = version; }
    );
  }

  // resolves to the live version, or to null on any failure
  function latest(fetchFn) {
    function none() { return null; }
    if (typeof fetchFn !== "function") { return Promise.resolve(null); }
    try {
      return fetchFn(LATEST_URL, { headers: { Accept: "application/vnd.github+json" } })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(versionOf)
        .catch(none);
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function start() {
    latest(typeof fetch === "function" ? fetch : null).then(function (v) {
      if (v) { apply(v); }
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { versionOf: versionOf, latest: latest };
  } else if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start);
    } else {
      start();
    }
  }
})();
