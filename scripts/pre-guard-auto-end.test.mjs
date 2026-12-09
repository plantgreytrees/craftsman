// Only root, after /craftsman:auto, may end its /auto marker; the marker files are never written by a tool call
// (ARCH-SAFETY-13, ARCH-AUTO-10, ARCH-STATE-16). Real pre-guard processes over a fixture project.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { worktreeBindingPath } from "./lib/core.mjs";
import { SELF_NEVER, heldNever } from "./lib/self-protect.mjs";

const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "pre-guard.mjs");
const SID = "autoendgate";
const END = `printf '%s' '{"session_id":"${SID}"}' | node "/plugin/scripts/auto-end.mjs"`;

let tmp, dir, wt;
const sdir = () => path.join(dir, ".craftsman", "sessions", SID);
const bindingFile = () => worktreeBindingPath({ session_id: SID }, { root: dir, stateDir: path.join(dir, ".craftsman") });

before(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-autoend-")));
  dir = path.join(tmp, "p");
  fs.mkdirSync(dir);
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  wt = path.join(dir, ".worktrees", "u1");
  fs.mkdirSync(wt, { recursive: true });
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// A fresh session state per case: the session dir is emptied, then given what the case needs.
function arrange({ auto = true, binding = false, scope = false } = {}) {
  fs.rmSync(sdir(), { recursive: true, force: true });
  fs.mkdirSync(sdir(), { recursive: true });
  fs.rmSync(path.dirname(bindingFile()), { recursive: true, force: true }); // the binding lives in the git common dir
  fs.mkdirSync(path.dirname(bindingFile()), { recursive: true });
  if (auto) fs.writeFileSync(path.join(sdir(), "commands.json"), JSON.stringify({ auto: { via: "prompt", at: new Date().toISOString() } }) + "\n");
  if (binding) fs.writeFileSync(bindingFile(), JSON.stringify({ session_id: SID, unit: "u1", worktree_path: wt, branch: "feat/u1" }));
  if (scope) {
    fs.writeFileSync(path.join(sdir(), "scope-aaaaaaaaaaaaaaaa.json"), JSON.stringify({
      plan: "docs/plans/p.md", unit: "u1", project: ".", project_root: dir, worktree_path: wt,
      scope: { read: [], docs: [], write: ["x.txt"] }, arch: [],
    }));
  }
}

function guard(tool_name, tool_input, extra = {}) {
  return spawnSync(process.execPath, [GUARD], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    input: JSON.stringify({ session_id: SID, tool_name, tool_input, ...extra }),
  });
}
const bash = (command, extra) => guard("Bash", { command }, extra);

test("root after /auto with no binding may end the marker", () => {
  arrange();
  const r = bash(END);
  assert.equal(r.status, 0, r.stderr);
});

test("a subagent (agent_id) is refused", () => {
  arrange();
  const r = bash(END, { agent_id: "agent-1" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /auto-end\.mjs/);
});

test("an empty agent_id is root", () => {
  arrange();
  assert.equal(bash(END, { agent_id: "" }).status, 0);
});

test("a live unit worktree binding is refused", () => {
  arrange({ binding: true });
  const r = bash(END);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /auto-end\.mjs/);
});

test("a binding whose worktree is gone is not live", () => {
  arrange();
  fs.writeFileSync(bindingFile(), JSON.stringify({ session_id: SID, unit: "u1", worktree_path: path.join(dir, ".worktrees", "gone"), branch: "feat/u1" }));
  assert.equal(bash(END).status, 0);
});

test("an active unit scope is refused", () => {
  arrange({ scope: true });
  const r = bash(END);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /auto-end\.mjs/);
});

test("no /auto record is refused, and so is another command's record", () => {
  arrange({ auto: false });
  assert.equal(bash(END).status, 2);
  fs.writeFileSync(path.join(sdir(), "commands.json"), JSON.stringify({ plan: { via: "prompt", at: new Date().toISOString() } }) + "\n");
  assert.equal(bash(END).status, 2);
});

test("every spelling of the invocation is judged", () => {
  arrange({ auto: false });
  for (const command of [
    `echo '{"session_id":"${SID}"}' | node "$CLAUDE_PLUGIN_ROOT/scripts/auto-end.mjs"`,
    "node --no-warnings scripts/auto-end.mjs",
    "node 'scripts/auto-end.mjs' < in.json",
  ]) assert.equal(bash(command).status, 2, command);
});

test("a command that only names auto-end in prose is not an invocation", () => {
  arrange({ auto: false });
  assert.equal(bash("grep -n auto-end scripts/auto-end.mjs").status, 0);
});

test("SELF_NEVER holds both marker files", () => {
  for (const name of ["auto-active", "auto-force"]) {
    assert.ok(heldNever(`.craftsman/sessions/${SID}/${name}`), name);
    assert.ok(SELF_NEVER.includes(`.craftsman/sessions/**/${name}`), name);
  }
});

test("an Edit, a Write or a shell removal of a marker path is refused", () => {
  arrange();
  for (const name of ["auto-active", "auto-force"]) {
    const file = path.join(sdir(), name);
    assert.equal(guard("Write", { file_path: file, content: "{}" }).status, 2, `Write ${name}`);
    assert.equal(guard("Edit", { file_path: file, old_string: "a", new_string: "b" }).status, 2, `Edit ${name}`);
    assert.equal(bash(`rm ${file}`).status, 2, `rm ${name}`);
    assert.equal(bash(`rm .craftsman/sessions/${SID}/${name}`).status, 2, `rm rel ${name}`);
    assert.equal(bash(`echo x > .craftsman/sessions/${SID}/${name}`).status, 2, `redirect ${name}`);
    assert.equal(bash(`mv ${file} /tmp/x`).status, 2, `mv ${name}`);
  }
});
