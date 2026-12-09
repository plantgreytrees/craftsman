---
slug: sweep-keeps-fresh-worktrees
goal: A worktree whose branch has not received a commit yet is no longer removed by any session's Stop or SessionStart sweep, so a freshly prepared unit survives a concurrent session; a never-used one is still cleaned up after worktrees.freshBranchDays (default 7).
level: feature
priority: P2
classification: in-scope — owner chose this follow-up from the service-scoped-gates work (2026-12-05); the bug is recorded in the memory note concurrent-stop-sweep-kills-fresh-worktrees and seen in plans run-outcome-clarity and harden-worktree-registration (both had to lock unit worktrees by hand)
tracker_rows: [sweep-fresh-branch]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: plan-strategist recommended option A (evidence of work in the sweep) over a grace timer (B, not evidence-based) and prepare-time locks (C, a crashed unit's pid-less lock is respected forever, and it writes repo-exec.mjs, which harden-worktree-registration owns)
  plan_reviewer: skipped(root-only agent mode; criteria derived from the strategist's report and a prototype run of the full suite)
coverage:
  contract:      1.1 (new export freshBranch(root, branch, days, now); listWorktrees gains the keep_reason "no commits of its own yet"; the sweep() and listWorktrees() signatures are unchanged)
  data:          N/A(no stored data; sweep-log.jsonl format unchanged)
  config:        1.2 (worktrees.freshBranchDays, default 7 in code; 0 turns the keep off; a missing, negative or non-numeric value means 7. craftsman.config.json is not edited, because the guard refuses tool writes to it and an absent key already means the default)
  security:      1.1 (ARCH-LAND-09: feature/ branches are still kept before the fresh check; the sweep only gets stricter: it keeps more and removes nothing it did not remove before; the reflog is read through execFileSync with no shell)
  tests:         1.3, 1.4 (RED on the old code), 1.5 (fixtures that meant "merged" gain a real commit pushed to origin)
  observability: 1.1 (the keep reason shows in worktree-sweep list output and SessionStart's lingering report; Stop's stop-worktree-swept event is unchanged)
  interface:     1.1 (worktree-sweep.mjs list action output)
  docs:          1.6 (README sweep paragraph + config table row); ARCH-SAFETY-07 clause and cite: owner architect; CHANGELOG: N/A(owed: [Unreleased] is at 8185 of 8192 bytes under ARCH-SLIM-08, so the bullet waits for the next release cut)
  rollback:      revert the unit's merge commit; with freshBranchDays 0 the old behaviour returns without a revert
units:
  - id: 1
    scope_id: sweep-fresh-branch
    project: .
    depends_on: []
    module: scripts/worktree-sweep.mjs fresh-branch keep
    language: javascript
    security: high
    scope:
      read: [scripts/worktree-sweep.mjs, scripts/worktree-sweep.test.mjs]   # stop-gate.test.mjs, session-context.test.mjs, README.md: grep -n and read by range
      docs: [docs/architecture/safety.rules.md, docs/architecture/landing.rules.md]
      write: [scripts/worktree-sweep.mjs, scripts/worktree-sweep.test.mjs, scripts/stop-gate.test.mjs, scripts/session-context.test.mjs, README.md, docs/architecture/safety.rules.md]   # safety.rules.md: the cite: field of ARCH-SAFETY-07 only
    arch: [ARCH-SAFETY-07, ARCH-LAND-09, ARCH-STATE-23]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
---

# Plan: the worktree sweep keeps a branch that has not received a commit yet

## Outcome
A unit worktree that was just prepared and has no commits yet survives every Stop and SessionStart sweep, from any session, without a hand-placed `git worktree lock`. A never-used one is still swept once its branch is older than `worktrees.freshBranchDays` (default 7).

## Scope Steps (executable core)

### Step 1 — sweep-fresh-branch (., javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development · guards none
Depends on: none
- [ ] 1.1 In `scripts/worktree-sweep.mjs`, add and export `freshBranch(root, branch, days, now = Date.now())`. It reads `git reflog show --date=unix --format=%gd%x09%gs refs/heads/<branch>` through the existing `gitOr`. It returns true only when the reflog has at least one entry, every entry's subject starts with `branch:` or `reset:` (creation, rename, `branch -f`, reset: no commit, merge, rebase, cherry-pick or pull ever moved it), and the oldest entry is less than `days` days old. An empty or unreadable reflog (expired, or `core.logAllRefUpdates` off) returns false, so the sweep behaves as today. Place the function after `sweep()`, so the lines ARCH-SAFETY-07 cites move by at most the one keep line. In `listWorktrees`, right after the `!merged_into` check, add `else if (freshBranch(...)) keep = "no commits of its own yet"`. Update the header comment's `removable =` summary. → accept: a branch created at the origin/main tip with no commit is listed with `removable: false` and that keep reason; a branch with a commit that was then fast-forward-landed is still `removable: true`.
- [ ] 1.2 In `sweepConfig`, read `worktrees.freshBranchDays`: a finite number ≥ 0 is used as is, anything else (absent, negative, non-numeric, an unreadable config) means 7. With 0, `freshBranch` is not called. → accept: tests for 0 (swept), absent (kept) and `"x"` (kept, so the default applies).
- [ ] 1.3 In `scripts/worktree-sweep.test.mjs`, add RED-first tests:
  - (a) fresh branch kept, with the reason;
  - (b) committed, pushed and fast-forward-landed branch swept, and the branch deleted with its sha logged;
  - (c) branch with its reflog deleted (`git reflog delete` or created with `-c core.logAllRefUpdates=false`) swept as today;
  - (d) `freshBranch(root, b, 7, Date.now() + 8 * 86400000)` false, and the same branch swept with `freshBranchDays: 0`;
  - (e) `git branch -f <b> origin/main` on a fresh branch keeps it fresh.

  → accept: (a), (b) and (e) fail on the code before 1.1 (keep reason missing); all pass after.
- [ ] 1.4 In `scripts/stop-gate.test.mjs`, add a test: a fresh worktree made by another session (its branch created at the pushed base, no commit) survives a Stop with no `background_tasks`, and the Stop does not block on it. → accept: fails before 1.1, passes after.
- [ ] 1.5 Make the fixtures that mean "merged" genuinely merged. `addWorktree(…, { ahead: false })` in `worktree-sweep.test.mjs` and `addMergedWorktree` in `stop-gate.test.mjs` each commit one file on the branch and push it to `origin/main` (fast-forward). Do the same for the `clean` worktree in `session-context.test.mjs`'s "SessionStart removes merged, clean leftover worktrees" test. A test that meant a fresh branch (the ARCH-STATE-23 "starting-unit" keep test, stop-gate.test.mjs ~757) keeps a fresh branch and still passes. Weaken no assertion. → accept: the 13 tests a prototype run showed failing on 1.1 alone pass again (worktree-sweep.test.mjs :66 :108 :125 :205 :228 :239 :257 :269; stop-gate.test.mjs :192 :206 :224 :752; session-context.test.mjs :53), and `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0, including safety-cites.test.mjs.
- [ ] 1.5b Growing `sweepConfig` and `listWorktrees` moves ARCH-SAFETY-07's second cited range (`scripts/worktree-sweep.mjs:178-194`, the body of `sweep()`). Re-point that range in the `cite:` field of ARCH-SAFETY-07 in `docs/architecture/safety.rules.md` to where the code now sits, and commit it with the unit. Change nothing else in that doc: no rule text, no ids, no other field (the clause amendment stays `/architect`'s). → accept: `scripts/safety-cites.test.mjs` passes and `git diff` of safety.rules.md touches only that cite line.
- [ ] 1.6 README.md: in the worktree sweep paragraph (~:533), add one sentence: a worktree whose branch has had no commit yet is kept until it is older than `worktrees.freshBranchDays`. Add a row to the config table (~:541): `` | `worktrees.freshBranchDays` | `7` | days a never-committed branch's worktree is kept from the sweep; `0` turns it off | ``. → accept: doc-size-policy and the markdown tests pass.

## Sequencing
One unit. The tests come first (1.3 and 1.4 RED), then the code (1.1, 1.2), then the fixtures (1.5) in the same unit, so the suite is never red at the gate. Docs come last. No CHANGELOG task: [Unreleased] has 7 bytes of headroom under ARCH-SLIM-08, so the bullet is owed to the next release cut (owner default, 2026-12-09: the question was interrupted and the recommended answer taken). The rule amendment follows the merge, through `/craftsman:architect --update` (owner: architect).

## Verification background   (citations — for the reviewer, not the executor)
- `mergedInto` is pure ancestry, so a branch at the base tip with no commit reads as merged: `scripts/worktree-sweep.mjs:55-60`.
- `listWorktrees` keeps a merged, clean worktree only when it is the cwd or locked by a live owner or a human: `scripts/worktree-sweep.mjs:124-137`.
- Stop sweeps every removable worktree repo-wide, and `keep` holds this session's own worktrees only while workflows or agents are in flight: `scripts/stop-gate.mjs:51-62`. SessionStart also sweeps: `scripts/session-context.mjs:285`.
- repo-exec prepare creates unit branches with `worktree add --no-track -b <branch> <wt> <baseRef>`, which writes exactly one `branch: Created from …` reflog entry, and reattaches an existing branch without writing one: `scripts/repo-exec.mjs:286-287,329-330`.
- Scratch-repo check (2026-12-05):
  - a fresh branch's reflog is `branch: Created from main`;
  - a branch with a commit, fast-forward-landed, shows `commit: w` above its creation entry;
  - `git branch old <sha>` shows only `branch: Created from HEAD~1`, so it reads as fresh until the age-out.
- Prototype of 1.1 alone against the full suite (2026-12-05, base cd28e77): 2114 tests, 14 failed. 13 are the fixtures listed in 1.5. The 14th, `safety-cites.test.mjs:57`, came from placing the helper above the cited ranges, which 1.1 avoids. Nothing in repo-exec, scope, same-repository or the other stop-gate suites failed.
- safety-cites checks only that each cited range still holds one of the rule's identifiers: `scripts/safety-cites.test.mjs:57-68`.

CONSUMERS:
- `listWorktrees` (keep_reason/removable): `scripts/worktree-sweep.mjs:173` sweep(); `scripts/session-context.mjs:287` lingering report; `scripts/stop-gate.mjs:13` import (its uses of `listWorktrees`, `mergedInto` and `baseRefs` read only `removable` and the branch); `scripts/worktree-sweep.mjs` list action (CLI output).
- `sweep` (unchanged signature): `scripts/stop-gate.mjs:58`, `scripts/session-context.mjs:285`.
- `worktrees.*` config: `scripts/worktree-sweep.mjs` sweepConfig; documented in README.md:541-542; shipped keys pinned by `worktree-sweep.test.mjs:288` (unchanged; the new key is not added to the shipped file).

## Risk & rollback
- **Leaked worktrees:** a prepare that is abandoned before its first commit now lingers for up to 7 days instead of disappearing at the next Stop. It is still listed by `worktree-sweep list` and in SessionStart's report.
- **`git branch <name> <old-sha>`:** this also reads as fresh, so it is kept until the age-out. Keeping more is the safe direction under ARCH-SAFETY-07.
- **Missing reflog:** where reflogs are off or expired, the sweep removes such worktrees as it does today. The fix is best-effort there, never less safe than today.
- **Rollback:** revert the merge commit, or set `worktrees.freshBranchDays: 0`.

## Out of scope
- Locking worktrees in repo-exec prepare (option C).
- Any repo-exec.mjs change: harden-worktree-registration owns that file.
- Changing ARCH-STATE-23's in-flight `keep`.
- Removing the by-hand lock workaround from memory notes (nothing in the repo documents it).
- The remaining differences between Stop and the merge gate, and the round-11 Suggestions from service-scoped-gates.
