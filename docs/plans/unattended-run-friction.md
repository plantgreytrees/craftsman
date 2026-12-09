---
slug: unattended-run-friction
goal: Deleting an unmerged worktree or branch is refused with the safe command named, /craftsman:init names leftover rm asks and misplaced sandbox keys, and read-only commands stop being refused by the guard.
level: feature
priority: P2
idea: docs/ideas/unattended-run-friction.md
classification: in-scope — idea verdict pursue-with-changes, architected 2026-12-09 (ARCH-SAFETY-18, -19, -20, -21; owner chose every decision)
tracker_rows: [cites-repoint, selfguard-event, init-settings-notice, worktree-delete-guard, readonly-narrowing]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
  strategist: plan-strategist recommended option B (split the cite re-point from the event logging, five units) over the four units as given (main stays red behind a pre-guard edit) and folding the event into the narrowing (breaks ARCH-SAFETY-21's "lands before any narrowing")
  plan_reviewer: skipped(root-only agent mode; criteria derived from the rules' check: fields, the analyst's report and the strategist's report)
coverage:
  contract:      3.1 (new export settingsNotices; mergeSettings, sandboxGaps and their callers unchanged), 4.1 (new export worktreeEvidence; listWorktrees keeps its fields and keep reasons), 4.2 (new module scripts/lib/worktree-delete.mjs)
  data:          N/A(no stored schema; one new event name and three new fields on the selfguard event, both in the append-only events log)
  config:        N/A(no new config key; the guard has no switch, so nothing under worktrees.* changes)
  security:      2.1 (event never carries argument text), 4.2-4.4 (fail closed, exit 2, never a prompt), 5.1-5.3 (every pinned refusal stays; repointing names stay refused)
  tests:         1.1, 2.2, 3.3, 4.5, 4.6, 5.1, 5.4
  observability: 2.1 (selfguard reason, write condition, head), 4.3 (worktree_delete_blocked event)
  interface:     3.2 (init --settings-diff and --user-settings-diff output), 4.3 (refusal text naming the fix)
  docs:          1.2 (agents/scrutineer.md); rule cite: fields re-pointed by each unit that moves cited lines (2.3, 4.7, 5.5); README and safety.md prose: owner sync-docs / architect; CHANGELOG: N/A(owed: [Unreleased] is at 8181 of 8192 bytes under ARCH-SLIM-08, so the bullet waits for the next release cut)
  rollback:      each unit is one merge commit; revert it. Units 4 and 5 are independent of each other's revert
units:
  - id: 1
    scope_id: cites-repoint
    project: .
    depends_on: []
    module: safety-cites + scrutineer severity re-point to ARCH-SAFETY-19
    language: javascript
    security: normal
    scope:
      read: [scripts/safety-cites.test.mjs, scripts/scrutineer-severity.test.mjs, agents/scrutineer.md]   # doc-size-policy.mjs: grep -n "ARCH-SAFETY-17" and read that line
      docs: [docs/architecture/safety.rules.md, docs/architecture/slim.rules.md]
      write: [scripts/safety-cites.test.mjs, scripts/scrutineer-severity.test.mjs, agents/scrutineer.md, scripts/doc-size-policy.mjs]
    arch: [ARCH-SAFETY-19, ARCH-SLIM-01, ARCH-SLIM-17]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [doc-size-policy], mcp: [] }
  - id: 2
    scope_id: selfguard-event
    project: .
    depends_on: [cites-repoint]
    module: pre-guard cannot-read selfguard event fields
    language: javascript
    security: high
    scope:
      read: [scripts/safety-cites.test.mjs]   # pre-guard.mjs is ~160 KB and pre-guard.test.mjs ~226 KB: grep -n "denySelfDisable\|cannot read that writes\|function commandHead\|WRITE_TEXT\|ev: \"selfguard\"" and read by range with Bash (ARCH-ENGINE-08); edit by exact-match splice
      docs: [docs/architecture/safety.rules.md, docs/architecture/state.rules.md]
      write: [scripts/pre-guard.mjs, scripts/pre-guard.test.mjs, docs/architecture/safety.rules.md]   # safety.rules.md: cite: fields only
    arch: [ARCH-SAFETY-21, ARCH-SAFETY-19, ARCH-SAFETY-13, ARCH-SAFETY-02, ARCH-SAFETY-03, ARCH-STATE-16]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 3
    scope_id: init-settings-notice
    project: .
    depends_on: [cites-repoint]
    module: /craftsman:init settings preview notices
    language: javascript
    security: normal
    scope:
      read: [scripts/lib/settings-merge.mjs, commands/init.md]   # settings-merge.test.mjs, init.mjs (:480-580), init.test.mjs: grep -n "settings-diff\|renderSettingsDiff" and read by range
      docs: [docs/architecture/safety.rules.md, docs/architecture/slim.rules.md, docs/architecture/plan.rules.md]
      write: [scripts/lib/settings-merge.mjs, scripts/lib/settings-merge.test.mjs, scripts/init.mjs, scripts/init.test.mjs, commands/init.md, scripts/safety-cites.test.mjs, docs/architecture/safety.rules.md]   # safety.rules.md: cite: fields only
    arch: [ARCH-SAFETY-20, ARCH-SAFETY-12, ARCH-SAFETY-16, ARCH-SAFETY-10, ARCH-SLIM-01, ARCH-SLIM-17, ARCH-PLAN-04]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [doc-size-policy], mcp: [] }
  - id: 4
    scope_id: worktree-delete-guard
    project: .
    depends_on: [selfguard-event]
    module: worktree and branch delete guard
    language: javascript
    security: high
    scope:
      read: [scripts/worktree-sweep.mjs, scripts/lib/shell-words.mjs, scripts/lib/force-block.mjs, scripts/safety-cites.test.mjs]   # worktree-sweep.test.mjs (fixture helpers), pre-guard.mjs and pre-guard.test.mjs: grep -n and read by range (ARCH-ENGINE-08)
      docs: [docs/architecture/safety.rules.md, docs/architecture/state.rules.md, docs/architecture/landing.rules.md]
      write: [scripts/worktree-sweep.mjs, scripts/worktree-sweep.test.mjs, scripts/lib/worktree-delete.mjs, scripts/lib/worktree-delete.test.mjs, scripts/pre-guard.mjs, scripts/pre-guard.test.mjs, scripts/safety-cites.test.mjs, docs/architecture/safety.rules.md]   # safety.rules.md: cite: fields only
    arch: [ARCH-SAFETY-18, ARCH-SAFETY-19, ARCH-SAFETY-07, ARCH-SAFETY-02, ARCH-SAFETY-03, ARCH-STATE-15, ARCH-STATE-16, ARCH-LAND-09, ARCH-LAND-31, ARCH-SLIM-07]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 5
    scope_id: readonly-narrowing
    project: .
    depends_on: [selfguard-event, worktree-delete-guard]
    module: pre-guard read-only narrowing
    language: javascript
    security: high
    scope:
      read: [scripts/lib/force-block.mjs, scripts/safety-claims.test.mjs, scripts/safety-cites.test.mjs]   # pre-guard.mjs and pre-guard.test.mjs: grep -n "READ_ONLY_HEADS\|ACTING_OPTIONS\|unsafe(\|KEYWORDS\|ASSIGNMENT\|cannot read that writes\|24.2" and read by range (ARCH-ENGINE-08)
      docs: [docs/architecture/safety.rules.md, docs/architecture/state.rules.md]
      write: [scripts/pre-guard.mjs, scripts/pre-guard.test.mjs, scripts/safety-claims.test.mjs, docs/architecture/safety.rules.md]   # safety.rules.md: cite: fields only; safety-claims.test.mjs: new allow rows only
    arch: [ARCH-SAFETY-19, ARCH-SAFETY-21, ARCH-SAFETY-18, ARCH-SAFETY-13, ARCH-STATE-16, ARCH-SLIM-07]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
---

# Plan: remove avoidable guard friction from unattended runs

## Outcome
Deleting an unmerged worktree or branch is refused with the safe command named, `/craftsman:init` names leftover `rm` asks and misplaced sandbox keys, and read-only commands stop being refused by the guard.

## Scope Steps (executable core)

### Step 1 — cites-repoint (., javascript, normal)
Tooling: implementer implementer · gates code-reviewer · guards doc-size-policy
Depends on: none
- [ ] 1.1 In `scripts/safety-cites.test.mjs`, replace the `"ARCH-SAFETY-17"` HOLDS entry with entries for the four new rules, keyed to what each rule's `cite:` holds today: `"ARCH-SAFETY-18": { "scripts/worktree-sweep.mjs": ["mergedInto", "keep"] }`, `"ARCH-SAFETY-19": { "scripts/pre-guard.mjs": ["gitTargets", "Git mutation blocked", "environment assignment prefix", "cannot read that writes"] }`, `"ARCH-SAFETY-20": { "scripts/lib/settings-merge.mjs": ["sandboxGaps"] }`, `"ARCH-SAFETY-21": { "scripts/pre-guard.mjs": ["cannot read that writes", "commandHead"] }`. → accept: `node --test scripts/safety-cites.test.mjs` exits 0 (it fails on main today with 2 failures).
- [ ] 1.2 In `agents/scrutineer.md` line 17, change `(ARCH-SAFETY-17)` to `(ARCH-SAFETY-19)`; change nothing else (same byte count, the cap in doc-size-policy.mjs is unchanged). In `scripts/scrutineer-severity.test.mjs`, re-point the comment, the test name and the regex to ARCH-SAFETY-19. In `scripts/doc-size-policy.mjs:205`, re-point the comment to ARCH-SAFETY-19 (was -17); do not touch any cap or CAP_TRADES value. → accept: `node --test scripts/scrutineer-severity.test.mjs scripts/doc-size-policy.test.mjs` exits 0 and `grep -rn "ARCH-SAFETY-17" scripts agents commands workflows hooks` prints nothing.
- [ ] 1.3 Run the whole suite. → accept: `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0.

### Step 2 — selfguard-event (., javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: cites-repoint
- [ ] 2.1 In `scripts/pre-guard.mjs`, give the "a command the guard cannot read that writes and names craftsman state" refusal (the `denySelfDisable` call after `allHits.some((h) => h.startsWith("("))`, ~:1922) three extra event fields: `reason` (the text of the first "(" hit, which is the parser's own reason and holds no argument beyond what the docguard event already logs), `wrote` (which condition made it a write, first match of `"redirect"`, `"writer-word"`, `"removal-word"`, in the order the condition tests them), and `head` (the result of the existing `commandHead(command)`). Pass them through an optional third parameter of `denySelfDisable(what, advice, extra)` that is spread into the `logEvent` object; every other caller is unchanged and logs exactly what it logs today. Never log the command text. Keep the edit inside the two existing blocks so the lines above them do not move. → accept: the refusal's stderr text and exit code 2 are unchanged.
- [ ] 2.2 RED first, in `scripts/pre-guard.test.mjs`: a test that runs a command the parser gives up on that names craftsman state (use an existing refused row of that kind), then reads the events log and asserts the `selfguard` event holds `reason`, `wrote` and `head`, that `head` is a bare command word, and that no field of the event contains an argument of the command (assert a marker argument such as a path with a unique token is absent from the serialised event). Add one row per `wrote` value. → accept: the tests fail before 2.1 and pass after; every existing test in the file still passes.
- [ ] 2.3 If 2.1 moved any line that a rule cites (`node --test scripts/safety-cites.test.mjs` says which), re-point only that rule's `cite:` range in `docs/architecture/safety.rules.md`; change no rule text, id or other field. Also make ARCH-SAFETY-21's cite cover the edited refusal block and `commandHead`. → accept: `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0 and `git diff` of safety.rules.md touches only `cite:` fields.

### Step 3 — init-settings-notice (., javascript, normal)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development · guards doc-size-policy
Depends on: cites-repoint
- [ ] 3.1 In `scripts/lib/settings-merge.mjs`, add and export `settingsNotices({ root, userDir, managedDirs })`. It reads every file `settingsFiles` returns (the same scopes `sandboxGaps` reads) and returns `[{ file, kind, detail }]`: kind `rm-ask` for each `permissions.ask` string that begins `Bash(rm` (after trimming), and kind `misplaced-sandbox-key` for each of `autoAllowBashIfSandboxed`, `filesystem`, `excludedCommands` present as a top-level key of that file. Advisory like `sandboxGaps` (ARCH-SAFETY-04 shape): never throws, `[]` when nothing can be read, and it runs whether or not the sandbox is on. Add `renderSettingsNotices(notices)` returning one line per notice, each naming the file and saying what to do in plain words (an rm ask: "prompts on every recursive delete, even sandboxed and in auto mode; remove it yourself once the sandbox is on"; a misplaced key: "has no effect at the top level; move it under \"sandbox\" yourself"), or `""` for none. Place both after `sandboxGapLine` so no cited line above them moves. It writes nothing and `merge` is untouched: an existing ask is never removed (ARCH-SAFETY-12). → accept: unit tests in 3.3.
- [ ] 3.2 In `scripts/init.mjs`, append `renderSettingsNotices(settingsNotices(...))` to the output of `--settings-diff` and `--user-settings-diff` (after the existing diff text, separated by a blank line, only when non-empty). `--settings-write` and `--user-settings-write` write exactly what they write today. No `sandbox.filesystem.allowWrite` entry is offered anywhere (ARCH-SAFETY-16 unchanged). → accept: with a fixture user file holding `Bash(rm -rf *)` under `permissions.ask` and a top-level `autoAllowBashIfSandboxed`, `--settings-diff` prints both notices and the file's bytes are unchanged afterwards.
- [ ] 3.3 RED first, in `scripts/lib/settings-merge.test.mjs`: rows for an rm ask in the user file, one in the project file, `Bash(rm -r *)` and `Bash(rm:*)` variants, a non-rm ask (no notice), each of the three misplaced keys, the same keys correctly under `sandbox` (no notice), an unreadable file (no throw), and that `mergeSettings` on a file with an rm ask still keeps it. In `scripts/init.test.mjs`: the preview lists the notices, and a `--settings-write` run after it leaves the rm ask and the misplaced keys byte-for-byte in place. → accept: new tests fail before 3.1/3.2 and pass after.
- [ ] 3.4 `commands/init.md`: only if the command text must mention the notices for the model to relay them, add one short clause and trim an equal number of bytes elsewhere in the same file so its cap in `scripts/doc-size-policy.mjs` (4890) is not raised (ARCH-SLIM-01, -17). Prefer no edit: the notice text is printed by the script. → accept: `node --test scripts/doc-size-policy.test.mjs` exits 0 with no cap or CAP_TRADES change.
- [ ] 3.5 Add `"settingsNotices"` to the ARCH-SAFETY-20 symbols in `scripts/safety-cites.test.mjs` and re-point ARCH-SAFETY-20's `cite:` in `docs/architecture/safety.rules.md` to the new function's lines (cite: field only); re-point any other range the edit moved. → accept: `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0 and `git diff` of safety.rules.md touches only `cite:` fields.

### Step 4 — worktree-delete-guard (., javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: selfguard-event
- [ ] 4.1 In `scripts/worktree-sweep.mjs`, export `worktreeEvidence(root, entry, { refs, config, cwd })`: for one parsed worktree entry it returns the evidence facts `listWorktrees` computes today (`exists`, `dirty`, `merged_into`, `ignored`, `ownerAlive`, fresh-branch result) with no policy. Rebuild `listWorktrees` on it, so the sweep itself uses the function; its returned objects, `removable` values and keep reasons are byte-for-byte what they are today. Also export `branchEvidence(root, branch)` returning `{ merged_into, fresh }` from `baseRefs`, `mergedInto` and `freshBranch`. → accept: `node --test scripts/worktree-sweep.test.mjs scripts/stop-gate.test.mjs scripts/session-context.test.mjs` exits 0 with no test edited.
- [ ] 4.2 New `scripts/lib/worktree-delete.mjs` exporting `worktreeDeleteVerdict(command, { root, cwd })` → `null` (not judged, or safe) or `{ what, reason, fix }`. Read words with `scripts/lib/shell-words.mjs` as `scripts/lib/force-block.mjs` does. **Cheap gate first, before any git call:** return `null` unless the text holds `rm`, or `branch` with `-D`/`--delete --force`, or `worktree` with `remove` and `--force`/`-f`; for `rm`, list linked worktree paths by reading the git common dir's `worktrees/*/gitdir` files (no spawn) and return `null` when there are none. Judged forms: (a) `git [-C dir] worktree remove --force|-f <path>`; (b) `git [-C dir] branch -D <name>…` and `--delete --force`; (c) `rm` with a recursive flag whose literal target, resolved against the tracked `cd` and compared by real path, equals or encloses a linked worktree. Evidence: a branch is safe only when `branchEvidence` says merged into a remote-tracking base ref and not fresh (ARCH-SAFETY-07; `feature/` branches follow the same merged test, ARCH-LAND-09); a worktree is safe only with `dirty === 0`, no non-disposable ignored file, and no live-session lock, from `worktreeEvidence` (merge state is not required for an `rm` or forced remove of a clean worktree, because the branch survives). Unreadable evidence is not safe (ARCH-SAFETY-02, -03). **Unreadable target** (a `$` word, a glob, backticks, `find … -delete`/`-exec rm`, `xargs rm`): refuse only when the command text names `.worktrees`, `.claude/worktrees` or an existing linked worktree's path; otherwise `null` (stated limit). `git worktree remove` without force and `git branch -d` are never judged. → accept: unit tests in 4.5.
- [ ] 4.3 In `scripts/pre-guard.mjs`, add a short call site in the Bash path, after the self-protection scan and the `/auto` force block (so ARCH-LAND-31's outright refusal of a forced remove under `/auto` still fires first) and placed below the last range any rule cites so cited lines above do not move: on a verdict, log `{ ev: "worktree_delete_blocked", sid, what, reason, head: commandHead(command), result: "blocked" }` (never the command text), write `craftsman: <what> is blocked: <reason>. <fix>` to stderr and exit 2. The fix text names the working command: for merged-and-clean leftovers the worktree sweep with `paths` (`node "${CLAUDE_PLUGIN_ROOT}/scripts/worktree-sweep.mjs"` action `sweep`), for a parked unit `repo-exec` action `cleanup`, and for work being abandoned "ask the user to run it". It never returns a hook `ask` and never prompts (ARCH-STATE-16). It runs with safety on regardless of doc-write grants, and is skipped only where every safety hook is (CRAFTSMAN_SAFETY=off, ARCH-SAFETY-13). → accept: pre-guard rows in 4.6.
- [ ] 4.4 Latency: the gate in 4.2 must make an `rm -rf build` in a repo with no linked worktree cost no git spawn, and a judged command at most the git calls for its one target. → accept: a test asserts `worktreeDeleteVerdict("rm -rf build", …)` in a fixture repo with no worktrees returns `null` with a `git` stub on PATH that fails the test if executed (or an injected spawn counter equal to 0).
- [ ] 4.5 RED first, new `scripts/lib/worktree-delete.test.mjs` on real git fixtures built like `worktree-sweep.test.mjs` (a bare origin, a clone, linked worktrees): forced remove / `rm -rf` of a worktree that is clean (null), dirty (refused), holding a non-disposable ignored file (refused), locked by a live pid (refused); `branch -D` of a branch merged into `origin/main` with a commit of its own (null), unmerged (refused), fresh at the base tip (refused), equal to its pushed upstream but not merged into base (refused), `feature/x` unmerged (refused); `rm -rf` of a parent directory enclosing a dirty worktree (refused); `rm -rf` of a sibling non-worktree dir (null); `cd <wt-parent> && rm -rf <name>` (resolved, refused when dirty); `rm -rf "$WT"` with no worktree name in the text (null) and `rm -rf "$R/.worktrees/x"` (refused); `find .worktrees -delete` (refused); `git worktree remove <path>` without force and `git branch -d` (null). → accept: all fail before 4.2 (module missing) and pass after.
- [ ] 4.6 In `scripts/pre-guard.test.mjs`, add end-to-end rows through the hook: an unsafe `git branch -D`, an unsafe `git worktree remove --force` and an unsafe `rm -rf <worktree>` exit 2 with stderr naming the reason and the fix and no prompt JSON on stdout; the safe forms exit 0; the `worktree_delete_blocked` event is logged without argument text; under an active `/auto` marker the forced remove is still refused by the force block's own message. → accept: fail before 4.3, pass after; every existing row unchanged.
- [ ] 4.7 Cites: in `scripts/safety-cites.test.mjs` extend ARCH-SAFETY-18 with `"scripts/lib/worktree-delete.mjs": ["worktreeDeleteVerdict"]`, `"scripts/pre-guard.mjs": ["worktreeDeleteVerdict", "worktree_delete_blocked"]` and the symbol `"worktreeEvidence"` for worktree-sweep.mjs. In `docs/architecture/safety.rules.md` re-point ARCH-SAFETY-18's `cite:` to `worktreeEvidence`, the new module and the call site, and re-point ARCH-SAFETY-07's ranges and any other range 4.1 or 4.3 moved (cite: fields only). → accept: `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0 and `git diff` of safety.rules.md touches only `cite:` fields.

### Step 5 — readonly-narrowing (., javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: selfguard-event, worktree-delete-guard
- [ ] 5.0 **Measurement gate (ARCH-SAFETY-21).** Print, from the main checkout's `.craftsman/events.jsonl`, the `selfguard` events that carry the step-2 fields, grouped by `wrote` and `head`, and the `docguard` events grouped by hit reason (assignment prefix, shell keyword). State how many of each group this step's two changes would have let through (read-only `head` with `wrote: "redirect"`; read-only loops and literal assignments). If there are fewer than 20 selfguard events with the new fields, or the changes would remove none of them, stop: record the unit PARKED with decision `{question: "Too little measured data to justify narrowing the guard: wait for more runs, or narrow on the docguard data alone?", options: ["wait and re-run this unit later", "narrow now on docguard data alone", "drop the narrowing"]}`. → accept: the table is printed in the unit's hand-back, or the unit is PARKED with that decision.
- [ ] 5.1 Refusal tests first, in `scripts/pre-guard.test.mjs`: (i) assert every pinned row keeps refusing by leaving the existing lists untouched (`FOO=1 rm build/x`, `for f in a b; do rm "$f"; done`, `f=build/x; rm "$f"`, `for x in a; do rm docs/plans/x.md; done`, `FOO=1 ln -s x .craftsman/x`, and test 24.2's single-safe-subset assertion); (ii) add new **refused** rows beside them: a read-only loop that also holds a real `rm`/`mv` at command position, an assignment to each repointing name (`PATH=`, `BASH_ENV=`, `ENV=`, `IFS=`, `LD_PRELOAD=`, `GIT_DIR=`, `HOME=`, `XDG_CONFIG_HOME=`, `PAGER=`, `CRAFTSMAN_SAFETY=`) before a read-only head, an assignment whose value is not a literal (`W=$(x)`, `` W=`x` ``, `W=$Y`), a read-only head with an acting option from the existing `ACTING_OPTIONS` (`rg --pre x`, `git log --output=f`), a head that is not in `READ_ONLY_HEADS` (`sed -n 1p f`, `ls`, `find . -name x`: the set is not widened by this step), a redirect to a real file (`> .craftsman/x`, `2> hooks/hooks.json`, `>| f`, `>> f`), `>&` to a file name, and `> /dev/nullx`; (iii) add new **allowed** rows: `for f in a b; do grep -n rm "$f"; done` and `W=/tmp/x; cat "$W/rm.txt"` (the removal word appears only as quoted text or in a file name), and read-only chains with `2>&1`, `2>/dev/null`, `>/dev/null`, `&>/dev/null` that name `.craftsman` or `settings.json`. → accept: group (iii) fails and groups (i) and (ii) pass before 5.2.
- [ ] 5.2 In `scripts/pre-guard.mjs` `removedDocs.run()` (the `unsafe("an environment assignment prefix …")` and `unsafe("the shell keyword …")` returns, ~:1341-1342), extend the one existing safe-subset proof, not a per-form exemption branch (test 24.2): a command that tokenizes in full, whose every simple command, after loop keywords (`for … in … ; do`, `while`, `until`, `do`, `done`, `if`, `then`, `else`, `fi`) and literal-valued assignments to names outside the repointing set, starts with a head in the existing `READ_ONLY_HEADS` and uses none of `ACTING_OPTIONS`, and whose every redirect target still goes through `target()`, is not a hit. The repointing set is a deny-list constant holding at least `PATH`, `BASH_ENV`, `ENV`, `IFS`, `LD_*`, `DYLD_*`, `GIT_*`, `HOME`, `XDG_*`, `PAGER`, `NODE_*`, `CLAUDE_*` and `CRAFTSMAN*`; an assignment that is the whole simple command counts the same as a prefix. Anything else returns the same `unsafe(...)` as today. → accept: 5.1 group (iii) loop and assignment rows pass; groups (i) and (ii) still pass.
- [ ] 5.3 In the cannot-read refusal's write test (~:1922), replace `command.includes(">")` with a check that ignores exactly these redirects and nothing else: `N>&M` (both digits, or `-`), and `>`/`N>`/`&>`/`>>`-free forms targeting exactly `/dev/null` followed by whitespace, a separator or end of text. Then let an unreadable command pass when the existing read-only-segment test (`readOnlySegment`, ~:634-637) holds for every segment. A writer word or removal word at command position still makes it a write. → accept: 5.1 group (iii) redirect rows pass; group (ii) redirect rows and every existing row in the file still pass.
- [ ] 5.4 `scripts/safety-claims.test.mjs`: every existing CLAIMS row must still be denied when run for real; add allow rows only (two from 5.1 group (iii)). Add to `scripts/pre-guard.test.mjs` three rows proving step 4's guard is unaffected: a read-only loop that also holds `git branch -D <unmerged>`, `rm -rf <dirty-worktree> 2>/dev/null` and `W=/x; git worktree remove --force <dirty>` all still exit 2. → accept: `node --test scripts/safety-claims.test.mjs scripts/pre-guard.test.mjs` exits 0.
- [ ] 5.5 Re-point the `cite:` ranges this step moved in `docs/architecture/safety.rules.md` (ARCH-SAFETY-19's two narrowed blocks at least; cite: fields only), keeping `scripts/safety-cites.test.mjs` symbols true. Print the 5.0 table again in the hand-back with the count each change removes. → accept: `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exits 0 and `git diff` of safety.rules.md touches only `cite:` fields.

## Sequencing
cites-repoint first: it turns main's two failing cite tests green and moves no code. Then selfguard-event (so data accrues, ARCH-SAFETY-21) and init-settings-notice (independent of pre-guard; either order). worktree-delete-guard follows selfguard-event because both edit `scripts/pre-guard.mjs`. readonly-narrowing is last: it needs the measured events, and its tests must prove the delete guard still refuses. Every unit is tests-first and re-points the cite ranges it moves before its gate, so the suite is never red at a merge. No CHANGELOG task: `[Unreleased]` is at 8181 of 8192 bytes (ARCH-SLIM-08), so the bullet is owed to the next release cut.

## Verification background   (citations — for the reviewer, not the executor)
- safety-cites pins the rule ids and checks only that each cited range holds one of the rule's symbols: `scripts/safety-cites.test.mjs:41,50-68`. On main it fails twice since rule 17 was superseded.
- Files naming ARCH-SAFETY-17 outside docs: `agents/scrutineer.md:17`, `scripts/scrutineer-severity.test.mjs:6,11,12`, `scripts/doc-size-policy.mjs:205`, `scripts/safety-cites.test.mjs:41`. `agents/scrutineer.md` is 3686 bytes against a 3697 cap (`scripts/doc-size-policy.mjs:39`); the id swap is byte-neutral.
- The cannot-read refusal and its three conditions: `scripts/pre-guard.mjs:1918-1924`. Its event logs only a fixed `what`: `scripts/pre-guard.mjs:1898-1899`. `commandHead` never returns an argument: `scripts/pre-guard.mjs:2128-2140`.
- Assignment prefix and shell keyword hits: `scripts/pre-guard.mjs:1341-1342`; removal-word list `:396`; read-only heads (`grep`, `egrep`, `fgrep`, `rg`, `echo`, `printf`, `cat`, `git log`), acting options and `readOnlySegment` `:632-637`; the inert redirect set already defined for the force block: `scripts/lib/force-block.mjs:196` (no end-of-word check there).
- Pinned refusals: `scripts/pre-guard.test.mjs:706,1709,1954-1956`; one safe-subset check, no per-form branch: `:1969-1973`.
- Settings scopes read: `settingsFiles` `scripts/lib/settings-merge.mjs:105-113`; `sandboxGaps` reads only `settings.sandbox.*`: `:154-172`. Init's preview modes: `scripts/init.mjs:491,518-519,554-570`. `commands/init.md` is 4829 bytes against a 4890 cap (`scripts/doc-size-policy.mjs:64`).
- The owner's user settings hold `autoAllowBashIfSandboxed`, `filesystem` and `excludedCommands` at the top level and two `Bash(rm …)` asks (read 2026-12-09; not edited by any unit).
- Sweep evidence: `mergedInto` `scripts/worktree-sweep.mjs:55-60`; `freshBranch` and the classification in `listWorktrees` `:101-150`. Forced worktree removal is refused outright under `/auto`: `scripts/lib/force-block.mjs:295-305` (ARCH-LAND-31).
- A hook `ask` reaches the permission prompt even in auto mode, so the guard refuses: https://code.claude.com/docs/en/hooks ; ARCH-STATE-16.
- Event log mix in this repo (2026-12-09): 237 "cannot read that writes", 163 safety-variable setter (out of scope, kept by ARCH-SAFETY-13).

CONSUMERS:
- `listWorktrees` (fields, `removable`, keep reasons unchanged): `scripts/worktree-sweep.mjs` `sweep()` and the `list` action; `scripts/session-context.mjs` lingering report; `scripts/stop-gate.mjs` import.
- `mergedInto`, `baseRefs`, `freshBranch` (unchanged signatures): `scripts/worktree-sweep.mjs`, `scripts/stop-gate.mjs`.
- `denySelfDisable(what, advice)` gains an optional third parameter: every caller in `scripts/pre-guard.mjs` (unchanged calls keep today's event).
- `selfguard` event: written only in `scripts/pre-guard.mjs`; no script reads it (`grep -ln selfguard scripts/*.mjs scripts/lib/*.mjs`, 2026-12-09), so extra fields break no reader.
- `settings-merge.mjs` exports: `scripts/init.mjs:8`, `scripts/session-context.mjs:19`, `scripts/lib/network.mjs`, `scripts/safety-docs.test.mjs`, `scripts/safety-cites.test.mjs` (new exports only; nothing existing changes).

## Risk & rollback
- **Cite drift.** Three units move lines in files that rules cite. Each re-points only `cite:` fields and proves it with safety-cites; a unit that cannot keep the suite green stops and reports.
- **Delete guard is accident prevention.** A variable target, a glob or a script passes unless the command names a worktree folder (stated limit, ARCH-SAFETY-19).
- **False refusals from the delete guard.** A clean worktree's `rm -rf` passes; a dirty or locked one is refused with the fix named, costing one retry.
- **Narrowing may PARK.** Step 5 lands only with measured data; otherwise it parks with a decision and the rest of the plan still delivers.
- **Latency.** `rm` is frequent; the cheap gate keeps the common case free of git calls (10 s hook timeout, ARCH-SLIM-07).
- **Rollback.** Revert the unit's merge commit. Step 4's revert restores silent deletes; step 5's revert restores today's refusals. The owner removes the `rm` asks only after step 4 is on main.

## Out of scope
- Any edit to a user or project settings file, removing an ask rule, or offering `sandbox.filesystem.allowWrite` (owner's; ARCH-SAFETY-12, -16, -20).
- Resolving literal variables for removal commands (`W=/p; rm -rf "$W/x"`): it would loosen a pinned refusal.
- The "sets CLAUDE_CODE_SESSION_ID, CLAUDE_PROJECT_DIR or CRAFTSMAN_SAFETY" refusals (kept by ARCH-SAFETY-13).
- The repeated-blocker loop and the write-folder question: investigations, no rule yet.
- `allowUnsandboxedCommands`, the network step, and any SessionStart line for these notices.
- Rule text, ids, `safety.md` prose and the idea doc (architect / sync-docs own them).
