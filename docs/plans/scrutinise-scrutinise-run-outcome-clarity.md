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
  - id: 13
    scope_id: r6-auto-go-hints
    project: .
    depends_on: [followup-auto-md-trim-meaning]
    module: band and docs name /auto-go only while the /auto marker is live
    language: javascript
    security: medium
    scope:
      read: [hooks/register.js, hooks/register.test.ts, commands/auto-go.md]   # README.md: read 530-540 only; core.mjs: read 340-350 only
      docs: [docs/architecture/mod.rules.md, docs/architecture/auto.rules.md, docs/architecture/slim.rules.md]
      write: [hooks/register.js, hooks/register.test.ts, commands/auto-go.md, README.md, scripts/auto-command.test.mjs]
    arch: [ARCH-MOD-01, ARCH-MOD-02, ARCH-MOD-04, ARCH-AUTO-07, ARCH-AUTO-10, ARCH-SLIM-17]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 14
    scope_id: r7-auto-end-gate-comment
    project: .
    depends_on: [r6-auto-go-hints]
    module: pre-guard's auto-end gate comment states what it ends and its text-only limit
    language: javascript
    security: low
    scope:
      read: [scripts/pre-guard-auto-end.test.mjs]   # pre-guard.mjs: read 1965-1982 only; core.mjs: read 395-410 and 1325-1350 only
      docs: [docs/architecture/safety.rules.md, docs/architecture/auto.rules.md, docs/architecture/state.rules.md]
      write: [scripts/pre-guard.mjs]
    arch: [ARCH-SAFETY-13, ARCH-SAFETY-19, ARCH-AUTO-10, ARCH-STATE-16]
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
| 7 | 2026-12-09 | 0 | 1 | 8 | isolated — follow-ups 6–12: 7 criteria MET; the auto-go gate strands the band hint for /instruction goals |
| 8 | 2026-12-09 | 0 | 1 | 5 | isolated — r6/r7 criteria MET; r7 shifted pre-guard cites (architect re-points) |

## Round 8 findings (latest; verified at file:line by root)

The ranges are `d16b21b^1..d16b21b` (r6) and `46316a6^1..46316a6` (r7). Floor at `46316a6`: 2192/2193 tests. The one failure is `safety-cites.test.mjs` on ARCH-SAFETY-21. lint PASS, size policy PASS. `claude plugin test .` passed 22/22 at `ea8a3ff`.

Result: 0 Critical, 1 Warning. The r6 and r7 unit criteria are MET. Two plan criteria are UNMET, both owned by sync-docs and architect.

- **R8-W1 [Warning][Correctness]**: r7's 4 comment lines (`pre-guard.mjs:1972-1976`) shifted the line cites below them.
  - Failing in `safety-cites.test.mjs`:
    - ARCH-SAFETY-21 `2132-2143`, which is now `2136-2147`;
    - ARCH-SAFETY-18 `2029`, which is now `2033`.
  - Every other safety or state cite past line 1969 is 4 lines off.
  - Fix: `/architect --update` re-points them. No unit is needed.
- **R8-S2/S5 [Suggestion]**:
  - S2: `hooks/register.js:186-195`. The band names the recorded goal, but auto-go answers with `newestGoal`, the newest file of any kind.
  - S5: these band paths have no test: the plural "paste their goals" branch and the mixed recorded+unrecorded case.
  - → PENDING `followup-auto-go-newest-recorded`, flagged, not driven.
- **R8-S3 [Suggestion]**: `pre-guard.mjs:1972` says auto-end "removes the runner grants". In fact `autoActive` turns false, so the grants are no longer honoured. → PENDING `followup-auto-end-comment-grants`, flagged, not driven.
- **R8-S4 [Suggestion][Architecture]**: ARCH-MOD-02's cite and text should cover the band (`register.js:174-206`) and say "only while this session's /auto marker is live". → `/architect --update`.
- **R8-S6 resolved**: `claude plugin test .` runs here, 22/22.

Rounds 1–7 findings: git history of this file (round 7 at `45d7766`); each Warning maps to unit r1–r7 below.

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

Owner decisions 2026-12-09 (all as recommended):
- auto-end gate = SELF_NEVER plus a pre-guard refusal;
- force block = keep it and document it;
- auto-go = refuse without a live marker;
- cycle guard = extract it and test it.

Steps 6–12 (followup-purge-manifest-kept-event, followup-seen-guard-test, followup-auto-force-lifetime, followup-auto-end-cross-cwd, followup-auto-end-gate, followup-auto-go-after-end, followup-auto-md-trim-meaning) are all COMPLETE. They merged as be60560, 90b545a, ac7b144, 5794448, f4100c0, 639eab2 and 783e455. Their full task text is in git history at `254e066`.

## Round 7 fix units

### Step 13 — r6-auto-go-hints (javascript, medium)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: followup-auto-md-trim-meaning

The owner decision of 2026-12-09 stands: auto-go refuses when there is no live marker. This step makes every pointer to auto-go agree with that.
- [ ] 13.1 `hooks/register.js` turn-end band (`:182` recorded-but-not-launched, `:185` unrecorded): read this session's `auto-active` the same way `command.run` does (`autoMarkerLive`).
  - Marker live: the band keeps "type /craftsman:auto-go to launch <name>".
  - Otherwise: it says "paste the /goal printed for <name>" (or "paste <name>'s goal yourself" for an unrecorded file), and never names /craftsman:auto-go.
  - No new handler (ARCH-MOD-01).
- [ ] 13.2 `hooks/register.js` `command.run`: add a comment that a missing or throwing `$.session.id` refuses on purpose (fail-closed, ARCH-MOD-04).
- [ ] 13.3 `hooks/register.test.ts`, each a new case:
  - an /instruction-recorded goal with no marker, where command.run("goal") and prompt.submit both fail: the band says paste, with no "auto-go";
  - the same with a live marker: the band names /craftsman:auto-go;
  - an unrecorded goal file with no marker: the band says paste;
  - `session.id` missing or throwing: auto-go answers the refusal.
- [ ] 13.4 `commands/auto-go.md`: `<sid>` is `$CLAUDE_CODE_SESSION_ID`. With hooks disabled there is no marker, so the paste that /auto step 4 or /instruction printed is the one to use. Stay within ARCH-SLIM budgets.
- [ ] 13.5 `README.md:535`: goal files not recorded this session, or with no live /auto run, are named in the band for you to paste. /craftsman:auto-go launches only during a live /auto run.
- [ ] 13.6 `scripts/auto-command.test.mjs`: assert that the `AUTO_MARKER_MAX_AGE_MS` literal in hooks/register.js equals core.mjs's exported `AUTO_MARKER_MAX_AGE_MS`.
  → accept: `claude plugin test .` green for register.test.ts (if the kit cannot run here, say so in evidence); node suite exit 0.

### Step 14 — r7-auto-end-gate-comment (javascript, low)
Tooling: implementer implementer · gates code-reviewer
Depends on: r6-auto-go-hints

- [ ] 14.1 Reword the comment at `scripts/pre-guard.mjs:1972` (comment only, no behaviour change):
  - auto-end.mjs ends the run's marker, which removes runner grants and the tracker origin refusal, while auto-force keeps the force block (core.mjs:406);
  - so only root may run it, after /craftsman:auto and outside any unit (ARCH-AUTO-10);
  - stated limit (ARCH-SAFETY-19): the gate reads the command text only, so another spelling (`nodejs`) or a direct import of core.mjs's clearAutoMarker is not caught.
  → accept: `git diff` touches comment lines only; `node --test scripts/pre-guard-auto-end.test.mjs` green.

## Follow-up (PENDING, flagged, not driven)

Earlier follow-ups: all seven are COMPLETE (Steps 6–12).

- **followup-auto-go-newest-recorded** (R8-S2/S5): make the band's `/craftsman:auto-go` hint name the file that auto-go will actually answer with. Either auto-go prefers the newest *recorded* goal, or the band says it prints the newest goal. Add tests for the plural paste branch and the mixed recorded+unrecorded case (`hooks/register.js:186-197`, `hooks/register.test.ts`).
- **followup-auto-end-comment-grants** (R8-S3): the comment at `scripts/pre-guard.mjs:1972` should say that ending the marker makes `autoActive` false, so runner grants are no longer honoured and the tracker origin refusal lifts. Keep the same line count so no cite moves.

## Verification background

CONSUMERS:
- `transition` / `writeTransition` `origin` input: the callers that pass `autonomous` are `agents/unit-runner.md`, `commands/plan.md`, `commands/orchestrate.md` and `commands/auto.md`. A grep of `agents/`, `commands/` and `workflows/` finds none that sets `origin` (the owner decision keeps the `followup-` prefix), so the new refusal breaks no current caller. `scripts/tracker-outcome.test.mjs:165-206` sets `origin` without `autonomous` and is unaffected.
- `classifyRow` (`scripts/lib/plan-outcome.mjs:15-16`) is unchanged: it still reads `origin` first.
