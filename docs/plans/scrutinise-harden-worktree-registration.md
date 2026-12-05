---
slug: scrutinise-harden-worktree-registration
goal: A git failure while reading the worktree list never lets a scope release through, a worktree directory deleted outside git (recreated or not) never blocks the next prepare, and the runner text and comments match the code again.
level: feature
children: []
priority: P2
classification: in-scope — /craftsman:scrutinise harden-worktree-registration round 1 (isolated scrutineer, main @9dcfd88): 0 Critical, 2 Warning, 7 Suggestion; every criterion MET
tracker_rows: [r1-registration-failclosed, r2-prepare-reclaim, r3-text-fixes, r4-cites-repoexec]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: skipped(decomposition given by the scrutineer's findings, one unit per file boundary)
  plan_reviewer: skipped(root-only agent mode; criteria derived from the scrutineer's cited findings)
coverage:
  contract:      1.1 (worktreeRegistration gains "unknown" for a git failure; both callers handle it)
  data:          N/A(no stored data changes)
  config:        N/A(no config key)
  security:      1.2 (scope release refuses on "unknown"), 2.1 (prepare throws on "unknown", never clears)
  tests:         1.3, 2.3 (each RED on the old code), 3.2
  observability: 2.2 (prunable-with-files error names the state and the fix)
  interface:     3.1 (_features.md wave line)
  docs:          1.4 cites into scope.mjs and the lib file; 4.1 cites into repo-exec.mjs, sequenced last
  rollback:      revert each unit's merge commit
units:
  - id: 1
    scope_id: r1-registration-failclosed
    project: .
    depends_on: []
    module: worktreeRegistration "unknown"; scope release fails closed
    language: javascript
    security: high
    scope:
      read: [scripts/lib/worktree-registration.mjs, scripts/scope.mjs]   # tests: grep -n and read by range
      docs: [docs/architecture/state.rules.md, docs/architecture/auto.rules.md, docs/architecture/safety.rules.md, docs/architecture/landing.rules.md]
      write: [scripts/lib/worktree-registration.mjs, scripts/lib/worktree-registration.test.mjs, scripts/scope.mjs, scripts/scope.test.mjs, docs/architecture/state.rules.md, docs/architecture/auto.rules.md, docs/architecture/safety.rules.md, docs/architecture/landing.rules.md]   # rules docs: cite: suffixes only
    arch: [ARCH-STATE-03, ARCH-AUTO-11, ARCH-SAFETY-13, ARCH-LAND-13]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 2
    scope_id: r2-prepare-reclaim
    project: .
    depends_on: [r1-registration-failclosed]
    module: one reclaim guard for prepare and prepareFeature
    language: javascript
    security: high
    scope:
      read: [scripts/repo-exec.mjs, scripts/lib/worktree-registration.mjs]   # repo-exec.test.mjs: grep -n and read by range
      docs: [docs/architecture/landing.rules.md]
      write: [scripts/repo-exec.mjs, scripts/repo-exec.test.mjs]
    arch: [ARCH-LAND-13]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 3
    scope_id: r3-text-fixes
    project: .
    depends_on: [r2-prepare-reclaim]
    module: _features.md wave line; sweep comment
    language: markdown
    security: normal
    scope:
      read: [commands/_features.md, scripts/wiring.test.mjs, scripts/worktree-sweep.mjs]
      docs: [docs/architecture/engine.rules.md, docs/architecture/slim.rules.md, docs/architecture/landing.rules.md, docs/architecture/safety.rules.md]
      write: [commands/_features.md, scripts/wiring.test.mjs, scripts/worktree-sweep.mjs]
    arch: [ARCH-ENGINE-04, ARCH-SLIM-17, ARCH-LAND-15, ARCH-SAFETY-07]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [doc-size-policy], mcp: [] }
  - id: 4
    scope_id: r4-cites-repoexec
    project: .
    depends_on: [r3-text-fixes]
    module: rule cites into repo-exec.mjs (cite-only, last)
    language: markdown
    security: normal
    scope:
      read: [scripts/repo-exec.mjs]
      docs: [docs/architecture/landing.rules.md, docs/architecture/state.rules.md, docs/architecture/tracker.rules.md]
      write: [docs/architecture/landing.rules.md, docs/architecture/state.rules.md, docs/architecture/tracker.rules.md]   # cite: suffixes and updated: only
    arch: [ARCH-LAND-13, ARCH-STATE-25, ARCH-TRACKER-08]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [], mcp: [] }
---

# scrutinise-harden-worktree-registration

Fixes from `/craftsman:scrutinise harden-worktree-registration` round 1 (main @9dcfd88). Units chained serially; the repo-exec cite unit runs last so it sees every line shift.

## Scope Steps (executable core)

### Step 1 — r1-registration-failclosed (., javascript, high) — W1, S3
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development

- [ ] 1.1 `scripts/lib/worktree-registration.mjs` (≈:15-31): a failed or timed-out `git worktree list` returns `"unknown"`, not `"none"`; `"none"` now means git answered and does not list the path (a missing argument stays `"none"`). A listed path whose directory exists but holds no `.git` entry is `"prunable"` even when git prints no `prunable` line (git before ≈2.31) → accept: 1.3(a).
- [ ] 1.2 `scripts/scope.mjs` `refuseDirtyWorktree` (≈:225): release only on `"none"`; `"unknown"`, `"prunable"` and `"registered"` keep the "not a readable git worktree" refusal → accept: 1.3(b).
- [ ] 1.3 Tests, each RED on the old code: (a) `scripts/lib/worktree-registration.test.mjs`: a root where git fails (for example a `root` that is not a repository, or a corrupted `.git/worktrees`) returns `"unknown"`; a listed path with its `.git` removed returns `"prunable"` with or without the porcelain `prunable` line (feed a fixture list through the parser if the helper exposes one, otherwise use a real worktree); (b) `scripts/scope.test.mjs`: a by-unit release whose worktree list cannot be read exits 2 with "not a readable git worktree".
- [ ] 1.4 Re-point every `cite:` into `scripts/scope.mjs` (state, auto, safety rules) and `scripts/lib/worktree-registration.mjs` (ARCH-LAND-13 in landing rules) this unit shifts; change no rule text → accept: lint and `safety-cites.test.mjs` PASS, the rules-doc diff changes only `cite:` suffixes and `updated:`.

### Step 2 — r2-prepare-reclaim (., javascript, high) — W2, S4, S8, S9
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: r1-registration-failclosed

- [ ] 2.1 `scripts/repo-exec.mjs`: one module-private `reclaimPath(root, worktree)` replaces the duplicated guard in `prepare` (≈:316-318) and `prepareFeature` (≈:275-277). It asks `worktreeRegistration` whether or not the path exists: `"unknown"` throws "cannot read git's worktree list" (never clears); `"registered"` returns; `"prunable"` clears the directory when it exists (via `clearUnregistered`) and then runs `git worktree prune`; `"none"` clears an existing directory → accept: 2.3(a), 2.3(b).
- [ ] 2.2 `clearUnregistered` takes the registration and, for `"prunable"` with other files present, throws "registered but prunable (its .git is gone): move its files out, then `git worktree prune`"; the `"none"` error text "path exists but is not a registered worktree" is unchanged → accept: 2.3(c).
- [ ] 2.3 `scripts/repo-exec.test.mjs`, each RED on the old code: (a) prepare, then delete the worktree directory outside git, then prepare again → a fresh worktree on the unit branch; (b) feature-mode prepare over a prunable `.worktrees/<plan>-<id>` (directory recreated holding only `.craftsman/`) → a fresh feature worktree; (c) a prunable worktree whose checkout files remain → throws the 2.2 text and leaves every file in place.

### Step 3 — r3-text-fixes (., markdown, normal) — S6, S7
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development · guards doc-size-policy
Depends on: r2-prepare-reclaim

- [ ] 3.1 `commands/_features.md` (≈:12): the wave-unit line says the wave worktree is short-lived again (ARCH-LAND-15); pay the bytes elsewhere in-file without dropping another instruction → accept: doc-size-policy PASS, no cap rise; `scripts/wiring.test.mjs` pins "short-lived" on that line (RED on the old text).
- [ ] 3.2 `scripts/worktree-sweep.mjs` (≈:159-160): the `canonical` comment no longer claims it matches scope.mjs and repo-exec.mjs (they now use `scripts/lib/worktree-registration.mjs`); comment-only, no code change → accept: `git diff` touches comment lines only.

### Step 4 — r4-cites-repoexec (., markdown, normal) — last
Tooling: implementer implementer · gates code-reviewer
Depends on: r3-text-fixes

- [ ] 4.1 Cite only, against the code at this unit's base; change no rule text: re-point every `cite:` into `scripts/repo-exec.mjs` across landing, state and tracker rules that unit 2 shifted → accept: each re-pointed range shows the cited code (`sed -n`), lint and `safety-cites.test.mjs` PASS, the rules-doc diff changes only `cite:` suffixes and `updated:`.

## Follow-ups (flagged, not driven)

- S5 `scripts/repo-exec.mjs` reclaim runs a repository-wide `git worktree prune`, which also prunes other unlocked prunable entries; the Stop sweep already does the same (`scripts/worktree-sweep.mjs:201`). A targeted per-path cleanup is a separate decision.

- Round 2 (isolated, main @733c68d): 0 Critical, 0 Warning, 0 Architecture; all 12 criteria MET. Three Suggestions, flagged, not driven:
  - S-a `scripts/lib/worktree-registration.mjs:36-37`: on git before ≈2.31 (no porcelain `prunable` line) a listed path whose directory is gone reads `"registered"`, so `reclaimPath` returns early and `worktree add` fails; treat a listed, unlocked entry with no directory as `"prunable"`.
  - S-b same lines with `scripts/repo-exec.mjs:300-301,311`: a `locked` entry whose `.git` is gone is cleared, then `git worktree prune` skips it; read `locked` and refuse with "unlock first" before clearing.
  - S-c `scripts/worktree-sweep.mjs:81-92` and `scripts/lib/worktree-registration.mjs:29-40` parse `git worktree list --porcelain` separately with different prunable rules; share one parser from `scripts/lib`.

## Verification background

CONSUMERS:
- `worktreeRegistration` → `scripts/scope.mjs:225` (refuseDirtyWorktree), `scripts/repo-exec.mjs:275` (prepareFeature), `scripts/repo-exec.mjs:316` (prepare); no other importer. The new `"unknown"` value is handled by both files in units 1 and 2.
- `clearUnregistered` (repo-exec.mjs, module-private) → `prepare`, `prepareFeature`; both move to `reclaimPath` in 2.1.
- `_features.md` wave line → `scripts/wiring.test.mjs` features assertions
- cite lines → `scripts/safety-cites.test.mjs`, `arch-check.mjs lint` (existence only; content checked by 1.4 and 4.1)
