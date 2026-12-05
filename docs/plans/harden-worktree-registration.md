---
slug: harden-worktree-registration
goal: A worktree directory deleted outside git and recreated by a hook no longer blocks the next unit or feature prepare, the "is this path a git-registered worktree" question has one answer in scripts/lib, and the Stop log, runner text and tests say exactly what was kept and what to do.
level: feature
children: []
priority: P2
classification: in-scope — the five Suggestion-level follow-ups left by /craftsman:scrutinise rounds 1-4 of followup-auto-flow-friction (docs/plans/scrutinise-followup-auto-flow-friction.md "Follow-ups", R2), main @ec961df
tracker_rows: [w1-registration-helper, w2-prepare-feature, w3-kept-log, w4-features-recovery, w5-cites-repoexec, w6-cites-scope-stopgate]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: skipped(decomposition given by the scrutineer's findings, one unit per file boundary)
  plan_reviewer: skipped(root-only agent mode; criteria derived from the scrutineer's cited findings)
coverage:
  contract:      1.1 (worktreeRegistration returns "registered" | "prunable" | "none"; new lib file, two callers)
  data:          N/A(no stored data changes)
  config:        N/A(no config key)
  security:      1.2 (a prunable entry is cleared only when empty or .craftsman-only, then pruned; a prunable one never reads as a clean release in scope.mjs), 2.2 (symlink guards of clearUnregistered pinned)
  tests:         1.4, 2.2, 2.3, 3.2, 4.2 (each RED on the old code)
  observability: 3.1 (stop-worktree-kept names only what the sweep skipped as in use)
  interface:     4.1 (_features.md recovery clause)
  docs:          5.1, 6.1 cite-only re-points, sequenced last
  rollback:      revert each unit's merge commit
units:
  - id: 1
    scope_id: w1-registration-helper
    project: .
    depends_on: []
    module: one worktree-registration helper; prune-aware prepare
    language: javascript
    security: high
    scope:
      read: [scripts/repo-exec.mjs, scripts/scope.mjs, scripts/lib/same-repository.mjs]   # repo-exec.test.mjs and scope.test.mjs: grep -n and read by range
      docs: [docs/architecture/landing.rules.md, docs/architecture/state.rules.md]
      write: [scripts/lib/worktree-registration.mjs, scripts/lib/worktree-registration.test.mjs, scripts/repo-exec.mjs, scripts/repo-exec.test.mjs, scripts/scope.mjs, scripts/scope.test.mjs]
    arch: [ARCH-LAND-13, ARCH-STATE-03]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 2
    scope_id: w2-prepare-feature
    project: .
    depends_on: [w1-registration-helper]
    module: prepareFeature registration guard; clearUnregistered symlink tests
    language: javascript
    security: high
    scope:
      read: [scripts/repo-exec.mjs, scripts/lib/worktree-registration.mjs]   # repo-exec.test.mjs: grep -n and read by range
      docs: [docs/architecture/landing.rules.md]
      write: [scripts/repo-exec.mjs, scripts/repo-exec.test.mjs]
    arch: [ARCH-LAND-13]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 3
    scope_id: w3-kept-log
    project: .
    depends_on: [w2-prepare-feature]
    module: stop-worktree-kept names only what the sweep kept
    language: javascript
    security: normal
    scope:
      read: [scripts/stop-gate.mjs]   # stop-gate.test.mjs: grep -n stop-worktree-kept and read by range
      docs: [docs/architecture/state.rules.md]
      write: [scripts/stop-gate.mjs, scripts/stop-gate.test.mjs]
    arch: [ARCH-STATE-23]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 4
    scope_id: w4-features-recovery
    project: .
    depends_on: [w3-kept-log]
    module: _features.md release recovery clause
    language: markdown
    security: normal
    scope:
      read: [commands/_features.md, agents/unit-runner.md, scripts/wiring.test.mjs]
      docs: [docs/architecture/engine.rules.md, docs/architecture/slim.rules.md]
      write: [commands/_features.md, scripts/wiring.test.mjs]
    arch: [ARCH-ENGINE-04, ARCH-SLIM-17]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [doc-size-policy], mcp: [] }
  - id: 5
    scope_id: w5-cites-repoexec
    project: .
    depends_on: [w4-features-recovery]
    module: rule cites into repo-exec.mjs and the new lib file (cite-only)
    language: markdown
    security: normal
    scope:
      read: [scripts/repo-exec.mjs, scripts/lib/worktree-registration.mjs]
      docs: [docs/architecture/landing.rules.md, docs/architecture/state.rules.md, docs/architecture/tracker.rules.md]
      write: [docs/architecture/landing.rules.md, docs/architecture/state.rules.md, docs/architecture/tracker.rules.md]   # cite: suffixes only, no rule text
    arch: [ARCH-LAND-13, ARCH-STATE-25, ARCH-TRACKER-08]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [], mcp: [] }
  - id: 6
    scope_id: w6-cites-scope-stopgate
    project: .
    depends_on: [w5-cites-repoexec]
    module: rule cites into scope.mjs and stop-gate.mjs (cite-only, last)
    language: markdown
    security: normal
    scope:
      read: [scripts/scope.mjs, scripts/stop-gate.mjs]
      docs: [docs/architecture/auto.rules.md, docs/architecture/safety.rules.md, docs/architecture/state.rules.md, docs/architecture/tracker.rules.md]
      write: [docs/architecture/auto.rules.md, docs/architecture/safety.rules.md, docs/architecture/state.rules.md, docs/architecture/tracker.rules.md]   # cite: suffixes only, no rule text
    arch: [ARCH-AUTO-11, ARCH-SAFETY-06, ARCH-STATE-23, ARCH-TRACKER-16]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [], mcp: [] }
---

# harden-worktree-registration

The five Suggestion-level follow-ups from `/craftsman:scrutinise followup-auto-flow-friction` (rounds 1-4, main @ec961df). None fails today; each leaves a vague error, an over-wide log line or an untested guard. Units chained serially; the two cite-only units run last so they see every line shift. Where git lists a worktree as `prunable`, its directory has lost its `.git` file (a hand-deleted worktree whose path a hook recreated).

## Scope Steps (executable core)

### Step 1 — w1-registration-helper (., javascript, high) — R2-a, R2-c
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development

- [ ] 1.1 `scripts/lib/worktree-registration.mjs` (new, next to `same-repository.mjs`): `worktreeRegistration(root, worktreePath)` reads `git -C <root> worktree list --porcelain` and returns `"registered"`, `"prunable"` (git lists the path with a `prunable` line) or `"none"`, comparing by `fs.realpathSync` with a `path.resolve` fallback for a path that no longer exists; a git failure or a missing path is `"none"` → accept: 1.4(a).
- [ ] 1.2 `scripts/repo-exec.mjs` `prepare` (≈:291-322): replace the local `isRegisteredWorktree` with the helper. `"registered"` reuses the worktree as today; `"none"` and `"prunable"` go through `clearUnregistered`, and after clearing a `"prunable"` path run `git worktree prune` so `git worktree add` can place the worktree there (git refuses a path it still lists as registered). `clearUnregistered` is unchanged: only an empty or `.craftsman`-only directory is removed, anything else is the existing "not a registered worktree" error → accept: 1.4(b).
- [ ] 1.3 `scripts/scope.mjs` `refuseDirtyWorktree` (≈:216-232): replace the inline `worktree list` scan with the helper; `"registered"` and `"prunable"` both keep the "not a readable git worktree" refusal, `"none"` still releases (the s1 behaviour, unchanged) → accept: 1.4(c).
- [ ] 1.4 Tests, each RED on the old code where it covers a behaviour change: (a) `scripts/lib/worktree-registration.test.mjs`: registered, prunable (worktree `.git` file removed), unregistered plain directory, nonexistent path, a path spelled through a symlinked root; (b) `scripts/repo-exec.test.mjs`: a registered worktree whose directory was deleted outside git and recreated holding only `.craftsman/` → `prepare` returns a fresh worktree on the unit branch, where the old code threw "worktree already exists on <branch>"; (c) `scripts/scope.test.mjs`: the existing s1 "registered worktree with its `.git` removed still exits 2" case stays green and now runs through the helper.
- [ ] 1.5 Any `cite:` into `scripts/repo-exec.mjs` or `scripts/scope.mjs` is left for units 5 and 6; change no rules doc here → accept: lint PASS.

### Step 2 — w2-prepare-feature (., javascript, high) — R2-b, R2-e
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: w1-registration-helper

- [ ] 2.1 `scripts/repo-exec.mjs` `prepareFeature` (≈:273-277): the same guard `prepare` has, before the `existsSync(worktree)` branch — a path that exists but is not `"registered"` goes through `clearUnregistered` (and `git worktree prune` when `"prunable"`); feature mode stays dark (`planning.featureBranches`), so no behaviour change for a default config → accept: 2.3.
- [ ] 2.2 `scripts/repo-exec.test.mjs`: `clearUnregistered` refuses and leaves the target intact when (i) `.craftsman` inside the path is a symlink to an outside directory (the outside directory and its files survive) and (ii) the worktree path itself is a symlink to an unregistered empty directory (the link target survives); both throw the existing "not a registered worktree" error. These pass today and pin the `lstat` guards (a refactor to `statSync` turns them red).
- [ ] 2.3 `scripts/repo-exec.test.mjs`: a feature-mode `prepare` over a plain directory at `.worktrees/<plan>-<id>` holding only `.craftsman/` clears it and creates the feature worktree; over a directory holding other files it throws "not a registered worktree" (RED on the old code, which threw "worktree already exists on <main branch>").

### Step 3 — w3-kept-log (., javascript, normal) — R2-d
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: w2-prepare-feature

- [ ] 3.1 `scripts/stop-gate.mjs` (≈:55-59): log `stop-worktree-kept` with `swept.skipped` entries whose `reason` is `"in use by this session"` (their paths), and only when that list is non-empty; the sweep's keep behaviour is unchanged (ARCH-STATE-23).
- [ ] 3.2 `scripts/stop-gate.test.mjs` (≈:767): the in-flight case asserts the event names the kept worktree; a new case where the ledger lists a worktree the sweep never considered (missing, or unmerged and dirty) asserts the event does not name it, RED on the old code (which logged the whole ledger).

### Step 4 — w4-features-recovery (., markdown, normal) — R2-f
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development · guards doc-size-policy
Depends on: w3-kept-log

- [ ] 4.1 `commands/_features.md` (≈:23): the release call's refusal clause matches `agents/unit-runner.md` park step 2 — a by-unit release refused naming a worktree means commit `wip:` in that worktree and release again. Pay the bytes in-file → accept: doc-size-policy PASS, no cap rise.
- [ ] 4.2 `scripts/wiring.test.mjs`: pin the new clause in the features assertion beside the existing `plan, unit` / "no path: by unit" pin (RED on the old text).

### Step 5 — w5-cites-repoexec (., markdown, normal) — sequenced after the code units
Tooling: implementer implementer · gates code-reviewer
Depends on: w4-features-recovery

- [ ] 5.1 Cite only, against the code at this unit's base; change no rule text: re-point every `cite:` into `scripts/repo-exec.mjs` across landing, state and tracker rules that units 1 and 2 shifted (ARCH-LAND-06/09/12/13/14/15/16/20/25/26/27/30/33/36/37, ARCH-STATE-25, ARCH-TRACKER-08), and add `scripts/lib/worktree-registration.mjs` to ARCH-LAND-13's cite → accept: each re-pointed range shows the cited code (`sed -n`), lint and `safety-cites.test.mjs` PASS, `git diff` of the rules docs changes only `cite:` suffixes and `updated:`.

### Step 6 — w6-cites-scope-stopgate (., markdown, normal) — last
Tooling: implementer implementer · gates code-reviewer
Depends on: w5-cites-repoexec

- [ ] 6.1 Cite only, against the code at this unit's base; change no rule text: re-point every `cite:` into `scripts/scope.mjs` (ARCH-STATE-03/06/09/18, ARCH-AUTO-11, ARCH-SAFETY-13) and `scripts/stop-gate.mjs` (ARCH-STATE-08/21/23/24/25, ARCH-SAFETY-06/10, ARCH-TRACKER-16) that units 1 and 3 shifted → accept: each re-pointed range shows the cited code (`sed -n`), lint and `safety-cites.test.mjs` PASS, `git diff` of the rules docs changes only `cite:` suffixes and `updated:`.

## Not driven

- The same-realpath comparison in `scripts/worktree-sweep.mjs` (`canonical`, keep matching) is a different question from "is this path registered": it matches caller-supplied keep entries against git's own list for paths git still knows. It stays as it is; only `scope.mjs` and `repo-exec.mjs` share the new helper.

## Verification background

CONSUMERS:
- `isRegisteredWorktree` / `clearUnregistered` (repo-exec.mjs, module-private) → `prepare` only today; `prepareFeature` joins in 2.1; no other file imports them
- `worktreeRegistration` (new) → `scripts/repo-exec.mjs` prepare and prepareFeature, `scripts/scope.mjs` refuseDirtyWorktree
- `refuseDirtyWorktree` outcome (refuse or release) → `agents/unit-runner.md` park/land step 2, `commands/_features.md:23`, `workflows/run.js` park/block briefs; unchanged for registered, prunable and unregistered paths
- `stop-worktree-kept` event → written at `scripts/stop-gate.mjs:59`; read only by `scripts/stop-gate.test.mjs:767`
- `_features.md` release clause → `scripts/wiring.test.mjs` features assertion
- cite lines → `scripts/safety-cites.test.mjs`, `arch-check.mjs lint` (existence only; content checked by 5.1 and 6.1)
