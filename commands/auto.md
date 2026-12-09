---
description: One entry for the whole loop: ask up front, run unattended under /goal, ask again, land.
argument-hint: "<idea-slug | plan-slug | request> [--level epic|story|feature|unit] [--feature <id>]"
model: sonnet
allowed-tools: Bash, Read, Write, Edit, Glob, Grep, AskUserQuestion, Skill
---

# Auto — ask, run, ask again, land

Target: `$ARGUMENTS`; for `--level`/`--feature` read `commands/_features.md` § levels and flags. Questions first and last; the middle is unattended (ARCH-AUTO-01).

**Git authority.** Invoking `/craftsman:auto` is standing approval to commit, branch, merge base in, push, land and clean up this run's own branches and worktrees; base, PR and external posts wait for approval (ARCH-LAND-28). **Limits:** never `--force`/`-f`/`+refspec` on push, `reset --hard` or `worktree remove --force`; no history rewrite (filter-repo, rebasing pushed work); `--force-with-lease` only to this run's own branch (ARCH-LAND-31). `pre-guard.mjs` blocks what it reads. A conflict, rejected push or failed auto-merge PARKs the unit (ARCH-LAND-06).

## Phase A — Ask

Run each stage not yet run, in order. Unknown slug → `tracker.mjs lookup` before treating it as new. `/idea <request>` (no idea doc) → `/architect <slug>` (idea not `architected` while it touches a governed area) → `/plan <slug>` (no plan doc). Collect their open decisions; ask them all now with `AskUserQuestion`, before Phase B.

**Never default an open decision** (ARCH-AUTO-02). A default is allowed only for a conventional choice the repo already settles (naming, layout, test placement); say which. Record each answer where its stage keeps it.

## Phase B — Run

1. Compose the `/goal` exactly as `commands/instruction.md` Phase 2 does for this slug (a plan exists → start at `/craftsman:orchestrate`), keeping its evidence, BLOCKED ON USER, parked-rows clauses and ≤ 4,000 characters by `wc -c` (ARCH-AUTO-04).
   **Engine** (`execution.engine`, ARCH-ENGINE-12): `workflow` (default) → `craftsman:run` (`workflows/run.js`), args via `run-args.mjs`; Workflow unavailable → `subagent`: one `unit-runner` per unit via Agent, granted by this invocation (ARCH-AUTO-06), never silently `root`; `root` only when configured. All follow `agents/unit-runner.md` (ARCH-ENGINE-04). Runners hold no credentials; network steps run in root (`_network.md`, ARCH-LAND-19).
2. **Turn cap per pass:** size it from the rows still open for the slug with instruction.md's bands — ≤ 1 row QUICK 20 · 2–3 MEDIUM 50 · 4–7 LONG 100 · ≥ 8 EXTRA LONG 180 — fresh on every pass (ARCH-AUTO-05).
3. Save it to `.craftsman/instructions/<slug>.goal.txt`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/goal-token.mjs" <path>`, end the turn. The mod (`hooks/register.js`) launches a goal file so recorded at turn end: `/goal` via `command.run`, else the directive via `prompt.submit`, else it asks to type `/craftsman:auto-go` (ARCH-MOD-02).
4. **Fallback:** where the mod cannot launch (`-p`, `disableAllHooks`, no mod support), print the paste-ready goal in a fenced block with its path and character count, as `/craftsman:instruction` does, and stop (ARCH-AUTO-07).
5. Phase B ends at the verification point; see `commands/_approval.md`.

## Phase C — Ask again

When the goal ends, first end the marker: `printf '%s' '{"session_id":"<id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/auto-end.mjs"` (ARCH-AUTO-10); `ended:false` while `tracker.mjs` still refuses `origin` means stop and report. Then build the round from the ledger, not from memory: `tracker.mjs` `status` for the slug (view: `.craftsman/runs/<slug>.json`, ARCH-TRACKER-01). Every autonomous PARKED row carries `decision {question, options[], recommended?}` (ARCH-TRACKER-03) — a unit's open question or a landing park (conflict, ff-only, rejected push, auto-merge; ARCH-LAND-06). Gather in one consolidated `AskUserQuestion` round: each PARKED row's decision, asked with its own question and options and its `recommended` marked; each `/craftsman:scrutinise` finding needing a judgement call; and the rows still open. A PARKED row without a decision → ask what it needs; never guess. Apply answers (plan amendment, `tracker.mjs` unpark with the answer as evidence, re-scope).

## Finish

End **every** run by printing `tracker.mjs outcome <slug>`'s line first, then the remaining rows (id, status, decision/blocker), follow-ups counted apart, and prompting to continue: every next pass starts with `/craftsman:auto <slug>`, which writes the marker again, never straight at Phase B (ARCH-AUTO-03).
