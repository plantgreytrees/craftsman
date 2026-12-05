import { afterEach, test } from "node:test";
import { gitRootedTmp } from "./lib/fixture-root.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { currentState, transition } from "./tracker.mjs";
import { buildIndex } from "./lib/plan-index.mjs";
import { slugOutcome } from "./lib/plan-outcome.mjs";
import { buildManifest, manifestPath, planSlug, syncRunManifest } from "./run-manifest.mjs";

const fixtures = new Set();
function context() {
  const root = gitRootedTmp("craftsman-run-manifest-");
  fixtures.add(root);
  return { id: ".", root, stateDir: path.join(root, ".craftsman") };
}
afterEach(() => {
  for (const fixture of fixtures) fs.rmSync(fixture, { recursive: true, force: true });
  fixtures.clear();
});

const PLAN = "docs/plans/demo.md";
const DECISION = { question: "Which queue?", options: ["redis", "sqs"], recommended: "redis" };
const move = (selected, unit, status, extra = {}) =>
  transition({ plan: PLAN, unit, status, evidence: `${unit} ${status}`, ...extra }, selected);
const read = (selected) => JSON.parse(fs.readFileSync(manifestPath(selected, PLAN), "utf8"));

// What the ledger says, feature by feature — the manifest must equal it.
function fromLedger(selected) {
  return currentState(selected).filter((row) => row.plan === PLAN)
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((row) => ({ unit: row.unit, status: row.status, decision: row.status === "PARKED" ? row.decision : null }));
}
const brief = (manifest) => manifest.features.map(({ unit, status, decision }) => ({ unit, status, decision }));

test("run-manifest: .craftsman/runs/<slug>.json matches the ledger after every transition (ARCH-TRACKER-01)", () => {
  const selected = context();
  fs.mkdirSync(selected.stateDir, { recursive: true });
  fs.writeFileSync(path.join(selected.stateDir, "acceptance.md"), [
    "- [x] [unit:alpha] first", "- [ ] [unit:alpha] second", "- [ ] [unit:S-beta] scoped", "- [ ] plan-wide",
  ].join("\n") + "\n");
  assert.equal(manifestPath(selected, PLAN), path.join(selected.root, ".craftsman", "runs", "demo.json"));

  const steps = [
    ["alpha", "PENDING"], ["beta", "PENDING", { scope_id: "S-beta" }], ["alpha", "IN_PROGRESS"], ["beta", "IN_PROGRESS"],
    ["beta", "PARKED", { autonomous: true, decision: DECISION }], ["alpha", "BLOCKED"],
  ];
  for (const [unit, status, extra] of steps) {
    move(selected, unit, status, extra);
    assert.deepEqual(brief(read(selected)), fromLedger(selected), `after ${unit} → ${status}`);
  }
  const manifest = read(selected);
  assert.equal(manifest.slug, "demo");
  assert.equal(manifest.plan, PLAN);
  assert.deepEqual(manifest.features, [
    { unit: "alpha", status: "BLOCKED", criteria: { ticked: 1, total: 2 }, decision: null },
    { unit: "beta", status: "PARKED", criteria: { ticked: 0, total: 1 }, decision: DECISION },
  ]);

  // Unparked → the decision leaves the manifest with the ledger.
  move(selected, "beta", "IN_PROGRESS");
  assert.deepEqual(brief(read(selected)), fromLedger(selected));
  assert.equal(read(selected).features[1].decision, null);
});

test("run-manifest: a hand edit is overwritten by the next transition", () => {
  const selected = context();
  move(selected, "alpha", "PENDING");
  move(selected, "beta", "PENDING");
  const file = manifestPath(selected, PLAN);
  const tampered = read(selected);
  tampered.features[0].status = "COMPLETE";
  tampered.features.push({ unit: "ghost", status: "COMPLETE", criteria: { ticked: 9, total: 9 }, decision: null });
  fs.writeFileSync(file, JSON.stringify(tampered));

  move(selected, "beta", "IN_PROGRESS");
  assert.deepEqual(brief(read(selected)), fromLedger(selected));
  assert.ok(!read(selected).features.some((f) => f.unit === "ghost"));

  // Even a direct sync with nothing new restores it from the ledger.
  fs.writeFileSync(file, "{}");
  assert.equal(syncRunManifest(selected, PLAN, currentState(selected)).changed, true);
  assert.deepEqual(brief(read(selected)), fromLedger(selected));
  assert.equal(syncRunManifest(selected, PLAN, currentState(selected)).changed, false, "no-op when it already matches");
});

test("run-manifest: one file per plan, and other plans' rows stay out", () => {
  const selected = context();
  move(selected, "alpha", "PENDING");
  transition({ plan: "docs/plans/other.md", unit: "zeta", status: "PENDING" }, selected);
  assert.deepEqual(read(selected).features.map((f) => f.unit), ["alpha"]);
  const other = JSON.parse(fs.readFileSync(manifestPath(selected, "docs/plans/other.md"), "utf8"));
  assert.deepEqual(other.features.map((f) => f.unit), ["zeta"]);
  assert.equal(planSlug("docs/plans/a-b.md"), "a-b");
  assert.deepEqual(buildManifest(PLAN, [], "").features, []);
});

test("run-manifest: features[] stays units and feature_groups is added, with and without features (ARCH-TRACKER-07)", () => {
  const plain = context();
  move(plain, "solo", "PENDING");
  const flat = read(plain);
  assert.deepEqual(flat.features.map((f) => f.unit), ["solo"]);
  assert.deepEqual(flat.feature_groups, []);
  assert.equal(flat.features[0].feature, undefined);

  const grouped = context();
  move(grouped, "a1", "PENDING", { feature: "F1", feature_branch: "feat/f1", scope_id: "S-a1" });
  move(grouped, "a2", "PENDING", { feature: "F1", feature_branch: "feat/f1" });
  move(grouped, "b1", "PENDING");
  const manifest = read(grouped);
  assert.deepEqual(manifest.features.map((f) => f.unit), ["a1", "a2", "b1"]);
  assert.deepEqual(manifest.feature_groups, [{ feature: "F1", feature_branch: "feat/f1", units: ["a1", "a2"] }]);
  assert.equal(currentState(grouped).find((r) => r.unit === "a1").scope_id, "S-a1");
});

test("run-manifest: an additive outcome block appears only with an index (ARCH-TRACKER-17, ARCH-TRACKER-07)", () => {
  const rows = [{ key: ".::docs/plans/demo.md::a", project: ".", plan: PLAN, unit: "a", status: "COMPLETE" }];
  const index = buildIndex([{ slug: "demo", path: PLAN, text: "---\nunits:\n  - id: a\n---\n" }]);
  const withIndex = buildManifest(PLAN, rows, "", index);
  assert.equal(withIndex.outcome.outcome, "delivered");
  assert.equal(withIndex.outcome.slug, "demo");
  assert.match(withIndex.outcome.line, /^OUTCOME: delivered/);
  assert.equal("outcome" in buildManifest(PLAN, rows, ""), false);
  const { outcome, ...rest } = withIndex;
  assert.deepEqual(rest, buildManifest(PLAN, rows, ""));
});

test("run-manifest: an unindexed slug carries the family-of-one outcome whenever an index loads (ARCH-TRACKER-17)", () => {
  const rows = [
    { key: ".::docs/plans/demo.md::a", project: ".", plan: PLAN, unit: "a", status: "COMPLETE" },
    { key: ".::docs/plans/demo.md::b", project: ".", plan: PLAN, unit: "b", status: "PARKED" },
  ];
  const index = buildIndex([{ slug: "other", path: "docs/plans/other.md", text: "---\nunits:\n  - id: x\n---\n" }]);
  assert.equal(index.get("demo"), undefined);
  const manifest = buildManifest(PLAN, rows, "", index);
  assert.deepEqual(manifest.outcome, slugOutcome("demo", rows, index));
  assert.equal("outcome" in buildManifest(PLAN, rows, "", null), false);
  assert.equal("outcome" in buildManifest(PLAN, rows, ""), false);
});
