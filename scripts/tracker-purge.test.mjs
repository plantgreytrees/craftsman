import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { gitRootedTmp } from "./lib/fixture-root.mjs";
import { archivedPlans, droppedKeys } from "./lib/ledger-keys.mjs";
import { STATE_DIR } from "./lib/core.mjs";

// ARCH-TRACKER-19: `tracker.mjs purge` removes a plan's rows with no archive
// heading, and only for an owner: never autonomous, never while /auto runs.
// Every case runs in a child whose CLAUDE_PROJECT_DIR is the fixture root, so
// session markers resolve inside the fixture (ARCH-STATE-01).
const DIR = import.meta.dirname;
const GONE = "docs/plans/gone.md";
const KEEP = "docs/plans/keep.md";
const SEED = [[GONE, "a"], [GONE, "b"], [KEEP, "c"]];
const SID = "purge-session";
const OTHER = "other-session";
const fixtures = [];
const realSessions = path.join(STATE_DIR, "sessions");
// Only this file's own session ids are probed: the real sessions tree holds live sessions' state.
const ownSessionDirs = [SID, OTHER].map((sid) => path.join(realSessions, sid));
const assertNoOwnSessionDirs = () => { for (const dir of ownSessionDirs) assert.equal(fs.existsSync(dir), false, `${dir} leaked into the real state dir`); };

test("before: none of this file's session dirs exist under the real sessions dir", assertNoOwnSessionDirs);

afterEach(() => { for (const f of fixtures.splice(0)) fs.rmSync(f, { recursive: true, force: true }); });

const CORE = JSON.stringify(path.join(DIR, "lib/core.mjs"));
const TRACKER = JSON.stringify(path.join(DIR, "tracker.mjs"));
const SEEDER = `
import { projectContext } from ${CORE};
import { transition } from ${TRACKER};
const context = projectContext(".");
for (const [plan, unit] of JSON.parse(process.env.JOB)) transition({ plan, unit, status: "PENDING" }, context);
`;
const PURGER = `
import { projectContext, writeAutoMarker } from ${CORE};
import { purgePlan } from ${TRACKER};
const job = JSON.parse(process.env.JOB);
if (job.marker) writeAutoMarker(job.input.session_id, job.marker);
for (const [sid, plan] of job.markers || []) writeAutoMarker(sid, plan);
try { console.log(JSON.stringify({ ok: purgePlan(job.input, projectContext(".")) })); }
catch (error) { console.log(JSON.stringify({ error: error.message })); }
`;

function child(root, code, job) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, JOB: JSON.stringify(job) };
  delete env.CLAUDE_CODE_SESSION_ID;
  const done = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: root, env, encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  return done.stdout;
}

// A git-rooted fixture whose ledger holds SEED; `setup` may add files before the purge.
function seeded(setup) {
  const root = gitRootedTmp("craftsman-purge-");
  fixtures.push(root);
  child(root, SEEDER, SEED);
  setup?.(root);
  return root;
}
const purge = (root, input, marker = null, markers = []) => JSON.parse(child(root, PURGER, { input, marker, markers }).trim().split("\n").pop());
const ledgerText = (root) => { try { return fs.readFileSync(path.join(root, ".craftsman", "tracker", "events.jsonl"), "utf8"); } catch { return ""; } };
const SYNCER = `
import { projectContext } from ${CORE};
import { syncTrackerDoc } from ${TRACKER};
console.log(JSON.stringify(syncTrackerDoc(projectContext("."))));
`;
const input = (extra = {}) => ({ plan: GONE, reason: "owner cleanup", session_id: SID, ...extra });

function assertRefused(root, result, pattern) {
  assert.match(result.error ?? "", pattern, JSON.stringify(result));
}
function refusalLeavesLedger(root, run) {
  const before = ledgerText(root);
  run();
  assert.equal(ledgerText(root), before, "a refusal leaves the ledger byte-identical");
}

test("purge refuses a missing reason", () => {
  const root = seeded();
  refusalLeavesLedger(root, () => {
    for (const reason of [undefined, "", "   "]) assertRefused(root, purge(root, input({ reason })), /reason/);
  });
});

test("purge refuses autonomous: true (no marker exists, so only this refusal can fire)", () => {
  const root = seeded();
  assert.equal(fs.existsSync(path.join(root, ".craftsman", "sessions")), false);
  refusalLeavesLedger(root, () => assertRefused(root, purge(root, input({ autonomous: true })), /autonomous/));
});

test("purge refuses while /auto is active for the caller's session", () => {
  const root = seeded();
  refusalLeavesLedger(root, () => assertRefused(root, purge(root, input(), GONE), /craftsman:auto run is active/));
  assert.ok(fs.existsSync(path.join(root, ".craftsman", "sessions", SID, "auto-active")), "the marker landed in the fixture");
});

test("purge refuses a plan whose docs/plans/<slug>.md exists", () => {
  const root = seeded((r) => {
    fs.mkdirSync(path.join(r, "docs", "plans"), { recursive: true });
    fs.writeFileSync(path.join(r, GONE), "# gone\n");
  });
  refusalLeavesLedger(root, () => assertRefused(root, purge(root, input()), /plan doc/));
});

test("purge refuses a plan with a TRACKER-archive.md heading", () => {
  const root = seeded((r) => {
    fs.mkdirSync(path.join(r, "docs", "plans"), { recursive: true });
    fs.writeFileSync(path.join(r, "docs", "plans", "TRACKER-archive.md"), "# Tracker archive\n\n## docs/plans/gone.md (2026-01-01)\n");
  });
  refusalLeavesLedger(root, () => assertRefused(root, purge(root, input()), /TRACKER-archive\.md/));
});

test("purge refuses a plan with no rows", () => {
  const root = seeded();
  refusalLeavesLedger(root, () => assertRefused(root, purge(root, input({ plan: "docs/plans/never-existed.md" })), /no tracker rows/));
});

test("purge removes only that plan's events, writes no archive heading and logs tracker_purged", () => {
  const archive = "# Tracker archive\n\n## docs/plans/older.md (2026-01-01)\n";
  const root = seeded((r) => {
    fs.mkdirSync(path.join(r, "docs", "plans"), { recursive: true });
    fs.writeFileSync(path.join(r, "docs", "plans", "TRACKER-archive.md"), archive);
  });
  const keepEvents = ledgerText(root).split("\n").filter((l) => l.includes("keep.md"));
  assert.equal(keepEvents.length, 1);
  const result = purge(root, input());
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(ledgerText(root), keepEvents.join("\n") + "\n", "only the other plan's events remain");
  assert.equal(fs.readFileSync(path.join(root, "docs", "plans", "TRACKER-archive.md"), "utf8"), archive, "no archive heading written");
  const events = fs.readFileSync(path.join(root, ".craftsman", "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const purged = events.filter((e) => e.ev === "tracker_purged");
  assert.equal(purged.length, 1);
  assert.equal(purged[0].plan, GONE);
  assert.equal(purged[0].units, 2);
  assert.equal(purged[0].reason, "owner cleanup");
});

test("purge is dispatched by the CLI action", () => {
  const root = seeded();
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  delete env.CLAUDE_CODE_SESSION_ID;
  const cli = (body) => spawnSync(process.execPath, [path.join(DIR, "tracker.mjs")], { cwd: root, env, input: JSON.stringify(body), encoding: "utf8" });
  const ok = cli({ action: "purge", project: ".", ...input() });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ledgerText(root).includes("gone.md"), false);
  assert.match(cli({ action: "nope", project: "." }).stderr, /purge/);
});

test("a purge excuses only its plan's committed keys; a purge without plan excuses nothing", () => {
  const root = gitRootedTmp("craftsman-purge-keys-");
  fixtures.push(root);
  const stateDir = path.join(root, ".craftsman");
  fs.mkdirSync(stateDir, { recursive: true });
  const log = (...evs) => fs.writeFileSync(path.join(stateDir, "events.jsonl"), evs.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const committed = [GONE, KEEP].map((plan) => JSON.stringify({ plan, unit: "a" })).join("\n") + "\n";
  const context = { stateDir };
  log({ ev: "tracker_purged", plan: GONE, units: 1, reason: "r" });
  assert.deepEqual([...archivedPlans(context).plans], ["gone"]);
  assert.equal(archivedPlans(context).all, false);
  assert.deepEqual(droppedKeys([], "", committed, context), ["keep|a"]);
  log({ ev: "tracker_purged", units: 1, reason: "r" });
  assert.equal(archivedPlans(context).all, false, "unlike an archive, a plan-less purge does not excuse everything");
  assert.equal(archivedPlans(context).plans.size, 0);
  assert.deepEqual(droppedKeys([], "", committed, context).sort(), ["gone|a", "keep|a"]);
  log({ ev: "tracker_purged", plan: GONE, units: 1, reason: "r" }, { ev: "tracker_published" });
  assert.equal(archivedPlans(context).plans.size, 0, "a purge before the last publish is already published");
});

// Fail closed (ARCH-TRACKER-19): with no session_id the per-session check would read the
// shared id, so any session's /auto marker refuses; a given session_id keeps its own scope.
test("purge with no session_id is refused while another session's /auto marker is active", () => {
  const root = seeded();
  for (const session_id of [undefined, "", "   ", false, 0, {}]) {
    refusalLeavesLedger(root, () => assertRefused(root, purge(root, input({ session_id }), null, [[OTHER, GONE]]), /no session_id and a \/craftsman:auto run is active/));
  }
  assert.ok(fs.existsSync(path.join(root, ".craftsman", "sessions", OTHER, "auto-active")), "the marker landed in the fixture");
});

test("purge with no session_id and no markers proceeds", () => {
  const root = seeded();
  const result = purge(root, input({ session_id: undefined }));
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(ledgerText(root).includes("gone.md"), false);
});

test("purge with a session_id ignores another session's marker (today's per-session scope)", () => {
  const root = seeded();
  const result = purge(root, input(), null, [[OTHER, GONE]]);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(ledgerText(root).includes("gone.md"), false);
});

test("a purge removes the purged plan's run manifest and leaves other plans' manifests", () => {
  const root = seeded();
  const runs = path.join(root, ".craftsman", "runs");
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(path.join(runs, "gone.json"), "{}\n");
  fs.writeFileSync(path.join(runs, "keep.json"), "{\"kept\":true}\n");
  const result = purge(root, input());
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(fs.existsSync(path.join(runs, "gone.json")), false, "the purged plan's manifest is gone");
  assert.equal(fs.readFileSync(path.join(runs, "keep.json"), "utf8"), "{\"kept\":true}\n", "another plan's manifest stays");
});

test("a purge whose run manifest cannot be removed still succeeds", () => {
  const root = seeded();
  const blocked = path.join(root, ".craftsman", "runs", "gone.json");
  fs.rmSync(blocked, { force: true }); // seeding may have synced a manifest file there
  fs.mkdirSync(blocked, { recursive: true });
  fs.writeFileSync(path.join(blocked, "inner"), "x\n");
  const result = purge(root, input());
  assert.deepEqual(result.ok?.purged?.slice().sort(), ["a", "b"], JSON.stringify(result));
  assert.equal(ledgerText(root).includes("gone.md"), false, "the plan's rows are gone");
  const events = fs.readFileSync(path.join(root, ".craftsman", "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(events.filter((e) => e.ev === "tracker_purged").length, 1, "tracker_purged is logged");
  assert.ok(fs.existsSync(path.join(blocked, "inner")), "the unremovable manifest is left alone");
  assert.equal(result.ok.manifest_kept, true, "the result flags the kept manifest");
  const kept = events.filter((e) => e.ev === "tracker_purge_manifest_kept");
  assert.equal(kept.length, 1, "tracker_purge_manifest_kept is logged once");
  assert.equal(kept[0].plan, GONE);
  assert.equal(kept[0].error, "ERR_FS_EISDIR");
});

test("a normal purge, and a purge with no manifest file, carry no manifest_kept", () => {
  for (const withFile of [true, false]) {
    const root = seeded();
    const file = path.join(root, ".craftsman", "runs", "gone.json");
    if (withFile) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "{}\n"); }
    else fs.rmSync(file, { force: true });
    const result = purge(root, input());
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal("manifest_kept" in result.ok, false, JSON.stringify(result));
    const events = fs.readFileSync(path.join(root, ".craftsman", "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(events.some((e) => e.ev === "tracker_purge_manifest_kept"), false);
  }
});

test("a purge of a refused plan leaves its run manifest", () => {
  const root = seeded();
  const runs = path.join(root, ".craftsman", "runs");
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(path.join(runs, "gone.json"), "{}\n");
  assertRefused(root, purge(root, input({ autonomous: true })), /autonomous/);
  assert.ok(fs.existsSync(path.join(runs, "gone.json")));
});

test("publish after a purge of committed keys renders without tracker_publish_refused", () => {
  const root = seeded((r) => {
    fs.mkdirSync(path.join(r, "docs", "plans"), { recursive: true });
    const committed = [[GONE, "a"], [GONE, "b"], [KEEP, "c"]].map(([plan, unit]) => JSON.stringify({ key: `.::${plan}::${unit}`, plan, unit, status: "PENDING" })).join("\n") + "\n";
    fs.writeFileSync(path.join(r, "docs", "plans", "TRACKER.jsonl"), committed);
  });
  const result = purge(root, input());
  assert.ok(result.ok, JSON.stringify(result));
  const synced = JSON.parse(child(root, SYNCER, null).trim().split("\n").pop());
  assert.equal(synced.refused, undefined, JSON.stringify(synced));
  const events = fs.readFileSync(path.join(root, ".craftsman", "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(events.some((e) => e.ev === "tracker_publish_refused"), false, "no committed key was refused");
  assert.ok(fs.readFileSync(path.join(root, "docs", "plans", "TRACKER.md"), "utf8").includes("keep"), "the block still renders the kept plan");
});

test("after: none of this file's session dirs exist under the real sessions dir", assertNoOwnSessionDirs);
