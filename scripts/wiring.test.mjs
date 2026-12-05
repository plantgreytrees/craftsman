// Cheap wiring check for the prompt-driven half of the plugin: commands and
// agents reference other files by literal path
// ("${CLAUDE_PLUGIN_ROOT}/skills/.../SKILL.md") and by name (`agent-name`).
// Nothing enforces those references stay correct as the file set grows —
// this test is the deterministic backstop instead of relying on getting it
// right by eye every time an agent/skill is added, renamed, or removed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

const promptFiles = [
  ...walk(path.join(PLUGIN_ROOT, "commands")),
  ...walk(path.join(PLUGIN_ROOT, "agents")),
].filter((f) => f.endsWith(".md"));

test("wiring: every ${CLAUDE_PLUGIN_ROOT}/... path referenced in commands/agents resolves to a real file", () => {
  const missing = [];
  for (const file of promptFiles) {
    const text = fs.readFileSync(file, "utf8");
    const re = /\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9_\-./]+\.md)/g;
    for (const match of text.matchAll(re)) {
      const target = path.join(PLUGIN_ROOT, match[1]);
      if (!fs.existsSync(target)) missing.push(`${path.relative(PLUGIN_ROOT, file)}: ${match[0]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("wiring: every scripts/*.mjs referenced from commands/agents exists", () => {
  const missing = [];
  for (const file of promptFiles) {
    const text = fs.readFileSync(file, "utf8");
    const re = /\$\{CLAUDE_PLUGIN_ROOT\}\/(scripts\/[A-Za-z0-9_\-./]+\.mjs)/g;
    for (const match of text.matchAll(re)) {
      const target = path.join(PLUGIN_ROOT, match[1]);
      if (!fs.existsSync(target)) missing.push(`${path.relative(PLUGIN_ROOT, file)}: ${match[0]}`);
    }
  }
  assert.deepEqual(missing, []);
});

const hooksConfig = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, "hooks", "hooks.json"), "utf8"));

function hookScripts() {
  const found = [];
  for (const [event, entries] of Object.entries(hooksConfig.hooks)) {
    for (const entry of entries) {
      for (const hook of entry.hooks) {
        const match = hook.command.match(/scripts\/([A-Za-z0-9_\-.]+\.mjs)/);
        if (match) found.push({ event, script: match[1] });
      }
    }
  }
  return found;
}

test("wiring: every script referenced from hooks.json exists", () => {
  const missing = hookScripts()
    .filter(({ script }) => !fs.existsSync(path.join(PLUGIN_ROOT, "scripts", script)))
    .map(({ event, script }) => `${event}: ${script}`);
  assert.deepEqual(missing, []);
});

// /compact and /clear are built-in CLI commands: the model cannot invoke them
// (SlashCommand/Skill only reach custom commands) and no hook can trigger a
// compaction. A gate that blocks tool use "until /compact runs" therefore always
// ends with the session stopped, waiting for the user to type it — which the
// old compact-gate.mjs did after every unit. Context resets are left to Claude
// Code's own auto-compact; SessionStart restores the hand-off afterwards.
test("wiring: no script blocks tool use pending a /compact the model cannot run", () => {
  const offenders = fs.readdirSync(path.join(PLUGIN_ROOT, "scripts"))
    .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))
    .filter((f) => /compact-required|requireCompact\s*\(/.test(
      fs.readFileSync(path.join(PLUGIN_ROOT, "scripts", f), "utf8")));
  assert.deepEqual(offenders, []);
});

test("wiring: every agent file is referenced by name from at least one command", () => {
  const agentDir = path.join(PLUGIN_ROOT, "agents");
  const agentNames = fs.readdirSync(agentDir).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
  const commandText = walk(path.join(PLUGIN_ROOT, "commands")).filter((f) => f.endsWith(".md"))
    .map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const unreferenced = agentNames.filter((name) => !commandText.includes(`\`${name}\``));
  assert.deepEqual(unreferenced, []);
});

// ARCH-ENGINE-03: a workflow script only orchestrates. No filesystem, shell,
// module loading or clock, and every agent() call carries its result schema
// (ARCH-ENGINE-06) at the call site, where a reviewer can see it.
function agentCalls(src) {
  const calls = [];
  for (const match of src.matchAll(/\bagent\(/g)) {
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < src.length; end++) {
      if (src[end] === "(") depth++;
      else if (src[end] === ")" && --depth === 0) break;
    }
    calls.push(src.slice(match.index, end + 1));
  }
  return calls;
}
function lintWorkflow(src) {
  const banned = [
    [/\bfs\b/, "fs"], [/child_process/, "child_process"], [/\bimport\s*\(/, "import()"],
    [/^\s*import\s/m, "static import"], [/\brequire\s*\(/, "require()"],
    [/Date\.now/, "Date.now"], [/Math\.random/, "Math.random"], [/new\s+Date\b/, "new Date"],
  ];
  const problems = banned.filter(([pattern]) => pattern.test(src)).map(([, name]) => name);
  for (const call of agentCalls(src)) if (!/\bschema\s*:/.test(call)) problems.push(`agent() without schema: ${call.slice(0, 60)}`);
  return problems;
}

test("wiring: every workflows/*.js only orchestrates, and every agent() call passes a schema (ARCH-ENGINE-03)", () => {
  const dir = path.join(PLUGIN_ROOT, "workflows");
  const scripts = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(scripts.includes("run.js"), "the engine's workflow ships");
  for (const file of scripts) {
    const src = fs.readFileSync(path.join(dir, file), "utf8");
    assert.ok(agentCalls(src).length > 0, `${file} dispatches through agent()`);
    assert.deepEqual(lintWorkflow(src), [], file);
  }
});

test("wiring: the workflow lint fails a script that touches the filesystem, the clock, or drops a schema", () => {
  const bad = [
    "import fs from 'node:fs'\nawait agent('x', { schema: S })",
    "const cp = await import('node:child_process')",
    "const t = Date.now()",
    "const r = Math.random()",
    "const d = new Date()",
    "await agent('do it', { label: 'no schema' })",
  ];
  for (const src of bad) assert.notDeepEqual(lintWorkflow(src), [], src);
  assert.deepEqual(lintWorkflow("await agent(brief('a', u), { label: 'x', schema: RESULT })"), []);
});

test("wiring: both engines follow agents/unit-runner.md and fall back to subagent, never silently root (ARCH-ENGINE-01/04)", () => {
  const config = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, "craftsman.config.json"), "utf8"));
  assert.equal(config.execution.engine, "workflow");
  assert.ok(["workflow", "subagent", "root"].includes(config.execution.engine));
  assert.equal(config.execution.unitContextBytes, 122880);
  for (const file of ["commands/_shared-execution.md", "commands/auto.md"]) {
    const text = fs.readFileSync(path.join(PLUGIN_ROOT, file), "utf8");
    assert.match(text, /agents\/unit-runner\.md/, file);
    assert.match(text, /workflows\/run\.js/, file);
    assert.match(text, /`workflow` \(default\)/, file);
    assert.match(text, /Workflow unavailable → `subagent`[^.]*never silently `root`/, file);
  }
});

test("wiring: sync-docs points at _sync-docs-prune, which keeps the archive/prune safeguards (ARCH-DOCS-04/05)", () => {
  const main = fs.readFileSync(path.join(PLUGIN_ROOT, "commands/sync-docs.md"), "utf8");
  const prune = fs.readFileSync(path.join(PLUGIN_ROOT, "commands/_sync-docs-prune.md"), "utf8");
  assert.match(main, /--archive\b.*--prune/);
  assert.match(main, /_sync-docs-prune\.md/);
  assert.match(prune, /--archive/);
  assert.match(prune, /--prune/);
  assert.match(prune, /doc-retire\.mjs/);
  assert.match(prune, /"plan":"docs\/plans\/<slug>\.md"/);
  assert.match(prune, /action `status`, not `lookup`/);
  assert.match(prune, /Dry run first/);
  assert.match(prune, /at most 15 docs/);
  assert.match(prune, /Skip list.*ledger row, a claim or a hand-off/);
  assert.match(prune, /only when the user names it/);
  assert.match(prune, /index heading/);
  assert.match(prune, /`\/goal` or any pre-approval does \*\*not\*\* cover/);
  assert.match(prune, /every round needs the user's explicit confirmation/, "who confirms is part of the safeguard (ARCH-DOCS-04)");
});

test("wiring: trimmed loadable docs stay at or below 95% of their size cap (ARCH-SLIM-06)", () => {
  const caps = {
    "commands/_shared-execution.md": 13500,
    "commands/sync-docs.md": 10000,
    "commands/plan.md": 10000,
    "commands/orchestrate.md": 10000,
    "commands/_architecture.md": 4000,
    "agents/unit-runner.md": 3800,
  };
  for (const [file, cap] of Object.entries(caps)) {
    const size = fs.statSync(path.join(PLUGIN_ROOT, file)).size;
    assert.ok(size <= cap * 0.95, `${file}: ${size} > ${cap * 0.95}`);
  }
});

// 4.0: a hook matcher or allowed-tools entry that names a tool Claude Code no longer has
// never fires (matchers) or is ignored (allowed-tools), so the guard it was meant to be
// silently covers nothing. `Task` is kept: it is the older name of `Agent`, which the
// agent-mode guard still matches for older Claude Code versions.
const CURRENT_TOOLS = new Set([
  "Read", "Glob", "Grep", "Write", "Edit", "NotebookEdit", "Bash", "Task", "Agent", "Workflow", "Skill",
  "AskUserQuestion", "WebFetch", "WebSearch", "EnterWorktree", "ExitWorktree", "TaskCreate", "TaskUpdate",
]);
const isCurrentTool = (name) => CURRENT_TOOLS.has(name) || name.startsWith("mcp__");

test("wiring: every hooks.json matcher token is a current tool name", () => {
  const stale = [];
  for (const [event, entries] of Object.entries(hooksConfig.hooks)) {
    for (const entry of entries) {
      for (const token of String(entry.matcher || "").split("|").filter(Boolean)) {
        if (!isCurrentTool(token)) stale.push(`${event}: ${token}`);
      }
    }
  }
  assert.deepEqual(stale, []);
});

test("wiring: every allowed-tools entry in commands and tools entry in agents is a current tool name", () => {
  const stale = [];
  for (const file of promptFiles) {
    const front = fs.readFileSync(file, "utf8").split(/^---$/m)[1] || "";
    const line = front.split("\n").find((l) => /^(allowed-tools|tools):/.test(l));
    if (!line) continue;
    for (const token of line.replace(/^[a-z-]+:\s*/, "").split(",").map((t) => t.trim()).filter(Boolean)) {
      if (!isCurrentTool(token)) stale.push(`${path.relative(PLUGIN_ROOT, file)}: ${token}`);
    }
  }
  assert.deepEqual(stale, []);
});

test("wiring: no tracked file outside docs/ideas, docs/plans and the changelog names a removed tool", () => {
  const dead = ["Multi" + "Edit", "Slash" + "Command", "Todo" + "Write"];
  const files = spawnSync("git", ["ls-files"], { cwd: PLUGIN_ROOT, encoding: "utf8" }).stdout.split("\n").filter(Boolean)
    .filter((f) => !/^(docs\/ideas\/|docs\/plans\/|CHANGELOG\.md$|scripts\/wiring\.test\.mjs$)/.test(f))
    .filter((f) => fs.existsSync(path.join(PLUGIN_ROOT, f)));
  const offenders = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(PLUGIN_ROOT, f), "utf8");
    for (const name of dead) if (text.includes(name)) offenders.push(`${f}: ${name}`);
  }
  assert.deepEqual(offenders, []);
});

// 5.2: every hook goes through the launcher, so a missing node is loud, never silent.
const allHooks = Object.entries(hooksConfig.hooks).flatMap(([event, entries]) =>
  entries.flatMap((entry) => entry.hooks.map((hook) => ({ event, matcher: entry.matcher, hook }))));

test("wiring: every hooks.json command runs through hooks/run.sh with one existing script", () => {
  const bad = allHooks.filter(({ hook }) => !/^sh "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/run\.sh" scripts\/[A-Za-z0-9_.-]+\.mjs$/.test(hook.command));
  assert.deepEqual(bad.map(({ event, hook }) => `${event}: ${hook.command}`), []);
});

test("wiring: onFailure block is on the pre-guard and agent-mode-guard entries only, never on Stop", () => {
  const blocking = allHooks.filter(({ hook }) => hook.onFailure === "block").map(({ hook }) => hook.command.match(/scripts\/([\w.-]+)/)[1]).sort();
  assert.deepEqual(blocking, ["agent-mode-guard.mjs", "pre-guard.mjs"]);
  assert.deepEqual(allHooks.filter(({ event, hook }) => event === "Stop" && "onFailure" in hook), []);
});

// 9.3: SessionEnd carries the unpushed-work report; ARCH-STATE-07 still forbids SubagentStop.
test("wiring: a SessionEnd hook runs session-end.mjs with no matcher, and there is no SubagentStop", () => {
  const entries = hooksConfig.hooks.SessionEnd || [];
  assert.equal(entries.length, 1);
  assert.equal("matcher" in entries[0], false);
  const [hook] = entries[0].hooks;
  assert.match(hook.command, /run\.sh" scripts\/session-end\.mjs$/);
  assert.equal(hook.timeout, 20);
  assert.equal("SubagentStop" in hooksConfig.hooks, false);
});

// 16.0: the nine internal partials are read by commands, never typed. `user-invocable: false` keeps them out of
// the / menu; `disable-model-invocation: true` (already there) keeps them out of the model's skill list.
function frontmatterOf(file) {
  const block = fs.readFileSync(file, "utf8").split(/^---$/m)[1] || "";
  return Object.fromEntries(block.split("\n").map((l) => /^([a-z-]+):\s*(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
}
const partials = fs.readdirSync(path.join(PLUGIN_ROOT, "commands")).filter((f) => /^_.*\.md$/.test(f));

test("wiring: every commands/_*.md partial is user-invocable: false and disable-model-invocation: true", () => {
  assert.ok(partials.length >= 9, `found ${partials.length} partials`);
  const bad = partials.filter((f) => {
    const fm = frontmatterOf(path.join(PLUGIN_ROOT, "commands", f));
    return fm["user-invocable"] !== "false" || fm["disable-model-invocation"] !== "true";
  });
  assert.deepEqual(bad, []);
});

test("wiring: no real command is hidden from the / menu", () => {
  const hidden = fs.readdirSync(path.join(PLUGIN_ROOT, "commands")).filter((f) => f.endsWith(".md") && !f.startsWith("_"))
    .filter((f) => frontmatterOf(path.join(PLUGIN_ROOT, "commands", f))["user-invocable"] === "false");
  assert.deepEqual(hidden, []);
});

test("wiring: a command that reads a partial still names it by its real path", () => {
  const text = promptFiles.filter((f) => !path.basename(f).startsWith("_")).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  for (const f of ["_shared-machinery.md", "_shared-execution.md", "_architecture.md"]) assert.ok(text.includes(f), `${f} is still referenced`);
});

// 18.0: one root-only instruction story. The default (every "delegate" is a brief you run yourself) is stated once
// per reading context, the subagent path is its stated alternative, and nothing dispatches an agent that mode blocks.
const read = (rel) => fs.readFileSync(path.join(PLUGIN_ROOT, rel), "utf8");
const relOf = (file) => path.relative(PLUGIN_ROOT, file).split(path.sep).join("/");
const EXCEPTION_AGENTS = ["plan-strategist", "scrutineer", "idea-critic", "architect-analyst"];

test("wiring: no command dispatches an agent through Task unless it is a named root-only exception or states the subagents path", () => {
  const offenders = [];
  for (const file of promptFiles.filter((f) => relOf(f).startsWith("commands/"))) {
    read(relOf(file)).split("\n").forEach((line, i) => {
      if (!/via Task|subagent_type: "/.test(line)) return;
      if (EXCEPTION_AGENTS.some((agent) => line.includes(agent)) || /agentMode|subagents|root-only/.test(line)) return;
      offenders.push(`${relOf(file)}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("wiring: the root-only default and its subagents alternative are each stated once in the two docs commands read", () => {
  for (const doc of ["commands/_shared-machinery.md", "commands/_shared-analysis.md"]) {
    const text = read(doc);
    assert.equal(text.match(/default `root-only`/gi)?.length, 1, `${doc}: the default is stated once`);
    assert.equal(text.match(/`agentMode: "subagents"`|`execution\.agentMode: "subagents"`|only `agentMode: "subagents"`/g)?.length, 1, `${doc}: the alternative is stated once`);
  }
});

test("wiring: /plan points at the Agent mode section of a doc it actually reads", () => {
  const line = read("commands/plan.md").split("\n").find((l) => /Agent mode/.test(l));
  assert.ok(line, "plan.md names the Agent mode rule");
  assert.match(line, /_shared-analysis\.md/);
  assert.doesNotMatch(line, /_shared-machinery\.md/, "plan.md never loads _shared-machinery.md");
});

test("wiring: unit-runner and implementer agree on who commits", () => {
  const implementer = read("agents/implementer.md");
  const runner = read("agents/unit-runner.md");
  assert.match(implementer, /Never run `git commit`/);
  assert.match(implementer, /the unit-runner commits/);
  assert.match(runner, /implementer never commits/);
  assert.match(runner, /Commit in `<worktree_path>`/);
  assert.match(read("commands/_shared-execution.md"), /it never commits/);
});

test("wiring: the review-routing criteria exist once, in agents/review-router.md, and the commands point to it", () => {
  const holders = promptFiles.filter((f) => /~?120 (changed )?lines/.test(fs.readFileSync(f, "utf8"))).map(relOf);
  assert.deepEqual(holders, ["agents/review-router.md"]);
  for (const cmd of ["commands/_shared-execution.md", "commands/scrutinise.md"]) assert.match(read(cmd), /agents\/review-router\.md/, cmd);
});

// 23.0: a question for the user goes through the AskUserQuestion prompt, not prose. One rule in the shared
// machinery states it; every command that asks lists the tool and points at the rule. Unattended runs keep
// their contract: they PARK instead of asking mid-run (ARCH-AUTO-02, ARCH-ENGINE-07).
const ASKING_COMMANDS = ["plan", "orchestrate", "merge", "sync-docs", "instruction", "account-switch", "idea", "architect", "init", "builtin-check", "auto"];
const allowedToolsOf = (name) => (read(`commands/${name}.md`).split(/^---$/m)[1] || "").split("\n").find((l) => l.startsWith("allowed-tools:")) || "";
const realCommands = fs.readdirSync(path.join(PLUGIN_ROOT, "commands")).filter((f) => f.endsWith(".md") && !f.startsWith("_")).map((f) => f.replace(/\.md$/, ""));

test("wiring: the ask-through-the-prompt rule is stated once, in _shared-machinery.md", () => {
  const holders = promptFiles.filter((f) => /AskUserQuestion`? \(batched, 2-4 options, the recommended one first\)/.test(fs.readFileSync(f, "utf8"))).map(relOf);
  assert.deepEqual(holders, ["commands/_shared-machinery.md"]);
  assert.match(read("commands/_shared-machinery.md"), /Prose questions are for unattended runs[^.]*PARK[^.]*ARCH-ENGINE-07/);
});

test("wiring: every command that asks the user lists AskUserQuestion and points at the shared rule", () => {
  const bad = ASKING_COMMANDS.filter((name) => !/\bAskUserQuestion\b/.test(allowedToolsOf(name)) || !/AskUserQuestion/.test(read(`commands/${name}.md`).split(/^---$/m).slice(2).join("---")));
  assert.deepEqual(bad, []);
  for (const name of ["plan", "orchestrate", "merge", "sync-docs", "instruction", "account-switch"]) {
    assert.match(read(`commands/${name}.md`), /_shared-machinery\.md/, `${name} points at the rule`);
  }
});

test("wiring: a command whose body uses AskUserQuestion lists it, and a command that stops to ask is on the asking list", () => {
  const unlisted = realCommands.filter((name) => /AskUserQuestion/.test(read(`commands/${name}.md`).split(/^---$/m).slice(2).join("---")) && !/\bAskUserQuestion\b/.test(allowedToolsOf(name)));
  assert.deepEqual(unlisted, []);
  const asks = realCommands.filter((name) => /\bstop and ask\b|\bSTOP for confirmation\b|\bWAIT for approval\b|\bask which\b/i.test(read(`commands/${name}.md`)));
  assert.deepEqual(asks.filter((name) => !ASKING_COMMANDS.includes(name)), []);
});

test("wiring: unattended paths still PARK instead of asking mid-run", () => {
  const auto = read("commands/auto.md");
  assert.match(auto, /Never default an open decision/);
  assert.match(auto, /PARKED row/);
  assert.match(auto, /Questions first and last; the middle is unattended/);
  assert.match(read("commands/_shared-execution.md"), /PARK/);
  assert.match(read("commands/_shared-execution.md"), /Max 2 retries[^.]*PARK/);
});

// ARCH-PLAN-07: no fourth profile file.
export const PROFILE_FILE = /^(?:craftsman\.profile\.[^/]*|\.claude\/profile\.[^/]*|(?:docs\/)?profile\.(?:json|md|yaml))$/;

test("no fourth profile file is tracked (ARCH-PLAN-07)", () => {
  const ls = spawnSync("git", ["ls-files"], { cwd: PLUGIN_ROOT, encoding: "utf8" });
  assert.equal(ls.status, 0);
  assert.deepEqual(ls.stdout.split("\n").filter((f) => PROFILE_FILE.test(f)), []);
});

test("the profile-file check fails on a temp repo holding one", () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || "/tmp"), "prof-"));
  const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  for (const f of ["craftsman.profile.json", ".claude/profile.md", "profile.yaml", "docs/profile.json"]) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), "x");
  }
  fs.writeFileSync(path.join(dir, "README.md"), "x");
  git("add", "-A");
  const hits = git("ls-files").stdout.split("\n").filter((f) => PROFILE_FILE.test(f));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(hits.length, 4);
});

// followup-auto-flow-friction F-run1: inside a workflow every unit shares the root session id, so a stopped unit's scope
// must be released by the same calls the engine's briefs feed. A scope activated without its worktree_path is the session
// scope every unit shares; a stop path with no release leaves the unit's scope to the next unit (ARCH-STATE-03).
test("wiring: the unit-runner protocol and the engine use the same scope activation and release calls (F-run1)", () => {
  const runner = read("agents/unit-runner.md");
  const engine = read("workflows/run.js");
  const calls = runner.split("\n").flatMap((line) => line.match(/`S scope` `\{[^`]*\}`/g) || []);
  const activation = calls.filter((c) => !/action:/.test(c));
  assert.equal(activation.length, 1, "one activation call");
  assert.match(activation[0], /\{session_id, plan, unit, project, worktree_path, arch, scope\}/, "activation carries the worktree_path");
  const release = calls.filter((c) => /action:"release"/.test(c));
  assert.equal(release.length, 1, "one release call, named by every stop path");
  assert.match(release[0], /\{action:"release", session_id, project, plan, unit, worktree_path\}/, "release names the unit and its worktree");
  const section = (name) => runner.split(/^## /m).find((s) => s.startsWith(name)) || "";
  assert.match(section("block"), /as park step 2/i, "block releases as park does");
  // S1: a dead runner has no path, so a by-unit refusal names the worktree and the stop role commits wip: there itself
  assert.match(section("park"), /\(no path: by unit; refused naming a worktree: commit `wip:` there, release again\)/, "park step 2 recovers a by-unit refusal");
  const land2 = section("land").split("\n").find((l) => l.startsWith("2. ")) || "";
  assert.match(land2, /`S scope` release call of park step 2/, "land step 2 names the release call");
  assert.doesNotMatch(land2, /wip:|cleanup/, "land step 2 is the release call only");
  const features = read("commands/_features.md");
  assert.match(features, /`S scope` release `\{action:"release", session_id, project, plan, unit, worktree_path\}` \(no path: by unit[;)]/, "_features.md release call carries plan, unit and the by-unit fallback");
  assert.match(features, /\(no path: by unit; refused naming a worktree: commit `wip:` there, release again\)/, "_features.md release call recovers a by-unit refusal as park step 2 does");
  // S6: ARCH-LAND-15 makes the wave worktree short-lived; the runner text says so on the wave-unit line
  const waveLine = features.split("\n").find((l) => l.startsWith("- Wave unit")) || "";
  assert.match(waveLine, /short-lived/, "_features.md wave-unit line says the wave worktree is short-lived (ARCH-LAND-15)");
  // the engine feeds every stopping role the worktree_path and, through the common brief, plan and unit
  assert.match(engine, /`plan: \$\{args\.plan\}`/);
  assert.match(engine, /`unit: \$\{u\.unit\}`/);
  for (const role of ["park", "block"]) assert.match(engine, new RegExp(`run\\('${role}', u, 'Land',\\s*\`reason: \\$\\{result\\.evidence\\}\\\\nworktree_path: \\$\\{result\\.worktree_path \\|\\| ''\\}`), `${role} brief names the worktree_path`);
  assert.match(engine, /run\('land', u, 'Land', `worktree_path: \$\{out\.worktree_path\}`\)/);
  assert.match(engine, /block\(dead\(u, 'pipeline'\), u\)/, "a runner that returned nothing still reaches block");
});
