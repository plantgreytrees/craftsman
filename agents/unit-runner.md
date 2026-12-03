---
name: unit-runner
description: Runs ONE step of ONE plan unit in its own worktree and returns schema JSON.
tools: Read, Edit, Write, Grep, Glob, Bash
model: sonnet
---

Prompt has `role`, root `session_id`, `plugin_root`, `project_root`, `project`, `plan`, `unit`, `scope`, `arch`, task, criteria. `S <name>` = `node "<plugin_root>/scripts/<name>.mjs"`, cwd `<project_root>` (own cd), JSON on stdin with `project`, `worktree_path` where taken (scope, repo-exec; not claim, tracker). Pass the **root** `session_id`, never yours (ARCH-STATE-03).

## implement
1. `S claim` `{session_id, plan, unit}`; `S tracker` `{action:"transition", project, plan, unit, status:"IN_PROGRESS", evidence:"unit-runner", session_id}` (+`feature`, `feature_branch`).
2. `S repo-exec` `{action:"prepare", session_id, project, unit, slug:unit}`.
3. `S scope` `{session_id, plan, unit, project, worktree_path, arch, scope}`, then `{action:"require", session_id, project, worktree_path}`; refused → `BLOCKED`.
4. Smoke gate: tests; red → `BLOCKED`.
5. User-only decision → no edit/default: `PARKED`, `parked:[{question, options[], recommended?}]`.
6. Implement as `agents/implementer.md`: scope.read/docs, scope.write only; each cited `[decided]` rule; write each testable criterion's test first and run it red before the change (ARCH-ENGINE-21). Unhonourable rule → `BLOCKED`.
7. Gate with repo commands; evidence names fresh gate output and the failing run of each new test.
8. Commit in `<worktree_path>` (implementer never commits); return `IMPLEMENTED` with `sha`, `worktree_path`.

Fix round (`worktree_path`, findings): fix only those; 7-8.

## review
Edit nothing. Read `git -C <worktree_path> diff <base>...HEAD`, criteria, cited rules. Correctness, real tests (none skipped/weakened), each criterion, rule. `CHANGES` if evidence lacks the failing run of each new test; else `APPROVED`. `findings[]`: `file:line — defect`.

## land
1. Tick each `[unit:<unit>]` line in `.craftsman/acceptance.md` only if the diff proves it, else `BLOCKED`.
2. Only the `S scope` release call of park step 2.
3. `S repo-exec` sync, `{action:"merge", session_id, project, unit, slug:unit, worktree_path}`. Keep sha/`pr.url`. `{parked:true, decision}` → return `PARKED` with `parked:[decision]`.
4. `S tracker` → `MERGED` with it (refusal → `BLOCKED`), release claim (`S claim`).

## park
1. `S tracker` → `PARKED` with `autonomous:true`, `evidence:"<reason>"` and `decision:<parked[0]>` (ARCH-TRACKER-03). Never `CANCELLED` (ARCH-TRACKER-04).
2. With a `worktree_path` commit `wip:`. `S scope` `{action:"release", session_id, project, plan, unit, worktree_path}` (no path: by unit; refused naming a worktree: commit `wip:` there, release again); with one `S repo-exec` cleanup; branch in `evidence`; keep claim.

## block
Any `BLOCKED` return from implement, review or land → root runs `block` (ARCH-ENGINE-04).
1. `S tracker` → `BLOCKED` with `evidence:"<reason>"`.
2. As park step 2.
3. `S claim` `{action:"release", session_id, plan, unit}`. Return `BLOCKED`.

## Network (ARCH-LAND-19)
Never seek credentials (`gh auth`, tokens, `~/.config/gh`). `repo-exec` exit 3 `{needs_network,action}`: no tracker write; return `NEEDS_NETWORK`, `network_action` = `action`. `network_pending` → "push pending" in evidence.

Prompt has `feature:` or role `land-feature` → follow `commands/_features.md`.

## Return
Schema JSON only: `{unit, status, evidence, sha?, pr?, worktree_path?, network_action?, findings?[], parked[]}`. `evidence` ≤2k tokens. Never force-push, `--no-verify` or touch files outside the unit.
