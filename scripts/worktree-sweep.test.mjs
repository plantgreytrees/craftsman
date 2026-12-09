import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { FRESH_KEEP_REASON, baseRefs, freshBranch, listWorktrees, lockOwnerAlive, sweep } from "./worktree-sweep.mjs";

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

// A repo whose main is pushed to a bare remote: a branch counts as merged only into origin/main
// (ARCH-SAFETY-07). `remote: false` is a repo with no remote at all.
function fixture({ remote = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-sweep-"));
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "test"]);
  fs.writeFileSync(path.join(root, "README.md"), "fixture\n");
  fs.writeFileSync(path.join(root, ".gitignore"), "node_modules/\n.env\ndata/\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "init"]);
  if (remote) {
    const bare = `${root}-remote.git`;
    spawnSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
    git(root, ["remote", "add", "origin", bare]);
    git(root, ["push", "-q", "-u", "origin", "main"]);
  }
  return root;
}
const cleanup = (root) => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(`${root}-remote.git`, { recursive: true, force: true }); };

// A worktree on its own branch with one commit. `ahead` leaves that commit unpushed (main does not have it); without
// it the commit is pushed to origin/main as a fast-forward, so the branch is genuinely merged and not just a fresh
// branch at the base tip (which the sweep keeps, see freshBranch). `fresh: true` is that fresh branch: no commit.
// Lives in .worktrees/ (repo-exec's home); `dir: ".claude/worktrees"` is Claude Code's own.
function addWorktree(root, name, { ahead = false, fresh = false, dir = ".worktrees" } = {}) {
  const worktree = path.join(root, dir, name);
  git(root, ["worktree", "add", "-q", "-b", `worktree-${name}`, worktree]);
  if (fresh) return worktree;
  fs.writeFileSync(path.join(worktree, `${name}.txt`), `${name}\n`);
  git(worktree, ["add", "."]);
  git(worktree, ["commit", "-q", "-m", `wip ${name}`]);
  if (!ahead && git(root, ["remote"])) {
    git(worktree, ["rebase", "-q", "origin/main"]);
    git(worktree, ["push", "-q", "origin", "HEAD:main"]);
  }
  return worktree;
}

function deadPid() {
  return spawnSync(process.execPath, ["-e", ""]).pid; // exited by the time this returns
}

function byName(inventory) {
  return Object.fromEntries(inventory.map((e) => [path.basename(e.path), e]));
}

test("worktree-sweep: lock owners — dead pid, reused pid, live pid, and a human lock", () => {
  assert.equal(lockOwnerAlive(`claude session x (pid ${deadPid()} start 1)`), false);
  assert.equal(lockOwnerAlive(`claude session x (pid ${process.pid})`), true);
  assert.equal(lockOwnerAlive("do not touch — rebasing"), null);
  if (fs.existsSync(`/proc/${process.pid}/stat`)) {
    assert.equal(lockOwnerAlive(`claude session x (pid ${process.pid} start 1)`), false, "a reused pid is not the lock owner");
  }
});

test("worktree-sweep: only merged, clean, unowned worktrees are removable", () => {
  const root = fixture();
  try {
    addWorktree(root, "merged");
    addWorktree(root, "unmerged", { ahead: true });
    fs.writeFileSync(path.join(addWorktree(root, "dirty"), "scratch.txt"), "x\n");
    git(root, ["worktree", "lock", "--reason", `claude session live (pid ${process.pid})`, addWorktree(root, "live")]);
    git(root, ["worktree", "lock", "--reason", `claude session gone (pid ${deadPid()})`, addWorktree(root, "orphan")]);
    git(root, ["worktree", "lock", "--reason", "keep: manual bisect", addWorktree(root, "human")]);
    const here = addWorktree(root, "here");

    const inv = byName(listWorktrees(root, { cwd: here }));
    assert.equal(inv.merged.removable, true);
    assert.equal(inv.merged.merged_into, "origin/main");
    assert.equal(inv.orphan.removable, true, "a lock held by a dead process is an orphan");
    assert.match(inv.unmerged.keep_reason, /not merged/);
    assert.match(inv.dirty.keep_reason, /uncommitted/);
    assert.match(inv.live.keep_reason, /live session/);
    assert.match(inv.human.keep_reason, /manual bisect/);
    assert.match(inv.here.keep_reason, /current working directory/);

    const result = sweep(root, { all_merged: true, cwd: here });
    assert.deepEqual(result.removed.map((r) => path.basename(r.path)).sort(), ["merged", "orphan"]);
    assert.ok(result.removed.every((r) => r.branch_deleted));
    const left = listWorktrees(root, { cwd: here }).map((e) => path.basename(e.path)).sort();
    assert.deepEqual(left, ["dirty", "here", "human", "live", "unmerged"]);
    assert.equal(git(root, ["branch", "--list", "worktree-unmerged"]).replace(/^[*+ ]+/, ""), "worktree-unmerged");
  } finally { cleanup(root); }
});

test("worktree-sweep: an explicitly named worktree that must be kept is skipped with its reason", () => {
  const root = fixture();
  try {
    const unmerged = addWorktree(root, "unmerged", { ahead: true });
    const result = sweep(root, { paths: [unmerged, path.join(root, "nope")] });
    assert.deepEqual(result.removed, []);
    assert.match(result.skipped.find((s) => s.path === unmerged).reason, /not merged/);
    assert.match(result.skipped.find((s) => s.path.endsWith("nope")).reason, /not a worktree/);
    assert.equal(fs.existsSync(unmerged), true);
  } finally { cleanup(root); }
});

test("worktree-sweep: a keep entry written through a symlink to the repo root still keeps its worktree (ARCH-STATE-23)", () => {
  const root = fixture();
  const link = `${root}-link`;
  try {
    const busy = addWorktree(root, "busy");
    fs.symlinkSync(root, link);
    const viaLink = path.join(link, ".worktrees", "busy");
    const result = sweep(root, { all_merged: true, keep: [viaLink] });
    assert.deepEqual(result.removed, [], "the symlinked spelling is the same worktree");
    assert.equal(result.skipped.find((s) => s.path === busy)?.reason, "in use by this session");
    assert.equal(fs.existsSync(busy), true);
    const named = sweep(root, { paths: [busy], keep: [viaLink] });
    assert.deepEqual(named.removed, []);
    assert.equal(fs.existsSync(busy), true, "keep wins over an explicit path through a symlink too");
  } finally { fs.rmSync(link, { force: true }); cleanup(root); }
});

test("worktree-sweep: a worktree listed in keep is left in place with the in-use reason, the rest still sweep (ARCH-STATE-23)", () => {
  const root = fixture();
  try {
    const busy = addWorktree(root, "busy");
    const idle = addWorktree(root, "idle");
    assert.equal(byName(listWorktrees(root))["busy"].removable, true, "precondition: merged, clean, unlocked");
    const result = sweep(root, { all_merged: true, keep: [busy] });
    assert.deepEqual(result.removed.map((r) => path.basename(r.path)), ["idle"]);
    assert.equal(result.skipped.find((s) => s.path === busy)?.reason, "in use by this session");
    assert.equal(fs.existsSync(busy), true, "a kept worktree is never removed");
    assert.equal(fs.existsSync(idle), false);
    assert.equal(git(root, ["branch", "--list", "worktree-busy"]).replace(/^[*+ ]+/, ""), "worktree-busy", "its branch survives too");
    const named = sweep(root, { paths: [busy], keep: [busy] });
    assert.deepEqual(named.removed, []);
    assert.equal(fs.existsSync(busy), true, "keep also wins over an explicit path");
    assert.equal(sweep(root, { all_merged: true }).removed.length, 1, "without keep it sweeps as before");
  } finally { cleanup(root); }
});

test("worktree-sweep: a merged feature/ branch is never swept", () => {
  const root = fixture();
  try {
    const worktree = path.join(root, ".worktrees", "plan-f1");
    git(root, ["worktree", "add", "-q", "-b", "feature/plan-f1", worktree]);
    const entry = byName(listWorktrees(root))["plan-f1"];
    assert.equal(entry.removable, false);
    assert.equal(entry.keep_reason, "feature branch");
    const result = sweep(root, { all_merged: true });
    assert.deepEqual(result.removed, []);
    assert.equal(fs.existsSync(worktree), true);
  } finally { cleanup(root); }
});

test("worktree-sweep: .gitignore ignores .claude/worktrees/", () => {
  const ignore = fs.readFileSync(new URL("../.gitignore", import.meta.url), "utf8");
  assert.match(ignore, /^\.claude\/worktrees\/$/m);
});

// ---- ARCH-SAFETY-07 -------------------------------------------------------------------------

const readLog = (root) => fs.readFileSync(path.join(root, ".craftsman", "sweep-log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("worktree-sweep: baseRefs are remote-tracking refs only, never local main or master (10.1)", () => {
  const root = fixture();
  try {
    assert.deepEqual(baseRefs(root), ["origin/main"]);
    git(root, ["branch", "master"]);
    assert.deepEqual(baseRefs(root), ["origin/main"], "a local master is not a base");
  } finally { cleanup(root); }
});

test("worktree-sweep: a branch merged only into LOCAL main is kept; once main is pushed it can go (10.1)", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "local-only", { ahead: true });
    git(root, ["merge", "-q", "--no-ff", "-m", "merge", "worktree-local-only"]);
    const kept = byName(listWorktrees(root))["local-only"];
    assert.equal(kept.removable, false);
    assert.match(kept.keep_reason, /not merged into the base branch/);
    assert.deepEqual(sweep(root, { all_merged: true }).removed, []);
    git(root, ["push", "-q", "origin", "main"]);
    assert.equal(byName(listWorktrees(root))["local-only"].removable, true);
    assert.equal(sweep(root, { all_merged: true }).removed.length, 1);
    assert.equal(fs.existsSync(wt), false);
  } finally { cleanup(root); }
});

test("worktree-sweep: with no remote ref at all nothing is merged, so nothing is swept (10.1)", () => {
  const root = fixture({ remote: false });
  try {
    assert.deepEqual(baseRefs(root), []);
    const wt = addWorktree(root, "no-remote");
    const entry = byName(listWorktrees(root))["no-remote"];
    assert.equal(entry.removable, false);
    assert.match(entry.keep_reason, /not merged into the base branch/);
    assert.deepEqual(sweep(root, { all_merged: true }).removed, []);
    assert.equal(fs.existsSync(wt), true);
  } finally { cleanup(root); }
});

test("worktree-sweep: ignored files that are not disposable keep a worktree; only build dirs may go (10.2)", () => {
  const root = fixture();
  try {
    const withEnv = addWorktree(root, "has-env");
    fs.writeFileSync(path.join(withEnv, ".env"), "SECRET=1\n");
    const withDb = addWorktree(root, "has-db");
    fs.mkdirSync(path.join(withDb, "data"));
    fs.writeFileSync(path.join(withDb, "data", "local.db"), "db");
    const buildOnly = addWorktree(root, "build-only");
    fs.mkdirSync(path.join(buildOnly, "node_modules", "dep"), { recursive: true });
    fs.writeFileSync(path.join(buildOnly, "node_modules", "dep", "index.js"), "x");
    const inv = byName(listWorktrees(root));
    assert.equal(inv["has-env"].removable, false);
    assert.match(inv["has-env"].keep_reason, /ignored file\(s\) that are not disposable: \.env/);
    assert.match(inv["has-db"].keep_reason, /ignored file\(s\) that are not disposable: data/);
    assert.equal(inv["build-only"].removable, true, "node_modules is a build dir");
    const result = sweep(root, { all_merged: true });
    assert.deepEqual(result.removed.map((r) => path.basename(r.path)), ["build-only"]);
    assert.equal(fs.existsSync(path.join(withEnv, ".env")), true);
    assert.equal(fs.existsSync(path.join(withDb, "data", "local.db")), true);
  } finally { cleanup(root); }
});

test("worktree-sweep: worktrees.disposable is configurable (10.2)", () => {
  const root = fixture();
  try {
    fs.writeFileSync(path.join(root, "craftsman.config.json"), JSON.stringify({ worktrees: { disposable: ["data/**", "**/node_modules/**"] } }));
    const wt = addWorktree(root, "data-ok");
    fs.mkdirSync(path.join(wt, "data"));
    fs.writeFileSync(path.join(wt, "data", "scratch.db"), "db");
    assert.equal(byName(listWorktrees(root))["data-ok"].removable, true);
  } finally { cleanup(root); }
});

test("worktree-sweep: every branch deletion is logged with its sha first, and the sha restores it (10.3)", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "logged");
    const sha = git(wt, ["rev-parse", "HEAD"]);
    const result = sweep(root, { all_merged: true });
    assert.equal(result.removed[0].branch_deleted, true);
    const [line] = readLog(root);
    assert.equal(line.branch, "worktree-logged");
    assert.equal(line.sha, sha);
    assert.match(line.reason, /merged into origin\/main/);
    assert.ok(Date.parse(line.time) > 0);
    assert.equal(git(root, ["branch", "--list", "worktree-logged"]), "");
    git(root, ["branch", line.branch, line.sha]);
    assert.equal(git(root, ["rev-parse", "worktree-logged"]), sha, "git branch <name> <sha> restores it");
  } finally { cleanup(root); }
});

test("worktree-sweep: if the log cannot be appended the branch is not deleted (10.3)", () => {
  const root = fixture();
  try {
    addWorktree(root, "unlogged");
    fs.writeFileSync(path.join(root, ".craftsman"), "a file where the state dir should be");
    const result = sweep(root, { all_merged: true });
    assert.equal(result.removed.length, 1, "the clean, merged worktree itself still goes");
    assert.equal(result.removed[0].branch_deleted, false);
    assert.equal(git(root, ["branch", "--list", "worktree-unlogged"]).replace(/^[*+ ]+/, ""), "worktree-unlogged");
  } finally { cleanup(root); }
});

test("worktree-sweep: .claude/worktrees is never swept unless worktrees.sweepClaudeWorktrees is true (10.4)", () => {
  const root = fixture();
  try {
    const claude = addWorktree(root, "claude-owned", { dir: ".claude/worktrees" });
    const mine = addWorktree(root, "repo-exec-owned");
    const off = byName(listWorktrees(root));
    assert.equal(off["claude-owned"].removable, false);
    assert.match(off["claude-owned"].keep_reason, /worktrees\.sweepClaudeWorktrees/);
    assert.equal(off["repo-exec-owned"].removable, true, ".worktrees is repo-exec's and is still swept");
    assert.deepEqual(sweep(root, { all_merged: true }).removed.map((r) => path.basename(r.path)), ["repo-exec-owned"]);
    assert.equal(fs.existsSync(claude), true);
    fs.writeFileSync(path.join(root, "craftsman.config.json"), JSON.stringify({ worktrees: { sweepClaudeWorktrees: true } }));
    assert.equal(byName(listWorktrees(root))["claude-owned"].removable, true);
    assert.equal(sweep(root, { all_merged: true }).removed.length, 1);
    assert.equal(fs.existsSync(claude), false);
    assert.equal(fs.existsSync(mine), false);
  } finally { cleanup(root); }
});

test("worktree-sweep: the shipped config keeps .claude/worktrees and lists the build dirs as disposable (10.2, 10.4)", () => {
  const cfg = JSON.parse(fs.readFileSync(new URL("../craftsman.config.json", import.meta.url), "utf8"));
  assert.equal(cfg.worktrees.sweepClaudeWorktrees, false);
  for (const dir of ["node_modules", "dist", "build", "target", "coverage", ".cache"]) {
    assert.ok(cfg.worktrees.disposable.some((p) => p.includes(`/${dir}/`)), dir);
  }
});

// ---- fresh branches: no commit of their own yet ------------------------------------------------

const DAY = 86400000;

test("worktree-sweep: a branch created at the base tip with no commit is kept as fresh, and the sweep leaves it", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "starting", { fresh: true });
    const entry = byName(listWorktrees(root))["starting"];
    assert.equal(entry.merged_into, "origin/main", "it sits at the base tip, so it looks merged");
    assert.equal(entry.removable, false);
    assert.equal(entry.keep_reason, "no commits of its own yet");
    assert.deepEqual(sweep(root, { all_merged: true }).removed, []);
    assert.equal(fs.existsSync(wt), true);
    assert.equal(git(root, ["branch", "--list", "worktree-starting"]).replace(/^[*+ ]+/, ""), "worktree-starting");
  } finally { cleanup(root); }
});

test("worktree-sweep: a branch with a commit that was pushed and fast-forward-landed is swept and its sha logged first", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "landed");
    const sha = git(wt, ["rev-parse", "HEAD"]);
    assert.equal(git(root, ["rev-parse", "origin/main"]), sha, "fast-forwarded: the base tip is the branch tip");
    assert.equal(freshBranch(root, "worktree-landed", 7), false, "a commit moved it");
    const entry = byName(listWorktrees(root))["landed"];
    assert.equal(entry.removable, true);
    const result = sweep(root, { all_merged: true });
    assert.equal(result.removed[0].branch_deleted, true);
    assert.equal(readLog(root)[0].sha, sha);
    assert.equal(git(root, ["branch", "--list", "worktree-landed"]), "");
    assert.equal(fs.existsSync(wt), false);
  } finally { cleanup(root); }
});

test("worktree-sweep: a branch with no readable reflog is swept as before", () => {
  const root = fixture();
  try {
    git(root, ["-c", "core.logAllRefUpdates=false", "worktree", "add", "-q", "-b", "worktree-nolog", path.join(root, ".worktrees", "nolog")]);
    assert.equal(git(root, ["reflog", "show", "refs/heads/worktree-nolog"]), "", "precondition: no reflog");
    assert.equal(freshBranch(root, "worktree-nolog", 7), false);
    assert.equal(byName(listWorktrees(root))["nolog"].removable, true);
    assert.equal(freshBranch(root, "no-such-branch", 7), false, "an unreadable reflog is not fresh");
  } finally { cleanup(root); }
});

test("worktree-sweep: a fresh branch older than freshBranchDays is swept, and freshBranchDays 0 turns the keep off", () => {
  const root = fixture();
  try {
    addWorktree(root, "old", { fresh: true });
    assert.equal(freshBranch(root, "worktree-old", 7), true);
    assert.equal(freshBranch(root, "worktree-old", 7, Date.now() + 6 * DAY), true, "six days on it is still inside the window");
    assert.equal(freshBranch(root, "worktree-old", 7, Date.now() + 8 * DAY), false, "past the window it is not fresh");
    assert.equal(freshBranch(root, "worktree-old", 0), false);
    fs.writeFileSync(path.join(root, "craftsman.config.json"), JSON.stringify({ worktrees: { freshBranchDays: 0 } }));
    assert.equal(byName(listWorktrees(root))["old"].removable, true);
    assert.equal(sweep(root, { all_merged: true }).removed.length, 1);
  } finally { cleanup(root); }
});

test("worktree-sweep: an absent, negative or non-numeric freshBranchDays means 7", () => {
  for (const config of [undefined, { freshBranchDays: "x" }, { freshBranchDays: -1 }, { freshBranchDays: null }]) {
    const root = fixture();
    try {
      if (config) fs.writeFileSync(path.join(root, "craftsman.config.json"), JSON.stringify({ worktrees: config }));
      addWorktree(root, "young", { fresh: true });
      assert.equal(byName(listWorktrees(root))["young"].keep_reason, "no commits of its own yet", JSON.stringify(config));
    } finally { cleanup(root); }
  }
  const root = fixture();
  try {
    fs.writeFileSync(path.join(root, "craftsman.config.json"), "{ not json");
    addWorktree(root, "young", { fresh: true });
    assert.equal(byName(listWorktrees(root))["young"].removable, false, "an unreadable config keeps more");
  } finally { cleanup(root); }
});

// One commit made on main outside any fresh branch and pushed, so origin/main is ahead of where a fresh branch started.
function advanceOrigin(root, name) {
  fs.writeFileSync(path.join(root, `${name}.txt`), `${name}\n`);
  git(root, ["add", "."]);
  git(root, ["commit", "-q", "-m", `advance ${name}`]);
  git(root, ["push", "-q", "origin", "main"]);
}
const reflogSubjects = (root, branch) => git(root, ["reflog", "show", "--format=%gs", `refs/heads/${branch}`]).split("\n");

test("worktree-sweep: branch -f to the base tip keeps a fresh branch fresh; a commit does not", () => {
  const root = fixture();
  try {
    git(root, ["branch", "spare"]);
    advanceOrigin(root, "one");
    git(root, ["branch", "-f", "spare", "origin/main"]);
    assert.match(reflogSubjects(root, "spare")[0], /^branch: Reset to/, "the force really moved the branch");
    assert.equal(freshBranch(root, "spare", 7), true, "created, then forced to the base: still no commit of its own");
    const wt = path.join(root, ".worktrees", "moved");
    git(root, ["worktree", "add", "-q", wt, "spare"]);
    const entry = byName(listWorktrees(root))["moved"];
    assert.equal(entry.keep_reason, FRESH_KEEP_REASON);
    fs.writeFileSync(path.join(wt, "w.txt"), "w\n");
    git(wt, ["add", "."]);
    git(wt, ["commit", "-q", "-m", "w"]);
    assert.equal(freshBranch(root, "spare", 7), false);
    git(wt, ["reset", "-q", "--hard", "HEAD~1"]);
    assert.equal(freshBranch(root, "spare", 7), false, "the commit entry stays in the reflog after a reset");
  } finally { cleanup(root); }
});

test("worktree-sweep: reset --hard to an advanced base in a fresh worktree keeps the branch fresh", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "resetting", { fresh: true });
    advanceOrigin(root, "two");
    git(wt, ["reset", "-q", "--hard", "origin/main"]);
    assert.ok(reflogSubjects(root, "worktree-resetting").some((subject) => /^reset:/.test(subject)), "a reset: entry is in the reflog");
    assert.equal(freshBranch(root, "worktree-resetting", 7), true);
    assert.equal(byName(listWorktrees(root))["resetting"].keep_reason, FRESH_KEEP_REASON);
  } finally { cleanup(root); }
});

test("worktree-sweep: a fresh branch renamed with branch -m or copied with branch -c is still fresh", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "fresh", { fresh: true });
    git(root, ["branch", "-m", "worktree-fresh", "worktree-fresh2"]);
    assert.match(reflogSubjects(root, "worktree-fresh2")[0], /^Branch: renamed/, "git's capitalised subject");
    assert.equal(freshBranch(root, "worktree-fresh2", 7), true);
    const entry = byName(listWorktrees(root))["fresh"];
    assert.equal(entry.branch, "worktree-fresh2");
    assert.equal(entry.keep_reason, FRESH_KEEP_REASON);
    assert.equal(entry.removable, false);
    git(root, ["branch", "-c", "worktree-fresh2", "worktree-copy"]);
    assert.match(reflogSubjects(root, "worktree-copy").join("\n"), /^Branch: copied/m, "git's capitalised subject");
    assert.equal(freshBranch(root, "worktree-copy", 7), true);
    assert.ok(fs.existsSync(wt));
  } finally { cleanup(root); }
});

test("worktree-sweep: feature/ branches are kept as feature branches before the fresh check (ARCH-LAND-09)", () => {
  const root = fixture();
  try {
    git(root, ["worktree", "add", "-q", "-b", "feature/plan-x", path.join(root, ".worktrees", "plan-x")]);
    assert.equal(byName(listWorktrees(root))["plan-x"].keep_reason, "feature branch");
  } finally { cleanup(root); }
});
