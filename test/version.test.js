// run with: node --test test/
const test = require("node:test");
const assert = require("node:assert/strict");
const { versionOf, latest } = require("../public/assets/version.js");

function fetchWith(body, ok = true) {
  return async () => ({ ok, json: async () => body });
}

test("versionOf accepts only a plain vX.Y.Z tag", () => {
  assert.equal(versionOf({ tag_name: "v5.4.0" }), "5.4.0");
  assert.equal(versionOf({ tag_name: "v5.4.0-rc1" }), null);
  assert.equal(versionOf({ tag_name: "5.4.0" }), null);
  assert.equal(versionOf({ tag_name: "v5.4" }), null);
  assert.equal(versionOf({ tag_name: 540 }), null);
  assert.equal(versionOf({}), null);
  assert.equal(versionOf(null), null);
});

test("latest returns the live version on a good response", async () => {
  assert.equal(await latest(fetchWith({ tag_name: "v9.9.9" })), "9.9.9");
});

test("latest is null on a malformed tag", async () => {
  assert.equal(await latest(fetchWith({ tag_name: "nightly" })), null);
});

test("latest is null on a non-ok response", async () => {
  assert.equal(await latest(fetchWith({ message: "rate limited" }, false)), null);
});

test("latest is null on a rejected fetch", async () => {
  assert.equal(await latest(async () => { throw new Error("offline"); }), null);
});

test("latest is null on a fetch that throws synchronously", async () => {
  assert.equal(await latest(() => { throw new Error("no fetch"); }), null);
});

test("latest is null on unparseable json", async () => {
  const bad = async () => ({ ok: true, json: async () => { throw new SyntaxError("bad json"); } });
  assert.equal(await latest(bad), null);
});

test("latest is null when fetch is unavailable", async () => {
  assert.equal(await latest(null), null);
});
