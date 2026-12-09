---
slug: scrutinise-unattended-run-friction
goal: A forced worktree or branch delete whose git directory the guard cannot read is refused when it names a worktree folder, a home-relative git directory is read correctly, and the guard's measurement labels and notices match their rules.
level: feature
parent: unattended-run-friction
priority: P2
idea: docs/ideas/unattended-run-friction.md
classification: in-scope — scrutinise rounds 1 and 2 of unattended-run-friction (isolated scrutineer, ESCALATE)
tracker_rows: [delete-guard-unknown-dir, delete-guard-home-dir]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: skipped(one fix unit per round, taken from the scrutineer's findings; no decomposition choice to make)
  plan_reviewer: skipped(root-only agent mode; criteria derived from the findings and the rules' check: fields)
coverage:
  contract:      N/A(no export added or removed; worktreeDeleteVerdict, settingsNotices and denySelfDisable keep their signatures)
  data:          N/A(no stored schema; the selfguard event keeps its three `wrote` values)
  config:        N/A(no config key)
  security:      2.1-2.2 (a home-relative git directory is resolved, never guessed; unknown directories still fail closed), 2.6 (hook path proven end to end)
  tests:         2.1, 2.3, 2.4, 2.6
  observability: 2.4 (`wrote` label matches the verb class on every branch)
  interface:     2.3 (init notices follow ARCH-SAFETY-20's literal text)
  docs:          2.5 (cite: fields only); safety.md stated limits: owner architect; README: owner sync-docs; CHANGELOG: N/A(owed: [Unreleased] is at its ARCH-SLIM-08 cap)
  rollback:      one merge commit per unit; revert it
units:
  - id: 1
    scope_id: delete-guard-unknown-dir
    project: .
    depends_on: []
    module: worktree delete guard unknown git directory + label and notice accuracy
    language: javascript
    security: high
    scope:
      read: [scripts/lib/worktree-delete.mjs, scripts/lib/worktree-delete.test.mjs, scripts/lib/settings-merge.mjs, scripts/safety-cites.test.mjs]
      docs: [docs/architecture/safety.rules.md, docs/architecture/state.rules.md]
      write: [scripts/lib/worktree-delete.mjs, scripts/lib/worktree-delete.test.mjs, scripts/pre-guard.mjs, scripts/pre-guard.test.mjs, scripts/lib/settings-merge.mjs, scripts/lib/settings-merge.test.mjs, docs/architecture/safety.rules.md]   # safety.rules.md: cite: fields only
    arch: [ARCH-SAFETY-18, ARCH-SAFETY-19, ARCH-SAFETY-20, ARCH-SAFETY-21, ARCH-SAFETY-02, ARCH-SAFETY-03, ARCH-STATE-16, ARCH-SLIM-07]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 2
    scope_id: delete-guard-home-dir
    project: .
    depends_on: [delete-guard-unknown-dir]
    module: delete guard home-relative git directory + ARCH-SAFETY-20 literal match
    language: javascript
    security: high
    scope:
      read: [scripts/lib/worktree-delete.mjs, scripts/lib/worktree-delete.test.mjs, scripts/lib/settings-merge.mjs, scripts/safety-cites.test.mjs]   # pre-guard.mjs, pre-guard.test.mjs, settings-merge.test.mjs: grep -n and read by range (ARCH-ENGINE-08)
      docs: [docs/architecture/safety.rules.md, docs/architecture/state.rules.md]
      write: [scripts/lib/worktree-delete.mjs, scripts/lib/worktree-delete.test.mjs, scripts/pre-guard.mjs, scripts/pre-guard.test.mjs, scripts/lib/settings-merge.mjs, scripts/lib/settings-merge.test.mjs, scripts/safety-cites.test.mjs, docs/architecture/safety.rules.md]   # safety.rules.md: cite: fields only
    arch: [ARCH-SAFETY-18, ARCH-SAFETY-19, ARCH-SAFETY-20, ARCH-SAFETY-21, ARCH-SAFETY-02, ARCH-SAFETY-03, ARCH-STATE-16, ARCH-SLIM-07]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
---

# Scrutinise fixes: unattended-run-friction

Rolling summary: round 1 (2026-12-09) found 0 Critical, 1 Warning, 7 Suggestions; unit 1 fixed five and merged as 60af75a. Round 2 (2026-12-09, range cfb814a..60af75a) found 0 Critical, 2 Warnings, 5 Suggestions; none disputed. Unit 2 fixes both Warnings and three Suggestions; two Suggestions are stated limits for safety.md (owner: architect). Round 1's tasks are in git history (cfb814a). Unit 2 merged as 6fe622e. Round 3 (2026-12-09, range 0f87483..6fe622e) found 0 Critical, 0 Warning, 0 Architecture and 2 Suggestions, none disputed; both are stated limits for safety.md (owner: architect), listed below.

### Step 1 — delete-guard-unknown-dir (., javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: none
- [x] 1.1-1.6 Landed as 60af75a (round 1; task text in git history at cfb814a).

### Step 2 — delete-guard-home-dir (., javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: delete-guard-unknown-dir
- [x] 2.1 RED first, in `scripts/lib/worktree-delete.test.mjs` on the real git fixtures, with the home directory pointed at a fixture parent for the test (set and restore `HOME`; never touch the real home): `git -C ~/<repo> branch -D <merged-with-own-commit>` returns null, `git -C ~/<repo> branch -D <unmerged>` is refused as not merged (not as "cannot be read"), `git -C ~/<repo> worktree remove --force .worktrees/u` (dirty) is refused for the uncommitted change, and `git -C ~ branch -D <name>` is judged in the home directory. `git -C ~other/x branch -D <name>` stays an unknown directory (judged against root, as round 1 decided). → accept: the first row fails before 2.2 with the "cannot be read" refusal.
- [x] 2.2 In `scripts/lib/worktree-delete.mjs`, expand `~` and `~/` in a `-C` value exactly as the `cd` branch of the scan does; put the expansion in one small helper that both the `cd` branch and `gitCommand` call, so the two cannot disagree again. Nothing else about unknown directories changes. → accept: 2.1 passes; every existing row in the file passes unedited.
- [x] 2.3 Restore ARCH-SAFETY-20's literal text in `scripts/lib/settings-merge.mjs`: an `rm-ask` notice for every `permissions.ask` entry that, after trimming, begins `Bash(rm` (`startsWith`), which includes `Bash(rm*)` and `Bash(rmdir *)`. In `scripts/lib/settings-merge.test.mjs` replace round 1's `Bash(rmdir *)` no-notice row with rows asserting that `Bash(rm*)` and `Bash(rmdir *)` each get a notice (the rule says "any entry beginning `Bash(rm`"); the `rm -rf`, `rm -r` and `rm:*` rows are unchanged. Re-point ARCH-SAFETY-20's `cite:` if lines move. → accept: `node --test scripts/lib/settings-merge.test.mjs scripts/init.test.mjs` exits 0 with init.test.mjs unedited.
- [x] 2.4 `scripts/pre-guard.mjs` cannot-read refusal (~:1924): the third branch of `wrote` (reached through `WRITE_ANY_TEXT`: a variable command word plus plain `sed` or `perl`) logs `writer-word`, since no removal verb is involved; `removal-word` is logged only where `writerKind` finds a removal verb at command position. Label set, refusal text, exit code and which commands are refused do not change. In `scripts/pre-guard.test.mjs` update only the `wrote` expectation of the row that pinned that branch as `removal-word` (name it in the hand-back) and keep its no-argument-text assertion. → accept: `node --test scripts/pre-guard.test.mjs` exits 0.
- [x] 2.5 In `docs/architecture/safety.rules.md` (cite: fields only): add `writerKind`'s range to ARCH-SAFETY-21's `cite:` and re-point any range 2.2-2.4 moved; add `"writerKind"` to ARCH-SAFETY-21's symbols in `scripts/safety-cites.test.mjs`. → accept: `node --test scripts/safety-cites.test.mjs` exits 0 and `git diff` of safety.rules.md touches only `cite:` fields.
- [x] 2.6 One end-to-end row in `scripts/pre-guard.test.mjs` through the hook process: `cd "$P" && git branch -D <unmerged>` in a real git fixture exits 2, stderr names the reason and the fix, stdout holds no prompt JSON, and a `worktree_delete_blocked` event is logged without the command text. → accept: the row passes; `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0.

## Verification background

Round 2, isolated scrutineer (`craftsman:scrutineer`), ESCALATE, range cfb814a..60af75a. Mechanical floor: full suite 2214 pass, exit 0.

| # | Severity | Class | Where | Finding | Task |
|---|---|---|---|---|---|
| 1 | Warning | Correctness (ARCH-SAFETY-19: false block on an ordinary command) | scripts/lib/worktree-delete.mjs:156 | `git -C ~/repo branch -D <name>` is always refused as "its state cannot be read": `~` is not expanded in a `-C` value, while `cd` (:188) expands it | 2.1, 2.2 |
| 2 | Warning | Architecture (ARCH-SAFETY-20, decided) | scripts/lib/settings-merge.mjs:181 | round 1's `RM_ASK` pattern skips `Bash(rmdir *)` and `Bash(rm*)`, but the rule says any entry beginning `Bash(rm` | 2.3 (code returns to the rule; the rule is not edited) |
| 3 | Suggestion | Security (stated limit, ARCH-SAFETY-19) | scripts/lib/worktree-delete.mjs:149-163 | an unquoted command substitution as the `-C` value (`git -C $(pwd) branch -D x`) is split by the word reader and not judged; the quoted form is refused | safety.md stated limit (owner: architect) |
| 4 | Suggestion | Correctness (fails closed) | scripts/lib/worktree-delete.mjs:265 | an unknown git directory is judged against root, so `cd "$T" && git branch -D feat` is refused when root has an unmerged `feat` even if `$T` is another repository | safety.md stated limit (owner: architect) |
| 5 | Suggestion | Correctness | scripts/pre-guard.mjs:1924 | the `WRITE_ANY_TEXT` branch still logs `removal-word` for a variable command word plus sed or perl | 2.4 |
| 6 | Suggestion | Architecture (ARCH-SAFETY-21 cite) | docs/architecture/safety.rules.md:31 | the cite leaves out `writerKind` (pre-guard.mjs:2357-2364) | 2.5 |
| 7 | Suggestion | Test-coverage | scripts/pre-guard.test.mjs | no row through the hook for an unknown-directory delete | 2.6 |

Round 3 Suggestions (flagged, not driven; stated limits):
- scripts/lib/worktree-delete.mjs:156 — after a `cd` to a variable, a later absolute or home-relative `-C` value is still treated as unknown and judged against the session's repository, so `cd "$P" && git -C /other/repo branch -D x` is not judged in `/other/repo`. A spelling a model rarely writes (ARCH-SAFETY-19).
- scripts/lib/worktree-delete.mjs:156, :168-170 — a quoted or escaped tilde (`-C "~/x"`) is expanded to the home directory although the shell keeps it literal; the same holds for `cd` and `rm`.

Owner question recorded, not driven: ARCH-SAFETY-20 names every ask "beginning `Bash(rm`", so `Bash(rmdir *)` gets the recursive-delete notice. Narrowing the rule's wording to the `rm` command alone is a decision change for `/craftsman:architect`.

Acceptance, round 2: nothing new ticked. The three open readonly-narrowing lines stay UNMET because that unit is PARKED at its measurement gate with a recorded owner decision. The `(owner: sync-docs)` README line and the `(owner: architect)` HOLDS line stay with those commands.

CONSUMERS:
- `worktreeDeleteVerdict` (scripts/lib/worktree-delete.mjs) → scripts/pre-guard.mjs `worktreeDeleteVerdictGate` only; signature unchanged.
- `settingsNotices`, `renderSettingsNotices` (scripts/lib/settings-merge.mjs) → scripts/init.mjs only; signature unchanged.
- selfguard event `wrote` → no script reads it; the parked readonly-narrowing step 5.0 will.
