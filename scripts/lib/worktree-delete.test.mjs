// ARCH-SAFETY-18: the worktree and branch delete guard, on real git fixtures (a bare origin, a clone, linked worktrees) built
// like worktree-sweep.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { worktreeDeleteVerdict } from "./worktree-delete.mjs";

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function fixture({ remote = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-wdel-")));
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "test"]);
  fs.writeFileSync(path.join(root, "README.md"), "fixture\n");
  fs.writeFileSync(path.join(root, ".gitignore"), "node_modules/\n.env\ndata/\n.worktrees/\n");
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

// A worktree on its own branch `wt-<name>` with a commit of its own; `merged` pushes that commit to origin/main, so the branch is genuinely
// merged and not just a fresh branch at the base tip.
function addWorktree(root, name, { merged = true } = {}) {
  const worktree = path.join(root, ".worktrees", name);
  git(root, ["worktree", "add", "-q", "-b", `wt-${name}`, worktree]);
  fs.writeFileSync(path.join(worktree, `${name}.txt`), `${name}\n`);
  git(worktree, ["add", "."]);
  git(worktree, ["commit", "-q", "-m", `work ${name}`]);
  if (merged) {
    git(worktree, ["rebase", "-q", "origin/main"]);
    git(worktree, ["push", "-q", "origin", "HEAD:main"]);
  }
  return worktree;
}

const verdict = (root, command, cwd = root) => worktreeDeleteVerdict(command, { root, cwd });
const refused = (root, command, cwd) => {
  const v = verdict(root, command, cwd);
  assert.ok(v, `refused: ${command}`);
  assert.equal(typeof v.what, "string");
  assert.equal(typeof v.reason, "string");
  assert.match(v.fix, /worktree-sweep|repo-exec|ask the user/);
  return v;
};

test("worktree-delete: a clean worktree may be force-removed or rm -rf'd, because its branch survives", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "clean", { merged: false });
    assert.equal(verdict(root, `git worktree remove --force ${wt}`), null);
    assert.equal(verdict(root, `git worktree remove -f ${wt}`), null);
    assert.equal(verdict(root, `git -C ${root} worktree remove --force ${wt}`), null);
    assert.equal(verdict(root, `rm -rf ${wt}`), null);
  } finally { cleanup(root); }
});

test("worktree-delete: a dirty worktree is refused, by forced remove and by rm", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "dirty");
    fs.writeFileSync(path.join(wt, "scratch.txt"), "x\n");
    for (const command of [`git worktree remove --force ${wt}`, `git worktree remove -f ${wt}`, `rm -rf ${wt}`, `rm -r ${wt}/`, `rm -fR -- ${wt}`, `rm --recursive --force ${wt}`]) {
      const v = refused(root, command);
      assert.match(v.reason, /uncommitted/, command);
    }
    git(wt, ["add", "."]);
    assert.match(refused(root, `rm -rf ${wt}`).reason, /uncommitted/, "a staged change is a change too");
  } finally { cleanup(root); }
});

test("worktree-delete: a worktree holding a non-disposable ignored file is refused, a disposable one is not", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "env");
    fs.mkdirSync(path.join(wt, "node_modules"));
    fs.writeFileSync(path.join(wt, "node_modules", "x.js"), "x\n");
    assert.equal(verdict(root, `rm -rf ${wt}`), null, "node_modules is disposable");
    fs.writeFileSync(path.join(wt, ".env"), "SECRET=1\n");
    assert.match(refused(root, `rm -rf ${wt}`).reason, /ignored/);
    assert.match(refused(root, `git worktree remove --force ${wt}`).reason, /ignored/);
  } finally { cleanup(root); }
});

test("worktree-delete: a worktree locked by a live session is refused, one locked by a dead pid is not", () => {
  const root = fixture();
  try {
    const live = addWorktree(root, "live");
    git(root, ["worktree", "lock", "--reason", `claude session live (pid ${process.pid})`, live]);
    assert.match(refused(root, `rm -rf ${live}`).reason, /locked/);
    assert.match(refused(root, `git worktree remove -f ${live}`).reason, /locked/);
    const dead = addWorktree(root, "dead");
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    git(root, ["worktree", "lock", "--reason", `claude session gone (pid ${gone})`, dead]);
    assert.equal(verdict(root, `rm -rf ${dead}`), null);
  } finally { cleanup(root); }
});

test("worktree-delete: git branch -D is judged by the sweep's evidence, not by -D", () => {
  const root = fixture();
  try {
    addWorktree(root, "merged");
    git(root, ["worktree", "remove", path.join(root, ".worktrees", "merged")]);
    assert.equal(verdict(root, "git branch -D wt-merged"), null, "merged into origin/main, with a commit of its own");
    assert.equal(verdict(root, "git branch --delete --force wt-merged"), null);
    assert.equal(verdict(root, "git branch -d wt-merged"), null, "-d is git's own check, never judged");
    assert.equal(verdict(root, "git branch -D no-such-branch"), null, "a branch that does not exist is git's to refuse");

    addWorktree(root, "unmerged", { merged: false });
    git(root, ["worktree", "remove", path.join(root, ".worktrees", "unmerged")]);
    const unmerged = refused(root, "git branch -D wt-unmerged");
    assert.match(unmerged.reason, /not merged/);
    assert.match(unmerged.what, /branch -D/);
    assert.match(refused(root, "git branch --delete --force wt-unmerged").reason, /not merged/);
    assert.match(refused(root, "git -C " + root + " branch -D wt-unmerged").reason, /not merged/);
    assert.match(refused(root, "git branch -D wt-merged wt-unmerged").reason, /not merged/, "any one unsafe name refuses the command");
    assert.equal(verdict(root, "git branch -d wt-unmerged"), null);

    git(root, ["branch", "fresh"]);
    assert.match(refused(root, "git branch -D fresh").reason, /no commit of its own/);

    git(root, ["checkout", "-q", "-b", "pushed"]);
    fs.writeFileSync(path.join(root, "p.txt"), "p\n");
    git(root, ["add", "."]);
    git(root, ["commit", "-q", "-m", "p"]);
    git(root, ["push", "-q", "-u", "origin", "pushed"]);
    git(root, ["checkout", "-q", "main"]);
    assert.match(refused(root, "git branch -D pushed").reason, /not merged/, "equal to its pushed upstream is not merged into the base");

    git(root, ["branch", "feature/x", "pushed"]);
    assert.match(refused(root, "git branch -D feature/x").reason, /not merged/, "feature/ branches follow the same merged test");
  } finally { cleanup(root); }
});

test("worktree-delete: a repository with no remote has no base, so no branch is merged", () => {
  const root = fixture({ remote: false });
  try {
    git(root, ["branch", "spare"]);
    assert.match(refused(root, "git branch -D spare").reason, /not merged/);
  } finally { cleanup(root); }
});

test("worktree-delete: rm of a directory that encloses a worktree is judged by that worktree", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "inner");
    fs.mkdirSync(path.join(root, "build"));
    assert.equal(verdict(root, `rm -rf ${root}/.worktrees`), null, "the enclosed worktree is clean");
    fs.writeFileSync(path.join(wt, "scratch.txt"), "x\n");
    assert.match(refused(root, `rm -rf ${root}/.worktrees`).reason, /uncommitted/);
    assert.match(refused(root, `rm -rf ${root}/.worktrees/`).reason, /uncommitted/);
    assert.match(refused(root, `rm -rf ${root}`).reason, /uncommitted/);
    assert.match(refused(root, "rm -rf .worktrees").reason, /uncommitted/, "relative to the cwd");
    assert.match(refused(root, "rm -rf ..", wt).reason, /uncommitted/, "a parent of the cwd");
    assert.equal(verdict(root, `rm -rf ${root}/build`), null, "a sibling directory that is no worktree");
    assert.equal(verdict(root, `rm -rf ${wt}/src ${wt}/scratch.txt`), null, "a path inside a worktree is not the worktree");
    assert.equal(verdict(root, `rm ${wt}/scratch.txt`), null, "no recursive flag");
  } finally { cleanup(root); }
});

test("worktree-delete: cd is tracked and the target is compared by real path", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "tracked");
    fs.writeFileSync(path.join(wt, "scratch.txt"), "x\n");
    assert.match(refused(root, `cd ${root}/.worktrees && rm -rf tracked`).reason, /uncommitted/);
    assert.match(refused(root, "cd .worktrees; rm -rf ./tracked").reason, /uncommitted/);
    assert.match(refused(root, `cd ${root}/.worktrees && cd .. && rm -rf .worktrees/tracked`).reason, /uncommitted/);
    const link = path.join(os.tmpdir(), `craftsman-wdel-link-${process.pid}`);
    fs.symlinkSync(path.join(root, ".worktrees"), link);
    try { assert.match(refused(root, `rm -rf ${link}/tracked`).reason, /uncommitted/, "a symlinked spelling"); }
    finally { fs.rmSync(link, { force: true }); }
    assert.equal(verdict(root, `cd ${root}/build && rm -rf tracked`), null, "a different directory of that name");
    assert.equal(verdict(root, "cd /tmp && rm -rf tracked"), null);
  } finally { cleanup(root); }
});

test("worktree-delete: an unreadable target is refused only when the command names a worktree directory", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "named");
    assert.equal(verdict(root, 'rm -rf "$WT"'), null, "no worktree name in the text: a stated limit");
    assert.equal(verdict(root, "rm -rf $TMPDIR/build"), null);
    assert.equal(verdict(root, "rm -rf /tmp/some-*"), null);
    assert.equal(verdict(root, "find /tmp/x -delete"), null);
    assert.equal(verdict(root, "ls build | xargs rm -rf"), null);
    assert.ok(refused(root, `rm -rf "$R/.worktrees/x"`));
    assert.ok(refused(root, "rm -rf .worktrees/*"));
    assert.ok(refused(root, "rm -rf $HOME/.claude/worktrees/x"));
    assert.ok(refused(root, `WT=${wt}; rm -rf "$WT"`), "the text names an existing worktree's path");
    assert.ok(refused(root, "find .worktrees -delete"));
    assert.ok(refused(root, "find .worktrees -mindepth 1 -maxdepth 1 -exec rm -rf {} +"));
    assert.ok(refused(root, `ls ${root}/.worktrees | xargs rm -rf`));
    assert.ok(refused(root, `bash -c 'rm -rf "$1"' _ ${wt}`), "a shell -c script is read as a command");
  } finally { cleanup(root); }
});

test("worktree-delete: git worktree remove without --force and git branch -d are never judged", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "plain", { merged: false });
    fs.writeFileSync(path.join(wt, "scratch.txt"), "x\n");
    assert.equal(verdict(root, `git worktree remove ${wt}`), null);
    assert.equal(verdict(root, `git -C ${root} worktree remove ${wt}`), null);
    assert.equal(verdict(root, "git branch -d wt-plain"), null);
    assert.equal(verdict(root, `git worktree list`), null);
    assert.equal(verdict(root, `git worktree prune`), null);
    assert.equal(verdict(root, `git commit -m "rm -rf ${wt}"`), null, "a message is not a command");
    assert.equal(verdict(root, `echo rm -rf ${wt}`), null, "echo does not delete");
  } finally { cleanup(root); }
});

test("worktree-delete: a forced remove of a path that is no worktree is git's to refuse", () => {
  const root = fixture();
  try {
    addWorktree(root, "real");
    assert.equal(verdict(root, `git worktree remove --force ${root}/nothing`), null);
    assert.equal(verdict(root, `git worktree remove --force ${root}`), null, "the main checkout is not a linked worktree");
  } finally { cleanup(root); }
});

test("worktree-delete: an unreadable evidence is not safe", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "broken");
    fs.rmSync(path.join(root, ".git", "worktrees", "broken", "HEAD")); // git status in it fails
    const v = refused(root, `rm -rf ${wt}`);
    assert.match(v.reason, /cannot be read/);
  } finally { cleanup(root); }
});

// A git on PATH that fails the test when it runs, to prove the gate costs no spawn.
function withGitStub(fn) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-gitstub-"));
  const marker = path.join(bin, "ran");
  fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho "$@" >> '${marker}'\nexit 1\n`, { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${saved}`;
  try { fn(); } finally { process.env.PATH = saved; }
  const ran = fs.existsSync(marker) ? fs.readFileSync(marker, "utf8") : "";
  fs.rmSync(bin, { recursive: true, force: true });
  return ran;
}

test("worktree-delete: a command that is no delete, or deletes in a repository with no linked worktree, spawns no git", () => {
  const root = fixture();
  try {
    const ran = withGitStub(() => {
      assert.equal(verdict(root, "rm -rf build"), null);
      assert.equal(verdict(root, "rm -rf $TMPDIR/x .worktrees/y"), null, "no linked worktree: nothing to protect");
      assert.equal(verdict(root, "find . -name '*.tmp' -delete"), null);
      assert.equal(verdict(root, "ls -la && git status && npm test"), null);
      assert.equal(verdict(root, "git worktree remove somewhere"), null);
      assert.equal(verdict(root, "git branch --list"), null);
    });
    assert.equal(ran, "", "git ran");
  } finally { cleanup(root); }
});

test("worktree-delete: an rm that is not about a worktree costs no git call even where worktrees exist", () => {
  const root = fixture();
  try {
    addWorktree(root, "other");
    const ran = withGitStub(() => {
      assert.equal(verdict(root, "rm -rf build dist"), null);
      assert.equal(verdict(root, `rm -rf ${root}/build`), null);
    });
    assert.equal(ran, "", "git ran");
  } finally { cleanup(root); }
});

test("worktree-delete: a forced delete whose git directory is a variable is judged against the root (ARCH-SAFETY-18)", () => {
  const root = fixture();
  try {
    const wt = addWorktree(root, "u", { merged: false });
    fs.writeFileSync(path.join(wt, "scratch.txt"), "x\n");
    addWorktree(root, "merged");
    git(root, ["worktree", "remove", path.join(root, ".worktrees", "merged")]);
    addWorktree(root, "unmerged", { merged: false });
    git(root, ["worktree", "remove", path.join(root, ".worktrees", "unmerged")]);

    assert.ok(refused(root, 'cd "$P" && git worktree remove --force .worktrees/u'), "cd to a variable, a worktree folder named");
    assert.ok(refused(root, 'git -C "$P" worktree remove --force .worktrees/u'), "-C a variable, a worktree folder named");
    assert.match(refused(root, 'cd "$P" && git branch -D wt-unmerged').reason, /not merged/);
    assert.match(refused(root, 'git -C "$P" branch -D wt-unmerged').reason, /not merged/);
    assert.equal(verdict(root, 'cd "$P" && git branch -D wt-merged'), null, "a merged branch with a commit of its own is judged against the root");
    assert.equal(verdict(root, 'git -C "$P" branch -D wt-merged'), null);
    assert.equal(verdict(root, 'cd "$P" && git worktree remove --force other/dir'), null, "no worktree folder named: a stated limit");
    assert.equal(verdict(root, 'git -C "$P" worktree remove --force other/dir'), null);
  } finally { cleanup(root); }
});

test("worktree-delete: a branch with no commit of its own is told to use git branch -d", () => {
  const root = fixture();
  try {
    git(root, ["branch", "fresh"]);
    const v = refused(root, "git branch -D fresh");
    assert.match(v.reason, /no commit of its own/);
    assert.match(v.fix, /git branch -d fresh/);
    assert.doesNotMatch(v.fix, /merge or land the branch first/);
  } finally { cleanup(root); }
});

// ARCH-SAFETY-18: `-C ~/<repo>` is judged in the home-relative repository, as `cd ~/<repo>` is; `~other/x` stays an unknown directory.
test("worktree-delete: git -C ~/<repo> is judged in the home-relative repository, not as unreadable (ARCH-SAFETY-18)", () => {
  const root = fixture();
  const home = fixture();
  const savedHome = process.env.HOME;
  try {
    // `home` is the fixture HOME; the judged repository is a child of it, a different repository from the hook's root.
    const repo = path.join(home, "proj");
    fs.mkdirSync(repo);
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "test"]);
    fs.writeFileSync(path.join(repo, "README.md"), "fixture\n");
    fs.writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n");
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", "init"]);
    const bare = `${home}-proj-remote.git`;
    spawnSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
    git(repo, ["remote", "add", "origin", bare]);
    git(repo, ["push", "-q", "-u", "origin", "main"]);
    addWorktree(repo, "merged");
    git(repo, ["worktree", "remove", path.join(repo, ".worktrees", "merged")]);
    addWorktree(repo, "unmerged", { merged: false });
    git(repo, ["worktree", "remove", path.join(repo, ".worktrees", "unmerged")]);
    const wt = addWorktree(repo, "u", { merged: false });
    fs.writeFileSync(path.join(wt, "scratch.txt"), "x\n");
    // Same-named branches in the hook's root, with nothing of their own: judged there they would read as "no commit of its own".
    git(root, ["branch", "wt-unmerged"]);
    git(root, ["branch", "wt-merged"]);

    process.env.HOME = home;
    assert.equal(verdict(root, "git -C ~/proj branch -D wt-merged"), null, "merged with a commit of its own, in the home repository");
    const unmerged = refused(root, "git -C ~/proj branch -D wt-unmerged");
    assert.match(unmerged.reason, /not merged/);
    assert.doesNotMatch(unmerged.reason, /cannot be read/);
    const dirty = refused(root, "git -C ~/proj worktree remove --force .worktrees/u");
    assert.match(dirty.reason, /uncommitted/);
    assert.doesNotMatch(dirty.reason, /cannot be read/);
    assert.match(refused(root, "cd ~/proj && git branch -D wt-unmerged").reason, /not merged/, "cd and -C agree");

    process.env.HOME = repo;
    assert.match(refused(root, "git -C ~ branch -D wt-unmerged").reason, /not merged/, "-C ~ is the home directory itself");
    assert.equal(verdict(root, "git -C ~ branch -D wt-merged"), null);

    // `~other/x` is some other user's directory: unknown, judged against the root (round 1).
    const other = refused(root, "git -C ~other/x branch -D wt-unmerged");
    assert.match(other.reason, /no commit of its own/, "judged in the root, where the branch has no commit of its own");
    assert.match(other.what, /branch -D/);
  } finally {
    if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    cleanup(root);
    cleanup(home);
    fs.rmSync(`${home}-proj-remote.git`, { recursive: true, force: true });
  }
});
