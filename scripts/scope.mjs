#!/usr/bin/env node
// Manage the active per-session implementation scope used by pre-guard.mjs.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  PROJECT_ROOT, PLUGIN_ROOT, mainCheckoutRoot, atomicWrite, orchestrationEnabled, isGitRoot, loadConfig, logEvent, readStdin,
  projectContext, resolveSelectedProject, clearWorktreeBinding, writeWorktreeBinding,
  isMain, sessionDir, sidOf, sha1, worktreeBindingPath, commandInvoked, STATE_DIR } from "./lib/core.mjs";
import { checkScope, loadRules, DEFAULT_DIR } from "./arch-check.mjs";
import { namesSelfScoped, realEntries } from "./lib/self-protect.mjs";
import { sameRepository } from "./lib/same-repository.mjs";

export function normalizeScope(value) {
  if (!value || typeof value !== "object") throw new Error("scope must be a JSON object");
  for (const key of ["plan", "unit", "project"]) {
    if (typeof value[key] !== "string" || !value[key].trim()) throw new Error(`scope.${key} must be a non-empty string`);
  }
  const selected = resolveSelectedProject(value.project);
  const worktreeRoot = value.worktree_path
    ? path.resolve(selected.root, value.worktree_path)
    : null;
  const projectRoot = worktreeRoot || selected.root;
  const scope = value.scope || value;
  for (const key of ["read", "docs", "write"]) {
    if (!Array.isArray(scope[key]) || scope[key].some((p) => typeof p !== "string" || !p.trim())) {
      throw new Error(`scope.${key} must be an array of non-empty paths`);
    }
  }
  if (value.arch !== undefined && (!Array.isArray(value.arch) || value.arch.some((id) => typeof id !== "string" || !id.trim()))) {
    throw new Error("arch must be an array of ARCH rule ids");
  }
  return {
    plan: value.plan,
    unit: value.unit,
    project: value.project,
    project_root: projectRoot,
    ...(worktreeRoot ? { worktree_path: worktreeRoot } : {}),
    scope: {
      read: [...new Set(scope.read)],
      docs: [...new Set(scope.docs)],
      write: [...new Set(scope.write)],
    },
    arch: [...new Set(value.arch || [])],
    activated_at: new Date().toISOString(),
  };
}

// Every scope and scope-required marker lives in the ROOT project's session
// dir, named by project id and — for a unit — its worktree (ARCH-STATE-03,
// ARCH-STATE-06): inside a workflow or sub-agent session_id is the root
// session's, so only the worktree tells two units apart. No worktree → the
// session scope, which the root engine uses.
const SCOPE_NAME = /^scope(@[A-Za-z0-9_-]+)?(-[0-9a-f]{16})?\.json$/;
function scopeName(input, prefix, suffix) {
  const project = input?.project && input.project !== "." ? `@${input.project}` : "";
  const worktree = input?.worktree_path ? `-${sha1(path.resolve(input.worktree_path)).slice(0, 16)}` : "";
  return `${prefix}${project}${worktree}${suffix}`;
}
// Resolved through the git common dir: scope.mjs run from a linked worktree and a
// hook running in the main checkout (or the reverse) must see the same files.
const rootSessionDir = (input) => path.join(mainCheckoutRoot(PROJECT_ROOT), ".craftsman", "sessions", sidOf(input));
export function scopeFile(input) { return path.join(rootSessionDir(input), scopeName(input, "scope", ".json")); }
export function requiredFile(input) { return path.join(rootSessionDir(input), scopeName(input, "scope-required", "")); }

const inside = (root, target) => target === root || target.startsWith(root + path.sep);

// Is `target` under ${CLAUDE_PLUGIN_ROOT}? Not when the plugin root encloses the project itself
// (developing the plugin in its own checkout), where this would open the whole repository.
export function insidePluginRoot(target, project = PROJECT_ROOT) {
  if (typeof target !== "string" || !target || !PLUGIN_ROOT || !process.env.CLAUDE_PLUGIN_ROOT) return false;
  let plugin, real, proj;
  try { plugin = fs.realpathSync(PLUGIN_ROOT); proj = fs.realpathSync(project); } catch { return false; }
  if (inside(plugin, proj)) return false;
  let ancestor = path.resolve(target);
  while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
  try { real = path.resolve(fs.realpathSync(ancestor), path.relative(ancestor, path.resolve(target))); } catch { return false; }
  return inside(plugin, real);
}
const targetOf = (input) => path.resolve(input?.tool_input?.file_path || input?.tool_input?.path || input?.cwd || process.cwd());

// Required when the session is armed, or when the target sits in a unit
// worktree that was armed on its own.
export function scopeRequired(input) {
  if (fs.existsSync(requiredFile({ ...input, worktree_path: undefined }))) return true;
  const target = targetOf(input);
  let names = [];
  try { names = fs.readdirSync(rootSessionDir(input)).filter((n) => /^scope-required(@[A-Za-z0-9_-]+)?-[0-9a-f]{16}$/.test(n)); } catch {}
  return names.some((name) => {
    try {
      const worktree = path.resolve(fs.readFileSync(path.join(rootSessionDir(input), name), "utf8").trim());
      return fs.existsSync(worktree) && inside(worktree, target);
    } catch { return false; }
  });
}

// Every live scope manifest of the session, in file-name order (ARCH-STATE-18).
export function activeScopes(input) {
  let scopes = [];
  try {
    scopes = fs.readdirSync(rootSessionDir(input)).filter((n) => SCOPE_NAME.test(n)).sort().map((n) => {
      try { return JSON.parse(fs.readFileSync(path.join(rootSessionDir(input), n), "utf8")); } catch { return null; }
    }).filter((scope) => scope && (!scope.worktree_path || fs.existsSync(scope.worktree_path)));
  } catch { return []; }
  return input?.project ? scopes.filter((scope) => (scope.project || ".") === input.project) : scopes;
}

// A unit scope whose worktree is gone is stale: it must never be enforced on
// root or make the remaining scopes ambiguous.
export function readScope(input) {
  const scopes = activeScopes(input);
  if (!scopes.length) return null;
  const absolute = targetOf(input);
  const matching = scopes.filter((scope) => inside(path.resolve(scope.worktree_path || scope.project_root), absolute));
  // The innermost root wins: a unit worktree nested under the session's
  // checkout owns its own files.
  matching.sort((a, b) => (b.worktree_path || b.project_root).length - (a.worktree_path || a.project_root).length);
  if (matching.length) return matching[0];
  if (scopes.length === 1) return scopes[0];
  const session = scopes.filter((scope) => !scope.worktree_path);
  if (session.length === 1) return session[0];
  return { ...scopes[0], scope_ambiguous: true };
}

if (isMain(import.meta.url)) {
  try {
    const input = JSON.parse(await readStdin() || "{}");
    const selectedContext = projectContext(input.project || ".");
    const cfg = loadConfig(selectedContext);
    if (!orchestrationEnabled()) process.exit(0);
    if (input.action === "require") {
      fs.mkdirSync(rootSessionDir(input), { recursive: true });
      // A worktree marker names its worktree, so scopeRequired can match a target.
      fs.writeFileSync(requiredFile(input), input.worktree_path ? path.resolve(input.worktree_path) + "\n" : new Date().toISOString() + "\n");
      process.stdout.write(`scope required for session ${sidOf(input)}\n`);
      process.exit(0);
    }
    if (input.action === "release") {
      let binding; input.worktree_path ||= unitWorktree(input); // a stopped unit may report no worktree_path (F-run1)
      try { binding = JSON.parse(fs.readFileSync(worktreeBindingPath(input, { ...selectedContext, worktreePath: input.worktree_path }), "utf8")); } catch {}
      if (binding && binding.session_id !== sidOf(input)) throw new Error("worktree is owned by another session");
      refuseDirtyWorktree(input); clearWorktreeBinding(input, selectedContext);
      // The unit's scope and scope-required files go with its binding; the
      // session's own scope (no worktree) is never released here.
      if (input.worktree_path) {
        for (const file of [scopeFile(input), requiredFile(input)]) {
          try { fs.unlinkSync(file); } catch {}
        }
      }
      process.stdout.write(`worktree binding released for session ${sidOf(input)}${input.worktree_path ? ` worktree_path: ${input.worktree_path}` : ""}\n`);
      process.exit(0);
    }
    const scope = normalizeScope(input);
    for (const [bucket, list] of Object.entries(scope.scope)) {
      for (const entry of list) {
        const absolute = path.resolve(scope.project_root, entry);
        // The plugin's own reference files (plan template, shared command docs) are readable, never writable.
        if (bucket !== "write" && insidePluginRoot(absolute)) continue;
        if (absolute !== scope.project_root && !absolute.startsWith(scope.project_root + path.sep)) {
          throw new Error(`scope path escapes project root: ${entry}`);
        }
      }
    }
    // ARCH-SAFETY-05: pre-guard lets a unit rewrite the hooks or the safety config only when its
    // manifest names them. That manifest is only honoured after /orchestrate or /auto ran in this
    // session, so the model cannot grant itself the exemption by activating its own scope.
    const selfScoped = namesSelfScoped([...scope.scope.write, ...realEntries(scope.scope.write, scope.project_root)]);
    if (selfScoped.length && !commandInvoked(sidOf(input), ["orchestrate", "auto"], { context: { stateDir: STATE_DIR } })) {
      throw new Error(`scope.write names ${selfScoped.join(", ")}, which only a unit run by /craftsman:orchestrate or /craftsman:auto may rewrite`);
    }
    if (scope.worktree_path) {
      if (!fs.existsSync(scope.worktree_path) || !isGitRoot(scope.worktree_path) || !sameRepository(scope.worktree_path, selectedContext.root)) {
        throw new Error(`worktree_path is not an existing Git worktree: ${scope.worktree_path}`);
      }
      const branch = execFileSync("git", ["-C", scope.worktree_path, "branch", "--show-current"], { encoding: "utf8" }).trim();
      if (!branch) throw new Error(`worktree_path is detached: ${scope.worktree_path}`);
      writeWorktreeBinding(input, {
        session_id: sidOf(input),
        plan: scope.plan,
        unit: scope.unit,
        project: scope.project,
        worktree_path: scope.worktree_path,
        branch,
        activated_at: scope.activated_at,
      }, { ...selectedContext, worktreePath: scope.worktree_path });
    }
    // Architecture decisions are enforced here, not just in prose: a step that
    // writes into a governed area must load its rules doc and cite its rules
    // (arch-check.mjs). Read from the step's own tree, so a worktree sees the
    // rules as they stand on its branch.
    if (cfg.architecture?.enforce !== false) {
      const violations = checkScope(scope, loadRules(scope.project_root, cfg.architecture?.dir || DEFAULT_DIR));
      if (violations.length) {
        throw new Error(`architecture rules not honoured by ${scope.unit}:\n  - ${violations.join("\n  - ")}\n` +
          `Read the governing .rules.md, add it to scope.docs, cite the ARCH ids this unit must obey in "arch" ` +
          `(and in the plan unit), then re-activate. A change that must break a decided rule needs /craftsman:architect first.`);
      }
    }
    if (scope.project !== "." && !isGitRoot(scope.project_root)) {
      throw new Error(`workspace project is not a Git root: ${scope.project}`);
    }
    const keyed = { ...input, worktree_path: scope.worktree_path };
    atomicWrite(scopeFile(keyed), JSON.stringify(scope, null, 2) + "\n");
    for (const marker of [requiredFile(keyed), requiredFile({ ...input, worktree_path: undefined })]) {
      try { fs.unlinkSync(marker); } catch {}
    }
    logEvent({ ev: "scope_activated", sid: sidOf(input), plan: scope.plan, unit: scope.unit });
    process.stdout.write(`scope active for ${scope.unit}\n`);
  } catch (error) {
    process.stderr.write(`craftsman: scope activation failed: ${error.message}\n`);
    process.exitCode = 2;
  }
}

function refuseDirtyWorktree(input) {
  const w = input.worktree_path;
  if (!w || !fs.existsSync(w)) return;
  let dirty;
  try {
    // A directory that is not itself a worktree root (a plain dir inside the main checkout) must not read its parent's status.
    const top = execFileSync("git", ["-C", w, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (fs.realpathSync(top) !== fs.realpathSync(w)) {
      // Only a plain directory is let through: one git registers as a worktree whose .git is gone stays unreadable.
      const listed = execFileSync("git", ["-C", top, "worktree", "list", "--porcelain"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      if (!listed.split("\n").some((l) => l.startsWith("worktree ") && fs.existsSync(l.slice(9)) && fs.realpathSync(l.slice(9)) === fs.realpathSync(w))) return;
      throw new Error("not a readable git worktree");
    }
    dirty = execFileSync("git", ["-C", w, "status", "--porcelain"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {}
  if (dirty === "") return;
  logEvent({ ev: "scope_release_refused", sid: sidOf(input), worktree: w });
  process.stdout.write(`scope release refused, worktree_path: ${w}\n`);
  process.stderr.write(dirty === undefined
    ? `craftsman: scope release refused: ${w} is not a readable git worktree — remove it, release again, then run \`git worktree prune\`.\n`
    : `craftsman: scope release refused: ${w} has uncommitted changes — commit them (wip: when parking or blocking), then release again.\n`);
  process.exit(2);
}

// The worktree a unit's scope was activated for, found by plan and unit in the session's manifests, so a unit that
// stopped without reporting its worktree is still released. The session's own scope (no worktree) is never matched.
function unitWorktree(input) {
  if (!input.plan || !input.unit) return undefined;
  try {
    for (const name of fs.readdirSync(rootSessionDir(input)).filter((n) => SCOPE_NAME.test(n)).sort()) {
      const scope = JSON.parse(fs.readFileSync(path.join(rootSessionDir(input), name), "utf8"));
      if (scope.worktree_path && scope.unit === input.unit && scope.plan === input.plan && (scope.project || ".") === (input.project || ".")) return scope.worktree_path;
    }
  } catch {}
  return undefined;
}
