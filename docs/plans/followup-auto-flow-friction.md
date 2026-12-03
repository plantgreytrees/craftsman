---
slug: followup-auto-flow-friction
goal: An unattended /craftsman:auto run no longer strands or deletes a unit's worktree, refuses a harmless release, or loses its goal to a rule the owner superseded mid-run.
level: feature
children: []
priority: P1
classification: in-scope — follow-ups 1-4 of investigate-auto-flow-friction (F-run1, F-run2 + R2-2, F-run3, goal deadlock), recorded 2026-11-25/26
tracker_rows: [f3-release-nonworktree, f2a-prepare-registered, f2b-sweep-keep, f1-park-scope-collision, g1-goal-superseded]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: skipped(decomposition given by the follow-up list; one unit per file boundary)
coverage:
  contract:      N/A(no exported signature changes; refuseDirtyWorktree stays module-private, repo-exec prepare keeps its result shape, sweep() gains one optional `keep` array)
  data:          2.1 (a prepared worktree is registered with git before it is reused)
  config:        N/A(no config key)
  security:      3.1 (the Stop sweep never deletes a worktree this session is still building in; ARCH-SAFETY-07), 1.1 (a non-worktree directory is never judged by its parent checkout)
  tests:         1.2, 2.2, 3.2, 4.1, 5.2 (each RED on the old code)
  observability: 3.1 (the sweep logs the worktrees it kept for the session)
  interface:     5.1 (/goal evidence clause)
  docs:          cite: re-points only, by the unit whose edit shifts them; no rule text changes
  rollback:      revert each unit's merge commit; message, filter and ordering changes only
  changelog:     N/A(internal /auto friction fixes; the Unreleased entry for the friction work already covers the surface)
units:
  - id: 1
    scope_id: f3-release-nonworktree
    project: .
    depends_on: []
    module: scope release dirtiness check
    language: javascript
    security: normal
    scope:
      read: [scripts/scope.mjs, scripts/scope.test.mjs]
      docs: [docs/architecture/state.rules.md]
      write: [scripts/scope.mjs, scripts/scope.test.mjs, docs/architecture/state.rules.md]   # rules doc: cite: line ranges into scope.mjs only
    arch: [ARCH-STATE-03, ARCH-STATE-06, ARCH-STATE-18]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 2
    scope_id: f2a-prepare-registered
    project: .
    depends_on: [f3-release-nonworktree]   # serialized: one unit at a time under one session scope
    module: repo-exec prepare registration
    language: javascript
    security: high
    scope:
      read: [scripts/repo-exec.mjs]   # repo-exec.test.mjs: grep -n prepare and read by range
      docs: [docs/architecture/landing.rules.md]
      write: [scripts/repo-exec.mjs, scripts/repo-exec.test.mjs, docs/architecture/landing.rules.md]   # rules doc: cite: line ranges into repo-exec.mjs only
    arch: [ARCH-LAND-13]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 3
    scope_id: f2b-sweep-keep
    project: .
    depends_on: [f2a-prepare-registered]
    module: Stop sweep keep list
    language: javascript
    security: high
    scope:
      read: [scripts/worktree-sweep.mjs]   # stop-gate.mjs ~50 KB, stop-gate.test.mjs ~55 KB, worktree-sweep.test.mjs: grep -n sweep / inFlight / background_tasks / readSessionWorktrees and read by range
      docs: [docs/architecture/state.rules.md, docs/architecture/safety.rules.md, docs/architecture/landing.rules.md]
      write: [scripts/stop-gate.mjs, scripts/stop-gate.test.mjs, scripts/worktree-sweep.mjs, scripts/worktree-sweep.test.mjs, docs/architecture/state.rules.md, docs/architecture/safety.rules.md, docs/architecture/landing.rules.md]   # rules docs: cite: line ranges only
    arch: [ARCH-SAFETY-07, ARCH-STATE-23, ARCH-STATE-08, ARCH-LAND-09]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 4
    scope_id: f1-park-scope-collision
    project: .
    depends_on: [f2b-sweep-keep]
    module: unit-to-unit scope hand-over after a park or block
    language: javascript
    security: high
    scope:
      read: [workflows/run.js, agents/unit-runner.md, scripts/scope.mjs, scripts/scope.test.mjs, scripts/wiring.test.mjs]
      docs: [docs/architecture/engine.rules.md, docs/architecture/state.rules.md, docs/architecture/slim.rules.md]
      write: [workflows/run.js, agents/unit-runner.md, scripts/scope.mjs, scripts/scope.test.mjs, scripts/wiring.test.mjs, docs/architecture/engine.rules.md, docs/architecture/state.rules.md]   # rules docs: cite: line ranges only
    arch: [ARCH-STATE-03, ARCH-ENGINE-04, ARCH-ENGINE-07, ARCH-ENGINE-17, ARCH-SLIM-17]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [doc-size-policy], mcp: [] }
  - id: 5
    scope_id: g1-goal-superseded
    project: .
    depends_on: [f1-park-scope-collision]
    module: /goal template evidence clause
    language: markdown
    security: normal
    scope:
      read: [commands/instruction.md, scripts/auto-command.test.mjs, scripts/doc-size-policy.mjs]
      docs: [docs/architecture/auto.rules.md, docs/architecture/slim.rules.md, docs/architecture/plan.rules.md]
      write: [commands/instruction.md, scripts/auto-command.test.mjs]
    arch: [ARCH-AUTO-04, ARCH-SLIM-17, ARCH-PLAN-06]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [doc-size-policy], mcp: [] }
---

# followup-auto-flow-friction

Follow-ups to `investigate-auto-flow-friction` (merged a8b3a2f). Four fixes the unattended run kept tripping over, in five units (the worktree fix is split in two to fit one unit's context), chained serially because a run holds one session scope (F-run1 is itself one of them).

## Scope Steps (executable core)

### Step 1 — f3-release-nonworktree (., javascript, normal) — F-run3
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development

- [ ] 1.1 `scripts/scope.mjs` `refuseDirtyWorktree` (≈:215-227): before reading `git status`, require `git -C <w> rev-parse --show-toplevel` to resolve (realpath) to `<w>`. A directory that is not itself a worktree root (an empty or plain directory inside the main checkout, which today reads the parent's status) is not judged dirty by its parent: release proceeds. A readable worktree with real changes is still refused, and an unreadable path keeps its "not a readable git worktree" refusal → accept: 1.2.
- [ ] 1.2 `scripts/scope.test.mjs`, each RED on the old code: (a) a plain directory under a dirty main checkout → release exits 0; (b) a registered worktree with an uncommitted file → release still exits 2 with "uncommitted changes"; (c) a path that is not a git directory at all → release exits 2 with the "not a readable git worktree" text, unchanged → accept: (a) fails before the edit, all three pass after.
- [ ] 1.3 Re-point every `cite:` into `scripts/scope.mjs` this edit shifts (state.rules.md); change no rule text → accept: `node scripts/arch-check.mjs lint` and `node --test scripts/safety-cites.test.mjs` PASS.

### Step 2 — f2a-prepare-registered (., javascript, high) — F-run2
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: f3-release-nonworktree

- [ ] 2.1 `scripts/repo-exec.mjs` `prepare` (≈:296-300): an existing path counts as the unit's worktree only when `git worktree list --porcelain` registers it. An unregistered directory that is empty or holds only `.craftsman/` state is removed and the worktree added in its place; any other unregistered directory is an error naming it (never reused, never deleted) → accept: 2.2.
- [ ] 2.2 `scripts/repo-exec.test.mjs`, RED on the old code: (a) prepare over an empty unregistered directory registers a worktree there; (b) prepare over a directory holding only `.craftsman/sessions/x/secrets-scanned` does the same; (c) prepare over an unregistered directory with another file errors and leaves it untouched; (d) prepare over a registered worktree on the right branch still reattaches (`reattached: true`).
- [ ] 2.3 Re-point every `cite:` into `scripts/repo-exec.mjs` this edit shifts (landing rules); change no rule text → accept: lint and `safety-cites.test.mjs` PASS.

### Step 3 — f2b-sweep-keep (., javascript, high) — R2-2
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: f2a-prepare-registered

The Stop sweep runs before `inFlight` is computed, so it can remove a worktree that is merged (a fresh branch equals base), clean and unlocked while its implementer is only starting.

- [ ] 3.1 `scripts/worktree-sweep.mjs` `sweep(root, { ..., keep })`: an optional `keep` array of absolute worktree paths; a listed path is skipped with `keep_reason` "in use by this session" (ARCH-SAFETY-07: evidence-based, reversible, never forced). `scripts/stop-gate.mjs` (≈:47-52) computes `inFlight` before the sweep and, while it is non-empty, passes `readSessionWorktrees(input, context)` as `keep`; with nothing in flight the sweep is unchanged. Log the kept paths on the existing `stop-worktree-swept` event, or one `stop-worktree-kept` event → accept: 3.2.
- [ ] 3.2 `scripts/worktree-sweep.test.mjs` + `scripts/stop-gate.test.mjs`, RED on the old code: (a) `sweep` with `keep: [path]` leaves a merged, clean, unlocked worktree in place and reports the keep reason; (b) Stop with one in-flight workflow in `background_tasks` and a session-ledger worktree that is merged and clean removes nothing; (c) the same Stop with nothing in flight still sweeps it (unchanged).
- [ ] 3.3 Re-point every `cite:` into `scripts/stop-gate.mjs` and `scripts/worktree-sweep.mjs` this edit shifts (state, safety, landing rules); change no rule text. If a reviewer finds 3.1 amends ARCH-STATE-23's text rather than fitting it, PARK with decision {question, options[]} and route to /craftsman:architect → accept: lint and `safety-cites.test.mjs` PASS.

### Step 4 — f1-park-scope-collision (., javascript, high) — F-run1
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development · guards doc-size-policy
Depends on: f2b-sweep-keep

Observed 2026-11-25: after s1 stopped, s4 (no dependency on it) started under the same root session_id and s4's commit was refused because s1's scope was still the active one. Today's engine runs a group's units one at a time (waves only with `planning.featureBranches` and `execution.maxSubagents ≥ 2`, ARCH-ENGINE-16, both dark here), and a park releases its scope (`agents/unit-runner.md` park step 2), so the cause is not yet proven. Reproduce first.

- [ ] 4.1 Write the smallest RED test that shows a unit's scope surviving into the next independent unit: drive `scope.mjs` activate/release as `agents/unit-runner.md` orders them for a unit that PARKs (and one that BLOCKs, and one whose runner returns nothing), then activate a second unit's scope, then let pre-guard/commit paths read the active scope. The first layer that fails is the cause: an activation without a `worktree_path` (the session-scope fallback shared by both units, ARCH-STATE-03), a missing release on a path (`block()` in `workflows/run.js` ≈:149-155, the `dead()` path ≈:111), or a release refused by F-run3 (fixed in step 1). If no layer reproduces it, PARK this unit with decision {question: "F-run1 does not reproduce; how should it proceed?", options: ["close as unreproducible, keep the test as a guard", "add a session-wide scope-clear before each dispatch"], recommended: first} instead of guessing → accept: a named failing test, or the PARK with that decision.
- [ ] 4.2 Fix at the layer 4.1 names, smallest change first: (a) every `scope.mjs` activation in `agents/unit-runner.md` passes the `worktree_path` returned by prepare, so no unit uses the shared session scope; (b) every path that stops a unit (park, block, dead, no-output) releases the unit's scope before the engine dispatches the next; (c) only if neither holds, `workflows/run.js` releases the previous unit's worktree-keyed scope before `oneUnit`. No serial-only workaround that hides the cause → accept: 4.1's test is GREEN and fails on the old code.
- [ ] 4.3 `scripts/wiring.test.mjs`: the unit-runner protocol text and the workflow reference the same activation and release calls (RED if one drops `worktree_path` or the release) → accept: RED then green.
- [ ] 4.4 `agents/unit-runner.md` is size-capped: pay for any added bytes in-file, no cap rise → accept: `node scripts/doc-size-policy.mjs` PASS.
- [ ] 4.5 Re-point every `cite:` into `workflows/run.js` and `scripts/scope.mjs` this edit shifts (engine, state rules); change no rule text → accept: lint and `safety-cites.test.mjs` PASS.

### Step 5 — g1-goal-superseded (., markdown, normal) — goal deadlock
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development · guards doc-size-policy
Depends on: f1-park-scope-collision

Seen live 2026-11-25: a `/goal` listed ARCH-STATE-04 as must-HOLD; the owner superseded it mid-run (ARCH-STATE-23), every other condition was met, and the Stop hook looped because the evidence clause could not be satisfied.

- [ ] 5.1 `commands/instruction.md` template, the `(A)` evidence clause: a listed rule the owner superseded by a recorded decision during the run counts as met when the printed report names its successor id and the successor HOLDS; a rule still `decided` and not HOLDS, or VIOLATED, never counts. The contract line "never edit a rule to fit" stays. Pay the bytes in-file → accept: `node scripts/doc-size-policy.mjs` PASS, no cap rise.
- [ ] 5.2 `scripts/auto-command.test.mjs`, RED on the old template: the template's evidence clause contains the superseded-by-successor wording and still contains `none VIOLATED` and `never edit a rule to fit` → accept: RED then green; the 4,000-character goal limit test still passes.

## Follow-ups (flagged, not driven)

- R2-1 `stop-gate.mjs:144-145`: drop the HEAD fallback for every keep_reason once a base ref exists (ARCH-SAFETY-07).
- R2-3 `core.mjs:1275-1283`: `bindingAcceptance`'s `held` option is dead; remove it or move the plan-keyed hold into it.
- R2-4 `account-switch.mjs:513-516`: same recomputed-key binding unlink s2 fixed.
- R2-5 `stop-gate.mjs:116-121,145`: no test reaches `mainCheckout()`.
- R2-6 `stop-gate.test.mjs:709`: stale test title.
- S2 IN_PROGRESS→BLOCKED with any evidence releases a unit's lines from the Stop gate: needs an ARCH-TRACKER-16 decision via /craftsman:architect first.
- Superseded rule ids still cited in comments (ARCH-SAFETY-05, LAND-05, AUTO-06, DOCS-10, STATE-12, STATE-13): one comment-only sweep.

## Verification background

CONSUMERS:
- `refuseDirtyWorktree` (module-private) → scope.mjs:142 release path only; callers of `scope.mjs release`: agents/unit-runner.md:27,33,38, workflows/run.js park/block, scripts/stop-gate.mjs binding clear
- `repo-exec prepare` → agents/unit-runner.md prepare step; workflows/run.js (reattached flag); scripts/repo-exec.test.mjs
- `sweep(root, opts)` → scripts/stop-gate.mjs:47-52, scripts/repo-exec.mjs cleanup, scripts/worktree-sweep.test.mjs (`keep` is optional; every existing caller is unchanged)
- `readSessionWorktrees` → scripts/lib/core.mjs:464 (read-only use; no change)
- /goal template evidence clause → commands/instruction.md Phase 2 block; scripts/auto-command.test.mjs; commands/auto.md (composes the goal from instruction.md, unchanged)
