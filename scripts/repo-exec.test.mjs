import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { cleanup, inspectRepo, landUnit, landFeature, merge, networkAction, prepare, sync } from "./repo-exec.mjs";
import { drainVerdict, enqueuePush, readQueue } from "./lib/network.mjs";
import { plainArgs } from "./lib/land.mjs";
import { ledgerPath } from "./tracker.mjs";
import { projectContext, readSessionWorktrees } from "./lib/core.mjs";
import { unpushedReport } from "./lib/unpushed.mjs";

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function fixture() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-repo-exec-"));
  const projects = { one: "one", two: "two" };
  for (const relative of Object.values(projects)) {
    const root = path.join(workspace, relative);
    fs.mkdirSync(root, { recursive: true });
    git(root, ["init", "-q"]);
    git(root, ["config", "user.email", "test@example.com"]);
    git(root, ["config", "user.name", "test"]);
    fs.writeFileSync(path.join(root, "README.md"), `${relative}\n`);
    git(root, ["add", "README.md"]);
    git(root, ["commit", "-q", "-m", "init"]);
  }
  const manifest = path.join(workspace, "craftsman.workspace.json");
  fs.writeFileSync(manifest, JSON.stringify({ version: 1, projects: Object.fromEntries(
    Object.entries(projects).map(([id, root]) => [id, { root }])
  ) }));
  return { workspace, manifest };
}

function withManifest(file, callback) {
  const previous = process.env.CRAFTSMAN_WORKSPACE_MANIFEST;
  process.env.CRAFTSMAN_WORKSPACE_MANIFEST = file;
  try { return callback(); }
  finally {
    if (previous === undefined) delete process.env.CRAFTSMAN_WORKSPACE_MANIFEST;
    else process.env.CRAFTSMAN_WORKSPACE_MANIFEST = previous;
  }
}

test("repo-exec: prepares, merges, and cleans a selected repository locally", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      assert.equal(info.project, "one");
      assert.equal(info.has_remote, false);
      const prepared = prepare(context, { unit: "unit-one", slug: "unit-one" }, info);
      assert.equal(prepared.reattached, false);
      fs.writeFileSync(path.join(prepared.worktree_path, "feature.txt"), "feature\n");
      git(prepared.worktree_path, ["add", "feature.txt"]);
      git(prepared.worktree_path, ["commit", "-q", "-m", "feat: selected project"]);
      const synced = sync(context, { ...prepared, unit: "unit-one", slug: "unit-one" }, info);
      assert.equal(synced.project_root, context.root);
      const merged = merge(context, { ...prepared, unit: "unit-one", slug: "unit-one" }, info);
      assert.equal(merged.merged, true);
      assert.equal(merged.land, "direct");
      assert.equal(merged.cleaned, true, "a successful merge cleans its own worktree");
      assert.equal(merged.branch_deleted, true);
      assert.equal(fs.existsSync(path.join(context.root, "feature.txt")), true);
      assert.equal(fs.existsSync(prepared.worktree_path), false);
      assert.equal(git(context.root, ["branch", "--list", prepared.branch]), "");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// An existing path is the unit's worktree only when git registers it; a plain directory inside the checkout is not.
const registered = (root, dir) => git(root, ["worktree", "list", "--porcelain"]).split("\n")
  .some((line) => line === `worktree ${fs.realpathSync(dir)}`);

test("repo-exec: prepare replaces an empty unregistered directory with a registered worktree", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const dir = path.join(context.root, ".worktrees", "empty-dir");
      fs.mkdirSync(dir, { recursive: true });
      const prepared = prepare(context, { unit: "empty-dir", slug: "empty-dir" }, info);
      assert.equal(prepared.reattached, false);
      assert.equal(registered(context.root, dir), true);
      assert.equal(git(dir, ["branch", "--show-current"]), "feat/empty-dir");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare replaces a directory holding only .craftsman state with a registered worktree", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const dir = path.join(context.root, ".worktrees", "state-dir");
      fs.mkdirSync(path.join(dir, ".craftsman", "sessions", "x"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".craftsman", "sessions", "x", "secrets-scanned"), "1\n");
      const prepared = prepare(context, { unit: "state-dir", slug: "state-dir" }, info);
      assert.equal(prepared.reattached, false);
      assert.equal(registered(context.root, dir), true);
      assert.equal(git(dir, ["branch", "--show-current"]), "feat/state-dir");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare replaces a registered worktree deleted outside git and recreated holding only .craftsman", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const first = prepare(context, { unit: "regrown", slug: "regrown" }, info);
      fs.rmSync(first.worktree_path, { recursive: true, force: true });
      fs.mkdirSync(path.join(first.worktree_path, ".craftsman", "sessions", "x"), { recursive: true });
      const prepared = prepare(context, { unit: "regrown", slug: "regrown" }, info);
      assert.equal(prepared.reattached, false);
      assert.equal(prepared.branch, "feat/regrown");
      assert.equal(registered(context.root, prepared.worktree_path), true);
      assert.equal(git(prepared.worktree_path, ["branch", "--show-current"]), "feat/regrown");
      assert.equal(fs.existsSync(path.join(prepared.worktree_path, "README.md")), true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare re-adds a worktree deleted outside git and not recreated", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const first = prepare(context, { unit: "gone", slug: "gone" }, info);
      fs.rmSync(first.worktree_path, { recursive: true, force: true });
      const prepared = prepare(context, { unit: "gone", slug: "gone" }, info);
      assert.equal(prepared.reattached, false);
      assert.equal(prepared.branch, "feat/gone");
      assert.equal(registered(context.root, prepared.worktree_path), true);
      assert.equal(git(prepared.worktree_path, ["branch", "--show-current"]), "feat/gone");
      assert.equal(fs.existsSync(path.join(prepared.worktree_path, "README.md")), true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare refuses a prunable worktree whose checkout files remain and leaves every file", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const first = prepare(context, { unit: "kept", slug: "kept" }, info);
      fs.writeFileSync(path.join(first.worktree_path, "notes.txt"), "mine\n");
      fs.rmSync(path.join(first.worktree_path, ".git"));
      assert.throws(() => prepare(context, { unit: "kept", slug: "kept" }, info), (error) => error.message.includes(first.worktree_path) && error.message.includes("registered but prunable") && error.message.includes("git worktree prune"));
      assert.equal(fs.readFileSync(path.join(first.worktree_path, "notes.txt"), "utf8"), "mine\n");
      assert.equal(fs.existsSync(path.join(first.worktree_path, "README.md")), true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare refuses to clear anything when git's worktree list cannot be read", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const dir = path.join(context.root, ".worktrees", "blind");
      fs.mkdirSync(dir, { recursive: true });
      const previous = process.env.PATH;
      const bin = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-fake-git-"));
      const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
      fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\ncase "$*" in *"worktree list"*) exit 1;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
      process.env.PATH = `${bin}${path.delimiter}${previous}`;
      try {
        assert.throws(() => prepare(context, { unit: "blind", slug: "blind" }, info), /cannot read git's worktree list/);
      } finally { process.env.PATH = previous; fs.rmSync(bin, { recursive: true, force: true }); }
      assert.equal(fs.existsSync(dir), true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare refuses an unregistered directory holding other files and leaves it untouched", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const dir = path.join(context.root, ".worktrees", "occupied");
      fs.mkdirSync(path.join(dir, ".craftsman"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".craftsman", "state"), "keep\n");
      fs.writeFileSync(path.join(dir, "notes.txt"), "mine\n");
      assert.throws(() => prepare(context, { unit: "occupied", slug: "occupied" }, info), (error) => error.message.includes(dir) && error.message.includes("not a registered worktree"));
      assert.equal(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "mine\n");
      assert.equal(fs.readFileSync(path.join(dir, ".craftsman", "state"), "utf8"), "keep\n");
      assert.equal(registered(context.root, dir), false);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare refuses a .craftsman symlink to an outside directory and leaves the outside files intact", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const dir = path.join(context.root, ".worktrees", "state-link");
      const outside = path.join(data.workspace, "outside-state");
      fs.mkdirSync(dir, { recursive: true });
      fs.mkdirSync(outside, { recursive: true });
      fs.writeFileSync(path.join(outside, "precious.txt"), "keep\n");
      fs.symlinkSync(outside, path.join(dir, ".craftsman"));
      assert.throws(() => prepare(context, { unit: "state-link", slug: "state-link" }, info), (error) => error.message.includes(dir) && error.message.includes("not a registered worktree"));
      assert.equal(fs.readFileSync(path.join(outside, "precious.txt"), "utf8"), "keep\n");
      assert.equal(fs.lstatSync(path.join(dir, ".craftsman")).isSymbolicLink(), true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare refuses a worktree path that is a symlink to an unregistered empty directory and leaves the target", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const dir = path.join(context.root, ".worktrees", "path-link");
      const target = path.join(context.root, ".worktrees", "empty-target");
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      fs.mkdirSync(target, { recursive: true });
      fs.symlinkSync(target, dir);
      assert.throws(() => prepare(context, { unit: "path-link", slug: "path-link" }, info), (error) => error.message.includes(dir) && error.message.includes("not a registered worktree"));
      assert.equal(fs.lstatSync(dir).isSymbolicLink(), true);
      assert.equal(fs.statSync(target).isDirectory(), true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: prepare still reattaches a registered worktree on the right branch", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const first = prepare(context, { unit: "again", slug: "again" }, info);
      fs.writeFileSync(path.join(first.worktree_path, "work.txt"), "wip\n");
      const second = prepare(context, { unit: "again", slug: "again" }, info);
      assert.equal(second.reattached, true);
      assert.equal(second.worktree_path, first.worktree_path);
      assert.equal(fs.readFileSync(path.join(second.worktree_path, "work.txt"), "utf8"), "wip\n");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// The ledger keeps Stop's sweep session-local; cleanup retracts the entry.
test("repo-exec: prepare records the worktree in the session ledger and cleanup forgets it", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const input = { unit: "ledger-unit", slug: "ledger-unit", session_id: "ledger-session", project: "one" };
      const prepared = prepare(context, input, info);
      assert.deepEqual(
        readSessionWorktrees(input, context),
        [path.resolve(prepared.worktree_path)],
        "prepare must record the worktree for this session"
      );
      assert.deepEqual(
        readSessionWorktrees({ ...input, session_id: "other-session" }, context),
        [],
        "another session must not inherit this session's worktree"
      );
      cleanup(context, { ...prepared, ...input }, info);
      assert.deepEqual(readSessionWorktrees(input, context), []);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: identical unit slugs use independent repositories and worktrees", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const one = projectContext("one");
      const two = projectContext("two");
      const first = prepare(one, { unit: "same", slug: "same" }, inspectRepo(one));
      const second = prepare(two, { unit: "same", slug: "same" }, inspectRepo(two));
      assert.notEqual(first.worktree_path, second.worktree_path);
      assert.equal(first.branch, second.branch, "repository-local branch names may be reused safely");
      cleanup(one, { ...first, unit: "same", slug: "same" }, inspectRepo(one));
      cleanup(two, { ...second, unit: "same", slug: "same" }, inspectRepo(two));
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: refuses an ambiguous feature branch without an explicit base", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const root = projectContext("one").root;
      git(root, ["checkout", "-q", "-b", "feat/current"]);
      assert.throws(() => inspectRepo(projectContext("one")), /cannot infer a safe base branch/);
      assert.equal(inspectRepo(projectContext("one"), { base_branch: "feat/current" }).base_branch, "feat/current");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: reclaims an ownerless stale merge lock", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const lock = path.join(info.common_git_dir, ".craftsman", "merge-locks", `${info.base_branch}.lock`);
      fs.mkdirSync(lock, { recursive: true });
      const stale = new Date(Date.now() - 31 * 60 * 1000);
      fs.utimesSync(lock, stale, stale);
      const prepared = prepare(context, { unit: "stale-lock", slug: "stale-lock" }, info);
      fs.writeFileSync(path.join(prepared.worktree_path, "stale.txt"), "stale\n");
      git(prepared.worktree_path, ["add", "stale.txt"]);
      git(prepared.worktree_path, ["commit", "-q", "-m", "feat: reclaim lock"]);
      assert.equal(merge(context, prepared, info).merged, true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// `branch -d` judged "merged" against HEAD, stranding the branch when the
// primary checkout was on another branch.
test("repo-exec: merge cleans up even when the primary checkout is not on the base branch", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      git(context.root, ["checkout", "-q", "-b", "scratch"]);
      const input = { unit: "off-base", slug: "off-base", session_id: "off-base-session", project: "one" };
      const prepared = prepare(context, input, info);
      fs.writeFileSync(path.join(prepared.worktree_path, "off.txt"), "off\n");
      git(prepared.worktree_path, ["add", "off.txt"]);
      git(prepared.worktree_path, ["commit", "-q", "-m", "feat: off base"]);
      const merged = merge(context, { ...prepared, ...input }, info);
      assert.equal(merged.cleaned, true, merged.cleanup_error);
      assert.equal(merged.branch_deleted, true);
      assert.equal(git(context.root, ["branch", "--show-current"]), "scratch");
      assert.equal(git(context.root, ["branch", "--list", prepared.branch]), "");
      assert.deepEqual(readSessionWorktrees(input, context), []);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: cleanup:false keeps the worktree; cleanup of an unmerged branch keeps the branch", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const kept = prepare(context, { unit: "kept", slug: "kept" }, info);
      fs.writeFileSync(path.join(kept.worktree_path, "kept.txt"), "kept\n");
      git(kept.worktree_path, ["add", "kept.txt"]);
      git(kept.worktree_path, ["commit", "-q", "-m", "feat: kept"]);
      const merged = merge(context, { ...kept, cleanup: false }, info);
      assert.equal(merged.cleaned, false);
      assert.equal(fs.existsSync(kept.worktree_path), true);
      cleanup(context, kept, info);

      const parked = prepare(context, { unit: "parked", slug: "parked" }, info);
      fs.writeFileSync(path.join(parked.worktree_path, "wip.txt"), "wip\n");
      git(parked.worktree_path, ["add", "wip.txt"]);
      git(parked.worktree_path, ["commit", "-q", "-m", "wip: parked"]);
      const cleaned = cleanup(context, parked, info);
      assert.equal(cleaned.branch_deleted, false, "a parked branch must survive its worktree");
      assert.equal(fs.existsSync(parked.worktree_path), false);
      assert.equal(git(context.root, ["branch", "--list", parked.branch]).replace(/^[*+ ]+/, ""), parked.branch);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// repoExec.land:"pr" — host CLI faked; git, push and bare origin real.
function usePrLanding(root, repoExec = {}) {
  fs.writeFileSync(path.join(root, "craftsman.config.json"), JSON.stringify({ repoExec: { land: "pr", host: "github", approval: { required: false }, ...repoExec } }));
}

function addOrigin(workspace, root) {
  const origin = path.join(workspace, `${path.basename(root)}-origin.git`);
  git(workspace, ["init", "-q", "--bare", origin]);
  git(root, ["remote", "add", "origin", origin]);
  const base = git(root, ["branch", "--show-current"]);
  git(root, ["push", "-q", "-u", "origin", base]);
  return { origin, base };
}

// The Claude Code sandbox always write-protects the repository config file, so none of our own git calls
// may write branch.<name>.* there (a tracking `worktree add -b <b> <dir> origin/<base>`, a `push -u`).
function branchConfig(root, branch) {
  const key = `^branch\\.${branch.replace(/[.]/g, "\\.")}\\.`;
  return spawnSync("git", ["-C", root, "config", "--local", "--get-regexp", key], { encoding: "utf8" }).stdout.trim();
}

function fakeGh(existing = null) {
  const calls = [];
  const runner = (cli, args) => {
    calls.push([cli, ...plainArgs(args)].join(" "));
    if (args[0] === "pr" && args[1] === "list") return { status: 0, stdout: JSON.stringify(existing ? [existing] : []), stderr: "" };
    if (args[0] === "pr" && args[1] === "create") return { status: 0, stdout: "https://github.com/o/r/pull/12\n", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  return { runner, calls };
}

function commitUnit(context, info, slug) {
  const prepared = prepare(context, { unit: slug, slug }, info);
  fs.writeFileSync(path.join(prepared.worktree_path, `${slug}.txt`), `${slug}\n`);
  git(prepared.worktree_path, ["add", `${slug}.txt`]);
  git(prepared.worktree_path, ["commit", "-q", "-m", `feat: ${slug} through a pull request`]);
  return prepared;
}

test("repo-exec: prepare writes no branch config for a new unit branch or a re-prepared one", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { base } = addOrigin(data.workspace, context.root);
      const info = inspectRepo(context, { base_branch: base });
      const before = git(context.root, ["config", "--local", "--list"]);
      const input = { unit: "no-track", slug: "no-track", session_id: "no-track-session", project: "one" };
      const prepared = prepare(context, input, info);
      assert.equal(prepared.base_ref, `origin/${base}`, "the unit branch starts from origin's base");
      assert.equal(branchConfig(context.root, prepared.branch), "", "a new branch must not track origin/<base>");
      assert.equal(git(context.root, ["config", "--local", "--list"]), before, "prepare leaves the repo config unchanged");
      // The branch now exists: preparing it again attaches a worktree without -b and writes nothing either.
      git(context.root, ["worktree", "remove", "--force", prepared.worktree_path]);
      const again = prepare(context, input, info);
      assert.equal(again.reattached, false);
      assert.equal(branchConfig(context.root, again.branch), "");
      assert.equal(git(context.root, ["config", "--local", "--list"]), before);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: a unit branch without an upstream is unpushed work until pushed, then clean (ARCH-SAFETY-06)", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { base } = addOrigin(data.workspace, context.root);
      const info = inspectRepo(context, { base_branch: base });
      const prepared = commitUnit(context, info, "report-unit");
      const mentions = () => unpushedReport(context.root).lines.filter((line) => line.startsWith(`branch ${prepared.branch} `));
      assert.match(mentions().join("\n"), /has no upstream: 1 commit\(s\) on no remote/);
      git(prepared.worktree_path, ["push", "-q", "origin", prepared.branch]);
      assert.deepEqual(mentions(), [], "origin/<branch> now holds the commits, so no upstream config is needed");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: a direct merge of a pushed branch pushes base and deletes the remote branch too", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { origin, base } = addOrigin(data.workspace, context.root);
      const info = inspectRepo(context, { base_branch: base });
      const prepared = commitUnit(context, info, "pushed-unit");
      git(prepared.worktree_path, ["push", "-q", "origin", prepared.branch]);
      git(context.root, ["fetch", "-q", "origin"]);
      const unitHead = git(prepared.worktree_path, ["rev-parse", "HEAD"]);

      const merged = merge(context, { ...prepared, unit: "pushed-unit", slug: "pushed-unit" }, info);

      assert.equal(merged.merged, true);
      assert.equal(merged.branch_deleted, true);
      assert.equal(merged.remote_branch_deleted, true);
      assert.equal(git(origin, ["merge-base", "--is-ancestor", unitHead, base]), "", "origin's base contains the unit");
      assert.equal(git(origin, ["branch", "--list", prepared.branch]), "", "the remote branch is gone");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// /craftsman:merge lands a session worktree by path and branch alone.
test("repo-exec: merges a plain .claude/worktrees worktree by path, with no unit or slug", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const worktree = path.join(context.root, ".claude", "worktrees", "session-fix");
      git(context.root, ["worktree", "add", "-q", "-b", "worktree-session-fix", worktree]);
      fs.writeFileSync(path.join(worktree, "fix.txt"), "fix\n");
      git(worktree, ["add", "fix.txt"]);
      git(worktree, ["commit", "-q", "-m", "fix: from a session worktree"]);

      const merged = merge(context, { worktree_path: worktree, branch: "worktree-session-fix" }, info);

      assert.equal(merged.merged, true);
      assert.equal(merged.cleaned, true, merged.cleanup_error);
      assert.equal(merged.branch_deleted, true);
      assert.equal(merged.remote_branch_deleted, false, "no remote, nothing to delete");
      assert.equal(fs.existsSync(path.join(context.root, "fix.txt")), true);
      assert.equal(fs.existsSync(worktree), false);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: land:pr pushes only the unit branch, opens a PR, and keeps base untouched", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { origin, base } = addOrigin(data.workspace, context.root);
      usePrLanding(context.root);
      const info = inspectRepo(context, { base_branch: base });
      const input = { unit: "pr-unit", slug: "pr-unit", session_id: "pr-session", project: "one" };
      const prepared = prepare(context, input, info);
      fs.writeFileSync(path.join(prepared.worktree_path, "pr.txt"), "pr\n");
      git(prepared.worktree_path, ["add", "pr.txt"]);
      git(prepared.worktree_path, ["commit", "-q", "-m", "feat: through a pull request"]);
      const baseBefore = git(origin, ["rev-parse", base]);
      const localBefore = git(context.root, ["rev-parse", "HEAD"]);
      const unitHead = git(prepared.worktree_path, ["rev-parse", "HEAD"]);
      const { runner, calls } = fakeGh();

      const landed = merge(context, { ...prepared, ...input }, info, { runner });

      assert.equal(landed.land, "pr");
      assert.equal(landed.merged, false, "an open PR is not a merge into base");
      assert.equal(landed.pushed, true);
      assert.deepEqual(landed.pr, { host: "github", url: "https://github.com/o/r/pull/12", id: "12", state: "opened" });
      assert.equal(landed.auto_merge, true);
      assert.equal(git(origin, ["rev-parse", prepared.branch]), unitHead, "the unit branch reached origin");
      assert.equal(branchConfig(context.root, prepared.branch), "", "the pr push sets no upstream in the repo config");
      assert.equal(git(origin, ["rev-parse", base]), baseBefore, "origin's base branch is untouched");
      assert.equal(git(context.root, ["rev-parse", "HEAD"]), localBefore, "the primary checkout is untouched");
      assert.equal(fs.existsSync(path.join(context.root, "pr.txt")), false);
      assert.equal(landed.cleaned, true, landed.cleanup_error);
      assert.equal(landed.branch_deleted, false, "the branch stays until the host merges it");
      assert.equal(fs.existsSync(prepared.worktree_path), false);
      assert.deepEqual(readSessionWorktrees(input, context), []);
      assert.deepEqual(calls.map((line) => line.split(" ").slice(0, 3).join(" ")),
        ["gh auth status", "gh pr list", "gh pr create", "gh pr merge"]);
      assert.match(calls[2], /--title=feat: through a pull request --body=/);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: land:pr reuses an open PR on retry and honours autoMerge:false", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { base } = addOrigin(data.workspace, context.root);
      usePrLanding(context.root, { autoMerge: false });
      const info = inspectRepo(context, { base_branch: base });
      const prepared = commitUnit(context, info, "retry");
      const { runner, calls } = fakeGh({ url: "https://github.com/o/r/pull/5", number: 5 });
      const landed = merge(context, prepared, info, { runner });
      assert.equal(landed.pr.state, "existing");
      assert.equal(landed.auto_merge, false);
      assert.ok(!calls.some((line) => line.startsWith("gh pr create") || line.startsWith("gh pr merge")));
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: land:pr refuses before any push without a remote, host or CLI", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      usePrLanding(context.root);
      const info = inspectRepo(context);
      const prepared = commitUnit(context, info, "refused");
      assert.throws(() => merge(context, prepared, info, { runner: fakeGh().runner }), /has no origin remote/);
      assert.equal(fs.existsSync(prepared.worktree_path), true, "a refused landing keeps the worktree");

      const { origin, base } = addOrigin(data.workspace, context.root);
      const withRemote = inspectRepo(context, { base_branch: base });
      usePrLanding(context.root, { host: "auto" });
      assert.throws(() => merge(context, prepared, withRemote, { runner: fakeGh().runner }), /cannot tell which host/);
      usePrLanding(context.root);
      assert.throws(() => merge(context, prepared, withRemote, { runner: () => ({ missing: true }) }), /gh is not installed/);
      assert.equal(git(origin, ["branch", "--list", prepared.branch]), "", "nothing was pushed");

      fs.writeFileSync(path.join(context.root, "craftsman.config.json"), JSON.stringify({ repoExec: { land: "rebase-it" } }));
      assert.throws(() => merge(context, prepared, withRemote), /repoExec.land must be/);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// ARCH-LAND-06: the four landing failures park with a decision, never throw.
function assertPark(result, reason) {
  assert.equal(result.parked, true, JSON.stringify(result));
  assert.equal(result.reason, reason);
  assert.equal(result.merged, false);
  assert.equal(result.cleaned, false, "the worktree is kept for the answer");
  assert.ok(result.decision.question.trim(), "a question");
  assert.ok(result.decision.options.length >= 2, "real options");
  assert.ok(result.decision.options.includes(result.decision.recommended), "recommended is one of the options");
  assert.ok(fs.existsSync(result.worktree_path));
}

test("repo-exec: a merge conflict parks the unit with a decision and leaves base unmerged", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      const prepared = prepare(context, { unit: "clash", slug: "clash" }, info);
      fs.writeFileSync(path.join(prepared.worktree_path, "README.md"), "unit side\n");
      git(prepared.worktree_path, ["commit", "-q", "-am", "feat: unit side"]);
      fs.writeFileSync(path.join(context.root, "README.md"), "base side\n");
      git(context.root, ["commit", "-q", "-am", "chore: base side"]);
      const baseBefore = git(context.root, ["rev-parse", info.base_branch]);

      const result = merge(context, { ...prepared, unit: "clash", slug: "clash" }, info);

      assertPark(result, "conflict");
      assert.match(result.decision.question, /conflicts/);
      assert.match(result.error, /CONFLICT/);
      assert.equal(git(context.root, ["rev-parse", info.base_branch]), baseBefore, "nothing landed");
      assert.notEqual(spawnSync("git", ["-C", context.root, "rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).status, 0, "the merge was aborted");
      assert.equal(git(context.root, ["status", "--porcelain", "--untracked-files=no"]), "", "no half-merged files left");
      const locks = path.join(info.common_git_dir, ".craftsman", "merge-locks");
      assert.equal(fs.existsSync(path.join(locks, `${info.base_branch}.lock`)), false, "the merge lock is released");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: a rejected push parks the unit with a decision (direct and pr)", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { origin, base } = addOrigin(data.workspace, context.root);
      const hook = path.join(origin, "hooks", "pre-receive");
      fs.writeFileSync(hook, "#!/bin/sh\necho 'protected: pushes refused' >&2\nexit 1\n");
      fs.chmodSync(hook, 0o755);
      const info = inspectRepo(context, { base_branch: base });
      const originBefore = git(origin, ["rev-parse", base]);

      const direct = commitUnit(context, info, "push-direct");
      const result = merge(context, { ...direct, unit: "push-direct", slug: "push-direct" }, info);
      assertPark(result, "rejected-push");
      assert.equal(result.land, "direct");
      assert.equal(result.merged_locally, true, "local base holds the unpushed merge");
      assert.ok(git(context.root, ["merge-base", "--is-ancestor", direct.branch, base]) === "", "and it really does");
      assert.match(result.error, /protected: pushes refused/);
      assert.match(result.decision.question, /rejected the push/);
      assert.equal(git(origin, ["rev-parse", base]), originBefore, "origin is untouched");

      usePrLanding(context.root);
      const viaPr = commitUnit(context, info, "push-pr");
      const { runner, calls } = fakeGh();
      const parked = merge(context, viaPr, info, { runner });
      assertPark(parked, "rejected-push");
      assert.equal(parked.land, "pr");
      assert.equal(parked.pushed, false);
      assert.ok(!calls.some((line) => line.startsWith("gh pr create")), "no PR is opened for an unpushed branch");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// A session worktree as root while the primary checkout holds base.
function linked(data, remote = true) {
  const primary = projectContext("one");
  const { origin, base } = remote ? addOrigin(data.workspace, primary.root) : { base: git(primary.root, ["branch", "--show-current"]) };
  const root = path.join(primary.root, ".claude", "worktrees", "session");
  git(primary.root, ["worktree", "add", "-q", "-b", "worktree-session", root]);
  const context = { ...primary, root };
  const info = inspectRepo(context, { base_branch: base });
  const dir = path.join(info.common_git_dir, ".craftsman", "land");
  const temps = () => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
  const land = (slug, extra = {}) => merge(context, { ...commitUnit(context, info, slug), unit: slug, slug, ...extra }, info);
  return { primary, origin, base, context, info, temps, land };
}

test("repo-exec: from a linked-worktree root whose base is checked out elsewhere, a unit lands on origin's base", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { primary, origin, base, context, temps, land } = linked(data);
      const before = git(primary.root, ["rev-parse", "HEAD"]);
      const landed = land("linked");
      assert.equal(landed.merged, true, JSON.stringify(landed));
      assert.equal(git(origin, ["log", "-1", "--format=%s", `${base}^2`]), "feat: linked through a pull request");
      assert.equal(git(primary.root, ["rev-parse", "HEAD"]), before, "base's checkout not moved");
      assert.equal(git(primary.root, ["branch", "--show-current"]), base);
      assert.equal(git(context.root, ["branch", "--show-current"]), "worktree-session");
      assert.deepEqual(temps(), []);
      assert.ok(!git(primary.root, ["worktree", "list"]).includes(path.join(".craftsman", "land")));
      assert.equal(landed.cleaned, true, landed.cleanup_error);
      assert.equal(landed.branch_deleted, true, "in origin's base");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: from a linked-worktree root, a conflict or refused push parks and removes the temporary worktree", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { primary, origin, base, context, info, temps, land } = linked(data);
      const clash = commitUnit(context, info, "clash");
      fs.writeFileSync(path.join(clash.worktree_path, "README.md"), "unit side\n");
      git(clash.worktree_path, ["commit", "-q", "-am", "feat: unit side"]);
      fs.writeFileSync(path.join(primary.root, "README.md"), "base side\n");
      git(primary.root, ["commit", "-q", "-am", "chore: base side"]);
      git(primary.root, ["push", "-q", "origin", base]);
      assertPark(merge(context, { ...clash, unit: "clash", slug: "clash" }, info), "conflict");
      assert.deepEqual(temps(), []);

      const hook = path.join(origin, "hooks", "pre-receive");
      fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n");
      fs.chmodSync(hook, 0o755);
      const parked = land("refused");
      assertPark(parked, "rejected-push");
      assert.equal(parked.merged_locally, false, "the merge lived only in the temporary worktree");
      assert.doesNotMatch(parked.decision.question, /merged locally/);
      assert.deepEqual(temps(), []);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// No remote, or push:false: nothing to push to, so the merge lands in the
// checkout holding base — no fifth park reason (ARCH-LAND-06).
test("repo-exec: from a linked-worktree root with no remote, the unit lands in the checkout holding base", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { primary, base, context, info, temps, land } = linked(data, false);
      const landed = land("local-only");
      assert.equal(landed.merged, true, JSON.stringify(landed));
      assert.equal(git(primary.root, ["log", "-1", "--format=%s", `${base}^2`]), "feat: local-only through a pull request");
      assert.equal(git(primary.root, ["branch", "--show-current"]), base);
      assert.equal(git(primary.root, ["status", "--porcelain", "--untracked-files=no"]), "");
      assert.equal(landed.branch_deleted, true);
      assert.deepEqual(temps(), []);

      const clash = commitUnit(context, info, "clash");
      fs.writeFileSync(path.join(clash.worktree_path, "README.md"), "unit side\n");
      git(clash.worktree_path, ["commit", "-q", "-am", "feat: unit side"]);
      fs.writeFileSync(path.join(primary.root, "README.md"), "base side\n");
      git(primary.root, ["commit", "-q", "-am", "chore: base side"]);
      const before = git(primary.root, ["rev-parse", base]);
      assertPark(merge(context, { ...clash, unit: "clash", slug: "clash" }, info), "conflict");
      assert.equal(git(primary.root, ["rev-parse", base]), before);
      assert.equal(git(primary.root, ["status", "--porcelain", "--untracked-files=no"]), "", "the holder's merge was aborted");

      fs.writeFileSync(path.join(primary.root, "README.md"), "someone's edit\n");
      assert.throws(() => land("dirty"), /uncommitted changes/);
      assert.equal(git(primary.root, ["rev-parse", base]), before, "a dirty holder is never merged into");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: from a linked-worktree root with push:false, the unit lands locally in the holder and origin is untouched", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { primary, origin, base, temps, land } = linked(data);
      const originBefore = git(origin, ["rev-parse", base]);
      const landed = land("unpushed", { push: false });
      assert.equal(landed.merged, true, JSON.stringify(landed));
      assert.equal(git(primary.root, ["log", "-1", "--format=%s", `${base}^2`]), "feat: unpushed through a pull request");
      assert.equal(git(origin, ["rev-parse", base]), originBefore);
      assert.deepEqual(temps(), []);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: a holder with untracked files in the way or a merge in progress throws, never parks", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { primary, base, info, land } = linked(data, false);
      const before = git(primary.root, ["rev-parse", base]);
      fs.writeFileSync(path.join(primary.root, "blocked.txt"), "someone's new file\n");
      assert.throws(() => land("blocked"), (error) => /untracked working tree files would be overwritten/.test(`${error.stderr}${error.message}`));
      assert.equal(git(primary.root, ["rev-parse", base]), before, "nothing landed");
      assert.notEqual(spawnSync("git", ["-C", primary.root, "rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).status, 0);
      fs.rmSync(path.join(primary.root, "blocked.txt"));

      // Under a translated git the refusal still throws: repo-exec pins LC_ALL=C.
      const saved = { LC_ALL: process.env.LC_ALL, LANGUAGE: process.env.LANGUAGE };
      Object.assign(process.env, { LC_ALL: "en_US.UTF-8", LANGUAGE: "de" });
      fs.writeFileSync(path.join(primary.root, "blocked-de.txt"), "new\n");
      try {
        assert.throws(() => land("blocked-de"), (error) => /untracked working tree files would be overwritten/.test(`${error.stderr}${error.message}`));
      } finally {
        for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
      fs.rmSync(path.join(primary.root, "blocked-de.txt"));

      fs.writeFileSync(path.join(info.common_git_dir, "MERGE_HEAD"), `${before}\n`);
      assert.throws(() => land("mid-merge"), /merge in progress/);
      assert.equal(git(primary.root, ["rev-parse", base]), before);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: with push:false, a holder base diverged from origin parks ff-only", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { primary, base, land } = linked(data);
      fs.writeFileSync(path.join(primary.root, "README.md"), "pushed\n");
      git(primary.root, ["commit", "-q", "-am", "chore: pushed"]);
      git(primary.root, ["push", "-q", "origin", base]);
      git(primary.root, ["commit", "-q", "--amend", "-m", "chore: diverged"]);
      const before = git(primary.root, ["rev-parse", base]);
      assertPark(land("behind", { push: false }), "ff-only");
      assert.equal(git(primary.root, ["rev-parse", base]), before, "the holder's base is unmoved");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: an ff-only failure parks the unit with a decision", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { origin, base } = addOrigin(data.workspace, context.root);
      // origin's base moves on from another clone while local base diverges.
      const other = path.join(data.workspace, "other");
      git(data.workspace, ["clone", "-q", origin, other]);
      git(other, ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "remote work"]);
      git(other, ["push", "-q", "origin", base]);
      git(context.root, ["commit", "-q", "--allow-empty", "-m", "local work"]);
      const info = inspectRepo(context, { base_branch: base });
      const prepared = commitUnit(context, info, "diverged");

      const result = merge(context, { ...prepared, unit: "diverged", slug: "diverged" }, info);

      assertPark(result, "ff-only");
      assert.match(result.decision.question, /cannot fast-forward/);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: a refused pr auto-merge parks the unit with a decision and keeps the PR", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const { base } = addOrigin(data.workspace, context.root);
      usePrLanding(context.root);
      const info = inspectRepo(context, { base_branch: base });
      const prepared = commitUnit(context, info, "no-auto");
      const { runner: ok } = fakeGh();
      const runner = (cli, args) => (args[0] === "pr" && args[1] === "merge"
        ? { status: 1, stdout: "", stderr: "auto-merge is not allowed for this repository" }
        : ok(cli, args));

      const result = merge(context, prepared, info, { runner });

      assertPark(result, "auto-merge");
      assert.equal(result.pushed, true);
      assert.equal(result.pr.url, "https://github.com/o/r/pull/12");
      assert.match(result.auto_merge_error, /auto-merge is not allowed/);
      assert.match(result.decision.question, /pull\/12/);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// ---- feature worktrees (ARCH-LAND-09, -13, -16) ----

function featureFixture() {
  const data = fixture();
  const root = path.join(data.workspace, "one");
  fs.writeFileSync(path.join(root, "craftsman.config.json"), JSON.stringify({ planning: { featureBranches: true } }));
  fs.mkdirSync(path.join(root, "docs", "plans", "epic1"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "plans", "plan-a.md"), "---\nslug: plan-a\nparent: epic1\n---\nplan\n");
  fs.writeFileSync(path.join(root, "docs", "plans", "epic1.md"), "---\nslug: epic1\nlevel: epic\n---\nepic\n");
  fs.writeFileSync(path.join(root, "docs", "plans", "epic1", "TRACKER.md"), "rollup\n");
  git(root, ["add", "docs"]);
  git(root, ["commit", "-q", "-m", "plans"]);
  const { origin, base } = addOrigin(data.workspace, root);
  return { ...data, root, origin, base };
}

// A session context rooted at a linked .claude/worktrees checkout.
function linkedContext(data) {
  const linked = path.join(data.root, ".claude", "worktrees", "sess");
  git(data.root, ["worktree", "add", "-q", "-b", "worktree-sess", linked]);
  fs.writeFileSync(path.join(linked, "craftsman.config.json"), JSON.stringify({ planning: { featureBranches: true } }));
  return { id: ".", root: linked, stateDir: path.join(linked, ".craftsman") };
}

test("repo-exec: feature prepare anchors at the main checkout, pushes the branch, and reattaches", () => {
  const data = featureFixture();
  try {
    const context = linkedContext(data);
    const info = inspectRepo(context);
    const input = { plan: "docs/plans/plan-a.md", feature: "f1", unit: "u1" };
    const first = prepare(context, input, info);
    const expected = path.join(fs.realpathSync(data.root), ".worktrees", "plan-a-f1");
    assert.equal(fs.realpathSync(first.worktree_path), expected);
    assert.equal(first.branch, "feature/plan-a-f1");
    assert.equal(first.reattached, false);
    assert.equal(git(first.worktree_path, ["branch", "--show-current"]), "feature/plan-a-f1");
    assert.equal(git(data.origin, ["rev-parse", "feature/plan-a-f1"]), git(first.worktree_path, ["rev-parse", "HEAD"]), "pushed at creation");
    assert.equal(branchConfig(data.root, "feature/plan-a-f1"), "", "the feature push sets no upstream in the repo config");
    const second = prepare(context, { ...input, unit: "u2" }, info);
    assert.equal(second.reattached, true);
    assert.equal(second.worktree_path, first.worktree_path);
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: feature prepare clears an unregistered directory holding only .craftsman and creates the worktree", () => {
  const data = featureFixture();
  try {
    const context = { id: ".", root: data.root, stateDir: path.join(data.root, ".craftsman") };
    const info = inspectRepo(context);
    const dir = path.join(data.root, ".worktrees", "plan-a-f1");
    fs.mkdirSync(path.join(dir, ".craftsman", "sessions", "x"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".craftsman", "sessions", "x", "secrets-scanned"), "1\n");
    const prepared = prepare(context, { plan: "docs/plans/plan-a.md", feature: "f1", unit: "u1" }, info);
    assert.equal(prepared.reattached, false);
    assert.equal(prepared.branch, "feature/plan-a-f1");
    assert.equal(registered(data.root, dir), true);
    assert.equal(git(dir, ["branch", "--show-current"]), "feature/plan-a-f1");
    assert.equal(fs.existsSync(path.join(dir, "README.md")), true);
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: feature prepare replaces a prunable feature worktree holding only .craftsman", () => {
  const data = featureFixture();
  try {
    const context = { id: ".", root: data.root, stateDir: path.join(data.root, ".craftsman") };
    const info = inspectRepo(context);
    const input = { plan: "docs/plans/plan-a.md", feature: "f1", unit: "u1" };
    const first = prepare(context, input, info);
    fs.rmSync(first.worktree_path, { recursive: true, force: true });
    fs.mkdirSync(path.join(first.worktree_path, ".craftsman", "sessions", "x"), { recursive: true });
    const prepared = prepare(context, input, info);
    assert.equal(prepared.reattached, false);
    assert.equal(prepared.branch, "feature/plan-a-f1");
    assert.equal(registered(data.root, prepared.worktree_path), true);
    assert.equal(git(prepared.worktree_path, ["branch", "--show-current"]), "feature/plan-a-f1");
    assert.equal(fs.existsSync(path.join(prepared.worktree_path, "README.md")), true);
    // Deleted outside git and not recreated: git still lists it prunable and `worktree add` would refuse the path.
    fs.rmSync(prepared.worktree_path, { recursive: true, force: true });
    const again = prepare(context, input, info);
    assert.equal(again.reattached, false);
    assert.equal(registered(data.root, again.worktree_path), true);
    assert.equal(git(again.worktree_path, ["branch", "--show-current"]), "feature/plan-a-f1");
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: feature prepare refuses an unregistered directory holding other files and leaves it untouched", () => {
  const data = featureFixture();
  try {
    const context = { id: ".", root: data.root, stateDir: path.join(data.root, ".craftsman") };
    const info = inspectRepo(context);
    const dir = path.join(data.root, ".worktrees", "plan-a-f1");
    fs.mkdirSync(path.join(dir, ".craftsman"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".craftsman", "state"), "keep\n");
    fs.writeFileSync(path.join(dir, "notes.txt"), "mine\n");
    assert.throws(() => prepare(context, { plan: "docs/plans/plan-a.md", feature: "f1", unit: "u1" }, info), (error) => error.message.includes(dir) && error.message.includes("not a registered worktree"));
    assert.equal(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "mine\n");
    assert.equal(fs.readFileSync(path.join(dir, ".craftsman", "state"), "utf8"), "keep\n");
    assert.equal(registered(data.root, dir), false);
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: feature prepare is ignored while planning.featureBranches is off", () => {
  const data = featureFixture();
  try {
    fs.writeFileSync(path.join(data.root, "craftsman.config.json"), "{}");
    const context = { id: ".", root: data.root, stateDir: path.join(data.root, ".craftsman") };
    const prepared = prepare(context, { plan: "plan-a", feature: "f1", unit: "u1", slug: "u1" }, inspectRepo(context));
    assert.equal(prepared.branch, "feat/u1");
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: plan gate refuses a plan doc or parent that differs from origin, and passes when equal", () => {
  const data = featureFixture();
  try {
    const context = { id: ".", root: data.root, stateDir: path.join(data.root, ".craftsman") };
    const info = inspectRepo(context);
    const input = { plan: "plan-a", feature: "f1", unit: "u1" };
    for (const file of ["docs/plans/plan-a.md", "docs/plans/epic1.md"]) {
      const abs = path.join(data.root, file);
      const before = fs.readFileSync(abs, "utf8");
      fs.writeFileSync(abs, before + "edited\n");
      assert.throws(() => prepare(context, input, info), /plan gate: .*differ/, file);
      assert.equal(fs.existsSync(path.join(data.root, ".worktrees", "plan-a-f1")), false, "no worktree on refusal");
      fs.writeFileSync(abs, before);
    }
    for (const file of ["docs/plans/epic1/TRACKER.md", "docs/plans/plan-a/TRACKER.md"]) {
      const abs = path.join(data.root, file);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, (fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "") + "regenerated by a tracker transition\n");
    }
    assert.equal(prepare(context, input, info).reattached, false, "locally rewritten rollups do not trip the gate");
    const events = fs.readFileSync(path.join(data.root, ".craftsman", "events.jsonl"), "utf8");
    assert.match(events, /"ev":"plan_gate"/);
    assert.match(events, /"ev":"feature_worktree"/);
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: plan gate resolves a parent the index parses (quoted, commented)", () => {
  const data = featureFixture();
  try {
    const context = { id: ".", root: data.root, stateDir: path.join(data.root, ".craftsman") };
    fs.writeFileSync(path.join(data.root, "docs", "plans", "plan-a.md"), "---\nslug: plan-a\nparent: \"docs/plans/epic1.md\"   # the epic\n---\nplan\n");
    git(data.root, ["commit", "-qam", "quote parent"]);
    git(data.root, ["push", "-q", "origin", "HEAD:" + data.base]);
    const info = inspectRepo(context);
    const abs = path.join(data.root, "docs", "plans", "epic1.md");
    fs.writeFileSync(abs, fs.readFileSync(abs, "utf8") + "edited\n");
    assert.throws(() => prepare(context, { plan: "plan-a", feature: "f1", unit: "u1" }, info), /plan gate: .*epic1\.md/);
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: plan gate refuses a broken sibling doc, a missing leaf or parent, and compares a parent by its real path", () => {
  const data = featureFixture();
  try {
    const context = { id: ".", root: data.root, stateDir: path.join(data.root, ".craftsman") };
    const info = inspectRepo(context);
    const input = { plan: "plan-a", feature: "f1", unit: "u1" };
    const docs = path.join(data.root, "docs", "plans");
    const noWorktree = () => assert.equal(fs.existsSync(path.join(data.root, ".worktrees", "plan-a-f1")), false);
    // broken sibling doc
    fs.writeFileSync(path.join(docs, "sib.md"), "---\nslug: sib\nparent: nowhere\n---\n");
    assert.throws(() => prepare(context, input, info), /plan gate: .*dangling parent 'nowhere'/);
    noWorktree();
    fs.rmSync(path.join(docs, "sib.md"));
    // missing leaf
    assert.throws(() => prepare(context, { ...input, plan: "ghost" }, info), /plan gate: .*ghost\.md/);
    // missing parent
    fs.rmSync(path.join(docs, "epic1.md"));
    assert.throws(() => prepare(context, input, info), /plan gate: /);
    noWorktree();
    // parent whose filename differs from its slug
    fs.writeFileSync(path.join(docs, "big-epic.md"), "---\nslug: epic1\nlevel: epic\n---\nepic\n");
    git(data.root, ["add", "-A", "docs"]);
    git(data.root, ["commit", "-qm", "rename epic"]);
    git(data.root, ["push", "-q", "origin", "HEAD:" + data.base]);
    assert.equal(prepare(context, input, info).reattached, false, "equal real path passes");
    fs.rmSync(path.join(data.root, ".worktrees", "plan-a-f1"), { recursive: true, force: true });
    git(data.root, ["worktree", "prune"]);
    git(data.root, ["branch", "-D", "feature/plan-a-f1"]);
    fs.appendFileSync(path.join(docs, "big-epic.md"), "edited\n");
    assert.throws(() => prepare(context, input, info), /plan gate: .*big-epic\.md/);
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec: a base is never inferred from a feature/ branch", () => {
  const data = fixture();
  try {
    const root = path.join(data.workspace, "one");
    git(root, ["checkout", "-q", "-b", "feature/x"]);
    assert.throws(() => inspectRepo({ id: ".", root }), /cannot infer a safe base/);
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// land-unit (ARCH-LAND-14): feature worktree + unit branch, real git, bare origin.
function landUnitFixture(data) {
  const context = projectContext("one");
  
  const { origin, base } = addOrigin(data.workspace, context.root);
  const info = inspectRepo(context);
  const feature = prepare(context, { unit: "feat-x", slug: "feat-x", branch: "feature/x" }, info);
  git(feature.worktree_path, ["push", "-q", "origin", "feature/x"]);
  return { context, info, feature, origin, base };
}

function landUnitBranch(context, info, feature, name, file, text) {
  const unit = prepare(context, { unit: name, slug: name }, info);
  fs.writeFileSync(path.join(unit.worktree_path, file), text);
  git(unit.worktree_path, ["add", file]);
  git(unit.worktree_path, ["commit", "-q", "-m", `feat: ${name}`]);
  return unit;
}

test("repo-exec land-unit: happy path merges --no-ff, pushes the feature branch, deletes the unit branch", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature, origin } = landUnitFixture(data);
      const unit = landUnitBranch(context, info, feature, "u1", "u1.txt", "u1\n");
      const result = landUnit(context, { unit: "u1", worktree_path: feature.worktree_path, unit_worktree: unit.worktree_path }, info);
      assert.equal(result.merged, true);
      assert.equal(result.pushed, true);
      assert.equal(git(feature.worktree_path, ["branch", "--show-current"]), "feature/x");
      assert.equal(git(feature.worktree_path, ["rev-list", "--parents", "-n", "1", "HEAD"]).split(" ").length, 3, "no-ff merge commit");
      assert.equal(git(context.root, ["branch", "--list", "feat/u1"]), "");
      assert.equal(fs.existsSync(unit.worktree_path), false);
      assert.equal(git(origin, ["rev-parse", "feature/x"]), git(feature.worktree_path, ["rev-parse", "HEAD"]));
      assert.equal(branchConfig(context.root, "feature/x"), "", "land-unit pushes the feature branch without setting an upstream");
      assert.ok(fs.existsSync(path.join(feature.worktree_path, "u1.txt")));
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-unit: a conflict PARKs with a decision, keeps the unit branch and leaves the feature clean", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature } = landUnitFixture(data);
      const unit = landUnitBranch(context, info, feature, "u2", "shared.txt", "unit\n");
      fs.writeFileSync(path.join(feature.worktree_path, "shared.txt"), "feature\n");
      git(feature.worktree_path, ["add", "shared.txt"]);
      git(feature.worktree_path, ["commit", "-q", "-m", "feat: feature side"]);
      const before = git(feature.worktree_path, ["rev-parse", "HEAD"]);
      const result = landUnit(context, { unit: "u2", worktree_path: feature.worktree_path }, info);
      assert.equal(result.parked, true);
      assert.equal(result.reason, "conflict");
      assert.ok(result.decision.question && result.decision.options.length >= 2);
      assert.equal(git(feature.worktree_path, ["status", "--porcelain"]), "");
      assert.equal(git(feature.worktree_path, ["branch", "--show-current"]), "feature/x");
      assert.equal(git(feature.worktree_path, ["rev-parse", "HEAD"]), before);
      assert.ok(git(context.root, ["branch", "--list", "feat/u2"]));
      assert.ok(fs.existsSync(unit.worktree_path));
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-unit: a red gate blocks, keeping the unit branch and a clean feature checkout", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature } = landUnitFixture(data);
      landUnitBranch(context, info, feature, "u3", "u3.txt", "u3\n");
      fs.writeFileSync(path.join(context.root, "craftsman.config.json"), JSON.stringify({ stopGate: { commands: { "README.md": "false" } } }));
      const before = git(feature.worktree_path, ["rev-parse", "HEAD"]);
      assert.throws(() => landUnit(context, { unit: "u3", worktree_path: feature.worktree_path }, info), /pre-merge gate failed/);
      assert.equal(git(feature.worktree_path, ["rev-parse", "HEAD"]), before);
      assert.equal(git(feature.worktree_path, ["status", "--porcelain"]), "");
      assert.ok(git(context.root, ["branch", "--list", "feat/u3"]));
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// land-feature (ARCH-LAND-18): two FEATURE_MERGED units land on base.
function landFeatureFixture(data, statuses = ["FEATURE_MERGED", "FEATURE_MERGED"]) {
  const context = projectContext("one");
  fs.writeFileSync(path.join(context.root, "craftsman.config.json"), JSON.stringify({ planning: { featureBranches: true }, repoExec: { approval: { required: false } } }));
  git(context.root, ["add", "craftsman.config.json"]);
  git(context.root, ["commit", "-q", "-m", "config"]);
  const { origin, base } = addOrigin(data.workspace, context.root);
  const info = inspectRepo(context);
  const feature = prepare(context, { unit: "f-x", slug: "p-f1", branch: "feature/p-f1" }, info);
  git(feature.worktree_path, ["push", "-q", "origin", "feature/p-f1"]);
  const rows = statuses.map((status, i) => ({
    key: `.::p::u${i}`, project: ".", plan: "p", unit: `u${i}`, status: i === 0 ? "IN_PROGRESS" : status, evidence: "x",
    session_id: "s", feature: "f1", feature_branch: "feature/p-f1", updated_at: "2026-01-01T00:00:00Z",
  }));
  return { context, info, feature, origin, base, rows, statuses };
}

function writeLedger(context, rows, statuses) {
  const file = ledgerPath(context);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines = [];
  rows.forEach((row, i) => {
    lines.push(JSON.stringify({ ...row, status: "IN_PROGRESS" }));
    if (statuses[i] !== "IN_PROGRESS") lines.push(JSON.stringify({ ...row, status: statuses[i] }));
  });
  fs.writeFileSync(file, lines.join("\n") + "\n");
}

function featureCommit(feature, file, text) {
  fs.writeFileSync(path.join(feature.worktree_path, file), text);
  git(feature.worktree_path, ["add", file]);
  git(feature.worktree_path, ["commit", "-q", "-m", `feat: ${file}`]);
}

test("repo-exec land-feature: lands a two-unit feature with --no-ff, pushes base, cleans up", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature, origin, base, rows } = landFeatureFixture(data);
      featureCommit(feature, "a.txt", "a\n");
      git(feature.worktree_path, ["push", "-q", "origin", "feature/p-f1"]);
      writeLedger(context, rows, ["FEATURE_MERGED", "FEATURE_MERGED"]);
      const result = landFeature(context, { plan: "docs/plans/p.md", feature: "f1", session_id: "s" }, info);
      assert.equal(result.merged, true);
      assert.equal(git(origin, ["rev-parse", base]), result.merge_sha);
      assert.equal(git(origin, ["rev-list", "--parents", "-n", "1", base]).split(" ").length, 3, "no-ff merge commit");
      assert.equal(git(origin, ["show", `${base}:a.txt`]), "a");
      assert.deepEqual(result.promoted.sort(), ["u0", "u1"]);
      assert.equal(git(context.root, ["branch", "--list", "feature/p-f1"]), "");
      assert.equal(fs.existsSync(feature.worktree_path), false);
      assert.equal(fs.existsSync(path.join(info.common_git_dir, ".craftsman", "merge-locks", `${base}.lock`)), false);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-feature: refuses an incomplete feature and a config without featureBranches", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, rows, origin, base } = landFeatureFixture(data);
      const before = git(origin, ["rev-parse", base]);
      writeLedger(context, rows, ["FEATURE_MERGED", "IN_PROGRESS"]);
      assert.throws(() => landFeature(context, { plan: "p", feature: "f1" }, info), /u1 is IN_PROGRESS/);
      assert.equal(git(origin, ["rev-parse", base]), before);
      fs.writeFileSync(path.join(context.root, "craftsman.config.json"), "{}");
      assert.throws(() => landFeature(context, { plan: "p", feature: "f1" }, info), /featureBranches/);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-feature: a conflict PARKs the last unit with a decision and lands nothing", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature, origin, base, rows } = landFeatureFixture(data);
      featureCommit(feature, "shared.txt", "feature\n");
      writeLedger(context, rows, ["FEATURE_MERGED", "FEATURE_MERGED"]);
      const other = path.join(data.workspace, "other");
      git(data.workspace, ["clone", "-q", origin, other]);
      git(other, ["config", "user.email", "t@t"]); git(other, ["config", "user.name", "t"]);
      fs.writeFileSync(path.join(other, "shared.txt"), "base\n");
      git(other, ["add", "shared.txt"]); git(other, ["commit", "-q", "-m", "base side"]);
      git(other, ["push", "-q", "origin", `HEAD:${base}`]);
      const before = git(origin, ["rev-parse", base]);
      const result = landFeature(context, { plan: "p", feature: "f1" }, info);
      assert.equal(result.parked, true);
      assert.equal(result.reason, "conflict");
      assert.equal(result.park_unit, "u1");
      assert.ok(result.decision.question && result.decision.options.length >= 2);
      assert.equal(git(origin, ["rev-parse", base]), before);
      assert.ok(git(context.root, ["branch", "--list", "feature/p-f1"]));
      assert.equal(git(context.root, ["worktree", "list"]).includes("feature-p-f1"), false, "temp worktree removed");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-feature: a rejected push PARKs", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature, origin, rows } = landFeatureFixture(data);
      featureCommit(feature, "a.txt", "a\n");
      writeLedger(context, rows, ["FEATURE_MERGED", "FEATURE_MERGED"]);
      fs.writeFileSync(path.join(origin, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      const result = landFeature(context, { plan: "p", feature: "f1" }, info);
      assert.equal(result.parked, true);
      assert.equal(result.reason, "rejected-push");
      assert.equal(result.park_unit, "u1");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-feature: new code never uses force flags", () => {
  const src = fs.readFileSync(new URL("./repo-exec.mjs", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("function landFeature"), src.indexOf("const PARK_DECISIONS"));
  assert.doesNotMatch(body, /--force|push["'`, ]+-f\b|reset["'`, ]+--hard|"-f"/);
});

// ARCH-LAND-12: pr mode, unit PRs target the feature branch; one feature PR targets base.
test("repo-exec pr mode: a unit PR targets the feature branch, the feature PR targets base", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature, base, rows, statuses } = landFeatureFixture(data);
      fs.writeFileSync(path.join(context.root, "craftsman.config.json"), JSON.stringify({ planning: { featureBranches: true }, repoExec: { land: "pr", host: "github", approval: { required: false } } }));
      git(context.root, ["commit", "-qam", "pr mode"]);
      const unit = commitUnit(context, info, "pr-feat-unit");
      const unitRun = fakeGh();
      const landed = merge(context, { ...unit, unit: "pr-feat-unit", slug: "pr-feat-unit", feature_branch: "feature/p-f1" }, info, { runner: unitRun.runner });
      assert.equal(landed.land, "pr");
      assert.equal(landed.base_branch, "feature/p-f1");
      assert.match(unitRun.calls.find((line) => line.startsWith("gh pr create")), /--base feature\/p-f1/);
      assert.ok(!unitRun.calls.some((line) => line.includes(`--base ${base}`)));

      writeLedger(context, rows, statuses.map(() => "FEATURE_MERGED"));
      const featureRun = fakeGh();
      const result = landFeature(context, { plan: "docs/plans/p.md", feature: "f1", session_id: "s" }, info, { runner: featureRun.runner });
      assert.equal(result.land, "pr");
      assert.equal(result.merged, false);
      assert.equal(result.pr.url, "https://github.com/o/r/pull/12");
      assert.equal(branchConfig(context.root, "feature/p-f1"), "", "the feature pr push sets no upstream in the repo config");
      const create = featureRun.calls.find((line) => line.startsWith("gh pr create"));
      assert.match(create, new RegExp(`--base ${base}`));
      assert.match(create, /--head feature\/p-f1/);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-unit: lands from a linked .claude/worktrees session; a path outside the main checkout is refused", () => {
  const data = featureFixture();
  try {
    const context = linkedContext(data);
    const info = inspectRepo(context);
    const feature = prepare(context, { plan: "docs/plans/plan-a.md", feature: "f1", unit: "u1" }, info);
    const unitPath = path.join(fs.realpathSync(data.root), ".worktrees", "u1");
    git(data.root, ["worktree", "add", "-q", "-b", "feat/u1", unitPath, feature.branch]);
    fs.writeFileSync(path.join(unitPath, "u1.txt"), "u1\n");
    git(unitPath, ["add", "u1.txt"]);
    git(unitPath, ["commit", "-q", "-m", "feat: u1"]);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-outside-"));
    try {
      assert.throws(() => landUnit(context, { unit: "u1", worktree_path: outside }, info), /escapes selected repository/);
      assert.throws(() => landUnit(context, { unit: "u1", worktree_path: feature.worktree_path, unit_worktree: outside }, info), /escapes selected repository/);
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
    const result = landUnit(context, { unit: "u1", worktree_path: feature.worktree_path, unit_worktree: unitPath }, info);
    assert.equal(result.merged, true);
    assert.ok(fs.existsSync(path.join(feature.worktree_path, "u1.txt")));
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-feature: acceptance criteria gate the landing (ARCH-TRACKER-08)", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature, origin, base, rows } = landFeatureFixture(data);
      featureCommit(feature, "a.txt", "a\n");
      git(feature.worktree_path, ["push", "-q", "origin", "feature/p-f1"]);
      writeLedger(context, rows, ["FEATURE_MERGED", "FEATURE_MERGED"]);
      fs.mkdirSync(path.join(context.root, "docs", "plans"), { recursive: true });
      fs.writeFileSync(path.join(context.root, "docs", "plans", "p.md"), "---\nslug: p\nlevel: story\nfeatures:\n  - id: f0\n    units: [a]\n  - id: f1\n    units: [u0, u1]\n---\n");
      const acceptance = path.join(context.root, ".craftsman", "acceptance.md");
      fs.mkdirSync(path.dirname(acceptance), { recursive: true });
      const before = git(origin, ["rev-parse", base]);
      fs.writeFileSync(acceptance, "- [ ] [feature:f1] gate f1\n- [x] untagged\n");
      assert.throws(() => landFeature(context, { plan: "p", feature: "f1" }, info), /open acceptance criteria.*gate f1/);
      fs.writeFileSync(acceptance, "- [x] [feature:f1] gate f1\n- [ ] untagged open\n");
      assert.throws(() => landFeature(context, { plan: "p", feature: "f1" }, info), /untagged open/);
      assert.equal(git(origin, ["rev-parse", base]), before);
      fs.writeFileSync(acceptance, "- [x] [feature:f1] gate f1\n- [x] untagged open\n");
      const result = landFeature(context, { plan: "p", feature: "f1" }, info);
      assert.equal(result.merged, true);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-feature: an unresolvable plan index fails closed (14.1)", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature, rows } = landFeatureFixture(data);
      featureCommit(feature, "a.txt", "a\n");
      git(feature.worktree_path, ["push", "-q", "origin", "feature/p-f1"]);
      writeLedger(context, rows, ["FEATURE_MERGED", "FEATURE_MERGED"]);
      const plans = path.join(context.root, "docs", "plans");
      fs.mkdirSync(plans, { recursive: true });
      const acceptance = path.join(context.root, ".craftsman", "acceptance.md");
      fs.mkdirSync(path.dirname(acceptance), { recursive: true });
      // no features: -> implicit feature id = slug; the sole (last) feature
      fs.writeFileSync(path.join(plans, "p.md"), "---\nslug: p\nlevel: story\n---\n- [ ] 1.1 `u0` thing\n");
      fs.writeFileSync(acceptance, "- [x] [feature:p] gate\n- [ ] untagged open\n");
      writeLedger(context, rows.map((r) => ({ ...r, feature: "p" })), ["FEATURE_MERGED", "FEATURE_MERGED"]);
      assert.throws(() => landFeature(context, { plan: "p", feature: "p" }, info), /untagged open/);
      writeLedger(context, rows, ["FEATURE_MERGED", "FEATURE_MERGED"]);
      // broken sibling doc breaks the index
      fs.writeFileSync(path.join(plans, "p.md"), "---\nslug: p\nlevel: story\nfeatures:\n  - id: f1\n    units: [u0, u1]\n---\n");
      fs.writeFileSync(path.join(plans, "broken.md"), "---\nslug: broken\nlevel: bogus\n---\n");
      fs.writeFileSync(acceptance, "- [x] [feature:f1] gate f1\n- [ ] untagged open\n");
      assert.throws(() => landFeature(context, { plan: "p", feature: "f1" }, info), /cannot resolve plan index to tell if f1 is last: .+/);
      fs.writeFileSync(acceptance, "- [ ] [feature:f1] gate f1\n- [x] untagged\n");
      assert.throws(() => landFeature(context, { plan: "p", feature: "f1" }, info), /open acceptance criteria.*gate f1/);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec feature id: unsafe ids are refused in prepare and land-feature, core-1.2 is accepted", () => {
  const data = featureFixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const info = inspectRepo(context);
      for (const feature of ["x/../../..", "a b"]) {
        assert.throws(() => prepare(context, { plan: "docs/plans/plan-a.md", feature, unit: "u", slug: "u" }, info), /invalid feature id/);
        assert.throws(() => landFeature(context, { plan: "docs/plans/plan-a.md", feature }, info), /invalid feature id/);
      }
      const ok = prepare(context, { plan: "docs/plans/plan-a.md", feature: "core-1.2", unit: "u", slug: "u" }, info);
      assert.ok(ok.worktree_path.endsWith("plan-a-core-1.2"));
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

test("repo-exec land-unit: a held feature lock refuses; the lock is gone after success and after a conflict park", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const { context, info, feature } = landUnitFixture(data);
      const lock = path.join(info.common_git_dir, ".craftsman", "merge-locks", "feature-feature-x.lock");
      const u1 = landUnitBranch(context, info, feature, "l1", "l1.txt", "l1\n");
      fs.mkdirSync(lock, { recursive: true });
      assert.throws(() => landUnit(context, { unit: "l1", worktree_path: feature.worktree_path }, info), /merge lock is held/);
      fs.rmSync(lock, { recursive: true });
      assert.equal(landUnit(context, { unit: "l1", worktree_path: feature.worktree_path, unit_worktree: u1.worktree_path }, info).merged, true);
      assert.equal(fs.existsSync(lock), false);
      landUnitBranch(context, info, feature, "l2", "shared.txt", "unit\n");
      fs.writeFileSync(path.join(feature.worktree_path, "shared.txt"), "feature\n");
      git(feature.worktree_path, ["add", "shared.txt"]);
      git(feature.worktree_path, ["commit", "-q", "-m", "feat: feature side"]);
      assert.equal(landUnit(context, { unit: "l2", worktree_path: feature.worktree_path }, info).parked, true);
      assert.equal(fs.existsSync(lock), false);
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// ARCH-LAND-36: an offline sandboxed runner's direct-land merge is what queues a push of base, so the drain must let it through.
test("repo-exec: an offline direct-land unit merge queues one push of base, which root's drain accepts in direct-land mode only", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const base = git(context.root, ["branch", "--show-current"]);
      const origin = path.join(data.workspace, "one-origin.git");
      git(data.workspace, ["init", "-q", "--bare", origin]);
      git(context.root, ["remote", "add", "origin", origin]);
      git(context.root, ["push", "-q", origin, base]);
      const info = inspectRepo(context, { base_branch: base });
      networkAction(context, { step: "fetch", base_branch: base }, info);
      const input = { network: "offline", unit: "u1", slug: "u1" };
      const prepared = prepare(context, input, info);
      fs.writeFileSync(path.join(prepared.worktree_path, "u1.txt"), "u1\n");
      git(prepared.worktree_path, ["add", "u1.txt"]);
      git(prepared.worktree_path, ["commit", "-q", "-m", "feat: u1"]);
      const merged = merge(context, { ...input, ...prepared }, info);
      assert.equal(merged.network_pending, true);
      const queue = readQueue(info);
      assert.deepEqual(queue.map(({ kind, dst }) => [kind, dst]), [["push", base]]);
      assert.deepEqual(drainVerdict(queue[0], { baseBranch: base, directLand: true }), { ok: true });
      assert.equal(drainVerdict(queue[0], { baseBranch: base, directLand: false }).ok, false);
      assert.equal(git(origin, ["rev-parse", base]) === git(context.root, ["rev-parse", base]), false, "the runner pushed nothing");
      assert.deepEqual(networkAction(context, { step: "drain" }, info).pushed.map(({ branch }) => branch), [base]);
      assert.equal(git(origin, ["rev-parse", base]), git(context.root, ["rev-parse", base]));
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});

// ARCH-LAND-36, ARCH-LAND-19: root's drain runs the CLI; a refused entry has already left the queue when a later push loses the network,
// so the exit-3 payload must carry its PARK (the thrown error is all root sees) and the unpushed entries must stay queued.
test("repo-exec: a drain that refuses one entry and then loses the network returns the PARK for it on needs_network and keeps the rest queued", () => {
  const data = fixture();
  try {
    withManifest(data.manifest, () => {
      const context = projectContext("one");
      const base = git(context.root, ["branch", "--show-current"]);
      const origin = path.join(data.workspace, "one-origin.git");
      git(data.workspace, ["init", "-q", "--bare", origin]);
      git(context.root, ["remote", "add", "origin", origin]);
      git(context.root, ["push", "-q", origin, base]);
      // Origin answers 401 for feat/lost: the credential died between two pushes of the same drain.
      fs.mkdirSync(path.join(origin, "hooks"), { recursive: true });
      fs.writeFileSync(path.join(origin, "hooks", "update"), '#!/bin/sh\ncase "$1" in refs/heads/feat/lost) echo "HTTP 401" >&2; exit 1 ;; esac\nexit 0\n', { mode: 0o755 });
      const info = inspectRepo(context, { base_branch: base });
      const sha = git(context.root, ["rev-parse", "HEAD"]);
      enqueuePush(context.root, info, { sha, dst: "develop" });
      enqueuePush(context.root, info, { sha, dst: "feat/lost" });
      enqueuePush(context.root, info, { sha, dst: "feat/after" });
      const before = git(origin, ["for-each-ref", "refs/heads"]);

      const drain = spawnSync(process.execPath, [new URL("./repo-exec.mjs", import.meta.url).pathname], {
        input: JSON.stringify({ action: "network", step: "drain", project: "one", network: "online" }), encoding: "utf8",
        env: { ...process.env, CRAFTSMAN_WORKSPACE_MANIFEST: data.manifest },
      });
      assert.equal(drain.status, 3, drain.stderr);
      const out = JSON.parse(drain.stdout);
      assert.equal(out.needs_network, true);
      assert.deepEqual(out.parked.map(({ reason, branch }) => [reason, branch]), [["drain-refused", "develop"]], "the refused entry PARKs even though the drain stopped");
      assert.ok(out.parked[0].decision.options.length >= 2);
      assert.match(out.parked[0].decision.question, /develop/);
      assert.deepEqual(readQueue(info).map(({ dst }) => dst), ["feat/lost", "feat/after"], "the unpushed entries stay queued, in order");
      assert.equal(git(origin, ["for-each-ref", "refs/heads"]), before, "nothing reached origin");
    });
  } finally { fs.rmSync(data.workspace, { recursive: true, force: true }); }
});
