// auto-end.mjs ends one session's /auto marker when the run's unattended part ends (ARCH-AUTO-10, ARCH-TRACKER-17).
// Every case runs in a child process whose project dir is a fixture; markers are written only there.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { gitRootedTmp } from "./lib/fixture-root.mjs";

const HERE = import.meta.dirname;
const AUTO_END = path.join(HERE, "auto-end.mjs");
const CORE = JSON.stringify(path.join(HERE, "lib/core.mjs"));
const TRACKER_URL = JSON.stringify(path.join(HERE, "tracker.mjs"));
const MINE = "auto-end-mine";
const THEIRS = "auto-end-theirs";
const fixtures = [];
afterEach(() => { for (const f of fixtures.splice(0)) fs.rmSync(f, { recursive: true, force: true }); });

const fixture = () => { const root = gitRootedTmp("craftsman-auto-end-"); fixtures.push(root); return root; };
const childEnv = (root, extra = {}) => {
  const env = { ...process.env, ...extra };
  env["CLAUDE_PROJECT_DIR"] = root;
  delete env["CLAUDE_CODE_SESSION_ID"];
  return env;
};
const markerFile = (root, sid) => path.join(root, ".craftsman", "sessions", sid, "auto-active");
function mark(root, sids) {
  const script = `import { writeAutoMarker } from ${CORE}; for (const sid of JSON.parse(process.env.SIDS)) writeAutoMarker(sid, "kid");`;
  const done = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: root, env: childEnv(root, { SIDS: JSON.stringify(sids) }), encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  for (const sid of sids) assert.ok(fs.existsSync(markerFile(root, sid)), "the marker landed in the fixture");
}
const end = (root, body) => spawnSync(process.execPath, [AUTO_END], { cwd: root, env: childEnv(root), input: typeof body === "string" ? body : JSON.stringify(body), encoding: "utf8" });

test("ending session S removes S's marker, leaves another session's, and prints ended: true", () => {
  const root = fixture();
  mark(root, [MINE, THEIRS]);
  const done = end(root, { session_id: MINE });
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(JSON.parse(done.stdout), { ended: true });
  assert.equal(fs.existsSync(markerFile(root, MINE)), false);
  assert.ok(fs.existsSync(markerFile(root, THEIRS)), "another session's marker stays");
});

test("a missing or blank session_id exits non-zero and removes nothing", () => {
  const root = fixture();
  mark(root, [MINE, THEIRS, "shared"]);
  for (const body of [{}, { session_id: "" }, { session_id: "   " }, { session_id: null }, { session_id: 0 }, { session_id: false }, "", "not json"]) {
    const done = end(root, body);
    assert.notEqual(done.status, 0, JSON.stringify(body));
    for (const sid of [MINE, THEIRS, "shared"]) assert.ok(fs.existsSync(markerFile(root, sid)), `${sid} survives ${JSON.stringify(body)}`);
  }
});

test("ending with no marker reports ended: false and writes nothing", () => {
  const root = fixture();
  const done = end(root, { session_id: MINE });
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(JSON.parse(done.stdout), { ended: false });
  assert.equal(fs.existsSync(path.join(root, ".craftsman", "sessions")), false);
});

test("after S ends, a transition from S that sets origin proceeds (refused while the marker held)", () => {
  const root = fixture();
  fs.mkdirSync(path.join(root, "docs", "plans"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "plans", "kid.md"), "---\nlevel: feature\nunits:\n  - id: k1\n---\nbody\n");
  const script = `
import { projectContext, writeAutoMarker } from ${CORE};
import { transition } from ${TRACKER_URL};
const job = JSON.parse(process.env.JOB);
if (job.mark) writeAutoMarker(job.sid, "kid");
try { console.log(JSON.stringify({ ok: transition({ plan: "docs/plans/kid.md", unit: "k9", status: "PENDING", origin: "follow-up", session_id: job.sid }, projectContext(".")) })); }
catch (error) { console.log(JSON.stringify({ error: error.message })); }`;
  const run = (job) => {
    const done = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: root, env: childEnv(root, { JOB: JSON.stringify(job) }), encoding: "utf8" });
    assert.equal(done.status, 0, done.stderr);
    return JSON.parse(done.stdout.trim().split("\n").pop());
  };
  assert.match(run({ sid: MINE, mark: true }).error, /origin refused: a \/craftsman:auto run is active/);
  assert.equal(end(root, { session_id: MINE }).status, 0);
  assert.equal(run({ sid: MINE, mark: false }).ok?.origin, "follow-up");
});
