---
slug: unattended-run-friction
status: architected
verdict: pursue-with-changes
confidence: medium
depth: deep
isolation: isolated
created: 2026-12-09
updated: 2026-12-09
related: [docs/ideas/autonomous-e2e-loop.md, docs/ideas/guard-redesign.md, docs/plans/sandbox-auto-flow.md, docs/plans/sandbox-auto-flow-phase-2.md, docs/plans/investigate-auto-flow-friction.md, docs/plans/followup-auto-flow-friction.md, docs/plans/sweep-keeps-fresh-worktrees.md, docs/architecture/safety.rules.md, docs/architecture/auto.rules.md]
touches: [scripts/pre-guard.mjs, scripts/pre-guard.test.mjs, scripts/safety-claims.test.mjs, scripts/lib/settings-merge.mjs, scripts/lib/settings-merge.test.mjs, scripts/lib/worktree-delete.mjs, scripts/worktree-sweep.mjs, scripts/safety-cites.test.mjs, scripts/session-context.mjs, scripts/session-context.test.mjs, commands/init.md, commands/instruction.md, docs/architecture/safety.md, docs/architecture/safety.rules.md, CHANGELOG.md]
---

# Idea: Confine deletes to the project tree without stopping unattended runs

## Proposal (neutral restatement)
**Problem.** On one maintainer's machine (six sibling repos under
`~/Repositories`, craftsman driving unattended runs) sessions pause for human
approval on recursive deletes, and are refused or slowed by guard and sandbox
friction.

**Requirement.** File deletion and listing run without a prompt inside the
project tree and a small set of needed extra folders. Everywhere else they are
impossible or prompted. Unattended runs stop for a person only on real
decisions.

**Question judged.** Which combination of mechanisms meets both halves, at
which settings scope, and what craftsman itself should change.

**Done.** No approval prompt for a delete inside the allowed roots across an
unattended run. A delete outside them cannot succeed silently. An external
blocker is reported once and the run ends.

**What changed since the first evaluation (same day, standard depth).** The
unproven platform claims were read at source. The hang transcripts and every
recursive delete in 60 sessions were classified. The repeated-blocker loop was
traced to its source. A second, deeper isolated critic judged seven candidate
mechanisms and ran a second round against its own verdict.

## Verdict
**PURSUE-WITH-CHANGES** (medium). The delete prompts are worth removing, and
the way to do it is a settings change the owner applies, not craftsman code:
sandbox on first, then the two `rm` ask rules removed. That delivers nearly
all of "no prompt inside the roots". The second half of the requirement cannot
be fully met today: a hard "impossible outside the roots" boundary would break
craftsman's own network step, so an outside-root delete stays a classifier
decision, not a wall. The guard false positives are a real but separate cost
and belong in their own plan. The repeated-blocker loop has no lever in
craftsman yet and is a spike only.

The fact most likely to flip it: whether auto mode still prompts or denies an
in-root `rm -rf` once the two asks are gone. If it does, the cheap slice
delivers nothing and everything beyond the runbook defers.

| criterion | score 1–5 | evidence |
|---|---|---|
| value (problem is real and frequent) | 4 for the settings slice, 2 for the rest | 244 recursive-delete segments in 60 sessions, each matching an ask rule; one confirmed hang plus three noted; guard refusals cost retries, not hangs; the loop is one event |
| system fit (aligns with architecture + direction) | 4 for the slice, 2 for the full set | ARCH-SAFETY-01 and -12 support it (`docs/architecture/safety.rules.md:11,22`); a hard boundary conflicts with `commands/_network.md:8` and ARCH-SAFETY-16 (`safety.rules.md:26`) |
| cost (build + maintain) — 5 = cheap | 5 for settings, 2 for guard work | `scripts/pre-guard.mjs` is 2,302 lines with 95 commits since 2026-10-20 |
| risk (blast radius, failure modes) — 5 = low | 3 | in-project deletes become silent; unsandboxed retries are judged by a classifier only |
| reversibility — 5 = trivially undone | 5 | settings lines; guard changes revert cleanly |
| evidence strength (research + repo proof) | 4 | docs read at source; transcripts classified; auto-mode behaviour after the change, and the sandboxed test suite, are untested |

## Overlap & prior work
Classification: **extends**.

- **ARCH-SAFETY-01** (`docs/architecture/safety.rules.md:11`). Outside-root
  deletes belong to the Claude Code sandbox.
- **ARCH-SAFETY-12** (`safety.rules.md:22`, `docs/architecture/safety.md:41`).
  The block `/craftsman:init` offers holds no `rm` ask (owner decision
  2026-10-27), and its merge never removes one already in a file. The user
  file, Gleam and Artist still carry them, so the decision never reached this
  machine.
- **ARCH-SAFETY-13** (`safety.rules.md:23`). A session may not edit the
  `sandbox` key of a settings file. The owner applies the change, or the
  yes-gated `/craftsman:init` merge does.
- **ARCH-SAFETY-16** (`safety.rules.md:26`) and `commands/_network.md:8`. Root
  runs fetch and push outside the sandbox, and init must not add an
  `excludedCommands` entry.
- **ARCH-SAFETY-17** (`safety.rules.md:27`). Text guards are accident
  prevention. A false positive is narrowed only where the text is provably
  inert.
- **ARCH-AUTO-02 and -12** (`docs/architecture/auto.rules.md:12,22`).
  `/craftsman:auto` is already the single entry with one consolidated question
  round and must not default an open decision.
- **`docs/ideas/guard-redesign.md`** (architected). The home for guard
  false-positive work.
- **Plans** `sandbox-auto-flow`, `sandbox-auto-flow-phase-2`,
  `investigate-auto-flow-friction`, `followup-auto-flow-friction`
  (`docs/plans/TRACKER.md:68-83,96,107-115`, all COMPLETE). None covers
  user-scope asks or the evaluator loop.
- **`docs/plans/sweep-keeps-fresh-worktrees.md`** (untracked). The concurrent
  sweep bug is still open and matters once in-project deletes are silent.

## System fit (whole project)
- **Contract ripple.** `SANDBOX_BLOCK` (`scripts/lib/settings-merge.mjs:9-12`)
  and `sandboxGaps` (`settings-merge.mjs:154-172`) are read by
  `scripts/init.mjs`, `scripts/session-context.mjs` and their tests. They
  change only for the optional leftover-ask notice.
- **Data.** N/A (no stored schema).
- **Config & flags.** User `~/.claude/settings.json` asks on `rm -r *` and
  `rm -rf *` and has no `sandbox` key. Craftsman, Loost and Loost-Gallery have
  no sandbox. Gleam and Artist have the sandbox on and their own `rm` asks.
  Corrected by `/architect` on 2026-12-09: the user file does hold
  `autoAllowBashIfSandboxed`, `filesystem.allowWrite` and `excludedCommands`,
  but at the top level instead of under `sandbox`, where they most likely
  have no effect. No file sets `allowUnsandboxedCommands`.
- **Security.** Asks removed before the sandbox is on leave only the auto-mode
  classifier between a stray `rm -rf ~/x` and the disk. Write, Edit and hooks
  run outside the sandbox.
- **Tests.** `scripts/pre-guard.test.mjs`, `scripts/safety-claims.test.mjs`,
  `scripts/settings-merge.test.mjs`, `scripts/session-context.test.mjs`.
  Whether the suite passes sandboxed is untested.
- **Observability.** Sandbox bypasses are counted. Approved prompts are not
  recorded.
- **UI.** N/A (no user interface).
- **Docs.** `docs/architecture/safety.md`, `safety.rules.md`,
  `commands/init.md`.

**Second-order effects.** A wrong `rm -rf` of an unpushed worktree is no
longer prompted, because the sandbox allows the whole project and only the
text guards protect the main checkout (ARCH-SAFETY-17). Guard narrowing
enlarges the most-reviewed file in the repo. Stack: Node `.mjs` hook scripts
and markdown commands.

## Research
**Platform, read at source on 2026-12-09.**

- **Ask outranks allow.** "A matching ask rule prompts even when a more
  specific allow rule also matches the same call." Rules from every settings
  level are combined, so a project file cannot cancel a user-scope ask. A hook
  returning allow does not bypass an ask. An ask fires inside `cd X &&`, loops
  and subshells, "even in auto mode".
  https://code.claude.com/docs/en/permissions
- **Auto mode.** Ask rules "are evaluated before the classifier". `autoMode`
  rules are read from user settings only, never project settings.
  https://code.claude.com/docs/en/auto-mode-config
- **Sandbox write roots.** "The working directory, a per-user temp directory,
  and any directories you've added." `sandbox.filesystem.allowWrite` adds
  roots; arrays merge across scopes; on Linux an entry for a path that does
  not exist has no effect. https://code.claude.com/docs/en/sandboxing
- **Always protected.** `.claude` settings files, `.claude` skills, agents,
  commands and hooks, shell rc files, `.git` hooks and config, and most of
  `~/.claude`. An `allowWrite` entry does not lift this. Same page.
- **Auto-allow.** `sandbox.autoAllowBashIfSandboxed` defaults to `false`
  (changed in 2.1.324 per the settings page, 2.1.325 per the changelog;
  installed 2.1.340). Content-scoped asks still prompt with it on. Commands
  with an assignment prefix go through the regular flow anyway.
  https://code.claude.com/docs/en/settings-reference
- **Escape hatch.** Claude may retry with `dangerouslyDisableSandbox`;
  `allowUnsandboxedCommands: false` makes that parameter ignored. In auto mode
  a classifier reviews the unsandboxed command.
  https://code.claude.com/docs/en/sandboxing
- **Scope of the sandbox.** Subagents use the parent's configuration. Read,
  Edit, Write, hooks and local MCP servers run outside it. Same page.

**Transcripts** (2,887 files; approved prompts leave no trace).

| finding | count |
|---|---|
| recursive-delete segments, 60 most recent sessions | 244 |
| target inside the project or its worktrees | about 118 |
| target in temp or job scratch | about 53 |
| target in `~/scratch` | about 58 |
| target elsewhere under `~/.claude` | 0 |
| target inside a script for another machine | 4 |
| true hangs on a pending delete (Gleam subagent, 2026-12-03) | 1 |
| Gleam calls with the sandbox disabled | 11,970 |
| of those, with no failed sandboxed attempt first | 97.6% |
| classifier "no verdict" on a leading `cd` | 47 |
| pre-guard refusals, 26 of 40 recent sessions | 575 |
| "removal word" refusals (about 20 with a real `rm`) | 185 |
| "cannot read that writes and names craftsman state" | 142 |
| repeats of one blocker in Gleam session `5af65800` | 781 |

- **Why Gleam bypasses.** Of 288 bypasses that followed a failure: writes to
  `~/scratch` about 50, docker socket 42, blocked hosts 16, a dotnet socket
  error 10.
- **Guard triggers.** An assignment prefix (101, refused at
  `scripts/pre-guard.mjs:1341`) and `for` loops (46). The removal-word list
  includes `mv`, `find`, `xargs` and `rsync` (`scripts/pre-guard.mjs:396`).
  Three read-only commands were refused during this evaluation.
- **The loop.** Each repeat followed a "Not met" message from the platform's
  `/goal` evaluator over about six hours on 2026-12-05. `scripts/stop-gate.mjs`
  has no goal handling. The goal text already said a printed blocker counts as
  met (`commands/instruction.md:44`).
- **Plain `ls`** was never prompted or denied by the permission system.

**Mechanisms judged.**

| | mechanism | outcome |
|---|---|---|
| M1 | sandbox on, per project | adopt, first step |
| M2 | remove the two `rm` asks (user file, Gleam, Artist) | adopt, only after M1 |
| M3 | `allowWrite` for `~/scratch` | adopt; `~/.claude/jobs` only if shown to have effect |
| M4 | `allowUnsandboxedCommands: false` (hard boundary) | drop for now: breaks the network step |
| M5 | forbid recursive deletes in task text | stopgap only; loses to 244 habitual calls |
| M6 | craftsman changes (guard narrowing, notices, loop) | split out; see Recommendations |
| M7 | do nothing | rejected: contradicts ARCH-SAFETY-12 |

## Critique
- **Steelman.** Every recursive delete hits a user-scope ask that nothing can
  override, including inside loops and in auto mode. ARCH-SAFETY-12 already
  decided these asks do not belong. Removing them is cheap and matches decided
  rules.
- **Strongest case against.**
  - A hard boundary (M4) breaks root's network step, and the obvious escape is
    forbidden by ARCH-SAFETY-16.
  - Auto-allow may buy little in auto mode, where a classifier reviews
    sandboxed commands anyway.
  - The loop fix has no lever: the "Not met" messages come from the platform.
  - Guard narrowing is the expensive part and should not ride on a settings
    edit.
  - User-scope sandbox would spread Gleam's bypass habit to repos that have
    never run sandboxed.
- **Hidden assumptions.**
  - Auto mode approves an in-root `rm -rf` once the ask is gone. Test: remove
    the two lines, run one unattended unit, count prompts.
  - The Craftsman suite passes sandboxed. Test: run it once with the sandbox
    on.
  - `~/.claude/jobs` is writable under the sandbox. Test: check the `/sandbox`
    configuration view.
  - Auto-allow changes anything in auto mode. Test: compare "no verdict"
    counts before and after.
- **Failure modes.**
  - Asks removed before the sandbox is on.
  - Silent in-project deletes of unpushed work.
  - A missing `~/scratch` on a fresh machine silently loses its write root.
  - Bypass counts stay in the thousands, so the classifier remains the real
    boundary.
- **Kill criteria.**
  - A prompt still fires on an in-root delete after the asks are removed.
  - The suite or `/craftsman:auto` fails sandboxed in a way only
    `excludedCommands` fixes.
  - Guard narrowing needs a pinned refusal in `scripts/pre-guard.test.mjs` to
    loosen.
  - The loop turns out to be evaluator behaviour craftsman cannot reach.
- **Cheaper alternatives.**
  - Do nothing: about four hangs on record and hundreds of rubber-stamped
    prompts.
  - Smallest slice (recommended): the owner settings runbook, no craftsman
    code.
- **Second round, against the critic's own verdict.** The slice gives up the
  hard half of the requirement: without M4 an unsandboxed delete outside the
  roots is judged by a classifier. Asking on every unsandboxed call would
  prompt on about 12,000 habitual bypasses and recreate the hangs. The verdict
  stands, with the gap stated as an owner decision.

## Disputed
- **Critic: do not offer `autoAllowBashIfSandboxed` until measured.** Kept for
  craftsman's `SANDBOX_BLOCK`. Softened for the owner's own files: outside
  auto mode it is what stops prompts on sandboxed commands, so it is worth
  setting if any runs use the default mode. Listed as an open question.
- **Critic: transcript counts were not recounted.** Unchanged. The counts come
  from two read-only sweeps; the second fell back to `jq` and `grep` after the
  guard refused its script.
- **Root addition, not from the critic.** A user-scope `autoMode.soft_deny`
  entry for recursive deletes outside the project, temp and `~/scratch` is a
  cheap extra layer on unsandboxed retries. Untested; treat as a spike.

## Recommendations
1. **Owner settings runbook, in this order, no plan needed.**
   1. Turn the sandbox on in Craftsman, Loost and Loost-Gallery through the
      existing `/craftsman:init` offer.
   2. Add `~/scratch` to `sandbox.filesystem.allowWrite` at user scope.
   3. Remove `Bash(rm -r *)` and `Bash(rm -rf *)` from the user file, Gleam
      and Artist. Keep the asks on `sudo`, force push, hard reset and
      `git clean`.
   4. Run one unattended unit and count prompts.
2. **Fix Gleam's sandbox gaps** so bypassing stops being a habit: `~/scratch`
   (step 1.2) and `network.allowedDomains` for github.com, api.nuget.org and
   huggingface.co.
3. **Accept, as an explicit owner decision,** that "off limits elsewhere" is
   enforced by the sandbox plus the auto-mode classifier on retries, not by a
   hard wall, until the network step has a design that survives
   `allowUnsandboxedCommands: false`.
4. **Guard false positives as their own plan** under
   `docs/ideas/guard-redesign.md`, refusal tests first: the assignment prefix,
   `for` loops, and read-only chains refused as writes.
5. **Blocker loop: spike only.** Read the goal text and evaluator reasons in
   session `5af65800` before designing anything.
6. **Optional, low priority:** one `sandboxGaps` notice naming a leftover `rm`
   ask, shown only when the sandbox is on.
7. **Leave rule-conflict questions alone.** They are owner decisions
   (ARCH-AUTO-02).

8. **Merged-or-safe check before a worktree is deleted** (owner answer,
   2026-12-09). Once the `rm` asks are gone, a raw `rm -rf` of a worktree, a
   forced `git worktree remove` or a `git branch -D` needs one check that the
   work is merged or otherwise safe to drop. The worktree sweep already
   decides this from evidence: merged into a remote-tracking base ref and
   clean (`scripts/worktree-sweep.mjs:55-57,122-137`, ARCH-SAFETY-07 at
   `docs/architecture/safety.rules.md:17`). Reuse that test; do not write a
   second one. What happens on "not merged" (refuse, or ask once) is for
   `/architect`.
9. **Write roots are the folders Claude Code itself uses in a session**
   (owner answer, 2026-12-09), not a hand-picked list. Known so far: the
   project tree and its worktrees, the per-user temp folder (both default
   roots), `~/scratch`, and `~/.claude/jobs` if the sandbox honours it.
   Project memory is written by the Write tool, outside the sandbox. Confirm
   the full set with a spike before fixing the `allowWrite` list.

## Open questions
- Is a classifier-judged boundary outside the roots acceptable for now
  (recommendation 3), or is a hard wall required before the asks come off?
  **Answered 2026-12-09: acceptable for now.**
- Should the sandbox be per project (recommended) or at user scope for all
  repos? **Not answered; per project stands as the default.**
- Do any unattended runs use a mode other than auto mode? That decides whether
  `autoAllowBashIfSandboxed` matters. **Not answered.**
- Is `~/scratch` the only extra folder runs should write? **Answered
  2026-12-09: no; use whatever folders Claude needs in any session
  (recommendation 9).**
- Raised by the owner 2026-12-09: a delete should get one check first that the
  work is merged or safe to remove (recommendation 8). Read here as applying
  to worktrees and branches; confirm if it was meant for every delete.

## Architecture decisions (2026-12-09)
Decided with the owner and written as ARCH-SAFETY-18 to -21 in
`docs/architecture/safety.rules.md` (ARCH-SAFETY-19 replaces -17):

- A delete guard for worktrees and branches that refuses and names the safe
  command; unreadable targets refused only when they name a worktree folder.
- Guard narrowing for read-only commands and harmless redirects only, after
  measurement; every pinned refusal stays.
- A notice in `/craftsman:init`'s preview for leftover `rm` asks and misplaced
  sandbox keys; no `allowWrite` offer.
- Three plans plus two investigations; the `rm` asks come off only after the
  delete guard lands.

## Next step
`/craftsman:instruction unattended-run-friction`. Recommendation 1 stays the
owner's to apply, with the `rm` asks removed last.
