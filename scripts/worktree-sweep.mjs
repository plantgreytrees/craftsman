#!/usr/bin/env node
// Repository-wide worktree inventory and safe sweep.
//
// stop-gate.mjs's sweep is session-local by design: it only polices worktrees
// THIS session prepared through repo-exec.mjs. Everything else — a worktree a
// previous session merged but never removed, a crashed session's leftovers,
// Claude Code's own `.claude/worktrees/` (EnterWorktree, background jobs,
// `isolation: "worktree"` agents) — was nobody's business and lingered
// forever. This script sees all of them, and removes only the ones that can
// go without losing anything or pulling a worktree out from under a live
// session:
//
//   removable = on a named branch (never feature/*, which is long-lived), fully merged into a REMOTE-TRACKING
//               base ref (a local main nobody pushed proves nothing), not a branch that has had no commit yet
//               and is younger than worktrees.freshBranchDays (a new branch sits at the base tip, so it
//               always looks merged), no uncommitted/untracked changes, no
//               ignored files beyond disposable build dirs (a `.env` or local db is someone's data), not under
//               .claude/worktrees (Claude Code's own) unless worktrees.sweepClaudeWorktrees, not the caller's
//               own cwd, and either unlocked or locked by a process that no longer exists.
// Every branch deletion is logged with its sha first (ARCH-SAFETY-07), so `git branch <name> <sha>` restores it.
//
// Claude Code locks a live session's worktree with the reason
// "claude session <name> (pid N start T)"; a lock whose pid is gone (or whose
// pid was reused by a process with a different start time) is an orphan. A
// lock with any other reason is someone's deliberate `git worktree lock` and
// is always respected.
//
// Everything here is local-only (no fetch, no `remote show`): SessionStart and
// Stop call into it on every session/turn.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { projectContext, readStdin, loadConfig, mainCheckoutRoot, globToRe, isMain } from "./lib/core.mjs";

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function gitOk(root, args) {
  try { git(root, args); return true; } catch { return false; }
}
function gitOr(root, args, fallback = "") {
  try { return git(root, args); } catch { return fallback; }
}

// Remote-tracking refs a finished branch lands in, most authoritative first (ARCH-SAFETY-07): never a local
// main or master, which may hold merges nobody pushed. Only refs that actually exist are returned, so a repo
// with no remote has no base and nothing in it counts as merged.
export function baseRefs(root) {
  const refs = [];
  const remoteHead = gitOr(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (remoteHead.startsWith("origin/")) refs.push(remoteHead);
  refs.push("origin/main", "origin/master");
  return [...new Set(refs)].filter((ref) => gitOk(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]));
}

// First ref in `refs` that already contains `branch`, or null.
export function mergedInto(root, branch, refs) {
  for (const ref of refs) {
    if (gitOk(root, ["merge-base", "--is-ancestor", `refs/heads/${branch}`, ref])) return ref;
  }
  return null;
}

// true = the locking process is alive, false = provably gone, null = the lock
// reason names no pid (a human's lock — never second-guessed).
export function lockOwnerAlive(reason) {
  const match = /\(pid (\d+)(?: start (\d+))?\)/.exec(reason || "");
  if (!match) return null;
  const pid = Number(match[1]);
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === "ESRCH") return false; }
  if (match[2]) {
    try {
      // /proc/<pid>/stat field 22 is starttime; fields after "comm)" start at 3.
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (fields[19] !== match[2]) return false; // pid reused by another process
    } catch { /* no /proc (macOS) — kill(0) above is the best available signal */ }
  }
  return true;
}

function parsePorcelain(out) {
  return out.split("\n\n").map((block) => {
    const entry = { path: null, branch: null, locked: false, lock_reason: "", prunable: false };
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) entry.path = line.slice("worktree ".length);
      else if (line.startsWith("branch refs/heads/")) entry.branch = line.slice("branch refs/heads/".length);
      else if (line === "locked" || line.startsWith("locked ")) { entry.locked = true; entry.lock_reason = line.slice("locked".length).trim(); }
      else if (line === "prunable" || line.startsWith("prunable ")) entry.prunable = true;
    }
    return entry;
  }).filter((entry) => entry.path);
}

function inside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export const FRESH_KEEP_REASON = "no commits of its own yet";
const FRESH_BRANCH_DAYS = 7;

// Every non-primary worktree of the repository at `root`, classified.
// An unreadable config keeps more, never less: nothing disposable, Claude Code's worktrees kept.
function sweepConfig(root) {
  try {
    const worktrees = loadConfig({ root }).worktrees || {};
    const days = worktrees.freshBranchDays;
    return {
      disposable: Array.isArray(worktrees.disposable) ? worktrees.disposable : [],
      sweepClaudeWorktrees: worktrees.sweepClaudeWorktrees === true,
      freshBranchDays: typeof days === "number" && Number.isFinite(days) && days >= 0 ? days : FRESH_BRANCH_DAYS,
    };
  } catch { return { disposable: [], sweepClaudeWorktrees: false, freshBranchDays: FRESH_BRANCH_DAYS }; }
}

// Ignored paths in a worktree that are not on the disposable list: local data a sweep must not destroy.
function ignoredData(worktree, disposable) {
  let out;
  try { out = git(worktree, ["status", "--porcelain", "--ignored", "--untracked-files=all"]); } catch { return null; }
  const isDisposable = (rel) => disposable.some((glob) => [rel, "./" + rel, rel + "/x"].some((c) => globToRe(glob).test(c)));
  return out.split("\n").filter((l) => l.startsWith("!! ")).map((l) => l.slice(3).replace(/\/$/, "")).filter((rel) => !isDisposable(rel));
}

// The facts about one worktree entry, with no policy: the sweep and the delete guard (ARCH-SAFETY-18) both read these, so neither holds a
// second test of what is safe to lose. `ignored` is the non-disposable ignored paths (null when status is unreadable): the sweep asks
// for it only of a clean merged worktree, `all` asks for it of any clean one. `fresh` is the freshBranch() answer.
export function worktreeEvidence(root, entry, { refs = baseRefs(root), config = sweepConfig(root), cwd = process.cwd(), all = false } = {}) {
  const exists = fs.existsSync(entry.path);
  let dirty = null;
  if (exists) {
    try { dirty = git(entry.path, ["status", "--porcelain", "--untracked-files=all"]).split("\n").filter(Boolean).length; }
    catch { dirty = null; }
  }
  const merged_into = entry.branch ? mergedInto(root, entry.branch, refs) : null;
  // only a clean, merged worktree reaches the ignored-file check, so only then is it worth a second status call
  const ignored = exists && dirty === 0 && (all || (entry.branch && merged_into)) ? ignoredData(entry.path, config.disposable) : [];
  const ownerAlive = entry.locked ? lockOwnerAlive(entry.lock_reason) : false;
  const fresh = Boolean(entry.branch && merged_into && config.freshBranchDays > 0 && freshBranch(root, entry.branch, config.freshBranchDays));
  return { exists, dirty, merged_into, ignored, ownerAlive, fresh, inCwd: inside(cwd, entry.path) };
}

// The same two facts for a branch alone: which remote-tracking base ref holds it, and whether it is a fresh branch at the base tip.
export function branchEvidence(root, branch) {
  const merged_into = mergedInto(root, branch, baseRefs(root));
  const days = sweepConfig(root).freshBranchDays;
  return { merged_into, fresh: Boolean(merged_into && days > 0 && freshBranch(root, branch, days)) };
}

export function listWorktrees(root, { cwd = process.cwd() } = {}) {
  const entries = parsePorcelain(git(root, ["worktree", "list", "--porcelain"]));
  const refs = baseRefs(root);
  const config = sweepConfig(root);
  return entries.slice(1).map((entry) => {
    const { exists, dirty, merged_into, ignored, ownerAlive, fresh, inCwd } = worktreeEvidence(root, entry, { refs, config, cwd });
    const isClaudeWorktree = entry.path.split(path.sep).join("/").includes("/.claude/worktrees/");
    let keep = null;
    if (!exists || entry.prunable) keep = null; // stale admin entry — `worktree prune` handles it
    else if (!entry.branch) keep = "detached HEAD";
    else if (entry.branch.startsWith("feature/")) keep = "feature branch"; // long-lived (ARCH-LAND-09)
    else if (isClaudeWorktree && !config.sweepClaudeWorktrees) keep = "Claude Code's own worktree (worktrees.sweepClaudeWorktrees is off)";
    else if (!merged_into) keep = "not merged into the base branch";
    else if (fresh) keep = FRESH_KEEP_REASON;
    else if (dirty === null) keep = "status unreadable";
    else if (dirty > 0) keep = `${dirty} uncommitted change(s)`;
    else if (ignored === null || ignored.length) {
      keep = ignored === null ? "status unreadable" : `ignored file(s) that are not disposable: ${ignored.slice(0, 3).join(", ")}${ignored.length > 3 ? ", …" : ""}`;
    }
    else if (inCwd) keep = "current working directory";
    else if (entry.locked && ownerAlive !== false) keep = ownerAlive === null ? `locked: ${entry.lock_reason || "(no reason)"}` : "locked by a live session";
    return {
      path: entry.path,
      branch: entry.branch,
      merged_into,
      dirty,
      locked: entry.locked,
      lock_reason: entry.lock_reason || null,
      missing: !exists || entry.prunable,
      removable: keep === null && exists && !entry.prunable,
      keep_reason: keep,
    };
  });
}

// A path compared by what it is, not how it is spelled: realpath, or path.resolve when it does not exist, so a keep entry
// written through a symlinked root still names git's own spelling of the worktree. Local to the sweep: scope.mjs and
// repo-exec.mjs compare through scripts/lib/worktree-registration.mjs instead.
function canonical(root, p) {
  const abs = path.resolve(root, p);
  try { return fs.realpathSync(abs); } catch { return abs; }
}

// Remove the removable subset of `paths` (or every removable worktree when
// `all_merged` is set). Never forces past a reason to keep; the branch is
// deleted only because mergedInto() already proved the base contains it. `keep` lists absolute worktree paths the
// caller is still building in (ARCH-STATE-23); each is skipped with an in-use reason, never removed, whatever else holds.
export function sweep(root, { paths = [], all_merged = false, cwd = process.cwd(), keep = [] } = {}) {
  const inventory = listWorktrees(root, { cwd });
  const wanted = new Set(paths.map((p) => canonical(root, p)));
  const inUse = new Set(keep.map((p) => canonical(root, p)));
  const targets = all_merged ? inventory.filter((e) => e.removable) : inventory.filter((e) => wanted.has(canonical(root, e.path)));
  const removed = [];
  const skipped = [];
  for (const entry of targets) {
    if (inUse.has(canonical(root, entry.path))) { skipped.push({ path: entry.path, reason: "in use by this session" }); continue; }
    if (!entry.removable) { skipped.push({ path: entry.path, reason: entry.keep_reason || "missing — pruned instead" }); continue; }
    try {
      if (entry.locked) git(root, ["worktree", "unlock", entry.path]);
      git(root, ["worktree", "remove", entry.path]);
      // The log line comes first and a failed append keeps the branch: no deletion without a way back.
      let branchDeleted = false;
      try {
        const sha = git(root, ["rev-parse", "--verify", `refs/heads/${entry.branch}`]);
        const dir = path.join(mainCheckoutRoot(root), ".craftsman");
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, "sweep-log.jsonl"),
          JSON.stringify({ branch: entry.branch, sha, reason: `merged into ${entry.merged_into}`, time: new Date().toISOString() }) + "\n");
        git(root, ["branch", "-D", entry.branch]);
        branchDeleted = true;
      } catch { /* log unwritable, or checked out elsewhere — leave the branch */ }
      removed.push({ path: entry.path, branch: entry.branch, merged_into: entry.merged_into, branch_deleted: branchDeleted });
    } catch (error) {
      skipped.push({ path: entry.path, reason: String(error.stderr || error.message).trim().split("\n")[0] });
    }
  }
  for (const p of wanted) {
    if (!inventory.some((e) => canonical(root, e.path) === p)) skipped.push({ path: p, reason: "not a worktree of this repository" });
  }
  gitOr(root, ["worktree", "prune"]);
  return { removed, skipped };
}

// A branch that no commit, merge, rebase, cherry-pick or pull ever moved, younger than `days` days: it sits at the
// base tip, so mergedInto() calls it merged, but it is a unit about to start, not one that landed. Read from the
// branch's own reflog (every entry a `branch: ` creation or reset, a `Branch: renamed` or `Branch: copied` (git's
// capitalised subjects for `git branch -m` and `-c`), or a `reset:`); an empty or unreadable reflog
// (expired, or core.logAllRefUpdates off) is not fresh, so the sweep behaves as it did without this check.
export function freshBranch(root, branch, days, now = Date.now()) {
  const out = gitOr(root, ["reflog", "show", "--date=unix", "--format=%gd%x09%gs", `refs/heads/${branch}`]);
  const entries = out.split("\n").filter(Boolean);
  if (!entries.length) return false;
  let oldest = Infinity;
  for (const line of entries) {
    const [selector, subject = ""] = line.split("\t");
    if (!/^(branch|Branch|reset):/.test(subject)) return false;
    const seconds = Number(/@\{(\d+)\}$/.exec(selector || "")?.[1]);
    if (!Number.isFinite(seconds)) return false;
    oldest = Math.min(oldest, seconds);
  }
  return now - oldest * 1000 < days * 86400000;
}

if (isMain(import.meta.url)) {
  try {
    const input = JSON.parse(await readStdin() || "{}");
    const context = projectContext(input.project || ".");
    const action = input.action || "list";
    let result;
    if (action === "list") result = listWorktrees(context.root);
    else if (action === "sweep") {
      if (!input.all_merged && !(Array.isArray(input.paths) && input.paths.length)) throw new Error("sweep requires paths or all_merged: true");
      result = sweep(context.root, input);
    } else throw new Error("action must be list or sweep");
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } catch (error) {
    process.stderr.write(`craftsman: worktree sweep failed: ${error.message}\n`);
    process.exitCode = 2;
  }
}
