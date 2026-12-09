---
slug: scrutinise-scrutinise-run-outcome-clarity
goal: an autonomous run can no longer re-tag a row's origin to make an open planned unit count as a follow-up
level: feature
priority: P1
parent: scrutinise-run-outcome-clarity
classification: in-scope — fix for the one Warning of /scrutinise scrutinise-run-outcome-clarity round 1 (2026-12-05, isolated scrutineer) on follow-up units 4-8; Suggestions are flagged follow-ups
tracker_rows: [TRACKER#r1-origin-autonomous, TRACKER#r2-origin-auto-active, TRACKER#r3-origin-marker-lifetime, TRACKER#followup-purge-manifest-kept-event, TRACKER#followup-seen-guard-test, TRACKER#r4-marker-end-keeps-force-block, TRACKER#followup-auto-end-gate, TRACKER#followup-auto-end-cross-cwd, TRACKER#r5-finish-stop-condition, TRACKER#followup-auto-force-lifetime, TRACKER#followup-auto-go-after-end, TRACKER#followup-auto-md-trim-meaning]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
coverage:
  contract:      1.1 (transition refuses an autonomous origin set or change; a new refusal, no new field); consumers in CONSUMERS
  data:          N/A(no ledger format change; refusal happens before the lock)
  config:        N/A(no config key)
  security:      1.1 (closes an autonomous escape analogous to CANCELLED, ARCH-TRACKER-04, and purge, ARCH-TRACKER-19)
  tests:         1.2 (red first on the old code)
  observability: N/A(a thrown refusal, like the CANCELLED one; no new event)
  interface:     N/A(no CLI change beyond the refusal message)
  docs:          N/A(rule cites re-pointed by /architect --update in the /sync-docs step)
  rollback:      revert the unit's merge commit
units:
  - id: 1
    scope_id: r1-origin-autonomous
    project: .
    depends_on: []
    module: tracker.mjs transition refuses an autonomous origin set or change
    language: javascript
    security: high
    scope:
      read: [scripts/tracker-outcome.test.mjs, scripts/lib/plan-outcome.mjs]   # tracker.mjs: read 70-90 (validateParkInput) and 374-416 (writeTransition) only
      docs: [docs/architecture/tracker.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-outcome.test.mjs]
    arch: [ARCH-TRACKER-04, ARCH-TRACKER-17]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 2
    scope_id: r2-origin-auto-active
    project: .
    depends_on: [r1-origin-autonomous]
    module: tracker.mjs transition refuses an origin set or change while an /auto run is active
    language: javascript
    security: high
    scope:
      read: [scripts/tracker-outcome.test.mjs, scripts/tracker-purge.test.mjs]   # tracker.mjs: read 70-90, 374-420 (writeTransition) and 650-680 (anySessionAutoActive, purge guard) only; core.mjs: grep -n "function autoActive\|function sidOf\|autoMarkerFile" and read those lines only
      docs: [docs/architecture/tracker.rules.md, docs/architecture/auto.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-outcome.test.mjs]
    arch: [ARCH-TRACKER-17, ARCH-TRACKER-19, ARCH-AUTO-12]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 3
    scope_id: r3-origin-marker-lifetime
    project: .
    depends_on: [r2-origin-auto-active]
    module: /auto clears its own marker at Phase C so the origin refusal ends with the run
    language: javascript
    security: high
    scope:
      read: [scripts/tracker-outcome.test.mjs, scripts/auto-command.test.mjs]   # core.mjs: read 340-410 only; orchestrate-scope-guard.mjs: read 140-160 only; tracker.mjs: read 380-392 only
      docs: [docs/architecture/auto.rules.md, docs/architecture/state.rules.md, docs/architecture/tracker.rules.md, docs/architecture/slim.rules.md]
      write: [scripts/lib/core.mjs, scripts/auto-end.mjs, scripts/auto-end.test.mjs, commands/auto.md, scripts/auto-command.test.mjs]
    arch: [ARCH-AUTO-10, ARCH-AUTO-12, ARCH-TRACKER-17, ARCH-STATE-02, ARCH-SLIM-08]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 4
    scope_id: r4-marker-end-keeps-force-block
    project: .
    depends_on: [r3-origin-marker-lifetime]
    module: Phase C's marker end keeps the force block; the next pass re-enters through /craftsman:auto
    language: javascript
    security: high
    scope:
      read: [scripts/auto-command.test.mjs, scripts/tracker-outcome.test.mjs]   # core.mjs: read 335-410 and 1320-1335 only; pre-guard.mjs: read 1520-1535 only; orchestrate-scope-guard.mjs: read 140-160 only
      docs: [docs/architecture/auto.rules.md, docs/architecture/state.rules.md, docs/architecture/safety.rules.md, docs/architecture/landing.rules.md, docs/architecture/slim.rules.md]
      write: [scripts/lib/core.mjs, scripts/auto-end.mjs, scripts/auto-end.test.mjs, commands/auto.md, scripts/auto-command.test.mjs, scripts/pre-guard.mjs]
    arch: [ARCH-AUTO-10, ARCH-AUTO-12, ARCH-LAND-31, ARCH-SAFETY-17, ARCH-STATE-02, ARCH-SLIM-08]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 5
    scope_id: r5-finish-stop-condition
    project: .
    depends_on: [r4-marker-end-keeps-force-block]
    module: /auto Finish keeps ARCH-AUTO-12's stop condition; Phase C stops on an auto-end failure
    language: markdown
    security: low
    scope:
      read: [docs/architecture/auto.rules.md]
      docs: [docs/architecture/auto.rules.md, docs/architecture/slim.rules.md]
      write: [commands/auto.md, scripts/auto-command.test.mjs]
    arch: [ARCH-AUTO-03, ARCH-AUTO-10, ARCH-AUTO-12, ARCH-SLIM-08]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [], mcp: [] }
  - id: 6
    scope_id: followup-purge-manifest-kept-event
    project: .
    depends_on: [r5-finish-stop-condition]
    module: purge reports a run manifest it could not remove
    language: javascript
    security: medium
    scope:
      read: [scripts/run-manifest.mjs]   # tracker.mjs: read 655-710 only
      docs: [docs/architecture/tracker.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-purge.test.mjs]
    arch: [ARCH-TRACKER-01, ARCH-TRACKER-19]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 7
    scope_id: followup-seen-guard-test
    project: .
    depends_on: [followup-purge-manifest-kept-event]
    module: the manifest ancestor walk is a pure helper with a tested cycle guard
    language: javascript
    security: low
    scope:
      read: [scripts/lib/plan-index.mjs]   # tracker.mjs: read 335-375 only
      docs: [docs/architecture/tracker.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-outcome.test.mjs]
    arch: [ARCH-TRACKER-01, ARCH-TRACKER-17]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 8
    scope_id: followup-auto-force-lifetime
    project: .
    depends_on: [followup-seen-guard-test]
    module: auto-force lifetime stated and fully tested
    language: javascript
    security: high
    scope:
      read: [scripts/pre-guard-writes.test.mjs]   # harness reference instead of the 226 KB pre-guard.test.mjs; core.mjs: read 335-410 and 1320-1350 only; pre-guard.mjs: read 1520-1540 only
      docs: [docs/architecture/auto.rules.md, docs/architecture/landing.rules.md, docs/architecture/safety.rules.md, docs/architecture/state.rules.md]
      write: [scripts/lib/core.mjs, scripts/auto-end.test.mjs]
    arch: [ARCH-AUTO-10, ARCH-LAND-31, ARCH-SAFETY-19, ARCH-STATE-02]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 9
    scope_id: followup-auto-end-cross-cwd
    project: .
    depends_on: [followup-auto-force-lifetime]
    module: auto-end finds the root marker from another cwd (ARCH-STATE-02)
    language: javascript
    security: low
    scope:
      read: [scripts/auto-end.mjs]
      docs: [docs/architecture/state.rules.md]
      write: [scripts/auto-end.test.mjs]
    arch: [ARCH-STATE-02, ARCH-AUTO-10]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 10
    scope_id: followup-auto-end-gate
    project: .
    depends_on: [followup-auto-end-cross-cwd]
    module: only root /auto ends its marker; marker files are never tool-written
    language: javascript
    security: high
    scope:
      read: [scripts/auto-end.mjs, scripts/pre-guard-writes.test.mjs, scripts/pre-guard-worktree.test.mjs]   # harness references instead of the 226 KB pre-guard.test.mjs; pre-guard.mjs: read 1478-1490 and 1955-1995 only
      docs: [docs/architecture/safety.rules.md, docs/architecture/auto.rules.md, docs/architecture/state.rules.md]
      write: [scripts/lib/self-protect.mjs, scripts/pre-guard.mjs, scripts/pre-guard-auto-end.test.mjs]
    arch: [ARCH-SAFETY-13, ARCH-SAFETY-19, ARCH-AUTO-10, ARCH-STATE-16]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 11
    scope_id: followup-auto-go-after-end
    project: .
    depends_on: [followup-auto-end-gate]
    module: auto-go refuses to launch a goal without a live /auto marker
    language: javascript
    security: medium
    scope:
      read: [commands/auto.md]
      docs: [docs/architecture/mod.rules.md, docs/architecture/auto.rules.md, docs/architecture/slim.rules.md]
      write: [hooks/register.js, hooks/register.test.ts, commands/auto-go.md]
    arch: [ARCH-MOD-01, ARCH-MOD-02, ARCH-AUTO-07, ARCH-AUTO-10, ARCH-SLIM-17]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 12
    scope_id: followup-auto-md-trim-meaning
    project: .
    depends_on: [followup-auto-go-after-end]
    module: auto.md keeps the pre-guard limit, the recorded-goal launch and exact goal composition
    language: markdown
    security: low
    scope:
      read: [docs/architecture/auto.rules.md]
      docs: [docs/architecture/auto.rules.md, docs/architecture/landing.rules.md, docs/architecture/mod.rules.md, docs/architecture/slim.rules.md]
      write: [commands/auto.md, scripts/auto-command.test.mjs]
    arch: [ARCH-AUTO-04, ARCH-LAND-31, ARCH-MOD-02, ARCH-SLIM-17]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [], guards: [], mcp: [] }
---

# Plan: an autonomous run cannot re-tag a row's origin

## Outcome

`tracker.mjs transition` refuses an autonomous caller (`autonomous: true`) that sets or changes a row's `origin`. An `/auto` run can therefore no longer make an open planned unit count as a follow-up, which would let its slug read `delivered` early. Owner callers (no `autonomous` flag) can still set and change `origin`, as the 2026-12-05 owner decision in the parent plan allows.

## Round summary

| Round | Date | Critical | Warning | Suggestion | Isolation |
|---|---|---|---|---|---|
| 1 | 2026-12-05 | 0 | 1 | 3 | isolated — all 8 follow-up criteria MET |
| 2 | 2026-12-05 | 0 | 1 | 2 | isolated — r1's 3 criteria MET; its guard trusts a flag the runner does not send |
| 3 | 2026-12-05 | 0 | 1 | 3 | isolated — r2's 3 criteria MET (RED reproduced); refusal outlives the run → owner decision pending |
| 4 | 2026-12-09 | 0 | 2 | 4 | isolated — r3's 3 criteria MET; marker end also lifted the force block, and a looped pass has no marker |
| 5 | 2026-12-09 | 0 | 1 | 5 | isolated — r4's 3 criteria MET (RED reproduced); Finish lost the "until delivered" stop |
| 6 | 2026-12-09 | 0 | 0 | 3 | isolated — r5's 2 criteria MET; clean round |

## Round 6 findings (latest; verified at file:line by root)

Range `6cf93e2..0ce3092`. Floor at `0ce3092`: 2153/2153 tests, lint PASS, size policy PASS, auto.md 4558/4561 bytes. 0 Critical, 0 Warning, 0 Architecture, 0 UNMET.

- **R6-S1..S3 [Suggestion]** `commands/auto.md:12,25,22`: r5's byte trims dropped "pre-guard blocks what it reads" (ARCH-LAND-31's best-effort stance), "so recorded" (the goal-token launch rule, ARCH-MOD-02) and "exactly" (ARCH-AUTO-04). Rule clauses are intact. → PENDING `followup-auto-md-trim-meaning`, flagged, not driven.

Rounds 1–5 findings: git history of this file (last at `95232ce`); each Warning maps to unit r1–r5 below.

## Units (executable core)

Every unit: never run file-removal commands such as `rm` or `find -delete`; they hang on an approval prompt when unattended. Scratch files go under the job tmp dir only. Never run `tracker.mjs purge` on the real repo.

### Step 1 — r1-origin-autonomous (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: none

- [ ] 1.1 `writeTransition` (`scripts/tracker.mjs:374`). When `input.autonomous === true` and `input.origin` is given and differs from the row's current `origin` (a first-time set included), throw `origin refused: an autonomous run never sets or changes a row's origin`.
  - The check needs the previous row, so it runs inside the lock but before the append, which leaves the ledger unchanged on refusal.
  - Re-sending the same `origin` and omitting it both proceed.
  - Non-autonomous callers are unchanged.
  → accept: 1.2 green; `tracker.test.mjs` and the existing origin tests are unchanged and green.
- [ ] 1.2 `scripts/tracker-outcome.test.mjs`, autonomous cases:
  - a first-time `origin` is refused;
  - a flip from `plan` to `follow-up` is refused;
  - re-sending the same `origin` proceeds;
  - omitting `origin` carries the previous value forward.

  Also: a non-autonomous set and flip still work, and each refusal leaves the ledger byte-identical.
  → accept: red before 1.1 (the autonomous set and flip proceed), green after; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS.

### Step 2 — r2-origin-auto-active (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: r1-origin-autonomous

- [ ] 2.1 `writeTransition` (`scripts/tracker.mjs:383`): in addition to r1's flag check, refuse when `input.origin` is given and differs from the row's current `origin` while an `/auto` run is active, using purge's shape (`tracker.mjs:675-679`).
  - With a non-blank string `session_id`: refuse if `autoActive(sidOf(input), context)`.
  - Otherwise: refuse if `anySessionAutoActive(context)`.
  - Message: `origin refused: a /craftsman:auto run is active; set origin before or after the run`.
  - The check stays inside the lock and before the append. Re-sending the same `origin` and omitting it still proceed.
  → accept: 2.2 green; r1's tests and the existing origin tests are unchanged and green.
- [ ] 2.2 `scripts/tracker-outcome.test.mjs`, in children whose project root is the fixture and with a marker written only under the fixture's own session dirs:
  - an active marker for session S plus a transition from S that sets `origin` with no `autonomous` flag is refused, and the ledger is byte-identical;
  - an active marker for another session plus a transition with no `session_id` that sets `origin` is refused;
  - an active marker for another session plus a transition from S that sets `origin` proceeds;
  - no marker plus a set proceeds;
  - an active marker plus re-sending the same `origin`, or omitting it, proceeds.
  → accept: red before 2.1, green after. Reuse `tracker-purge.test.mjs`'s marker-fixture pattern; never write into the real sessions dir.
- [ ] 2.3 `scripts/tracker-outcome.test.mjs`: a transition with `autonomous: "true"` or `1` together with `origin` throws, and the ledger is byte-identical.
  → accept: green; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS.

### Step 3 — r3-origin-marker-lifetime (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: r2-origin-auto-active

Owner decision 2026-12-09 (R3-W1, option a): the `/auto` marker ends with the run's unattended part. Phase C clears it, so ARCH-TRACKER-17's fix for `not determined` (setting `origin` on the open row) works from Phase C on. The next `/craftsman:auto` pass writes the marker again (`orchestrate-scope-guard.mjs:153`).

- [ ] 3.1 `scripts/lib/core.mjs`: `clearAutoMarker(sid)` removes only `autoMarkerFile(sid)`, best-effort; it returns whether a marker was removed and never touches another session's dir.
  → accept: 3.3 green.
- [ ] 3.2 `scripts/auto-end.mjs`: reads `{session_id}` JSON on stdin, calls `clearAutoMarker(sidOf(input))` and prints `{ended: true|false}`.
  - A missing or blank `session_id` is refused (non-zero exit), never an "every session" clear.
  - It writes nothing else.
  → accept: 3.3 green.
- [ ] 3.3 `scripts/auto-end.test.mjs`, in child processes whose `CLAUDE_PROJECT_DIR` is a fixture and with markers written only under the fixture:
  - ending session S removes S's marker and leaves another session's marker in place;
  - a missing or blank `session_id` exits non-zero and removes nothing;
  - after S ends, a transition from S that sets `origin` (an r2 refusal before) proceeds;
  - ending with no marker reports `ended: false`.
  → accept: red before 3.1/3.2, green after.
- [ ] 3.4 `commands/auto.md` Phase C: the first step, before the round is built, ends the marker with `printf '%s' '{"session_id":"<id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/auto-end.mjs"` (ARCH-AUTO-10: the marker lasts while the run is active). `scripts/auto-command.test.mjs` asserts that Phase C names `auto-end.mjs` before the AskUserQuestion round.
  → accept: green; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS; `node scripts/doc-size-policy.mjs` PASS.

### Step 4 — r4-marker-end-keeps-force-block (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: r3-origin-marker-lifetime

Round-4 W1 and W2 (verified by root). Ending the marker at Phase C (owner decision 2026-12-09) must end only what the decision covers: the origin refusal, runner grants and purge refusal. The ARCH-LAND-31 force block keeps its old lifetime, until every row lands. A next pass must re-enter through `/craftsman:auto`, which writes the marker again.

- [ ] 4.1 `scripts/lib/core.mjs`:
  - `clearAutoMarker(sid)` reads the live marker first and writes its `{plan, at}` to a sibling `auto-force` file in the same session dir before it unlinks `auto-active`. It returns `true` when it ended one, and `false` only on ENOENT (no marker). Any other error throws.
  - `autoForceBlock(sid)` holds when `auto-active` holds by today's predicate, or when `auto-force` does by the same predicate (≤ 24 h, a family row not yet MERGED or COMPLETE).
  - `autoActive` ignores `auto-force`.
  - `writeAutoMarker` (a new `/auto` pass) leaves `auto-force` alone; both markers expire by the same rule.
  - Reword the lifetime comments at `core.mjs:341-344` and `pre-guard.mjs:1524-1526` to say the force block lasts through Phase C via `auto-force`.
  → accept: 4.3 green.
- [ ] 4.2 `scripts/auto-end.mjs`: an error other than "no marker" exits non-zero with its message. `{ended:false}` (exit 0) still means no marker.
  → accept: 4.3 green.
- [ ] 4.3 `scripts/auto-end.test.mjs`, fixture-only child processes:
  - after the end with a PARKED family row, `autoForceBlock(S)` is true and `autoActive(S)` is false;
  - once every family row is MERGED or COMPLETE, `autoForceBlock(S)` is false;
  - a directory at the `auto-active` path makes auto-end exit non-zero, and nothing else changes;
  - r3's four cases are unchanged and green.
  → accept: red before 4.1/4.2 (the force block is false after the end), green after.
- [ ] 4.4 `commands/auto.md`:
  - Finish: replace "Repeat B–C until the outcome is delivered" with: every next pass starts with `/craftsman:auto <slug>`, which writes the marker again, never straight at Phase B.
  - Phase C: `ended:false` while `tracker.mjs` still refuses `origin` means stop and report.
  - `scripts/auto-command.test.mjs` asserts both.
  → accept: green; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS; `node scripts/doc-size-policy.mjs` PASS.

### Step 5 — r5-finish-stop-condition (markdown, low)
Tooling: implementer implementer · gates code-reviewer
Depends on: r4-marker-end-keeps-force-block

Round-5 W1 (verified by root). r4's Finish rewrite dropped "until the outcome is delivered", the stop condition ARCH-AUTO-12 decides. Plan step 4.4 asked for that replacement, which was the plan's error. `commands/auto.md` is at 4559 of its 4561-byte budget (ARCH-SLIM-17), so trim wording elsewhere in the file without changing meaning.

- [ ] 5.1 `commands/auto.md` Finish: prompt to continue only until `tracker.mjs outcome <slug>` reads `delivered`; follow-up rows never hold it. Every next pass still starts with `/craftsman:auto <slug>`, never straight at Phase B.
  → accept: 5.3 green.
- [ ] 5.2 `commands/auto.md` Phase C: a non-zero exit from `auto-end.mjs` also means stop and report, alongside `ended:false` while `origin` is still refused.
  → accept: 5.3 green.
- [ ] 5.3 `scripts/auto-command.test.mjs`:
  - replace the `doesNotMatch` on the old sentence with a positive match on "until the outcome is `delivered`" in Finish;
  - assert the Phase C non-zero-exit clause;
  - re-indent line 80 to 2 spaces.
  → accept: green; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS; `node scripts/doc-size-policy.mjs` PASS.

## Follow-up units (owner go-ahead 2026-12-09)

Owner decisions 2026-12-09 (AskUserQuestion), all as recommended:
- auto-end gate: SELF_NEVER plus a pre-guard refusal;
- force block: keep the predicate and document it;
- auto-go: refuse to launch without a live marker;
- cycle guard: extract it and test it.

### Step 6 — followup-purge-manifest-kept-event (javascript, medium)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: r5-finish-stop-condition

- [ ] 6.1 `purgePlan` (`scripts/tracker.mjs:698`): when removing `runs/<slug>.json` throws, purge still succeeds. Its result carries `manifest_kept: true`, and `logEvent` writes `{ev: "tracker_purge_manifest_kept", plan, error: code}`. A missing file is not "kept". The ledger behaviour is unchanged.
  - Test in `scripts/tracker-purge.test.mjs`: a fixture where removal fails (the manifest path is a non-empty directory). Purge succeeds, `manifest_kept: true`, and the event is logged. A normal purge has no `manifest_kept`.
  → accept: red before, green after; existing purge tests unchanged and green.

### Step 7 — followup-seen-guard-test (javascript, low)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: followup-purge-manifest-kept-event

- [ ] 7.1 Extract the ancestor walk inside `manifestQuietly` (`scripts/tracker.mjs:358-367`) into an exported pure `manifestTargets(plans, rows, index)` that returns the plan paths to sync. `manifestQuietly` calls it, and its behaviour is unchanged.
  - Tests in `scripts/tracker-outcome.test.mjs`:
    - a cyclic index `Map` (a→b→a) terminates and lists each plan once;
    - a self-parent terminates;
    - a `null` index gives just the plans;
    - a row's own plan path is preferred over `docs/plans/<slug>.md`.
  → accept: green; existing ancestor re-sync tests unchanged and green.

### Step 8 — followup-auto-force-lifetime (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: followup-seen-guard-test

- [ ] 8.1 `scripts/lib/core.mjs` lifetime comment, a stated limit: after Finish, `auto-force` keeps the force block while any family row (follow-ups included) is not MERGED or COMPLETE, for up to 24 h from the original marker's `at`, so manual cleanup in that window is refused too. The predicate is unchanged (owner decision).
- [ ] 8.2 `scripts/auto-end.test.mjs`, fixture-only child processes:
  - an `auto-force` older than 24 h no longer holds;
  - a null-plan marker copied into `auto-force` holds until it expires;
  - with only `auto-force` present and a PARKED family row, `scripts/pre-guard.mjs`, fed a Bash `git push --force origin main` hook input (as `pre-guard-writes.test.mjs` does), denies it;
  - when `auto-force` cannot be written (its path is a directory), auto-end exits non-zero and `auto-active` stays.
  → accept: green; the existing auto-end tests unchanged and green.

### Step 9 — followup-auto-end-cross-cwd (javascript, low)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: followup-auto-force-lifetime

- [ ] 9.1 `scripts/auto-end.test.mjs`: the marker is written at the fixture root's session dir. `auto-end.mjs`, run with `CLAUDE_PROJECT_DIR` = root and `cwd` = a subdirectory, and again with `cwd` = a linked worktree of the fixture, ends it (`{ended:true}`) and leaves `auto-force` under the root (ARCH-STATE-02).
  → accept: green.

### Step 10 — followup-auto-end-gate (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: followup-auto-end-cross-cwd

- [ ] 10.1 `scripts/lib/self-protect.mjs` SELF_NEVER: add `.craftsman/sessions/**/auto-active` and `.craftsman/sessions/**/auto-force`, with a comment: written only by orchestrate-scope-guard.mjs and core.mjs from their own process.
- [ ] 10.2 `scripts/pre-guard.mjs`, beside the goal-token gate (`:1966`): refuse `auto-end.mjs` via `denySelfDisable` when:
  - the hook input carries a non-empty `agent_id` (a subagent);
  - or the session has a live unit worktree binding or active unit scope;
  - or `/craftsman:auto` was not invoked this session (`commandInvoked(sid, ["auto"])`).
- [ ] 10.3 `scripts/pre-guard-auto-end.test.mjs`, following pre-guard-writes.test.mjs's harness (binding cases as pre-guard-worktree.test.mjs):
  - root after /auto with no binding is allowed;
  - a subagent (`agent_id`) is refused;
  - a live binding is refused;
  - no /auto record is refused;
  - an Edit, Write or shell removal of a marker path is refused by SELF_NEVER.
  → accept: red before, green after; full pre-guard suites unchanged and green.

### Step 11 — followup-auto-go-after-end (javascript, medium)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: followup-auto-end-gate

- [ ] 11.1 `hooks/register.js` `command.run` for `auto-go`: read `.craftsman/sessions/<sid>/auto-active` (sid from `$.session.id`). When it is missing, unreadable, or its `at` is more than 24 h old, answer `No live /craftsman:auto run in this session — run /craftsman:auto <slug> to start the next pass.` instead of the goal text. Otherwise behaviour is unchanged. The mod still registers no new handler (ARCH-MOD-01).
- [ ] 11.2 `commands/auto-go.md` (the paste fallback): print the goal only when this session's `/auto` marker is live, else say to run `/craftsman:auto <slug>`.
- [ ] 11.3 `hooks/register.test.ts`: auto-go with a live marker returns the goal; with no marker or a stale one it returns the refusal text.
  → accept: `claude plugin test .` green for register.test.ts (if the kit cannot run here, report it in evidence, not forced); full node suite exit 0.

### Step 12 — followup-auto-md-trim-meaning (markdown, low)
Tooling: implementer implementer · gates code-reviewer
Depends on: followup-auto-go-after-end

- [ ] 12.1 `commands/auto.md`: put back, within the 4561-byte budget (ARCH-SLIM-17), by trimming wording elsewhere without losing meaning:
  - that pre-guard enforces only what it can read (line 12, ARCH-LAND-31);
  - that the mod launches only a goal file recorded by goal-token (line 25, ARCH-MOD-02 / ARCH-SAFETY-09);
  - "exactly" in Phase B's composition (line 22, ARCH-AUTO-04).
  - Assert all three in `scripts/auto-command.test.mjs`.
  → accept: green; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS; `node scripts/doc-size-policy.mjs` PASS.

## Follow-up (PENDING, flagged, not driven)

- **followup-purge-manifest-kept-event** (S1): when the purge's manifest removal fails, log `tracker_purge_manifest_kept {plan, code}`, or return `manifest_kept: true`, and reword the comment.
- **followup-seen-guard-test** (S3): test `manifestQuietly`'s `seen` guard with a hand-built cyclic index (inject or export the walk), or record in ARCH-TRACKER-17 that the guard is untested defence in depth.

## Verification background

CONSUMERS:
- `transition` / `writeTransition` `origin` input: the callers that pass `autonomous` are `agents/unit-runner.md`, `commands/plan.md`, `commands/orchestrate.md` and `commands/auto.md`. A grep of `agents/`, `commands/` and `workflows/` finds none that sets `origin` (the owner decision keeps the `followup-` prefix), so the new refusal breaks no current caller. `scripts/tracker-outcome.test.mjs:165-206` sets `origin` without `autonomous` and is unaffected.
- `classifyRow` (`scripts/lib/plan-outcome.mjs:15-16`) is unchanged: it still reads `origin` first.
