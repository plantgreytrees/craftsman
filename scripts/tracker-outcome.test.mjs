// tracker.mjs outcome, the run_outcome log, and the tracker_row_unclassified warning
// (ARCH-TRACKER-17, ARCH-TRACKER-21). Every fixture is its own git root (ARCH-TRACKER-20).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { gitRootedTmp } from "./lib/fixture-root.mjs";
import { STATE_DIR } from "./lib/core.mjs";
import { currentState, ledgerPath, manifestTargets, transition as rawTransition } from "./tracker.mjs";

// The in-process cases name a session of their own. A transition with no session_id that sets origin is refused
// while any session holds an /auto marker under the real state dir, and a unit run is exactly such a time.
// Markers for the origin-refusal cases below are written only under a fixture, in child processes.
const transition = (input, context) => rawTransition({ session_id: "outcome-test", ...input }, context);

const TRACKER = path.join(import.meta.dirname, "tracker.mjs");
const fixtures = [];
afterEach(() => { for (const f of fixtures.splice(0)) fs.rmSync(f, { recursive: true, force: true }); });

const doc = (root, slug, front, body = "body\n") => {
  fs.mkdirSync(path.join(root, "docs", "plans"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "plans", `${slug}.md`), `---\n${front}\n---\n${body}`);
};
const plan = (slug) => `docs/plans/${slug}.md`;
const ctxOf = (root) => ({ id: ".", root, stateDir: path.join(root, ".craftsman") });

// A delivered family: an epic, a feature child with two planned units, plus follow-ups.
function family() {
  const root = gitRootedTmp("craftsman-outcome-");
  fixtures.push(root);
  doc(root, "fam", "level: epic\nchildren: [kid]");
  doc(root, "kid", "level: feature\nparent: fam\nunits:\n  - id: k1\n  - id: k2");
  const rows = [
    ["kid", "k1", "COMPLETE"], ["kid", "k2", "COMPLETE"],
    ["kid", "followup-a", "PENDING"], ["kid", "followup-b", "COMPLETE"],
  ];
  const file = ledgerPath(ctxOf(root));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map(([slug, unit, status]) => JSON.stringify({
    key: `.::${plan(slug)}::${unit}`, project: ".", plan: plan(slug), unit, status, evidence: "seed", updated_at: "2026-01-01T00:00:00.000Z",
  })).join("\n") + "\n");
  return root;
}
const cli = (root, body) => {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  delete env.CLAUDE_CODE_SESSION_ID;
  return spawnSync(process.execPath, [TRACKER], { cwd: root, env, input: JSON.stringify(body), encoding: "utf8" });
};
const logged = (root, ev) => {
  const file = path.join(root, ".craftsman", "events.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.ev === ev);
};

test("outcome CLI: a delivered family with open follow-ups prints delivered, follow-ups counted", () => {
  const root = family();
  const done = cli(root, { action: "outcome", project: ".", slug: "fam" });
  assert.equal(done.status, 0, done.stderr);
  const out = JSON.parse(done.stdout.split("\n")[0]);
  assert.equal(out.outcome, "delivered");
  assert.equal(out.planned_done, 2);
  assert.equal(out.planned_total, 2);
  assert.equal(out.followups_open, 1);
  assert.equal(out.followups_total, 2);
  assert.match(out.line, /^OUTCOME: delivered/);
});

test("outcome CLI accepts a docs/plans path and logs run_outcome", () => {
  const root = family();
  const done = cli(root, { action: "outcome", project: ".", slug: plan("fam") });
  assert.equal(done.status, 0, done.stderr);
  const [event] = logged(root, "run_outcome");
  assert.deepEqual(
    { slug: event.slug, outcome: event.outcome, planned_done: event.planned_done, planned_total: event.planned_total, followups_open: event.followups_open, unclassified: event.unclassified },
    { slug: "fam", outcome: "delivered", planned_done: 2, planned_total: 2, followups_open: 1, unclassified: 0 },
  );
});

test("outcome CLI: an unknown slug errors", () => {
  const root = family();
  const done = cli(root, { action: "outcome", project: ".", slug: "nope" });
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /outcome: unknown slug nope/);
  assert.equal(logged(root, "run_outcome").length, 0);
});

test("the action error text names outcome", () => {
  const root = family();
  assert.match(cli(root, { action: "bogus", project: "." }).stderr, /outcome/);
});

test("a first-time unclassified row logs tracker_row_unclassified and the transition succeeds (ARCH-TRACKER-21)", () => {
  const root = family();
  const context = ctxOf(root);
  const event = transition({ plan: plan("kid"), unit: "stray", status: "PENDING" }, context);
  assert.equal(event.status, "PENDING");
  assert.equal(currentState(context).some((r) => r.unit === "stray"), true);
  assert.deepEqual(logged(root, "tracker_row_unclassified").map((e) => [e.plan, e.unit]), [[plan("kid"), "stray"]]);
  // Not the row's first event: no second warning.
  transition({ plan: plan("kid"), unit: "stray", status: "IN_PROGRESS" }, context);
  assert.equal(logged(root, "tracker_row_unclassified").length, 1);
});

test("planned and followup- rows log no warning", () => {
  const root = family();
  doc(root, "kid", "level: feature\nparent: fam\nunits:\n  - id: k1\n  - id: k2\n  - id: k3");
  const context = ctxOf(root);
  transition({ plan: plan("kid"), unit: "k3", status: "PENDING" }, context);
  transition({ plan: plan("kid"), unit: "followup-new", status: "PENDING" }, context);
  assert.equal(logged(root, "tracker_row_unclassified").length, 0);
});

test("a plan with no doc logs no warning", () => {
  const root = family();
  transition({ plan: plan("ghost"), unit: "g", status: "PENDING" }, ctxOf(root));
  assert.equal(logged(root, "tracker_row_unclassified").length, 0);
});

test("an index read that throws never fails a transition (fail open)", () => {
  const root = family();
  doc(root, "broken", "level: bogus");
  const context = ctxOf(root);
  const event = transition({ plan: plan("kid"), unit: "stray2", status: "PENDING" }, context);
  assert.equal(event.status, "PENDING");
  assert.equal(logged(root, "tracker_row_unclassified").length, 0);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, ".craftsman", "runs", "kid.json"), "utf8"));
  assert.equal("outcome" in manifest, false);
});

test("a transition on a derived scrutinise- row re-syncs the source plan's manifest (delivered -> open)", () => {
  const root = gitRootedTmp("craftsman-outcome-");
  fixtures.push(root);
  doc(root, "x", "level: feature\nunits:\n  - id: x1");
  doc(root, "scrutinise-x", "parent: x\nunits:\n  - id: s1");
  const context = ctxOf(root);
  const file = path.join(root, ".craftsman", "tracker", "events.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    key: `.::${plan("x")}::x1`, project: ".", plan: plan("x"), unit: "x1", status: "COMPLETE", evidence: "seed", updated_at: "2026-01-01T00:00:00.000Z",
  }) + "\n");
  const manifestFile = path.join(root, ".craftsman", "runs", "x.json");
  transition({ plan: plan("x"), unit: "x1", status: "COMPLETE", evidence: "again" }, context);
  assert.equal(JSON.parse(fs.readFileSync(manifestFile, "utf8")).outcome.outcome, "delivered");
  transition({ plan: plan("scrutinise-x"), unit: "s1", status: "PENDING" }, context);
  assert.equal(JSON.parse(fs.readFileSync(manifestFile, "utf8")).outcome.outcome, "open");
});

test("outcome CLI: a slug with rows but no plan doc reports as a family of one", () => {
  const root = family();
  const file = ledgerPath(ctxOf(root));
  fs.appendFileSync(file, JSON.stringify({
    key: `.::${plan("ghost")}::g1`, project: ".", plan: plan("ghost"), unit: "g1", status: "PENDING", evidence: "seed", updated_at: "2026-01-01T00:00:00.000Z",
  }) + "\n");
  const done = cli(root, { action: "outcome", project: ".", slug: "ghost" });
  assert.equal(done.status, 0, done.stderr);
  const out = JSON.parse(done.stdout.split("\n")[0]);
  assert.equal(out.slug, "ghost");
  assert.equal(out.outcome, "not determined");
  assert.equal(logged(root, "run_outcome").length, 1);
});

// transition's optional origin (ARCH-TRACKER-17, ARCH-TRACKER-02): it wins over prefix and membership.
const kidWith = (root, ...ids) => doc(root, "kid", `level: feature\nparent: fam\nunits:\n${["k1", "k2", ...ids].map((id) => `  - id: ${id}`).join("\n")}`);
const outcomeOfFam = (root) => {
  const done = cli(root, { action: "outcome", project: ".", slug: "fam" });
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout.split("\n")[0]);
};

test("origin follow-up on a planned-id unit counts as a follow-up in outcome", () => {
  const root = family();
  kidWith(root, "k3");
  transition({ plan: plan("kid"), unit: "k3", status: "PENDING", origin: "follow-up" }, ctxOf(root));
  const out = outcomeOfFam(root);
  assert.equal(out.outcome, "delivered");
  assert.equal(out.planned_total, 2);
  assert.equal(out.followups_open, 2);
  assert.equal(logged(root, "tracker_row_unclassified").length, 0);
});

test("origin plan on a followup- named unit counts as planned in outcome", () => {
  const root = family();
  transition({ plan: plan("kid"), unit: "followup-x", status: "PENDING", origin: "plan" }, ctxOf(root));
  const out = outcomeOfFam(root);
  assert.equal(out.outcome, "open");
  assert.equal(out.planned_total, 3);
  assert.equal(out.planned_done, 2);
  assert.equal(out.followups_open, 1);
});

test("an invalid origin is refused and the ledger is unchanged", () => {
  const root = family();
  const context = ctxOf(root);
  const before = fs.readFileSync(ledgerPath(context), "utf8");
  for (const bad of ["planned", "", null, 1, "Plan"]) {
    assert.throws(() => transition({ plan: plan("kid"), unit: "k9", status: "PENDING", origin: bad }, context), /origin must be "plan" or "follow-up"/);
  }
  assert.equal(fs.readFileSync(ledgerPath(context), "utf8"), before);
});

test("origin survives a later transition that omits it, and an absent origin adds no field", () => {
  const root = family();
  const context = ctxOf(root);
  transition({ plan: plan("kid"), unit: "followup-y", status: "PENDING", origin: "plan" }, context);
  const next = transition({ plan: plan("kid"), unit: "followup-y", status: "IN_PROGRESS", evidence: "go" }, context);
  assert.equal(next.origin, "plan");
  assert.equal(currentState(context).find((r) => r.unit === "followup-y").origin, "plan");
  const plain = transition({ plan: plan("kid"), unit: "plain", status: "PENDING" }, context);
  assert.equal("origin" in plain, false);
  const flipped = transition({ plan: plan("kid"), unit: "followup-y", status: "BLOCKED", evidence: "x", origin: "follow-up" }, context);
  assert.equal(flipped.origin, "follow-up");
});

// An autonomous run never sets or changes a row's origin (ARCH-TRACKER-17, ARCH-TRACKER-04).
const ORIGIN_REFUSED = /origin refused: an autonomous run never sets or changes a row's origin/;

test("autonomous: a first-time origin is refused and the ledger is byte-identical", () => {
  const root = family();
  const context = ctxOf(root);
  transition({ plan: plan("kid"), unit: "k9", status: "PENDING" }, context);
  const before = fs.readFileSync(ledgerPath(context), "utf8");
  assert.throws(() => transition({ plan: plan("kid"), unit: "k9", status: "IN_PROGRESS", evidence: "go", origin: "follow-up", autonomous: true }, context), ORIGIN_REFUSED);
  assert.throws(() => transition({ plan: plan("kid"), unit: "k10", status: "PENDING", origin: "plan", autonomous: true }, context), ORIGIN_REFUSED);
  assert.equal(fs.readFileSync(ledgerPath(context), "utf8"), before);
});

test("autonomous: a flip of origin is refused and the ledger is byte-identical", () => {
  const root = family();
  const context = ctxOf(root);
  transition({ plan: plan("kid"), unit: "followup-z", status: "PENDING", origin: "plan" }, context);
  const before = fs.readFileSync(ledgerPath(context), "utf8");
  assert.throws(() => transition({ plan: plan("kid"), unit: "followup-z", status: "IN_PROGRESS", evidence: "go", origin: "follow-up", autonomous: true }, context), ORIGIN_REFUSED);
  assert.equal(fs.readFileSync(ledgerPath(context), "utf8"), before);
  assert.equal(currentState(context).find((r) => r.unit === "followup-z").origin, "plan");
});

test("autonomous: re-sending the same origin proceeds, omitting it carries the value forward", () => {
  const root = family();
  const context = ctxOf(root);
  transition({ plan: plan("kid"), unit: "followup-w", status: "PENDING", origin: "plan" }, context);
  const same = transition({ plan: plan("kid"), unit: "followup-w", status: "IN_PROGRESS", evidence: "go", origin: "plan", autonomous: true }, context);
  assert.equal(same.origin, "plan");
  const omitted = transition({ plan: plan("kid"), unit: "followup-w", status: "BLOCKED", evidence: "x", autonomous: true }, context);
  assert.equal(omitted.origin, "plan");
  assert.equal(currentState(context).find((r) => r.unit === "followup-w").origin, "plan");
});

test("non-autonomous callers still set and flip origin", () => {
  const root = family();
  const context = ctxOf(root);
  const set = transition({ plan: plan("kid"), unit: "k8", status: "PENDING", origin: "follow-up", autonomous: false }, context);
  assert.equal(set.origin, "follow-up");
  const flipped = transition({ plan: plan("kid"), unit: "k8", status: "IN_PROGRESS", evidence: "go", origin: "plan" }, context);
  assert.equal(flipped.origin, "plan");
});

// While an /auto run is active nobody sets or changes a row's origin, flag or not (ARCH-TRACKER-17, ARCH-AUTO-12).
// Each case runs in a child rooted at the fixture, so markers land only under the fixture's sessions dir.
const AUTO_REFUSED = /origin refused: a \/craftsman:auto run is active; set origin before or after the run/;
const MINE = "origin-auto-mine";
const THEIRS = "origin-auto-theirs";
const realSessions = path.join(STATE_DIR, "sessions");
const ownSessionDirs = [MINE, THEIRS].map((sid) => path.join(realSessions, sid));
const assertNoOwnSessionDirs = () => { for (const dir of ownSessionDirs) assert.equal(fs.existsSync(dir), false, `${dir} leaked into the real state dir`); };
test("before: none of the origin-auto session dirs exist under the real sessions dir", assertNoOwnSessionDirs);

const CORE = JSON.stringify(path.join(import.meta.dirname, "lib/core.mjs"));
const TRACKER_URL = JSON.stringify(path.join(import.meta.dirname, "tracker.mjs"));
const MARKED = `
import { projectContext, writeAutoMarker } from ${CORE};
import { transition } from ${TRACKER_URL};
const job = JSON.parse(process.env.JOB);
for (const [sid, plan] of job.markers) writeAutoMarker(sid, plan);
try { console.log(JSON.stringify({ ok: transition(job.input, projectContext(".")) })); }
catch (error) { console.log(JSON.stringify({ error: error.message })); }
`;
function marked(root, markers, input) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, JOB: JSON.stringify({ markers, input }) };
  delete env.CLAUDE_CODE_SESSION_ID;
  const done = spawnSync(process.execPath, ["--input-type=module", "-e", MARKED], { cwd: root, env, encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout.trim().split("\n").pop());
}
const ledgerOf = (root) => fs.readFileSync(ledgerPath(ctxOf(root)), "utf8");
const KID = plan("kid");
const markerFile = (root, sid) => path.join(root, ".craftsman", "sessions", sid, "auto-active");
const setOrigin = (extra = {}) => ({ plan: KID, unit: "k9", status: "PENDING", origin: "follow-up", ...extra });

test("auto active: a transition from the marked session that sets origin is refused without an autonomous flag", () => {
  const root = family();
  const before = ledgerOf(root);
  const result = marked(root, [[MINE, KID]], setOrigin({ session_id: MINE }));
  assert.match(result.error, AUTO_REFUSED, JSON.stringify(result));
  assert.equal(ledgerOf(root), before);
  assert.ok(fs.existsSync(markerFile(root, MINE)), "the marker landed in the fixture");
});

test("auto active: a change of an existing origin is refused too", () => {
  const root = family();
  transition({ plan: KID, unit: "followup-q", status: "PENDING", origin: "plan" }, ctxOf(root));
  const before = ledgerOf(root);
  const result = marked(root, [[MINE, KID]], { plan: KID, unit: "followup-q", status: "IN_PROGRESS", evidence: "go", origin: "follow-up", session_id: MINE });
  assert.match(result.error, AUTO_REFUSED, JSON.stringify(result));
  assert.equal(ledgerOf(root), before);
});

test("auto active: another session's marker refuses a transition with no session_id that sets origin", () => {
  const root = family();
  const before = ledgerOf(root);
  for (const session_id of [undefined, "", "   ", false, 0]) {
    const result = marked(root, [[THEIRS, KID]], setOrigin({ session_id }));
    assert.match(result.error, AUTO_REFUSED, JSON.stringify(result));
  }
  assert.equal(ledgerOf(root), before);
  assert.ok(fs.existsSync(markerFile(root, THEIRS)), "the marker landed in the fixture");
});

test("auto active: another session's marker does not refuse a transition from a given session_id", () => {
  const root = family();
  const result = marked(root, [[THEIRS, KID]], setOrigin({ session_id: MINE }));
  assert.equal(result.ok?.origin, "follow-up", JSON.stringify(result));
  assert.equal(currentState(ctxOf(root)).find((r) => r.unit === "k9").origin, "follow-up");
});

test("no marker: setting origin proceeds, with or without a session_id", () => {
  const root = family();
  assert.equal(marked(root, [], setOrigin({ session_id: MINE })).ok?.origin, "follow-up");
  assert.equal(marked(root, [], setOrigin({ unit: "k10" })).ok?.origin, "follow-up");
  assert.equal(fs.existsSync(path.join(root, ".craftsman", "sessions")), false);
});

test("auto active: re-sending the same origin, or omitting it, proceeds", () => {
  const root = family();
  transition({ plan: KID, unit: "followup-r", status: "PENDING", origin: "plan" }, ctxOf(root));
  for (const session_id of [MINE, undefined]) {
    const same = marked(root, [[MINE, KID]], { plan: KID, unit: "followup-r", status: "IN_PROGRESS", evidence: "go", origin: "plan", session_id });
    assert.equal(same.ok?.origin, "plan", JSON.stringify(same));
    const omitted = marked(root, [[MINE, KID]], { plan: KID, unit: "followup-r", status: "BLOCKED", evidence: "x", session_id });
    assert.equal(omitted.ok?.origin, "plan", JSON.stringify(omitted));
    transition({ plan: KID, unit: "followup-r", status: "IN_PROGRESS", evidence: "again" }, ctxOf(root));
  }
});

test("a non-boolean autonomous with origin throws and the ledger is byte-identical", () => {
  const root = family();
  const context = ctxOf(root);
  transition({ plan: KID, unit: "k9", status: "PENDING" }, context);
  const before = ledgerOf(root);
  for (const autonomous of ["true", 1]) {
    assert.throws(() => transition({ plan: KID, unit: "k9", status: "IN_PROGRESS", evidence: "go", origin: "follow-up", autonomous }, context), /autonomous must be a boolean/);
    assert.throws(() => transition({ plan: KID, unit: "k11", status: "PENDING", origin: "plan", autonomous }, context), /autonomous must be a boolean/);
  }
  assert.equal(ledgerOf(root), before);
});

test("after: none of the origin-auto session dirs exist under the real sessions dir", assertNoOwnSessionDirs);

// Ancestor manifests stay current (ARCH-TRACKER-01): a transition on a feature re-syncs every ancestor's manifest.
const manifestOf = (root, slug) => JSON.parse(fs.readFileSync(path.join(root, ".craftsman", "runs", `${slug}.json`), "utf8"));

test("a feature transition writes the story and rows-less epic manifests; the epic outcome tracks a new planned row", () => {
  const root = gitRootedTmp("craftsman-outcome-");
  fixtures.push(root);
  // loadIndex refuses a feature plan under a story, so the third level is a derived doc (scrutinise-<story>).
  doc(root, "epic-e", "level: epic\nchildren: [story-s]");
  doc(root, "story-s", "level: story\nparent: epic-e");
  doc(root, "scrutinise-story-s", "parent: story-s\nunits:\n  - id: f1");
  const context = ctxOf(root);
  transition({ plan: plan("scrutinise-story-s"), unit: "f1", status: "COMPLETE", evidence: "done" }, context);
  for (const slug of ["scrutinise-story-s", "story-s", "epic-e"]) assert.equal(fs.existsSync(path.join(root, ".craftsman", "runs", `${slug}.json`)), true, slug);
  const epic = manifestOf(root, "epic-e");
  assert.deepEqual(epic.features, []);
  assert.equal(epic.outcome.outcome, "delivered");
  const printed = cli(root, { action: "outcome", project: ".", slug: "epic-e" });
  assert.equal(printed.status, 0, printed.stderr);
  assert.deepEqual(epic.outcome, JSON.parse(printed.stdout.split("\n")[0]));
  assert.match(epic.outcome.line, /^OUTCOME: delivered/);
  assert.equal(manifestOf(root, "story-s").outcome.outcome, "delivered");

  doc(root, "scrutinise-story-s", "parent: story-s\nunits:\n  - id: f1\n  - id: f2");
  transition({ plan: plan("scrutinise-story-s"), unit: "f2", status: "PENDING" }, context);
  assert.equal(manifestOf(root, "epic-e").outcome.outcome, "open");
  assert.equal(manifestOf(root, "story-s").outcome.outcome, "open");
});

test("a parent cycle fails open: the transition succeeds, no outcome key, no ancestor manifest", () => {
  const root = gitRootedTmp("craftsman-outcome-");
  fixtures.push(root);
  doc(root, "cyc-a", "level: feature\nparent: cyc-b\nunits:\n  - id: a1");
  doc(root, "cyc-b", "level: feature\nparent: cyc-a\nunits:\n  - id: b1");
  const event = transition({ plan: plan("cyc-a"), unit: "a1", status: "PENDING" }, ctxOf(root));
  assert.equal(event.status, "PENDING");
  assert.equal("outcome" in manifestOf(root, "cyc-a"), false);
  assert.equal(fs.existsSync(path.join(root, ".craftsman", "runs", "cyc-b.json")), false);
});

// manifestTargets (ARCH-TRACKER-01): the pure ancestor walk behind manifestQuietly's re-sync.
test("manifestTargets: a cyclic index terminates and lists each plan once", () => {
  const index = new Map([["tt-a", { parent: "tt-b" }], ["tt-b", { parent: "tt-a" }]]);
  assert.deepEqual(manifestTargets(["docs/plans/tt-a.md"], [], index), ["docs/plans/tt-a.md", "docs/plans/tt-b.md"]);
  assert.deepEqual(manifestTargets(["docs/plans/tt-a.md", "docs/plans/tt-b.md"], [], index), ["docs/plans/tt-a.md", "docs/plans/tt-b.md"]);
});

test("manifestTargets: a self-parent terminates", () => {
  const index = new Map([["tt-a", { parent: "tt-a" }]]);
  assert.deepEqual(manifestTargets(["docs/plans/tt-a.md"], [], index), ["docs/plans/tt-a.md"]);
});

test("manifestTargets: a null index gives just the plans", () => {
  assert.deepEqual(manifestTargets(["docs/plans/tt-a.md", "docs/plans/tt-a.md", "docs/plans/tt-c.md"], [], null), ["docs/plans/tt-a.md", "docs/plans/tt-c.md"]);
});

test("manifestTargets: a row's own plan path is preferred over docs/plans/<slug>.md", () => {
  const index = new Map([["tt-a", { parent: "tt-p" }], ["tt-p", {}]]);
  const rows = [{ plan: "elsewhere/plans/tt-p.md" }];
  assert.deepEqual(manifestTargets(["docs/plans/tt-a.md"], rows, index), ["docs/plans/tt-a.md", "elsewhere/plans/tt-p.md"]);
  assert.deepEqual(manifestTargets(["docs/plans/tt-a.md"], [], index), ["docs/plans/tt-a.md", "docs/plans/tt-p.md"]);
});
