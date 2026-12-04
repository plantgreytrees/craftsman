import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { worktreeRegistration } from "./worktree-registration.mjs";

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function repo() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-registration-"));
  const root = path.join(base, "main");
  fs.mkdirSync(root);
  git(root, ["init", "-q"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "test"]);
  fs.writeFileSync(path.join(root, "README.md"), "x\n");
  git(root, ["add", "README.md"]);
  git(root, ["commit", "-q", "-m", "init"]);
  return { base, root };
}

test("worktreeRegistration: a registered worktree is registered", () => {
  const { base, root } = repo();
  try {
    const w = path.join(base, "wt");
    git(root, ["worktree", "add", "-q", "-b", "b1", w]);
    assert.equal(worktreeRegistration(root, w), "registered");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("worktreeRegistration: a registered worktree whose .git file is gone is prunable", () => {
  const { base, root } = repo();
  try {
    const w = path.join(base, "wt");
    git(root, ["worktree", "add", "-q", "-b", "b1", w]);
    fs.rmSync(path.join(w, ".git"));
    assert.equal(worktreeRegistration(root, w), "prunable");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("worktreeRegistration: a registered worktree whose directory is gone is prunable", () => {
  const { base, root } = repo();
  try {
    const w = path.join(base, "wt");
    git(root, ["worktree", "add", "-q", "-b", "b1", w]);
    fs.rmSync(w, { recursive: true });
    assert.equal(worktreeRegistration(root, w), "prunable");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("worktreeRegistration: an unregistered plain directory is none", () => {
  const { base, root } = repo();
  try {
    const w = path.join(root, "plain");
    fs.mkdirSync(w);
    assert.equal(worktreeRegistration(root, w), "none");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("worktreeRegistration: a nonexistent path is none", () => {
  const { base, root } = repo();
  try {
    assert.equal(worktreeRegistration(root, path.join(base, "never")), "none");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("worktreeRegistration: a git failure is none", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "craftsman-registration-"));
  try {
    assert.equal(worktreeRegistration(path.join(base, "not-a-repo"), path.join(base, "wt")), "none");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("worktreeRegistration: a path spelled through a symlinked root agrees with the real path", () => {
  const { base, root } = repo();
  try {
    const w = path.join(base, "wt");
    git(root, ["worktree", "add", "-q", "-b", "b1", w]);
    const link = path.join(base, "link");
    fs.symlinkSync(base, link);
    assert.equal(worktreeRegistration(path.join(link, "main"), path.join(link, "wt")), "registered");
    assert.equal(worktreeRegistration(root, path.join(link, "wt")), "registered");
    fs.rmSync(w, { recursive: true });
    assert.equal(worktreeRegistration(root, path.join(link, "wt")), "prunable");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
