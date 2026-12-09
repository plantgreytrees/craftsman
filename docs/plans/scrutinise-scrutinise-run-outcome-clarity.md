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

## Round 5 findings (verified at file:line by root)

Range `0e9821a..572a1c3`. Floor at `4cf7cce`: 2153/2153 tests, lint PASS, size policy PASS.

- **R5-W1 [Warning][Architecture]** `commands/auto.md:35`, `scripts/auto-command.test.mjs:80`: Finish no longer states the loop's stop condition (ARCH-AUTO-12), and the test asserts it is absent. Fixed by `r5-finish-stop-condition`.
- **R5-S1** `auto.md:31`: Phase C does not say what a non-zero `auto-end` exit means. Folded into r5 (5.2).
- **R5-S2** `core.mjs:406-407`: after Finish, `auto-force` holds the force block until rows land or 24 h pass, follow-up rows included. → PENDING `followup-auto-force-lifetime`, together with S4.
- **R5-S3** `commands/auto-go.md:11`: `/auto-go` can launch a goal after Phase C ended the marker. It fails closed, as a stall. → PENDING `followup-auto-go-after-end`.
- **R5-S4** `auto-end.test.mjs`: no test for `auto-force` expiry, a null-plan copy, a pre-guard end-to-end refusal, or a write-before-unlink failure. → `followup-auto-force-lifetime`.
- **R5-S5** `auto-command.test.mjs:80`: indentation. Folded into r5 (5.3).

## Round 4 findings (verified at file:line by root)

Range `9a307b3..ff197ff`. Floor at `ff197ff`: 2140/2140 tests, lint PASS, size policy PASS, ledger hash unchanged across the run.

- **R4-W1 [Warning][Correctness]** `commands/auto.md:35`: "Repeat B–C" loops straight back to Phase B, but only `/craftsman:auto` writes the marker again (`orchestrate-scope-guard.mjs:153`; `:156` needs a live marker). That pass runs without the force block, runner grants or refusals. Fixed by `r4-marker-end-keeps-force-block` (4.4).
- **R4-W2 [Warning][Cross-unit]** `scripts/lib/core.mjs:341-344`, `scripts/pre-guard.mjs:1524-1530`: `autoForceBlock` reads the marker r3 removes, so the ARCH-LAND-31 force block ends at Phase C, where landing parks get resolved. The comments say otherwise. Fixed by r4 (4.1): the force block keeps its old lifetime through `auto-force`.
- **R4-S1 [Suggestion]** `core.mjs:1329`: `clearAutoMarker` swallows every error. Folded into r4 (4.1, 4.2).
- **R4-S2 [Suggestion][Security]** `auto-end.mjs`: nothing restricts who runs it, or when. → PENDING follow-up `followup-auto-end-gate` (SELF_NEVER entry plus a pre-guard refusal from a subagent or a live unit binding), flagged, not driven.
- **R4-S3 [Suggestion][Architecture]** `docs/architecture/auto.rules.md:20`: ARCH-AUTO-10 does not record the Phase C end. Owned by `/sync-docs` → `/architect --update`.
- **R4-S4 [Suggestion][Test-coverage]** `auto-end.test.mjs`: no ARCH-STATE-02 cross-cwd round trip. → PENDING follow-up `followup-auto-end-cross-cwd`, flagged, not driven.

## Round 3 findings (verified at file:line by root)

Range `95a836d..825c8fd`. Floor at `825c8fd`: 2135/2135 tests, lint PASS, size policy PASS, ledger hash unchanged across the run.

- **R3-W1 [Warning][Correctness]** `scripts/tracker.mjs:386-389`, together with `scripts/lib/core.mjs:397-405`.
  - The marker holds while any row in its plan's family is open, for up to 24 h, and nothing clears it at Phase C or Finish.
  - ARCH-TRACKER-17's remedy for a `not determined` outcome is setting `origin` on the open unclassified row, and that open row is what keeps the marker live. So the remedy is refused until the family has no open rows or the marker expires. The flagged PENDING follow-ups extend the window.
  - With no `session_id`, the refusal is repo-wide.
  - **Owner decision pending:** each fix changes who may reclassify a row, or when an `/auto` run ends. Tracked as row `r3-origin-marker-lifetime` (BLOCKED, 2026-12-09).
- **R3-S1 [Suggestion][Security]** `tracker.mjs:387-388`: any other non-blank `session_id` skips the check (the purge precedent, ARCH-TRACKER-19). Hardening option: compare the id with `CLAUDE_CODE_SESSION_ID` while any marker is active.
- **R3-S2 [Suggestion][Architecture]** `docs/architecture/tracker.rules.md:14,27`: no rule records the `origin` refusals (R2-S1, still open). Owned by `/sync-docs` → `/architect --update`.
- **R3-S3 [Suggestion][Test-coverage]** `scripts/tracker-outcome.test.mjs:15`: the wrapper always injects a `session_id`, so only the child-process cases cover the bare-id branch. The non-boolean `autonomous` refusal relies on check order. Fix: an explicit `typeof autonomous` check up front, or a comment.

## Round 2 findings (verified at file:line by root)

Range `95a836d^1..95a836d`. Floor at `95a836d`: 2126/2126 tests, lint PASS, size policy PASS, ledger hash unchanged across the run.

- **R2-W1 [Warning][Security]** `scripts/tracker.mjs:383`.
  - The r1 refusal fires only on `autonomous === true`. A unit runner's ordinary transitions send no such flag (`agents/unit-runner.md:11`, IN_PROGRESS). Only PARKED sends `autonomous:true` (`:32`).
  - So a runner can still re-tag a planned row by adding `origin:"follow-up"` to its normal call.
  - purge closes the same gap with a second check on an active `/auto` marker (`tracker.mjs:672-679`), and the `origin` refusal has none.
  - Rules: ARCH-TRACKER-17 and ARCH-AUTO-12, with ARCH-TRACKER-19 as the precedent.
  - Fixed by `r2-origin-auto-active`. The trade-off is the one purge already accepts: an owner cannot re-classify a row while an `/auto` run is active, only before or after it.
- **R2-S1 [Suggestion][Architecture]** `docs/architecture/tracker.rules.md:14,27`: no rule records the autonomous `origin` refusal, and the ARCH-TRACKER-17 cite no longer covers `writeTransition`. Owned by `/sync-docs` → `/architect --update` in this loop.
- **R2-S2 [Suggestion][Test-coverage]**: no test sends a non-boolean `autonomous` (`"true"`, `1`) together with `origin`. Today it fails closed only because `validateParkInput` throws first. Folded into `r2-origin-auto-active` as task 2.3.

## Round 1 findings (verified at file:line by root)

Ranges `51bdee2^1..51bdee2`, `09f01da^1..09f01da`, `2a24c35^1..2a24c35`, `9b4eb67^1..9b4eb67` and `3843c97^1..3843c97`. Floor at `3843c97`: 2122/2122 tests, lint PASS, size policy PASS, real ledger hash unchanged across the run.

- **W1 [Warning][Security]** `scripts/tracker.mjs:376,410`.
  - `writeTransition` checks only that `origin` is `plan` or `follow-up`, and `:410` lets a new value override the previous one.
  - No check refuses an autonomous caller. `classifyRow` reads `origin` first (`scripts/lib/plan-outcome.mjs:15-16`), so an `/auto` run can re-tag an open planned unit `follow-up`. That drops it from `planned_total`, and the slug reads `delivered`, which is the stop condition for `/auto` and `/goal`.
  - The repo already refuses the same kind of escape for CANCELLED (`tracker.mjs:78`) and for purge (`tracker.mjs:670`).
  - Rules: ARCH-TRACKER-04, ARCH-TRACKER-17 (and ARCH-AUTO-12).
  - Fixed by `r1-origin-autonomous`.
- **S1 [Suggestion][Correctness]** `scripts/tracker.mjs:690`: the purge's manifest try/catch hides a failed removal. A purged plan has no rows, so nothing regenerates `runs/<slug>.json`, and a kept file still shows the purged rows to the model (`commands/auto.md:31`). Flagged as follow-up `followup-purge-manifest-kept-event`.
- **S2 [Suggestion][Architecture]** `docs/architecture/tracker.rules.md:29` and others: cites drifted after units 4 and 6. ARCH-TRACKER-19 should be about `651-696`, and ARCH-TRACKER-17 should cite `tracker.mjs:374-416`. ARCH-DOCS-01, ARCH-ARCHIVE-04, ARCH-TRACKER-09, ARCH-DOCS-09 and ARCH-TRACKER-06 each moved 1-3 lines. `/sync-docs` → `/architect --update` owns this in this loop, so there is no row.
- **S3 [Suggestion][Test-coverage]** `scripts/tracker-outcome.test.mjs:236-245`: no real index can reach `manifestQuietly`'s `seen` guard (`tracker.mjs:360`), because `loadIndex` refuses cycles, so the guard is untested. Flagged as follow-up `followup-seen-guard-test`.

**Residual risk:**
- `autonomous` is attested by the caller, the same as for the CANCELLED and purge guards.
- `initLedger` from `from_block` drops `origin` when it rehydrates. This predates these units; `feature` behaves the same way.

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

## Follow-up (PENDING, flagged, not driven)

- **followup-purge-manifest-kept-event** (S1): when the purge's manifest removal fails, log `tracker_purge_manifest_kept {plan, code}`, or return `manifest_kept: true`, and reword the comment.
- **followup-seen-guard-test** (S3): test `manifestQuietly`'s `seen` guard with a hand-built cyclic index (inject or export the walk), or record in ARCH-TRACKER-17 that the guard is untested defence in depth.

## Verification background

CONSUMERS:
- `transition` / `writeTransition` `origin` input: the callers that pass `autonomous` are `agents/unit-runner.md`, `commands/plan.md`, `commands/orchestrate.md` and `commands/auto.md`. A grep of `agents/`, `commands/` and `workflows/` finds none that sets `origin` (the owner decision keeps the `followup-` prefix), so the new refusal breaks no current caller. `scripts/tracker-outcome.test.mjs:165-206` sets `origin` without `autonomous` and is unaffected.
- `classifyRow` (`scripts/lib/plan-outcome.mjs:15-16`) is unchanged: it still reads `origin` first.
