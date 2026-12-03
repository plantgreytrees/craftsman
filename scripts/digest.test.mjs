import { afterEach, test } from "node:test";
import { gitRootedTmp } from "./lib/fixture-root.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { transition } from "./tracker.mjs";
import { buildDigest, renderDigest } from "./digest.mjs";

const fixtures = new Set();
function context() {
  const root = gitRootedTmp("craftsman-digest-");
  fixtures.add(root);
  return { id: ".", root, stateDir: path.join(root, ".craftsman") };
}

afterEach(() => {
  for (const fixture of fixtures) fs.rmSync(fixture, { recursive: true, force: true });
  fixtures.clear();
});

test("digest: buckets rows into done, decisions, next, and per-plan percent", () => {
  const selected = context();
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "PENDING" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "IN_PROGRESS", evidence: "claimed" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "MERGED", evidence: "sha1" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "COMPLETE", evidence: "shipped" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-2", status: "PENDING" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-2", status: "IN_PROGRESS", evidence: "claimed" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-2", status: "BLOCKED", evidence: "needs a call on auth provider" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-3", status: "PENDING" }, selected);

  const digest = buildDigest(selected);
  assert.equal(digest.done.length, 1);
  assert.equal(digest.done[0].unit, "unit-1");
  assert.equal(digest.decisions.length, 1);
  assert.equal(digest.decisions[0].unit, "unit-2");
  assert.equal(digest.next.length, 1);
  assert.equal(digest.next[0].unit, "unit-3");
  // No plan doc: the slug is a family of one, so its rows still earn an outcome (unclassified, open).
  assert.deepEqual(digest.plans, [{ plan: "docs/plans/a.md", percent: 33, shippedNotConfirmed: 0, total: 3, outcome: "not determined", followupsOpen: 0 }]);
});

test("digest: empty ledger yields empty buckets, not an error", () => {
  const selected = context();
  const digest = buildDigest(selected);
  assert.deepEqual(digest, { done: [], shipped: [], decisions: [], next: [], plans: [] });
});

test("digest: FEATURE_MERGED rows count with the open work, not as complete", () => {
  const selected = context();
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "PENDING" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "IN_PROGRESS", evidence: "claimed" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "FEATURE_MERGED", evidence: "sha1" }, selected);

  const digest = buildDigest(selected);
  assert.deepEqual(digest.next.map((r) => r.unit), ["unit-1"]);
  assert.equal(digest.done.length, 0);
  assert.equal(digest.plans[0].percent, 0);
});

test("digest --html: writes dashboard and notes under the export root and prints the path", async () => {
  const { htmlOutput } = await import("./digest.mjs");
  const { exportRoot } = await import("./lib/export-notes.mjs");
  const selected = context();
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "PENDING" }, selected);
  const out = htmlOutput(selected);
  assert.equal(out.length, 1);
  assert.equal(out[0], path.join(exportRoot(selected), "dashboard.html"));
  assert.ok(fs.existsSync(out[0]));
  assert.ok(fs.existsSync(path.join(exportRoot(selected), "notes")));
});

test("digest --html --publish: adds a final publish line", async () => {
  const { htmlOutput } = await import("./digest.mjs");
  const selected = context();
  const out = htmlOutput(selected, { publish: true });
  assert.equal(out.length, 2);
  assert.equal(out[1], `publish: ${out[0]}`);
});

test("digest --html: export.enabled false prints a one-line notice and writes nothing", async () => {
  const { htmlOutput } = await import("./digest.mjs");
  const { exportRoot } = await import("./lib/export-notes.mjs");
  const selected = context();
  fs.writeFileSync(path.join(selected.root, "craftsman.config.json"), JSON.stringify({ export: { enabled: false } }));
  const out = htmlOutput(selected, { publish: true });
  assert.equal(out.length, 1);
  assert.ok(!fs.existsSync(exportRoot(selected)));
});

test("digest.mjs has no network or Artifact call", () => {
  const src = fs.readFileSync(new URL("./digest.mjs", import.meta.url), "utf8");
  assert.ok(!/\bfetch\s*\(|node:(https?|net|tls|dgram)|child_process|\bhttps?:\/\/|Artifact/.test(src));
});

function writePlanDoc(selected, slug, trackerRows) {
  fs.mkdirSync(path.join(selected.root, "docs", "plans"), { recursive: true });
  fs.writeFileSync(path.join(selected.root, "docs", "plans", `${slug}.md`), `---\nslug: ${slug}\ntracker_rows: [${trackerRows.join(", ")}]\n---\n`);
}

test("digest: a MERGED row is never done and lists under shipped", () => {
  const selected = context();
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "PENDING" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "IN_PROGRESS", evidence: "claimed" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "MERGED", evidence: "sha1" }, selected);

  const digest = buildDigest(selected);
  assert.deepEqual(digest.done, []);
  assert.deepEqual(digest.shipped.map((r) => r.unit), ["unit-1"]);
  const text = renderDigest(digest);
  assert.match(text, /📦 Shipped, awaiting COMPLETE:\n {2}- docs\/plans\/a\.md\/unit-1/);
  assert.match(text, /\(nothing COMPLETE yet\)/);
});

test("digest: a plan whose only open rows are followup-* shows delivered with the follow-up count", () => {
  const selected = context();
  writePlanDoc(selected, "a", ["unit-1"]);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "PENDING" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "IN_PROGRESS", evidence: "claimed" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "MERGED", evidence: "sha1" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "COMPLETE", evidence: "shipped" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "followup-1", status: "PENDING" }, selected);

  const digest = buildDigest(selected);
  assert.equal(digest.plans[0].outcome, "delivered");
  assert.equal(digest.plans[0].followupsOpen, 1);
  assert.match(renderDigest(digest), /docs\/plans\/a\.md: 50%.* delivered.*1 follow-up/);
});

test("digest: an unreadable plan index keeps the percent line", () => {
  const selected = context();
  fs.mkdirSync(path.join(selected.root, "docs", "plans"), { recursive: true });
  fs.writeFileSync(path.join(selected.root, "docs", "plans", "a.md"), "---\nslug: a\nlevel: bogus\n---\n");
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "PENDING" }, selected);

  const digest = buildDigest(selected);
  assert.equal(digest.plans[0].outcome, undefined);
  assert.match(renderDigest(digest), /docs\/plans\/a\.md: 0%\n/);
});

test("digest: a linked-worktree root reads the main checkout's plan docs", () => {
  const main = context();
  writePlanDoc(main, "a", ["unit-1"]);
  const holder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-digest-wt-")));
  fixtures.add(holder);
  const linked = path.join(holder, "linked");
  const git = (...args) => execFileSync("git", ["-C", main.root, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  git("commit", "--allow-empty", "-q", "-m", "init");
  git("worktree", "add", "-q", "-b", "linked-branch", linked);
  assert.equal(fs.existsSync(path.join(linked, "docs")), false);
  const selected = { id: ".", root: linked, stateDir: path.join(linked, ".craftsman") };
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "PENDING" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "IN_PROGRESS", evidence: "claimed" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "MERGED", evidence: "sha1" }, selected);
  transition({ plan: "docs/plans/a.md", unit: "unit-1", status: "COMPLETE", evidence: "shipped" }, selected);

  assert.equal(buildDigest(selected).plans[0].outcome, "delivered");
});
