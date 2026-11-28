// run against a running server image that was started as railway starts it,
// with RAILWAY_SERVICE_ID and RAILWAY_ENVIRONMENT_ID set, whose deploy
// settings point at test/stub/railway.js, whose built.json names a release
// older than the latest test/stub/github.js answers and a build after that
// one was published, and whose llms period is one second:
//   SITE_URL=http://127.0.0.1:8080 RAILWAY_STUB=http://127.0.0.1:18213 \
//     GITHUB_STUB=http://127.0.0.1:18212 STUB_TOKEN=test-token \
//     BUILT=6.9.0 SERVICE=svc-1 ENVIRONMENT=env-1 node --test test/deploy.test.js
// checks that the server asks railway for nothing while the only release newer
// than its image's was out before the image was built, that a release
// published after gets one rebuild, as that service in that environment, and
// that the health check names the release the image was built on. the tests
// run in order and each builds on the one before.
const test = require("node:test");
const assert = require("node:assert/strict");

const { SITE_URL, RAILWAY_STUB, GITHUB_STUB, STUB_TOKEN, BUILT, SERVICE, ENVIRONMENT } = process.env;
const SERVER = { skip: SITE_URL && RAILWAY_STUB && GITHUB_STUB ? false : "set SITE_URL, RAILWAY_STUB and GITHUB_STUB to check a running server" };

// the release published while the server runs, newer than the stub's latest
const PUBLISHED = "6.11.0";
// long enough for several of the server's one-second periods
const PERIODS_MS = 3500;

async function calls() {
  return (await fetch(new URL("/calls", RAILWAY_STUB))).json();
}

// waits until the health check names the release the llms files are served
// for, which the run that noticed a release publishes last. with no release
// given, any will do
async function served(release) {
  const until = Date.now() + 15000;
  for (;;) {
    const health = await (await fetch(new URL("/healthz", SITE_URL))).text();
    const found = /^llms_version ([\d.]+)$/m.exec(health);
    if (found && (!release || found[1] === release)) { return; }
    if (Date.now() > until) { throw new Error(`the llms files were not served for ${release || "any release"} within 15 seconds`); }
    await new Promise((r) => setTimeout(r, 100));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("a release out before the image was built asks railway for nothing", SERVER, async () => {
  await served();
  await sleep(PERIODS_MS);
  assert.deepEqual(await calls(), []);
});

test("a release published after the image was built asks railway for one rebuild", SERVER, async () => {
  const published = await fetch(new URL(`/mach/releases/v${PUBLISHED}`, GITHUB_STUB), { method: "POST", headers: { authorization: `bearer ${STUB_TOKEN}` } });
  assert.equal(published.status, 204);
  await served(PUBLISHED);
  await sleep(PERIODS_MS);
  const seen = await calls();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].authorized, true);
  assert.equal(seen[0].type, "application/json");
  assert.match(seen[0].query, /^mutation\(\$s:String!,\$e:String!\)\{serviceInstanceDeployV2\(serviceId:\$s,environmentId:\$e\)\}$/);
  assert.deepEqual(seen[0].variables, { s: SERVICE, e: ENVIRONMENT });
});

test("the health check names the release the image was built on", SERVER, async () => {
  const body = await (await fetch(new URL("/healthz", SITE_URL))).text();
  assert.match(body, new RegExp(`^mach_version ${BUILT.replace(/\./g, "\\.")}$`, "m"));
});
