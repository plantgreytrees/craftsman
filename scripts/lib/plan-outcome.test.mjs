import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex } from "./plan-index.mjs";
import { OUTCOMES, classifyRow, slugOutcome } from "./plan-outcome.mjs";

const doc = (slug, fm = "") => ({ slug, text: `---\nslug: ${slug}\n${fm}---\n` });
const index = buildIndex([
  doc("main", "tracker_rows: [TRACKER#a, main#b]\nunits:\n  - id: 1\n    scope_id: a\n  - id: 2\n    scope_id: c\n"),
  doc("scrutinise-main", "parent: main\ntracker_rows: [TRACKER#s1]\n"),
  doc("empty", "tracker_rows: []\n"),
]);
const row = (unit, status, extra = {}) => ({ plan: "docs/plans/main.md", unit, scope_id: unit, status, ...extra });
const run = (rows, slug = "main") => slugOutcome(slug, rows, index);

test("OUTCOMES is a frozen constant of the four words", () => {
  assert.ok(Object.isFrozen(OUTCOMES));
  assert.deepEqual(Object.values(OUTCOMES), ["delivered", "stopped — needs you", "not determined", "open"]);
});

test("classifyRow: origin beats prefix beats membership", () => {
  const set = new Set(["a", "followup-x"]);
  assert.equal(classifyRow({ unit: "a", origin: "follow-up" }, set), "follow-up");
  assert.equal(classifyRow({ unit: "followup-x", origin: "plan" }, set), "planned");
  assert.equal(classifyRow({ unit: "followup-x" }, set), "follow-up");
  assert.equal(classifyRow({ unit: "a" }, set), "planned");
  assert.equal(classifyRow({ unit: "1", scope_id: "a" }, set), "planned");
  assert.equal(classifyRow({ unit: "zzz", scope_id: "zzz" }, set), "unclassified");
  assert.equal(classifyRow({ unit: "zzz", origin: "bogus" }, set), "unclassified");
  assert.equal(classifyRow({ unit: "a" }, ["a"]), "planned");
  assert.equal(classifyRow({ unit: "a" }, undefined), "unclassified");
});

const table = [
  ["an empty planned set is never delivered", [], "empty", OUTCOMES.OPEN, 0, 0],
  ["a plan with planned ids but no rows is open", [], "main", OUTCOMES.OPEN, 0, 0],
  ["all planned COMPLETE is delivered", [row("a", "COMPLETE"), row("b", "COMPLETE"), row("c", "COMPLETE")], "main", OUTCOMES.DELIVERED, 3, 3],
  ["a planned CANCELLED row leaves the total", [row("a", "COMPLETE"), row("b", "CANCELLED")], "main", OUTCOMES.DELIVERED, 1, 1],
  ["only CANCELLED planned rows is never delivered", [row("a", "CANCELLED")], "main", OUTCOMES.OPEN, 0, 0],
  ["a planned MERGED row is open", [row("a", "COMPLETE"), row("b", "MERGED")], "main", OUTCOMES.OPEN, 1, 2],
  ["a planned FEATURE_MERGED row is open", [row("a", "FEATURE_MERGED")], "main", OUTCOMES.OPEN, 0, 1],
  ["a planned PARKED row is stopped", [row("a", "COMPLETE"), row("b", "PARKED")], "main", OUTCOMES.STOPPED, 1, 2],
  ["a planned BLOCKED row is stopped", [row("a", "BLOCKED")], "main", OUTCOMES.STOPPED, 0, 1],
];
for (const [name, rows, slug, outcome, done, total] of table) {
  test(`slugOutcome: ${name}`, () => {
    const r = run(rows, slug);
    assert.equal(r.outcome, outcome);
    assert.equal(r.planned_done, done);
    assert.equal(r.planned_total, total);
  });
}

test("slugOutcome: open follow-ups alone still deliver, and are counted", () => {
  const r = run([row("a", "COMPLETE"), row("followup-1", "PENDING"), row("followup-2", "COMPLETE"), row("x", "PENDING", { origin: "follow-up" })]);
  assert.equal(r.outcome, OUTCOMES.DELIVERED);
  assert.equal(r.followups_open, 2);
  assert.equal(r.followups_total, 3);
  assert.deepEqual(r.unclassified, []);
});

test("slugOutcome: an open unclassified row is not determined and is listed", () => {
  const r = run([row("a", "COMPLETE"), row("b", "COMPLETE"), row("c", "COMPLETE"), row("mystery", "IN_PROGRESS")]);
  assert.equal(r.outcome, OUTCOMES.NOT_DETERMINED);
  assert.deepEqual(r.unclassified, [{ plan: "main", unit: "mystery", status: "IN_PROGRESS" }]);
  assert.equal(run([row("a", "COMPLETE"), row("mystery", "COMPLETE")]).unclassified.length, 0);
});

test("slugOutcome: stopped wins over not determined; delivered needs no unclassified", () => {
  const r = run([row("a", "PARKED"), row("mystery", "PENDING")]);
  assert.equal(r.outcome, OUTCOMES.STOPPED);
  assert.deepEqual(r.blocked, [{ plan: "main", unit: "a", status: "PARKED" }]);
});

test("slugOutcome: origin beats the prefix, and the prefix beats membership", () => {
  // origin: plan makes a followup- unit planned, so its PENDING status blocks delivery
  assert.equal(run([row("a", "COMPLETE"), row("followup-q", "PENDING", { origin: "plan" })]).outcome, OUTCOMES.OPEN);
  // origin: follow-up demotes a planned id, so it no longer blocks
  assert.equal(run([row("a", "COMPLETE"), row("b", "PENDING", { origin: "follow-up" })]).outcome, OUTCOMES.DELIVERED);
  // the prefix demotes a planned id with no origin
  const pre = buildIndex([doc("q", "tracker_rows: [followup-z]\n")]);
  const r = slugOutcome("q", [{ plan: "docs/plans/q.md", unit: "followup-z", status: "PENDING" }], pre);
  assert.equal(r.followups_total, 1);
  assert.equal(r.planned_total, 0);
});

test("slugOutcome: the family includes a derived scrutinise- doc", () => {
  const rows = [row("a", "COMPLETE"), row("b", "COMPLETE"), row("c", "COMPLETE"), { plan: "docs/plans/scrutinise-main.md", unit: "s1", scope_id: "s1", status: "PENDING" }];
  const r = run(rows);
  assert.equal(r.planned_total, 4);
  assert.equal(r.outcome, OUTCOMES.OPEN);
  assert.equal(run(rows.slice(0, 3).concat({ ...rows[3], status: "COMPLETE" })).outcome, OUTCOMES.DELIVERED);
  // rows of an unrelated plan are ignored
  assert.equal(run([{ plan: "docs/plans/empty.md", unit: "zz", status: "PENDING" }]).unclassified.length, 0);
});

test("slugOutcome: a slug missing from the index is a family of one, rows classified against an empty planned set", () => {
  const r = run([
    { plan: "docs/plans/ghost.md", unit: "g1", status: "COMPLETE" },
    { plan: "docs/plans/ghost.md", unit: "followup-1", status: "PENDING" },
    { plan: "docs/plans/ghost.md", unit: "g2", status: "PENDING" },
    { plan: "docs/plans/main.md", unit: "a", status: "PENDING" },
  ], "ghost");
  assert.equal(r.slug, "ghost");
  assert.equal(r.planned_total, 0);
  assert.equal(r.followups_total, 1);
  assert.deepEqual(r.unclassified.map((u) => u.unit), ["g2"]);
  assert.equal(r.outcome, OUTCOMES.NOT_DETERMINED);
  assert.equal(run([], "ghost").outcome, OUTCOMES.OPEN);
});

test("slugOutcome: line snapshot", () => {
  assert.equal(
    run([row("a", "COMPLETE"), row("b", "MERGED"), row("followup-1", "PENDING")]).line,
    "OUTCOME: open — planned 1/2 COMPLETE; follow-ups: 1 open",
  );
  assert.equal(
    run([row("a", "COMPLETE"), row("m1", "PENDING"), row("m2", "BLOCKED")]).line,
    "OUTCOME: not determined — planned 1/1 COMPLETE; follow-ups: 0 open; unclassified: main#m1,main#m2",
  );
});

test("plan-outcome.mjs is pure: it imports only plan-index", () => {
  const src = readFileSync(new URL("./plan-outcome.mjs", import.meta.url), "utf8");
  const imports = [...src.matchAll(/^\s*import\b[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["./plan-index.mjs"]);
  assert.ok(!/\b(readFileSync|readdirSync|node:fs)\b/.test(src));
});
