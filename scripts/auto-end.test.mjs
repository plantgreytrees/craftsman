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

// The marker's end keeps the ARCH-LAND-31 force block until every family row lands (round-4 W1).
const forceFile = (root, sid) => path.join(root, ".craftsman", "sessions", sid, "auto-force");
function seedRow(root, status) {
  const dir = path.join(root, ".craftsman", "tracker");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "events.jsonl"), JSON.stringify({ key: ".::docs/plans/kid.md::k1", plan: "docs/plans/kid.md", unit: "k1", status }) + "\n");
}
function probe(root, sid) {
  const script = `import { autoActive, autoForceBlock } from ${CORE}; const sid = process.env.SID; console.log(JSON.stringify({ active: autoActive(sid), force: autoForceBlock(sid) }));`;
  const done = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: root, env: childEnv(root, { SID: sid }), encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout.trim().split("\n").pop());
}

test("after the end with a PARKED family row, the force block holds and runner grants do not", () => {
  const root = fixture();
  seedRow(root, "PARKED");
  mark(root, [MINE]);
  assert.deepEqual(probe(root, MINE), { active: false, force: true }, "PARKED row: runner grants already off, force block on");
  assert.equal(end(root, { session_id: MINE }).status, 0);
  assert.equal(fs.existsSync(markerFile(root, MINE)), false);
  assert.ok(fs.existsSync(forceFile(root, MINE)), "auto-force carries the marker");
  assert.deepEqual(probe(root, MINE), { active: false, force: true });
  seedRow(root, "IN_PROGRESS");
  assert.deepEqual(probe(root, MINE), { active: false, force: true }, "autoActive ignores auto-force even with an open row");
});

test("once every family row is MERGED or COMPLETE, the force block is off after the end", () => {
  for (const landed of ["MERGED", "COMPLETE"]) {
    const root = fixture();
    seedRow(root, "PARKED");
    mark(root, [MINE]);
    assert.equal(end(root, { session_id: MINE }).status, 0);
    assert.equal(probe(root, MINE).force, true);
    seedRow(root, landed);
    assert.deepEqual(probe(root, MINE), { active: false, force: false }, landed);
  }
});

test("a new /auto pass leaves auto-force alone", () => {
  const root = fixture();
  seedRow(root, "PARKED");
  mark(root, [MINE]);
  assert.equal(end(root, { session_id: MINE }).status, 0);
  const before = fs.readFileSync(forceFile(root, MINE), "utf8");
  mark(root, [MINE]);
  assert.equal(fs.readFileSync(forceFile(root, MINE), "utf8"), before);
});

test("an unlink error other than no-marker exits non-zero and changes nothing", () => {
  const root = fixture();
  const dir = markerFile(root, MINE);
  fs.mkdirSync(dir, { recursive: true });
  const done = end(root, { session_id: MINE });
  assert.notEqual(done.status, 0);
  assert.ok(done.stderr.trim().length > 0, "the message reaches stderr");
  assert.ok(fs.statSync(dir).isDirectory(), "the directory stays");
  assert.equal(fs.existsSync(forceFile(root, MINE)), false, "no auto-force written");
});

// ARCH-AUTO-10 / ARCH-LAND-31 lifetime: auto-force holds up to 24 h from the original marker's `at`, however the rows stand.
const HOUR = 60 * 60 * 1000;
function writeForce(root, sid, plan, ageMs) {
  const dir = path.dirname(forceFile(root, sid));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(forceFile(root, sid), JSON.stringify({ plan, at: new Date(Date.now() - ageMs).toISOString() }) + "\n");
}
const guard = (root, sid, command) => spawnSync(process.execPath, [path.join(HERE, "pre-guard.mjs")], {
  cwd: root, env: childEnv(root), encoding: "utf8", input: JSON.stringify({ session_id: sid, tool_name: "Bash", tool_input: { command } }),
});

test("an auto-force older than 24 h no longer holds; a younger one does", () => {
  const root = fixture();
  seedRow(root, "PARKED");
  writeForce(root, MINE, "kid", 23 * HOUR);
  assert.deepEqual(probe(root, MINE), { active: false, force: true }, "23 h old, PARKED row: holds");
  writeForce(root, MINE, "kid", 25 * HOUR);
  assert.deepEqual(probe(root, MINE), { active: false, force: false }, "25 h old: expired despite the PARKED row");
});

test("a null-plan marker copied into auto-force holds until it expires", () => {
  const root = fixture();
  seedRow(root, "MERGED");
  fs.mkdirSync(path.dirname(markerFile(root, MINE)), { recursive: true });
  fs.writeFileSync(markerFile(root, MINE), JSON.stringify({ plan: null, at: new Date(Date.now() - 2 * HOUR).toISOString() }) + "\n");
  assert.equal(end(root, { session_id: MINE }).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(forceFile(root, MINE), "utf8")).plan, null, "auto-force carries the null plan");
  assert.equal(probe(root, MINE).force, true, "null plan holds although every row is MERGED");
  writeForce(root, MINE, null, 25 * HOUR);
  assert.equal(probe(root, MINE).force, false, "expired");
});

test("with only auto-force present and a PARKED family row, pre-guard denies git push --force origin main", () => {
  const root = fixture();
  seedRow(root, "PARKED");
  writeForce(root, MINE, "kid", HOUR);
  assert.equal(fs.existsSync(markerFile(root, MINE)), false, "no auto-active");
  const denied = guard(root, MINE, "git push --force origin main");
  assert.equal(denied.status, 2, denied.stderr);
  assert.match(denied.stderr, /BLOCKED/);
  writeForce(root, MINE, "kid", 25 * HOUR);
  assert.notEqual(guard(root, MINE, "git push --force origin main").status, 2, "expired auto-force: the force block is off");
});

test("when auto-force cannot be written, auto-end exits non-zero and auto-active stays", () => {
  const root = fixture();
  seedRow(root, "PARKED");
  mark(root, [MINE]);
  fs.mkdirSync(forceFile(root, MINE), { recursive: true });
  const done = end(root, { session_id: MINE });
  assert.notEqual(done.status, 0);
  assert.ok(done.stderr.trim().length > 0, "the message reaches stderr");
  assert.ok(fs.statSync(markerFile(root, MINE)).isFile(), "auto-active stays");
  assert.ok(fs.statSync(forceFile(root, MINE)).isDirectory());
});

// ARCH-STATE-02: the marker's path comes from session id + project id, never cwd, so auto-end finds it from any cwd.
function git(root, ...args) {
  const done = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
}
const endIn = (root, cwd, body) => spawnSync(process.execPath, [AUTO_END], { cwd, env: childEnv(root), input: JSON.stringify(body), encoding: "utf8" });

function crossCwd(label, makeCwd) {
  test(`auto-end run from ${label} with CLAUDE_PROJECT_DIR = root ends the root's marker and leaves auto-force under the root`, () => {
    const root = fixture();
    seedRow(root, "PARKED");
    mark(root, [MINE, THEIRS]);
    const cwd = makeCwd(root);
    assert.notEqual(fs.realpathSync(cwd), fs.realpathSync(root), "the cwd is not the root");
    assert.equal(fs.existsSync(path.join(cwd, ".craftsman")), false, "no session state under the cwd");
    const done = endIn(root, cwd, { session_id: MINE });
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(JSON.parse(done.stdout), { ended: true });
    assert.equal(fs.existsSync(markerFile(root, MINE)), false, "the root's marker is gone");
    assert.ok(fs.existsSync(forceFile(root, MINE)), "auto-force sits under the root");
    assert.ok(fs.existsSync(markerFile(root, THEIRS)), "another session's marker stays");
    assert.equal(fs.existsSync(path.join(cwd, ".craftsman")), false, "nothing written under the cwd");
  });
}

crossCwd("a subdirectory", (root) => {
  const sub = path.join(root, "packages", "deep");
  fs.mkdirSync(sub, { recursive: true });
  return sub;
});

crossCwd("a linked worktree of the fixture", (root) => {
  git(root, "commit", "--allow-empty", "-q", "-m", "base");
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(path.dirname(root), "craftsman-auto-end-wt-")));
  fixtures.push(parent);
  const wt = path.join(parent, "wt");
  git(root, "worktree", "add", "-q", "-b", "feat/x", wt);
  return wt;
});
