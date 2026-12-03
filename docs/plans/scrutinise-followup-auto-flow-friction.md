---
slug: scrutinise-followup-auto-flow-friction
goal: A unit whose runner died still hands over a clean scope, the /goal and unit-runner texts say exactly what to run, the sweep's keep list survives symlinked roots, and every rule cite into repo-exec.mjs points at its code again.
level: feature
parent: followup-auto-flow-friction
children: []
priority: P1
classification: in-scope — /craftsman:scrutinise round 1, 2026-11-26 (isolated scrutineer, main @64ee820): 0 Critical, 3 Warning, 8 Suggestion, 0 Disputed; criteria 1-3, 5-10 MET, 4 and 11 UNMET (stale repo-exec.mjs cites)
tracker_rows: [s1-dead-runner-release, s2-instruction-restore, s3-sweep-realpath, s4-repoexec-cites, s5-arch-cites]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: skipped(decomposition given by the scrutineer's findings, one unit per file boundary)
coverage:
  contract:      1.1 (release-by-unit reports the resolved worktree_path on success and refusal; additive field)
  data:          N/A(no stored data changes)
  config:        N/A(no config key)
  security:      3.1 (sweep keep match by realpath, ARCH-SAFETY-07), 1.3 (a registered worktree with no readable .git keeps its refusal)
  tests:         1.4, 2.2, 3.2, 3.3 (each RED on the old code)
  observability: 1.1 (refusal names the worktree)
  interface:     1.2 (unit-runner park/land text), 1.5 (_features.md release call), 2.1 (/instruction text)
  docs:          4.1 cite-only re-points (ARCH-TRACKER-08, ARCH-STATE-25), sequenced last
  rollback:      revert each unit's merge commit
  round_2:       5.1 cite-only (ARCH-AUTO-11, ARCH-SAFETY-06/07/10, ARCH-STATE-23); round-2 code suggestions are follow-ups
units:
  - id: 1
    scope_id: s1-dead-runner-release
    project: .
    depends_on: []
    module: by-unit release of a dead runner's dirty worktree; protocol text
    language: javascript
    security: high
    scope:
      read: [agents/unit-runner.md, scripts/scope.mjs, scripts/scope.test.mjs, scripts/wiring.test.mjs, commands/_features.md]
      docs: [docs/architecture/engine.rules.md, docs/architecture/state.rules.md, docs/architecture/slim.rules.md]
      write: [agents/unit-runner.md, scripts/scope.mjs, scripts/scope.test.mjs, scripts/wiring.test.mjs, commands/_features.md, docs/architecture/engine.rules.md, docs/architecture/state.rules.md]   # rules docs: cite: line ranges only
    arch: [ARCH-STATE-03, ARCH-ENGINE-04, ARCH-ENGINE-17, ARCH-SLIM-17]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [doc-size-policy], mcp: [] }
  - id: 2
    scope_id: s2-instruction-restore
    project: .
    depends_on: [s1-dead-runner-release]
    module: /instruction text restored
    language: markdown
    security: normal
    scope:
      read: [commands/instruction.md, scripts/auto-command.test.mjs, scripts/doc-size-policy.mjs]
      docs: [docs/architecture/auto.rules.md, docs/architecture/slim.rules.md, docs/architecture/plan.rules.md]
      write: [commands/instruction.md, scripts/auto-command.test.mjs]
    arch: [ARCH-AUTO-04, ARCH-SLIM-17, ARCH-PLAN-06]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [doc-size-policy], mcp: [] }
  - id: 3
    scope_id: s3-sweep-realpath
    project: .
    depends_on: [s2-instruction-restore]
    module: sweep keep by realpath; prepare test assertion
    language: javascript
    security: high
    scope:
      read: [scripts/worktree-sweep.mjs, scripts/worktree-sweep.test.mjs]   # repo-exec.test.mjs: grep -n "registered" and read by range
      docs: [docs/architecture/safety.rules.md, docs/architecture/state.rules.md, docs/architecture/landing.rules.md]
      write: [scripts/worktree-sweep.mjs, scripts/worktree-sweep.test.mjs, scripts/repo-exec.test.mjs, docs/architecture/safety.rules.md, docs/architecture/state.rules.md, docs/architecture/landing.rules.md]   # rules docs: cite: line ranges only
    arch: [ARCH-SAFETY-07, ARCH-STATE-23, ARCH-LAND-13]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 4
    scope_id: s4-repoexec-cites
    project: .
    depends_on: [s3-sweep-realpath]
    module: rule cites into repo-exec.mjs (cite-only)
    language: markdown
    security: normal
    scope:
      read: [scripts/repo-exec.mjs]
      docs: [docs/architecture/tracker.rules.md, docs/architecture/state.rules.md, docs/architecture/landing.rules.md]
      write: [docs/architecture/tracker.rules.md, docs/architecture/state.rules.md, docs/architecture/landing.rules.md]   # cite: line ranges only, no rule text
    arch: [ARCH-TRACKER-08, ARCH-STATE-25, ARCH-LAND-13]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [], mcp: [] }
  - id: 5
    scope_id: s5-arch-cites
    project: .
    depends_on: [s4-repoexec-cites]
    module: rule cites into scope.mjs, stop-gate.mjs, worktree-sweep.mjs (cite-only)
    language: markdown
    security: normal
    scope:
      read: [scripts/scope.mjs, scripts/worktree-sweep.mjs]   # stop-gate.mjs: read by range (sed -n 40,100p)
      docs: [docs/architecture/auto.rules.md, docs/architecture/safety.rules.md, docs/architecture/state.rules.md]
      write: [docs/architecture/auto.rules.md, docs/architecture/safety.rules.md, docs/architecture/state.rules.md]   # cite: suffixes only, no rule text
    arch: [ARCH-AUTO-11, ARCH-SAFETY-07, ARCH-STATE-23]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [], mcp: [] }
---

# scrutinise-followup-auto-flow-friction

Fixes from `/craftsman:scrutinise followup-auto-flow-friction` round 1 (main @64ee820). Units chained serially; the cite-only unit runs last so it sees every line shift.

## Scope Steps (executable core)

### Step 1 — s1-dead-runner-release (., javascript, high) — W1, S1, S2, S5
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development · guards doc-size-policy

- [ ] 1.1 `scripts/scope.mjs` release by unit (≈:141, :233-244): print the resolved `worktree_path` on success and in the refusal (stderr already names it; add it to the JSON/stdout the runner reads), so a runner that had no path learns where to commit → accept: 1.4(a).
- [ ] 1.2 `agents/unit-runner.md`: park step 2 says that a by-unit release refused for a named dirty worktree means commit `wip:` in that worktree, then release again; land step 2 names only the `S scope` release call (no `wip:`, no cleanup) instead of "as park step 2". Pay bytes in-file → accept: doc-size-policy PASS, no cap rise.
- [ ] 1.3 `scripts/scope.mjs` `refuseDirtyWorktree` (≈:219-221): a path git registers as a worktree whose `.git` is missing or unreadable keeps the "not a readable git worktree" refusal (it no longer falls through to the main checkout and releases silently); a plain unregistered directory still releases → accept: 1.4(b).
- [ ] 1.4 `scripts/scope.test.mjs`, each RED on the old code: (a) no `worktree_path`, the unit's worktree dirty → release refuses naming the path; after a `wip:` commit there, release succeeds and no scope file is left; (b) a registered worktree with its `.git` file removed → release exits 2 with "not a readable git worktree".
- [ ] 1.5 `commands/_features.md` (≈:23): the release call carries `plan, unit` and "(no path: by unit)" like `agents/unit-runner.md`; `scripts/wiring.test.mjs` pins both copies and the new land-step wording (RED on the old text) → accept: RED then green.
- [ ] 1.6 Re-point every `cite:` into `scripts/scope.mjs` this edit shifts (state, engine rules); change no rule text → accept: lint and `safety-cites.test.mjs` PASS.

### Step 2 — s2-instruction-restore (., markdown, normal) — S3
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development · guards doc-size-policy
Depends on: s1-dead-runner-release

- [ ] 2.1 `commands/instruction.md`: restore "You only compose." (the no-execute constraint), "no time promise" and "with no argument" that g1 deleted (see `git show 64ee820^1:commands/instruction.md`); pay their bytes elsewhere in-file without dropping any other constraint → accept: doc-size-policy PASS, no cap rise.
- [ ] 2.2 `scripts/auto-command.test.mjs`: pin "You only compose." (RED on HEAD 64ee820); the g1 superseded-successor test and the 4,000-character goal test still pass → accept: RED then green.

### Step 3 — s3-sweep-realpath (., javascript, high) — S4, S6
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: s2-instruction-restore

- [ ] 3.1 `scripts/worktree-sweep.mjs` (≈:168,173): match `keep` entries against git's worktree paths by `fs.realpathSync` on both sides, falling back to `path.resolve` when a path is missing (as scope.mjs:221 and repo-exec.mjs:294-297 do) → accept: 3.2.
- [ ] 3.2 `scripts/worktree-sweep.test.mjs`: a `keep` entry written through a symlink to the repo root still keeps the worktree (RED on the old code).
- [ ] 3.3 `scripts/repo-exec.test.mjs` (≈:183) test (c): assert the new "not a registered worktree" error text, so it fails on the old prepare → accept: RED on 3f6606d^1, green at HEAD.
- [ ] 3.4 Re-point every `cite:` into `scripts/worktree-sweep.mjs` this edit shifts; change no rule text → accept: lint and `safety-cites.test.mjs` PASS.

### Step 4 — s4-repoexec-cites (., markdown, normal) — W2, W3 (sequenced last)
Tooling: implementer implementer · gates code-reviewer
Depends on: s3-sweep-realpath

- [ ] 4.1 Re-point, cite only and against the code at this unit's base: ARCH-TRACKER-08 (`tracker.rules.md:18`, today `repo-exec.mjs:612-622` → the "is this feature the last" check, ≈633-643 at 64ee820) and ARCH-STATE-25 (`state.rules.md:35`, today `repo-exec.mjs:352,367,373` → the `spawnFailure` definition, the over-cap throw and the `spawnFailure` use, ≈373,388,394 at 64ee820). Then check every other `cite:` into `scripts/repo-exec.mjs` across tracker, state and landing rules lands on its cited symbol → accept: each re-pointed range shows the cited code (`sed -n`), lint and `safety-cites.test.mjs` PASS, `git diff` of the rules docs changes only `cite:` suffixes.

### Step 5 — s5-arch-cites (., markdown, normal) — round 2 (main @ca78c13)
Tooling: implementer implementer · gates code-reviewer
Depends on: s4-repoexec-cites

- [ ] 5.1 Cite only, against the code at this unit's base; change no rule text: ARCH-AUTO-11 (`auto.rules.md`) `scripts/scope.mjs:210-212` → the marker unlink loop (≈204-206); ARCH-SAFETY-06 and ARCH-SAFETY-10 (`safety.rules.md`) `scripts/stop-gate.mjs:60-94`/`61-94` → `stopReports()` through the loop guard's `systemMessage` write (≈64-97); add `scripts/stop-gate.mjs` in-flight keep (≈55-59) to ARCH-STATE-23's cite (`state.rules.md`) and `scripts/worktree-sweep.mjs` in-use skip (≈178) to ARCH-SAFETY-07's → accept: `sed -n` on each new range shows the cited code, lint and `safety-cites.test.mjs` PASS, `git diff` of the rules docs changes only `cite:` suffixes.

## Follow-ups (flagged, not driven)

- S7 `scripts/repo-exec.mjs:272-276` `prepareFeature` lacks the registration guard f2a added to `prepare` (ARCH-LAND-13); feature mode is dark, so PENDING.
- S8 `scripts/scope.test.mjs:363` "park with a known worktree" passes on the old code; note only.
- R2 (round 2, main @ca78c13, all Suggestion):
  - `scripts/repo-exec.mjs:292-298` `isRegisteredWorktree` counts a `prunable` porcelain entry as registered, so a hand-deleted worktree recreated by a hook still hits "already exists on <branch>" (ARCH-LAND-13).
  - `scripts/stop-gate.mjs:57-59` `stop-worktree-kept` logs the whole session ledger, not only entries the sweep skipped as in use.
  - Three registered-worktree-by-realpath checks (`scope.mjs:224-225`, `repo-exec.mjs:292-298`, `worktree-sweep.mjs:161-164`) differ; one `scripts/lib/` helper.
  - `commands/_features.md:23` lacks unit-runner's "refused naming a worktree: commit `wip:` there, release again" recovery.
  - `scripts/repo-exec.mjs:302-308` `clearUnregistered` symlink guards are untested (`.craftsman` symlink, worktree path symlink).

## Verification background

CONSUMERS:
- `scope.mjs release` (by unit) output → agents/unit-runner.md park/block/land, commands/_features.md:23, commands/_shared-execution.md:42, workflows/run.js park/block briefs
- `sweep(root, { keep })` → scripts/stop-gate.mjs (only caller passing keep)
- /instruction text → commands/auto.md composes from it; scripts/auto-command.test.mjs
- cite lines → scripts/safety-cites.test.mjs, `arch-check.mjs lint` (existence only; content checked by 4.1)
