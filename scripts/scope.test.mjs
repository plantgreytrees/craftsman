import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeScope } from "./scope.mjs";

test("normalizeScope: keeps a narrow deduplicated read/docs/write manifest", () => {
  const scope = normalizeScope({
    plan: "docs/plans/example.md",
    unit: "unit-1",
    project: ".",
    scope: {
      read: ["src/a.ts", "src/a.ts"],
      docs: ["docs/standards/typescript.md"],
      write: ["src/a.ts", "tests/a.test.ts"],
    },
  });
  assert.deepEqual(scope.scope.read, ["src/a.ts"]);
  assert.deepEqual(scope.scope.docs, ["docs/standards/typescript.md"]);
  assert.deepEqual(scope.scope.write, ["src/a.ts", "tests/a.test.ts"]);
  assert.match(scope.activated_at, /^\d{4}-\d{2}-\d{2}T/);
});

test("normalizeScope: rejects a missing scope list", () => {
  assert.throws(() => normalizeScope({ plan: "p", unit: "u", project: ".", scope: { read: [], docs: [] } }), /scope.write/);
});

test("normalizeScope: binds the project root to an explicit worktree", () => {
  const scope = normalizeScope({
    plan: "p",
    unit: "u",
    project: ".",
    worktree_path: "/tmp/worktree",
    scope: { read: ["src/a.ts"], docs: [], write: ["src/a.ts"] },
  });
  assert.equal(scope.project_root, "/tmp/worktree");
  assert.equal(scope.worktree_path, "/tmp/worktree");
});

// ARCH-STATE-03: inside an agent the session id is the root session's, so a
// unit's scope is keyed by its worktree — two units, two independent scopes.
const HERE = path.dirname(fileURLToPath(import.meta.url));
function hook(script, cwd, root, input, extraEnv = {}) {
  return spawnSync(process.execPath, [path.join(HERE, script)], {
    cwd, input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...extraEnv },
  });
}
function repoWithWorktrees(...names) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-scopes-")));
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  const trees = names.map((name) => {
    const tree = path.join(root, ".worktrees", name);
    git("worktree", "add", "-q", "-b", `feat/${name}`, tree);
    return tree;
  });
  return { root, trees };
}
const manifest = (sid, unit, write, worktree) => ({
  session_id: sid, plan: "docs/plans/p.md", unit, project: ".",
  ...(worktree ? { worktree_path: worktree } : {}),
  scope: { read: write, docs: [], write },
});
const edit = (sid, file) => ({ session_id: sid, tool_name: "Write", tool_input: { file_path: file, content: "x" } });

// scrutinise-sandbox-auto-flow 1.3: activeScopes is the live-manifest list readScope resolves from, in file-name order, so an
// ambiguous scope resolves the same way on every run and pre-guard can judge a target against every scope at once.
function inChild(root, js) {
  const code = `import { activeScopes, readScope } from ${JSON.stringify(new URL("./scope.mjs", import.meta.url).href)};\n${js}`;
  const got = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: root, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(got.status, 0, got.stderr);
  return JSON.parse(got.stdout);
}

test("scope: activeScopes lists every live manifest in file-name order and drops one whose worktree is gone", () => {
  const { root, trees: [a, b, c] } = repoWithWorktrees("unit-a", "unit-b", "unit-c");
  try {
    for (const [tree, unit] of [[a, "unit-a"], [b, "unit-b"], [c, "unit-c"]]) assert.equal(hook("scope.mjs", tree, root, manifest("s6", unit, [`${unit}.txt`], tree)).status, 0);
    const dir = path.join(root, ".craftsman", "sessions", "s6");
    const byName = fs.readdirSync(dir).filter((n) => /^scope.*\.json$/.test(n)).sort().map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")).unit);
    assert.equal(byName.length, 3);
    assert.deepEqual(inChild(root, `console.log(JSON.stringify(activeScopes({ session_id: "s6" }).map((s) => s.unit)));`), byName);
    spawnSync("git", ["worktree", "remove", c], { cwd: root });
    assert.deepEqual(inChild(root, `console.log(JSON.stringify(activeScopes({ session_id: "s6" }).map((s) => s.unit)));`), byName.filter((u) => u !== "unit-c"));
    assert.deepEqual(inChild(root, `console.log(JSON.stringify(activeScopes({ session_id: "nobody" })));`), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: readScope resolves as before for none, one and several non-ambiguous scopes, and by file name when ambiguous", () => {
  const { root, trees: [a, b] } = repoWithWorktrees("unit-a", "unit-b");
  try {
    const resolve = (sid, file) => inChild(root, `const s = readScope({ session_id: ${JSON.stringify(sid)}, tool_input: { file_path: ${JSON.stringify(file)} } }); console.log(JSON.stringify(s && { unit: s.unit, ambiguous: s.scope_ambiguous === true }));`);
    assert.equal(resolve("none", path.join(root, "x.txt")), null, "no scope");
    assert.equal(hook("scope.mjs", a, root, manifest("s7", "unit-a", ["a.txt"], a)).status, 0);
    assert.deepEqual(resolve("s7", path.join(root, "x.txt")), { unit: "unit-a", ambiguous: false }, "a lone scope is the scope, wherever the target is");
    assert.equal(hook("scope.mjs", b, root, manifest("s7", "unit-b", ["b.txt"], b)).status, 0);
    assert.deepEqual(resolve("s7", path.join(b, "b.txt")), { unit: "unit-b", ambiguous: false }, "the scope whose root holds the target");
    assert.equal(hook("scope.mjs", root, root, manifest("s7", "unit-session", ["s.txt"])).status, 0);
    assert.deepEqual(resolve("s7", path.join(root, "x.txt")), { unit: "unit-session", ambiguous: false }, "the lone session scope when no unit root holds the target");
    // two unit scopes and no session scope: ambiguous, and the one reported is the first by file name, not by readdir order
    const { root: other, trees: [c, d] } = repoWithWorktrees("unit-c", "unit-d");
    try {
      for (const [tree, unit] of [[c, "unit-c"], [d, "unit-d"]]) assert.equal(hook("scope.mjs", tree, other, manifest("s8", unit, [`${unit}.txt`], tree)).status, 0);
      const dir = path.join(other, ".craftsman", "sessions", "s8");
      const first = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir).filter((n) => /^scope.*\.json$/.test(n)).sort()[0]), "utf8")).unit;
      const got = inChild(other, `const s = readScope({ session_id: "s8", tool_input: { file_path: ${JSON.stringify(path.join(other, "x.txt"))} } }); console.log(JSON.stringify({ unit: s.unit, ambiguous: s.scope_ambiguous === true }));`);
      assert.deepEqual(got, { unit: first, ambiguous: true });
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: two worktrees hold two independent scopes in one session", () => {
  const { root, trees: [a, b] } = repoWithWorktrees("unit-a", "unit-b");
  try {
    assert.equal(hook("scope.mjs", a, root, manifest("s1", "unit-a", ["a.txt"], a)).status, 0);
    assert.equal(hook("scope.mjs", b, root, manifest("s1", "unit-b", ["b.txt"], b)).status, 0);
    assert.equal(hook("pre-guard.mjs", a, root, edit("s1", path.join(a, "a.txt"))).status, 0);
    assert.equal(hook("pre-guard.mjs", a, root, edit("s1", path.join(a, "b.txt"))).status, 2);
    assert.equal(hook("pre-guard.mjs", b, root, edit("s1", path.join(b, "b.txt"))).status, 0);
    assert.equal(hook("pre-guard.mjs", b, root, edit("s1", path.join(b, "a.txt"))).status, 2);
    const scopes = fs.readdirSync(path.join(root, ".craftsman", "sessions", "s1")).filter((n) => n.startsWith("scope"));
    assert.equal(scopes.length, 2, "both scopes live in the root session dir");
    assert.equal(fs.existsSync(path.join(a, ".craftsman")), false, "nothing lands in the unit worktree");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: released and removed units leave no scope behind for root", () => {
  const { root, trees: [a, b] } = repoWithWorktrees("unit-a", "unit-b");
  const dir = path.join(root, ".craftsman", "sessions", "s3");
  try {
    for (const [tree, unit] of [[a, "unit-a"], [b, "unit-b"]]) {
      assert.equal(hook("scope.mjs", tree, root, { action: "require", session_id: "s3", worktree_path: tree }).status, 0);
      assert.equal(hook("scope.mjs", tree, root, manifest("s3", unit, [`${unit}.txt`], tree)).status, 0);
    }
    assert.equal(hook("scope.mjs", root, root, { action: "release", session_id: "s3", project: ".", worktree_path: a }).status, 0);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith("scope")).length, 1, "release unlinks unit-a's scope");
    // unit-b's worktree disappears without a release (a sweep, a crash).
    spawnSync("git", ["worktree", "remove", b], { cwd: root });
    const read = { session_id: "s3", tool_name: "Read", tool_input: { file_path: path.join(root, "README.md") } };
    const result = hook("pre-guard.mjs", root, root, read);
    assert.equal(result.status, 0, `root is not held to a stale unit scope: ${result.stderr}`);
    assert.doesNotMatch(result.stderr, /ambiguous|outside active unit scope/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: a session with no worktree falls back to the session scope", () => {
  const { root } = repoWithWorktrees();
  try {
    assert.equal(hook("scope.mjs", root, root, { action: "require", session_id: "s2" }).status, 0);
    assert.equal(hook("pre-guard.mjs", root, root, edit("s2", path.join(root, "c.txt"))).status, 2, "armed, no scope yet");
    assert.equal(hook("scope.mjs", root, root, manifest("s2", "unit-c", ["c.txt"])).status, 0);
    assert.equal(fs.existsSync(path.join(root, ".craftsman", "sessions", "s2", "scope.json")), true);
    assert.equal(hook("pre-guard.mjs", root, root, edit("s2", path.join(root, "c.txt"))).status, 0);
    assert.equal(hook("pre-guard.mjs", root, root, edit("s2", path.join(root, "d.txt"))).status, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ARCH-STATE-09: one shared feature worktree, units run one after another.
test("scope: activating unit B in a shared worktree replaces unit A's scope", () => {
  const { root, trees: [w] } = repoWithWorktrees("feature");
  const dir = path.join(root, ".craftsman", "sessions", "s4");
  const scopeFiles = () => fs.readdirSync(dir).filter((n) => n.startsWith("scope") && !n.startsWith("scope-required"));
  try {
    assert.equal(hook("scope.mjs", w, root, manifest("s4", "unit-a", ["a.txt"], w)).status, 0);
    assert.equal(hook("pre-guard.mjs", w, root, edit("s4", path.join(w, "a.txt"))).status, 0);
    assert.equal(hook("pre-guard.mjs", w, root, edit("s4", path.join(w, "b.txt"))).status, 2);
    assert.equal(hook("scope.mjs", w, root, manifest("s4", "unit-b", ["b.txt"], w)).status, 0);
    assert.equal(scopeFiles().length, 1, "same worktree key: one scope file");
    assert.equal(hook("pre-guard.mjs", w, root, edit("s4", path.join(w, "a.txt"))).status, 2, "a.txt now blocked");
    assert.equal(hook("pre-guard.mjs", w, root, edit("s4", path.join(w, "b.txt"))).status, 0, "b.txt now allowed");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: release between units in a shared worktree clears the scope", () => {
  const { root, trees: [w] } = repoWithWorktrees("feature");
  const dir = path.join(root, ".craftsman", "sessions", "s5");
  const scopeFiles = () => fs.readdirSync(dir).filter((n) => n.startsWith("scope"));
  try {
    assert.equal(hook("scope.mjs", w, root, manifest("s5", "unit-a", ["a.txt"], w)).status, 0);
    assert.equal(hook("scope.mjs", root, root, { action: "release", session_id: "s5", project: ".", worktree_path: w }).status, 0);
    assert.equal(scopeFiles().length, 0, "release removes unit-a's scope");
    assert.equal(hook("scope.mjs", w, root, { action: "require", session_id: "s5", worktree_path: w }).status, 0);
    assert.equal(hook("pre-guard.mjs", w, root, edit("s5", path.join(w, "a.txt"))).status, 2, "armed, no scope: blocked");
    assert.equal(hook("scope.mjs", w, root, manifest("s5", "unit-b", ["b.txt"], w)).status, 0);
    assert.equal(hook("pre-guard.mjs", w, root, edit("s5", path.join(w, "b.txt"))).status, 0);
    assert.equal(hook("pre-guard.mjs", w, root, edit("s5", path.join(w, "a.txt"))).status, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 8.2: scope activation belongs to the safety side, so CRAFTSMAN=off must not make it a silent no-op
// while pre-guard still demands a scope.
test("scope.mjs: activation still works under CRAFTSMAN=off, and is a no-op only under CRAFTSMAN_SAFETY=off", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-scope-env-")));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    const script = fileURLToPath(new URL("./scope.mjs", import.meta.url));
    const manifest = JSON.stringify({ session_id: "scope-env", plan: "docs/plans/p.md", unit: "u", project: ".", scope: { read: ["a.txt"], docs: [], write: ["a.txt"] } });
    const activate = (env) => spawnSync(process.execPath, [script], { cwd: dir, input: manifest, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env } });
    assert.match(activate({ CRAFTSMAN: "off" }).stdout, /scope active for u/);
    fs.rmSync(path.join(dir, ".craftsman"), { recursive: true, force: true });
    assert.equal(activate({ CRAFTSMAN_SAFETY: "off" }).stdout.trim(), "");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ARCH-SAFETY-05: the exemption pre-guard gives a scope that names hooks.json or the config is only as
// strong as scope activation, so activation refuses such a manifest unless /orchestrate or /auto ran.
test("scope.mjs: a manifest that names hooks.json or craftsman.config.json needs /orchestrate or /auto first", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-scope-self-")));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    const scopeScript = fileURLToPath(new URL("./scope.mjs", import.meta.url));
    const guardScript = fileURLToPath(new URL("./orchestrate-scope-guard.mjs", import.meta.url));
    const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
    delete env.CRAFTSMAN; delete env.CRAFTSMAN_SAFETY;
    const manifest = (write) => JSON.stringify({ session_id: "scope-self", plan: "docs/plans/p.md", unit: "u", project: ".", scope: { read: [], docs: [], write } });
    const activate = (write) => spawnSync(process.execPath, [scopeScript], { cwd: dir, input: manifest(write), encoding: "utf8", env });
    assert.match(activate(["a.txt"]).stdout, /scope active/, "an ordinary manifest needs nothing");
    for (const write of [["hooks/hooks.json"], ["craftsman.config.json"], ["hooks/*.json"], ["**"],
      [".claude/settings.json"], [".claude/settings.local.json"], [".claude/**"], [".claude/*"], ["*.json"], [".claude"], ["./.claude/settings.json"]]) {
      const refused = activate(write);
      assert.equal(refused.status, 2, JSON.stringify(write));
      assert.match(refused.stderr, /only a unit run by \/craftsman:orchestrate or \/craftsman:auto/);
    }
    spawnSync(process.execPath, [guardScript], { cwd: dir, input: JSON.stringify({ session_id: "scope-self", prompt: "/craftsman:orchestrate docs/plans/p.md" }), encoding: "utf8", env });
    assert.match(activate(["hooks/hooks.json"]).stdout, /scope active/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Round 3 (19.2): a write entry that reaches a self-scoped file only through a symlink the session made is judged by where it leads.
test("scope.mjs: a write entry that reaches a self-scoped file through a symlinked directory needs /orchestrate or /auto first (19.2)", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-scope-link-")));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    fs.mkdirSync(path.join(dir, ".claude"));
    fs.mkdirSync(path.join(dir, "src"));
    fs.symlinkSync(".claude", path.join(dir, "c"));
    fs.symlinkSync("src", path.join(dir, "s"));
    const scopeScript = fileURLToPath(new URL("./scope.mjs", import.meta.url));
    const guardScript = fileURLToPath(new URL("./orchestrate-scope-guard.mjs", import.meta.url));
    const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
    delete env.CRAFTSMAN; delete env.CRAFTSMAN_SAFETY;
    const activate = (write) => spawnSync(process.execPath, [scopeScript], { cwd: dir, encoding: "utf8", env,
      input: JSON.stringify({ session_id: "scope-link", plan: "docs/plans/p.md", unit: "u", project: ".", scope: { read: [], docs: [], write } }) });
    for (const write of [["c/**"], ["c/settings.json"], ["c/*"], ["c"]]) {
      const refused = activate(write);
      assert.equal(refused.status, 2, JSON.stringify(write));
      assert.match(refused.stderr, /only a unit run by \/craftsman:orchestrate or \/craftsman:auto/);
    }
    assert.match(activate(["s/**"]).stdout, /scope active/, "a link to an ordinary directory needs nothing");
    spawnSync(process.execPath, [guardScript], { cwd: dir, input: JSON.stringify({ session_id: "scope-link", prompt: "/craftsman:orchestrate docs/plans/p.md" }), encoding: "utf8", env });
    assert.match(activate(["c/**"]).stdout, /scope active/, "after /orchestrate it may activate");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Release refuses a worktree with uncommitted work (a wip: commit comes first).
test("scope: release refuses a dirty worktree and succeeds once committed", () => {
  const { root, trees: [w] } = repoWithWorktrees("dirty");
  const dir = path.join(root, ".craftsman", "sessions", "s6");
  const names = () => fs.readdirSync(dir);
  const release = (tree = w) => hook("scope.mjs", root, root, { action: "release", session_id: "s6", project: ".", worktree_path: tree });
  const commit = (msg) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", msg], { cwd: w });
  try {
    assert.equal(hook("scope.mjs", w, root, manifest("s6", "unit-a", ["a.txt"], w)).status, 0);
    fs.writeFileSync(path.join(w, "tracked.txt"), "1\n");
    spawnSync("git", ["add", "tracked.txt"], { cwd: w });
    commit("t");
    fs.writeFileSync(path.join(w, "tracked.txt"), "2\n");
    const before = names().sort();
    assert.ok(before.some((n) => n.startsWith("scope")), "scope file exists");
    let result = release();
    assert.equal(result.status, 2, "modified tracked file");
    assert.ok(result.stderr.includes(w) && /uncommitted changes/.test(result.stderr), result.stderr);
    assert.deepEqual(names().sort(), before, "nothing removed");
    spawnSync("git", ["checkout", "--", "tracked.txt"], { cwd: w });
    fs.writeFileSync(path.join(w, "new.txt"), "x\n");
    result = release();
    assert.equal(result.status, 2, "untracked file");
    assert.deepEqual(names().sort(), before);
    spawnSync("git", ["add", "new.txt"], { cwd: w });
    commit("wip: t");
    assert.equal(release().status, 0);
    assert.equal(names().filter((n) => n.startsWith("scope")).length, 0, "scope gone");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: release ignores gitignored files, a swept worktree; fails closed on a non-repo", () => {
  const { root, trees: [w] } = repoWithWorktrees("ign");
  const release = (tree) => hook("scope.mjs", root, root, { action: "release", session_id: "s7", project: ".", worktree_path: tree });
  try {
    fs.appendFileSync(path.join(root, ".git", "info", "exclude"), "junk.log\n");
    fs.writeFileSync(path.join(w, "junk.log"), "x\n");
    assert.equal(release(w).status, 0, "only a gitignored file");
    spawnSync("git", ["worktree", "remove", "--force", w], { cwd: root });
    assert.equal(release(w).status, 0, "swept worktree");
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-plain-"));
    try { assert.equal(release(plain).status, 2, "not a git repo"); } finally { fs.rmSync(plain, { recursive: true, force: true }); }
    assert.equal(hook("scope.mjs", root, root, { action: "release", session_id: "s7", project: "." }).status, 0, "no worktree_path");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: release on an unreadable worktree names git worktree prune, not a dirty tree", () => {
  const { root, trees: [w] } = repoWithWorktrees("unread");
  const release = (tree) => hook("scope.mjs", root, root, { action: "release", session_id: "s8", project: ".", worktree_path: tree });
  const names = () => fs.readdirSync(path.join(root, ".craftsman", "sessions", "s8")).sort();
  try {
    assert.equal(hook("scope.mjs", w, root, manifest("s8", "unit-a", ["a.txt"], w)).status, 0);
    const before = names();
    fs.writeFileSync(path.join(w, ".git"), "gitdir: /nonexistent/nowhere\n");
    const result = release(w);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /is not a readable git worktree/);
    assert.match(result.stderr, /remove it, release again, then run `git worktree prune`/);
    assert.doesNotMatch(result.stderr, /fatal:|uncommitted changes/);
    assert.deepEqual(names(), before, "scope and binding remain");
    const evs = fs.readFileSync(path.join(root, ".craftsman", "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    assert.ok(evs.some((e) => e.ev === "scope_release_refused" && e.sid === "s8"), "refused event carries sid");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// followup-auto-flow-friction F-run3: a release path that is not itself a worktree root is never judged dirty by its parent.
test("scope: release proceeds for a plain directory inside a dirty main checkout, still refuses real worktree changes and a non-git path", () => {
  const { root, trees: [w] } = repoWithWorktrees("nonwt");
  const release = (tree) => hook("scope.mjs", root, root, { action: "release", session_id: "s9", project: ".", worktree_path: tree });
  const plain = path.join(root, ".worktrees", "not-a-worktree");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-plain-"));
  try {
    fs.writeFileSync(path.join(root, "dirty-in-main.txt"), "x\n");
    fs.mkdirSync(plain);
    assert.equal(release(plain).status, 0, "plain directory under a dirty main checkout");
    assert.equal(hook("scope.mjs", w, root, manifest("s9", "unit-a", ["a.txt"], w)).status, 0);
    fs.writeFileSync(path.join(w, "new.txt"), "x\n");
    const dirty = release(w);
    assert.equal(dirty.status, 2, "registered worktree with an uncommitted file");
    assert.match(dirty.stderr, /uncommitted changes/);
    const nongit = release(outside);
    assert.equal(nongit.status, 2, "path that is not a git directory");
    assert.match(nongit.stderr, /is not a readable git worktree/);
  } finally { fs.rmSync(outside, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }); }
});

// followup-auto-flow-friction F-run1 (ARCH-STATE-03): inside a workflow every unit shares the root session id, so a unit
// that stops (park, block, a runner that returned nothing) must release its own scope or the next independent unit
// inherits it: two unit scopes and no session scope read as ambiguous, and a commit is refused as "outside the active worktree".
// A stop result may carry no worktree_path, so release names the unit (plan, unit) and finds its worktree in its manifest.
const stopPaths = {
  "park with a known worktree": (tree) => ({ worktree_path: tree }),
  "park whose result carries no worktree_path": () => ({}),
  "block whose result carries no worktree_path": () => ({}),
  "runner that returned nothing": () => ({}),
};
for (const [name, named] of Object.entries(stopPaths)) {
  test(`scope: F-run1 a unit stopped by ${name} leaves no scope for the next independent unit`, () => {
    const sid = `frun1-${Object.keys(stopPaths).indexOf(name)}`;
    const { root, trees: [a, b] } = repoWithWorktrees("s1", "s4");
    const dir = path.join(root, ".craftsman", "sessions", sid);
    const scopes = () => fs.readdirSync(dir).filter((n) => /^scope(@[\w-]+)?(-[0-9a-f]{16})?\.json$/.test(n)).map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")).unit);
    try {
      assert.equal(hook("scope.mjs", root, root, { action: "require", session_id: sid, project: ".", worktree_path: a }).status, 0);
      assert.equal(hook("scope.mjs", root, root, manifest(sid, "s1", ["a.txt"], a)).status, 0);
      const released = hook("scope.mjs", root, root, { action: "release", session_id: sid, project: ".", plan: "docs/plans/p.md", unit: "s1", ...named(a) });
      assert.equal(released.status, 0, released.stderr);
      assert.deepEqual(scopes(), [], "the stopped unit's scope is gone before the next dispatch");
      assert.equal(hook("scope.mjs", root, root, { action: "require", session_id: sid, project: ".", worktree_path: b }).status, 0);
      assert.equal(hook("scope.mjs", root, root, manifest(sid, "s4", ["b.txt"], b)).status, 0);
      assert.deepEqual(scopes(), ["s4"]);
      const commit = hook("pre-guard.mjs", root, root, { session_id: sid, tool_name: "Bash", tool_input: { command: `git -C ${b} commit -m x` } });
      assert.equal(commit.status, 0, `s4's commit is not judged against s1: ${commit.stderr}`);
      assert.equal(hook("pre-guard.mjs", root, root, edit(sid, path.join(b, "b.txt"))).status, 0);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}

test("scope: release by unit keeps another unit's scope and the session scope, and a dirty worktree still refuses", () => {
  const { root, trees: [a, b] } = repoWithWorktrees("s1", "s4");
  const dir = path.join(root, ".craftsman", "sessions", "frun1-by-unit");
  const sid = "frun1-by-unit";
  const live = () => fs.readdirSync(dir).filter((n) => /^scope(@[\w-]+)?(-[0-9a-f]{16})?\.json$/.test(n)).map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")).unit).sort();
  const release = (unit) => hook("scope.mjs", root, root, { action: "release", session_id: sid, project: ".", plan: "docs/plans/p.md", unit });
  try {
    for (const [tree, unit] of [[a, "s1"], [b, "s4"]]) assert.equal(hook("scope.mjs", tree, root, manifest(sid, unit, [`${unit}.txt`], tree)).status, 0);
    assert.equal(hook("scope.mjs", root, root, manifest(sid, "s1", ["s.txt"])).status, 0, "the session's own scope, same unit id");
    fs.writeFileSync(path.join(a, "new.txt"), "x\n");
    const refused = release("s1");
    assert.equal(refused.status, 2, "uncommitted work is still not dropped");
    assert.ok(refused.stderr.includes(a) && /uncommitted changes/.test(refused.stderr), refused.stderr);
    assert.deepEqual(live(), ["s1", "s1", "s4"]);
    fs.rmSync(path.join(a, "new.txt"));
    assert.equal(release("s1").status, 0);
    assert.deepEqual(live(), ["s1", "s4"], "s1's worktree scope only; s4 and the session scope stay");
    assert.equal(release("nobody").status, 0, "a unit with no scope is a no-op");
    assert.deepEqual(live(), ["s1", "s4"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// followup-auto-flow-friction S1: a dead runner's worktree is found by unit, so the release output must name it (the runner
// has no other way to learn where to commit wip:), and a registered worktree that git cannot read is never released silently.
test("scope: a by-unit release of a dirty worktree names it on stdout, and succeeds after a wip: commit there", () => {
  const sid = "s1-dead";
  const { root, trees: [w] } = repoWithWorktrees("s1");
  const dir = path.join(root, ".craftsman", "sessions", sid);
  const scopeNames = () => fs.readdirSync(dir).filter((n) => n.startsWith("scope"));
  const release = () => hook("scope.mjs", root, root, { action: "release", session_id: sid, project: ".", plan: "docs/plans/p.md", unit: "s1" });
  try {
    assert.equal(hook("scope.mjs", w, root, manifest(sid, "s1", ["a.txt"], w)).status, 0);
    fs.writeFileSync(path.join(w, "a.txt"), "x\n");
    const refused = release();
    assert.equal(refused.status, 2, refused.stderr);
    assert.ok(refused.stdout.includes(w), `stdout names the worktree: ${refused.stdout}`);
    assert.ok(refused.stderr.includes(w) && /uncommitted changes/.test(refused.stderr), refused.stderr);
    assert.ok(scopeNames().length > 0, "nothing released while dirty");
    spawnSync("git", ["add", "-A"], { cwd: w });
    assert.equal(spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "wip: s1"], { cwd: w }).status, 0);
    const released = release();
    assert.equal(released.status, 0, released.stderr);
    assert.ok(released.stdout.includes(w), `stdout names the worktree: ${released.stdout}`);
    assert.deepEqual(scopeNames(), [], "no scope file is left");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scope: release of a registered worktree whose .git is missing refuses as unreadable", () => {
  const sid = "s1-nogit";
  const { root, trees: [w] } = repoWithWorktrees("s1");
  try {
    assert.equal(hook("scope.mjs", w, root, manifest(sid, "s1", ["a.txt"], w)).status, 0);
    fs.rmSync(path.join(w, ".git"));
    const result = hook("scope.mjs", root, root, { action: "release", session_id: sid, project: ".", worktree_path: w });
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /is not a readable git worktree/);
    assert.ok(fs.readdirSync(path.join(root, ".craftsman", "sessions", sid)).some((n) => n.startsWith("scope")), "scope remains");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// A git that answers everything but `worktree list` (which it fails): the registration of a path is then unknown, never none.
test("scope: a by-unit release whose worktree list cannot be read exits 2 as not a readable git worktree, and keeps the scope", () => {
  const sid = "s1-unlistable";
  const { root, trees: [w] } = repoWithWorktrees("s1");
  const shims = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-git-shim-"));
  try {
    const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    const shim = path.join(shims, "git");
    fs.writeFileSync(shim, `#!/bin/sh\nfor a in "$@"; do [ "$a" = list ] && exit 128; done\nexec ${JSON.stringify(real)} "$@"\n`, { mode: 0o755 });
    assert.equal(hook("scope.mjs", w, root, manifest(sid, "s1", ["a.txt"], w)).status, 0);
    fs.rmSync(path.join(w, ".git"));
    const result = hook("scope.mjs", root, root, { action: "release", session_id: sid, project: ".", plan: "docs/plans/p.md", unit: "s1" }, { PATH: `${shims}${path.delimiter}${process.env.PATH}` });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /is not a readable git worktree/);
    assert.ok(fs.readdirSync(path.join(root, ".craftsman", "sessions", sid)).some((n) => n.startsWith("scope")), "scope remains");
  } finally { fs.rmSync(shims, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }); }
});
