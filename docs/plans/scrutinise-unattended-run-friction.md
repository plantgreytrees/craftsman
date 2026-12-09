---
slug: scrutinise-unattended-run-friction
goal: A forced worktree or branch delete whose git directory the guard cannot read is refused when it names a worktree folder, and the guard's measurement labels and notices say what they mean.
level: feature
parent: unattended-run-friction
priority: P2
idea: docs/ideas/unattended-run-friction.md
classification: in-scope — scrutinise round 1 of unattended-run-friction (isolated scrutineer, ESCALATE)
tracker_rows: [delete-guard-unknown-dir]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: skipped(one fix unit taken from the scrutineer's findings; no decomposition choice to make)
  plan_reviewer: skipped(root-only agent mode; criteria derived from the findings and the rules' check: fields)
coverage:
  contract:      N/A(no export added or removed; worktreeDeleteVerdict, settingsNotices and denySelfDisable keep their signatures)
  data:          N/A(no stored schema; the selfguard event keeps its three `wrote` values)
  config:        N/A(no config key)
  security:      1.1-1.2 (unknown git directory fails closed when the text names a worktree folder), 1.5 (event still holds no argument text)
  tests:         1.1, 1.3, 1.4, 1.5
  observability: 1.5 (`wrote` label matches the verb class)
  interface:     1.3 (fresh-branch fix text)
  docs:          1.6 (cite: fields only); README and safety.md prose: owner sync-docs / architect; CHANGELOG: N/A(owed: [Unreleased] is at its ARCH-SLIM-08 cap)
  rollback:      one merge commit; revert it
units:
  - id: 1
    scope_id: delete-guard-unknown-dir
    project: .
    depends_on: []
    module: worktree delete guard unknown git directory + label and notice accuracy
    language: javascript
    security: high
    scope:
      read: [scripts/lib/worktree-delete.mjs, scripts/lib/worktree-delete.test.mjs, scripts/lib/settings-merge.mjs, scripts/safety-cites.test.mjs]   # pre-guard.mjs, pre-guard.test.mjs, settings-merge.test.mjs: grep -n and read by range (ARCH-ENGINE-08)
      docs: [docs/architecture/safety.rules.md, docs/architecture/state.rules.md]
      write: [scripts/lib/worktree-delete.mjs, scripts/lib/worktree-delete.test.mjs, scripts/pre-guard.mjs, scripts/pre-guard.test.mjs, scripts/lib/settings-merge.mjs, scripts/lib/settings-merge.test.mjs, docs/architecture/safety.rules.md]   # safety.rules.md: cite: fields only
    arch: [ARCH-SAFETY-18, ARCH-SAFETY-19, ARCH-SAFETY-20, ARCH-SAFETY-21, ARCH-SAFETY-02, ARCH-SAFETY-03, ARCH-STATE-16, ARCH-SLIM-07]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
---

# Scrutinise fixes: unattended-run-friction

Rolling summary: round 1 (2026-12-09) found 0 Critical, 1 Warning, 7 Suggestions; none disputed. Five are fixed by the unit below; two are flagged follow-ups.

### Step 1 — delete-guard-unknown-dir (., javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: none
- [ ] 1.1 RED first, in `scripts/lib/worktree-delete.test.mjs` on the existing real git fixtures: with a dirty linked worktree `.worktrees/u` and an unmerged branch, assert `worktreeDeleteVerdict` refuses `cd "$P" && git worktree remove --force .worktrees/u`, `git -C "$P" worktree remove --force .worktrees/u`, `cd "$P" && git branch -D <unmerged>` and `git -C "$P" branch -D <unmerged>`; assert `cd "$P" && git branch -D <merged-with-own-commit>` returns null (judged against root); assert `cd "$P" && git worktree remove --force other/dir` (no worktree folder named, no linked worktree path in the text) returns null (stated limit, ARCH-SAFETY-18). → accept: the four refused rows fail before 1.2.
- [ ] 1.2 In `scripts/lib/worktree-delete.mjs`: `gitCommand` treats a `-C` value that is `UNEXPANDED` or matches `UNREADABLE_WORD` as `dir = null`. `judgeGit` no longer returns on `dir === null`: for `worktree remove` with force it sets `state.unreadable = true` and adds `root` to `state.dirs`, so the existing names-a-worktree-directory fallback decides; for `branch -D` / `--delete --force` it judges each readable branch name against `root` and its common dir (branches are repository-wide), and an unreadable name sets `state.unreadable` as today. A readable directory behaves exactly as before. No git call is added before the cheap gate. → accept: 1.1 passes; every existing row in the file passes unedited.
- [ ] 1.3 Fresh-branch fix text (`worktree-delete.mjs` ~:115-121): when the branch problem is "no commit of its own yet", the fix names `git branch -d <name>` (git allows it for a branch at the base tip) instead of "merge or land the branch first". Add a test row asserting the fix text. → accept: the row fails before the change and passes after.
- [ ] 1.4 `scripts/lib/settings-merge.mjs` (~:195): an `rm-ask` notice only for an entry matching `^Bash\(rm(?:[\s:)]|$)` after trimming, so `Bash(rmdir *)` gets no notice. RED first in `scripts/lib/settings-merge.test.mjs`: a `Bash(rmdir *)` row with no notice; the existing `Bash(rm -rf *)`, `Bash(rm -r *)` and `Bash(rm:*)` rows still notice. → accept: new row fails before, passes after; `scripts/init.test.mjs` passes unedited.
- [ ] 1.5 `scripts/pre-guard.mjs` cannot-read refusal (~:1924): the `wrote` field logs `removal-word` when a removal verb (the RM_LIKE verbs) at command position is what made it a write, `writer-word` for the other writer verbs, `redirect` as today; the label set, the refusal's stderr text, exit code 2 and which commands are refused do not change. RED first in `scripts/pre-guard.test.mjs`: a cannot-read command whose write is an `rm` at command position logs `wrote: "removal-word"`, and the serialised event still holds no argument marker. → accept: fails before, passes after; every existing row passes (a row that pinned the old label for a removal verb is updated only in its `wrote` expectation, named in the hand-back).
- [ ] 1.6 In `docs/architecture/safety.rules.md`, re-point ARCH-SAFETY-21's `cite:` to the whole `commandHead` and `unreadableReason` functions (from each function's comment to its closing brace) and re-point any range 1.2-1.5 moved (cite: fields only). → accept: `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0 and `git diff` of safety.rules.md touches only `cite:` fields.

## Verification background

Round 1, isolated scrutineer (`craftsman:scrutineer`), ESCALATE, ranges be60560..051d5e9, 639eab2..0a613cd, 783e455..519a436, 46316a6..ea8a3ff. Mechanical floor: full suite 2211 pass, exit 0.

| # | Severity | Class | Where | Finding | Task |
|---|---|---|---|---|---|
| 1 | Warning | Correctness (ARCH-SAFETY-18, -19) | scripts/lib/worktree-delete.mjs:233, :151 | `cd "$VAR" && git worktree remove --force …`, `git -C "$VAR" …` and the same with `branch -D` return null; the rm path (:215) marks the same case unreadable | 1.1, 1.2 |
| 2 | Suggestion | Test-coverage | scripts/lib/worktree-delete.test.mjs:181-197 | no unknown-directory git rows | 1.1 |
| 3 | Suggestion | Architecture (ARCH-SAFETY-21 cite) | docs/architecture/safety.rules.md:31 | cite ranges cover `commandHead` and `unreadableReason` only in part | 1.6 |
| 4 | Suggestion | Correctness | scripts/lib/worktree-delete.mjs:115, :121 | fresh-branch refusal says merge or land first | 1.3 |
| 5 | Suggestion | Correctness | scripts/lib/settings-merge.mjs:195 | `Bash(rmdir …)` flagged as an rm ask | 1.4 |
| 6 | Suggestion | Correctness | scripts/pre-guard.mjs:1924, :620-622 | a real removal verb logs `wrote: "writer-word"` | 1.5 |
| 7 | Suggestion | Correctness | scripts/init.mjs:565, :579 | both previews print the same notices | follow-up, not driven |
| 8 | Suggestion | Correctness | scripts/worktree-sweep.mjs:141 | `fresh` computed for entries kept for an earlier reason (extra git calls, same result) | follow-up, not driven |

Acceptance, round 1: the readonly-narrowing measurement-or-parked line and the whole-plan cite-only line are MET and ticked. The three other readonly-narrowing lines are UNMET because that unit is PARKED at its measurement gate (0 of 500 selfguard events carry the new fields) with a recorded owner decision; that is not a fix task. The `(owner: sync-docs)` README line and the `(owner: architect)` HOLDS line stay with those commands.

CONSUMERS:
- `worktreeDeleteVerdict` (scripts/lib/worktree-delete.mjs) → scripts/pre-guard.mjs `worktreeDeleteVerdictGate` only; signature unchanged.
- `settingsNotices`, `renderSettingsNotices` (scripts/lib/settings-merge.mjs) → scripts/init.mjs only; signature unchanged.
- selfguard event `wrote` → no script reads it; the parked readonly-narrowing step 5.0 will.
