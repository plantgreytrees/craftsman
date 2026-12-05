---
slug: scrutinise-run-outcome-clarity
goal: run-outcome-clarity's test isolation, owner-only purge and per-slug outcome view hold under concurrent sessions, no session id and derived plans
level: feature
priority: P1
parent: run-outcome-clarity
classification: in-scope — fixes for verified findings of /scrutinise run-outcome-clarity round 1 (2026-12-03, isolated scrutineer); no scope beyond them
tracker_rows: [TRACKER#s1-isolation-hardening, TRACKER#s2-purge-fail-closed, TRACKER#s3-outcome-family-sync, TRACKER#followup-transition-origin, TRACKER#followup-purge-nonstring-sid, TRACKER#followup-purge-manifest-rm-quiet, TRACKER#followup-manifest-unindexed-outcome, TRACKER#followup-ancestor-resync-coverage]
guards:
  blast_radius: done
  completeness_sweep: done
  blind_rederivation: skipped(config:never)
coverage:
  contract:      3.1 (manifestQuietly re-syncs ancestor manifests; buildManifest/syncRunManifest take an optional preloaded index, additive), 3.3 (slugOutcome accepts an unindexed slug); consumers in CONSUMERS
  data:          2.2 (a successful purge also drops .craftsman/runs/<slug>.json); never run on the real ledger by this plan (ARCH-TRACKER-19)
  config:        N/A(no config key)
  security:      2.1 (purge fails closed with no session_id while any /auto run is active, ARCH-TRACKER-19, ARCH-SAFETY-17), 1.1 (tests cannot reach the real repo through any GIT_* override)
  tests:         1.2, 1.3, 2.1, 2.2, 2.3, 3.2, 3.3, 3.4 (each red first on the old code)
  observability: N/A(no new event; tracker_purged and run_outcome unchanged)
  interface:     N/A(no CLI or output change beyond fixed behaviour)
  docs:          N/A(rules check: pointers for ARCH-TRACKER-19/21 are re-pointed by /architect --update in the /sync-docs step, not here)
  rollback:      revert each unit's merge commit; all changes are additive or test-only
units:
  - id: 1
    scope_id: s1-isolation-hardening
    project: .
    depends_on: []
    module: test fixture isolation (fixture-root, isolation regression, purge test snapshot)
    language: javascript
    security: normal
    scope:
      read: [scripts/lib/fixture-root.mjs, scripts/tracker-isolation.test.mjs, scripts/tracker-purge.test.mjs, scripts/tracker-outcome.test.mjs]
      docs: [docs/architecture/tracker.rules.md]
      write: [scripts/lib/fixture-root.mjs, scripts/tracker-isolation.test.mjs, scripts/tracker-purge.test.mjs]
    arch: [ARCH-TRACKER-20]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 2
    scope_id: s2-purge-fail-closed
    project: .
    depends_on: [s1-isolation-hardening]
    module: tracker.mjs purgePlan owner-only check and derived-file cleanup
    language: javascript
    security: high
    scope:
      read: [scripts/tracker-purge.test.mjs, scripts/lib/fixture-root.mjs, scripts/run-manifest.mjs]   # tracker.mjs: read 620-660 (purgePlan) and the imports; core.mjs: grep -n "autoActive\|SESSIONS_DIR\|autoMarkerFile" and read those lines only
      docs: [docs/architecture/tracker.rules.md, docs/architecture/safety.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-purge.test.mjs]
    arch: [ARCH-TRACKER-19, ARCH-SAFETY-17, ARCH-TRACKER-04]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 3
    scope_id: s3-outcome-family-sync
    project: .
    depends_on: [s2-purge-fail-closed]
    module: outcome view consistency (family manifests, unindexed slug, digest index root, single index load)
    language: javascript
    security: normal
    scope:
      read: [scripts/run-manifest.mjs, scripts/digest.mjs, scripts/lib/plan-outcome.mjs, scripts/lib/plan-index.mjs, scripts/tracker-outcome.test.mjs, scripts/run-manifest.test.mjs, scripts/lib/plan-outcome.test.mjs, scripts/digest.test.mjs]   # tracker.mjs: read 300-360 (warnUnclassified, outcomeOf, manifestQuietly) and transition() by range
      docs: [docs/architecture/tracker.rules.md, docs/architecture/plan.rules.md]
      write: [scripts/tracker.mjs, scripts/run-manifest.mjs, scripts/digest.mjs, scripts/lib/plan-outcome.mjs, scripts/tracker-outcome.test.mjs, scripts/run-manifest.test.mjs, scripts/lib/plan-outcome.test.mjs, scripts/digest.test.mjs]
    arch: [ARCH-TRACKER-17, ARCH-TRACKER-01, ARCH-TRACKER-07, ARCH-PLAN-09]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 4
    scope_id: followup-purge-nonstring-sid
    project: .
    depends_on: [s3-outcome-family-sync]
    module: tracker.mjs purgePlan session_id type check
    language: javascript
    security: high
    scope:
      read: [scripts/tracker-purge.test.mjs]   # tracker.mjs: read 645-692 (anySessionAutoActive, purgePlan) only; core.mjs: grep -n "sidOf\|autoMarkerFile\|function autoActive" and read those lines only
      docs: [docs/architecture/tracker.rules.md, docs/architecture/safety.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-purge.test.mjs]
    arch: [ARCH-TRACKER-19, ARCH-SAFETY-17]
    tooling: { implementer: implementer, gates: [code-reviewer, security-auditor], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 5
    scope_id: followup-purge-manifest-rm-quiet
    project: .
    depends_on: [followup-purge-nonstring-sid]
    module: tracker.mjs purgePlan manifest removal as bookkeeping
    language: javascript
    security: normal
    scope:
      read: [scripts/tracker-purge.test.mjs, scripts/run-manifest.mjs]   # tracker.mjs: read 340-372 (manifestQuietly) and 660-692 (purgePlan) only
      docs: [docs/architecture/tracker.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-purge.test.mjs]
    arch: [ARCH-TRACKER-19, ARCH-TRACKER-01]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 6
    scope_id: followup-transition-origin
    project: .
    depends_on: [followup-purge-manifest-rm-quiet]
    module: tracker.mjs transition accepts an optional validated origin
    language: javascript
    security: normal
    scope:
      read: [scripts/lib/plan-outcome.mjs, scripts/tracker-outcome.test.mjs, scripts/tracker.test.mjs]   # tracker.mjs: read 17-130 (statuses, validation) and 374-420 (writeTransition) only
      docs: [docs/architecture/tracker.rules.md]
      write: [scripts/tracker.mjs, scripts/tracker-outcome.test.mjs]
    arch: [ARCH-TRACKER-17, ARCH-TRACKER-02]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 7
    scope_id: followup-manifest-unindexed-outcome
    project: .
    depends_on: [followup-transition-origin]
    module: run manifest carries the outcome for an unindexed slug; digest comment
    language: javascript
    security: normal
    scope:
      read: [scripts/run-manifest.mjs, scripts/run-manifest.test.mjs, scripts/lib/plan-outcome.mjs, scripts/digest.mjs]
      docs: [docs/architecture/tracker.rules.md]
      write: [scripts/run-manifest.mjs, scripts/run-manifest.test.mjs, scripts/digest.mjs]
    arch: [ARCH-TRACKER-17, ARCH-TRACKER-01]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
  - id: 8
    scope_id: followup-ancestor-resync-coverage
    project: .
    depends_on: [followup-manifest-unindexed-outcome]
    module: ancestor manifest re-sync coverage (chain, rows-less ancestor, cycle guard)
    language: javascript
    security: normal
    scope:
      read: [scripts/tracker-outcome.test.mjs, scripts/run-manifest.mjs, scripts/lib/plan-index.mjs, scripts/lib/fixture-root.mjs]   # tracker.mjs: read 340-372 (manifestQuietly) only
      docs: [docs/architecture/tracker.rules.md, docs/architecture/plan.rules.md, docs/architecture/slim.rules.md]
      write: [scripts/tracker-outcome.test.mjs, scripts/tracker.mjs, CHANGELOG.md]
    arch: [ARCH-TRACKER-01, ARCH-TRACKER-17, ARCH-SLIM-08]
    tooling: { implementer: implementer, gates: [code-reviewer], skills: [test-driven-development], guards: [], mcp: [] }
---

# Plan: fix scrutinise findings on run-outcome-clarity

## Outcome

Three gaps the isolated review found in the merged run-outcome-clarity work are closed:

- A test can no longer reach the real ledger through any inherited git variable, and the isolation regression covers every ledger-writing suite.
- `tracker.mjs purge` refuses when the caller gives no session id while any /auto run is active, instead of failing open.
- A slug's `.craftsman/runs/<slug>.json` outcome stays current when a derived `scrutinise-`/`investigate-` plan changes.

Smaller consistency fixes ride along: an unindexed slug, the digest's index root, a single index load per transition, and purge's leftover manifest. One finding (writing `origin` on transitions) is a flagged follow-up, not driven.

## Round summary

| Round | Date | Critical | Warning | Suggestion | Isolation |
|---|---|---|---|---|---|
| 1 | 2026-12-03 | 0 | 4 | 7 | isolated |
| 2 | 2026-12-03 | 0 | 0 | 5 | isolated — all 7 criteria MET, 0 Architecture; loop exits, Suggestions become flagged follow-ups |

## Round 2 findings (latest; verified at file:line by root)

Ranges `cb862a4^1..cb862a4`, `3dc12e6^1..3dc12e6`, `74d9ce1^1..74d9ce1`; floor 2094/2094, lint PASS, real ledger hash unchanged across the run.

- **R2-S1 [Suggestion][Security]** `scripts/tracker.mjs:668`: `bare` treats a non-string `session_id` (`false`, `0`, `{}`) as given. `sidOf` maps `false`/`0` to `"shared"`, so the any-session /auto check is skipped. Rules: ARCH-TRACKER-19, ARCH-SAFETY-17. The fix goes to `followup-purge-nonstring-sid`, which also corrects the `anySessionAutoActive` comment (`tracker.mjs:649-656`: markers are read only from `STATE_DIR`).
- **R2-S2 [Suggestion][Correctness]** `scripts/tracker.mjs:684`: an uncaught `fs.rmSync` of the manifest runs after the ledger rewrite and before `tracker_purged` is logged. An EISDIR or EACCES error there would leave committed keys unexcused. The fix goes to `followup-purge-manifest-rm-quiet`.
- **R2-S3 [Suggestion][Cross-unit]** `scripts/run-manifest.mjs:63` still gates `outcome` on `index.get(slug)`, while `tracker.mjs outcome` and digest report an unindexed slug as a family of one (ARCH-TRACKER-17). This finding and **R2-S4** (`scripts/digest.mjs:44-45`, a stale comment) go to `followup-manifest-unindexed-outcome`.
- **R2-S5 [Suggestion][Test-coverage]** `scripts/tracker-outcome.test.mjs:125-141`: the ancestor re-sync (`tracker.mjs:358-366`) is tested only for `scrutinise-X` → X. Untested are a multi-level chain, an ancestor with no rows (which now gains `runs/<epic>.json` with `features: []`) and the `seen` guard. The fix goes to `followup-ancestor-resync-coverage`.

**Residual risk:** the real ledger still holds 10 doc-less fixture-style plans: a, release, demo, other, example, f, live, big, gone and keep. Digest now shows them as outcomes. Removing them is owner-run purge (ARCH-TRACKER-19) and never done by a run.

## Round 1 findings (verified at file:line by root)

- **W1 [Warning][Correctness]** `scripts/lib/fixture-root.mjs:12-13`, `scripts/tracker-isolation.test.mjs:13`.
  - The real ledger holds tracker-purge.test.mjs SEED rows: `docs/plans/gone.md#a`, `#b` and `docs/plans/keep.md#c`, updated_at 2026-11-26T13:20:23Z. `.craftsman/runs/gone.json` and `keep.json` also exist. All of these were written after the leak fix landed.
  - fixture-root clears only GIT_DIR and GIT_WORK_TREE, and SUITES omits tracker-purge and tracker-outcome.
  - A 2026-12-03 full-suite hash check of the ledger found no new fixture rows, so the leak is historical but unguarded.
  - Rule: ARCH-TRACKER-20.
- **W2 [Warning][Correctness]** `scripts/tracker.mjs:347-351` (`manifestQuietly`) with `scripts/run-manifest.mjs:63`.
  - The manifest `outcome` spans the slug's family (`plan-outcome.mjs:27`), but only the transitioned plan's manifest regenerates.
  - So `runs/X.json` can read delivered while `scrutinise-X` has an open planned row.
  - Rules: ARCH-TRACKER-17, ARCH-TRACKER-01.
- **W3 [Warning][Security]** `scripts/tracker.mjs:634-635`.
  - With no `session_id`, `sidOf()` returns `"shared"` (`scripts/lib/core.mjs:218-220`), so `autoActive` misses a live /auto run.
  - `autonomous` is self-attested.
  - Rules: ARCH-TRACKER-19, ARCH-SAFETY-17.
- **W4 [Warning][Test-coverage]** `scripts/tracker-purge.test.mjs:20-22,163-165`.
  - The test snapshots the whole live `.craftsman/sessions` tree.
  - It failed the first floor run (2081/2082) when a concurrent session's doc-write marker expired.
- **S1 [Suggestion][Correctness]** `scripts/tracker.mjs:336-337`: an unindexed slug that has rows passes the guard, then `descendantSlugs` throws `unknown plan`.
- **S2 [Suggestion][Correctness]** `scripts/tracker.mjs:367-387`: transitions never write `origin`, so `classifyRow`'s origin path is unreachable for real rows. This becomes the follow-up row.
- **S3 [Suggestion][Correctness]** `scripts/tracker.mjs:631-652`: a successful purge leaves `.craftsman/runs/<slug>.json`.
- **S4 [Suggestion][Architecture]** `docs/architecture/tracker.rules.md:29,31`.
  - The ARCH-TRACKER-19/21 `check:` pointers name the wrong test files.
  - No publish-level test exists after a purge.
  - The pointers are re-pointed in /sync-docs (/architect --update); the test is task 2.3.
- **S5 [Suggestion][Architecture]** The rule text shows CLI flags, but the CLI takes stdin JSON. This is house convention: noted only, no task.
- **S6 [Suggestion][Cross-unit]** `scripts/digest.mjs:49` uses `loadIndex(context.root)`, while `run-manifest.mjs:74` and `tracker.mjs:326,334` use `mainCheckoutRoot(context.root)`.
- **S7 [Suggestion][Cross-unit]** `scripts/tracker.mjs:326` and `scripts/run-manifest.mjs:74` each load the plan index, so it loads twice per transition.

**Disputed:** the scrutineer judged run-outcome-clarity's leak-isolation criterion ("full suite leaves the ledger unchanged") UNMET, because its `git diff` evidence is vacuous: `.craftsman/` is gitignored. Root's counter-evidence from 2026-12-03:

- The sha256 of the real ledger was compared before and after a full 2082/2082 run.
- It changed only by 5 rows of `docs/plans/followup-auto-flow-friction.md`, written by a concurrent session.
- No fixture rows appeared, and `.craftsman/runs` stayed at 42 files.

The criterion stays ticked. The historical leak is W1.

## Units (executable core)

Every unit: never run file-removal commands such as `rm` or `find -delete`; they hang on an approval prompt when unattended. Scratch files go under the job tmp dir only. Never run `tracker.mjs purge` on the real repo.

### Step 1 — s1-isolation-hardening (javascript, normal)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: none

- [ ] 1.1 `scripts/lib/fixture-root.mjs`: on import, delete every git variable that relocates repo discovery or the index/object store: `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_NAMESPACE` and `GIT_CEILING_DIRECTORIES`. Keep it to an explicit list with a one-line comment.
  → accept: 1.2 green.
- [ ] 1.2 `scripts/tracker-isolation.test.mjs`: add `tracker-purge` and `tracker-outcome` to `SUITES`. Add a case that runs the suites with `GIT_COMMON_DIR` (and `GIT_INDEX_FILE`) pointed at the scratch repo R, asserting R's ledger is byte-identical and R has no `runs/`.
  → accept: red against the old fixture-root (the GIT_COMMON_DIR case writes R), green after 1.1.
- [ ] 1.3 `scripts/tracker-purge.test.mjs:20-22,163-165`: replace the whole-tree snapshot of the real `sessions` dir. Assert instead that the test's own session-id directories (those under `sessions/` named by the session ids this file passes) do not exist under the real `STATE_DIR`, both before and after.
  → accept: the assertion reads only paths built from this file's own session ids (no `readdirSync` of the real `sessions/` tree remains); the file passes 3 runs in a row alongside a live session; ~~it fails if a child is spawned without `CLAUDE_PROJECT_DIR` (verify once by hand, then restore)~~ — waived 2026-12-03 by root on the PARKED decision: no test shell carries `CLAUDE_PROJECT_DIR` (the child falls back to its cwd, the git-rooted fixture, `scripts/lib/core.mjs:86`), the pre-guard forbids setting it, and forcing the red case would write into the real `.craftsman/sessions`, the very leak the probe guards. The probes build paths only from this file's SID, so a leak of its own state is detected by construction.

### Step 2 — s2-purge-fail-closed (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: s1-isolation-hardening

- [ ] 2.1 `purgePlan` (`scripts/tracker.mjs:631`) fails closed. When `input.session_id` is absent or empty, it refuses with `purge refused: no session_id and a /craftsman:auto run is active` if `autoActive(sid, context)` holds for **any** session directory under the sessions dir. When `session_id` is present, it keeps today's per-session check. Tests in `scripts/tracker-purge.test.mjs`, in children whose `CLAUDE_PROJECT_DIR` is the fixture root:
  - no session_id, plus a marker for some other session → refused
  - no session_id and no markers → proceeds
  - session_id given, plus another session's marker → proceeds (today's scope)

  → accept: red before, green after; the existing refusal tests are unchanged and green.
- [ ] 2.2 On a successful purge, remove the purged plan's derived `.craftsman/runs/<slug>.json` inside the same lock-held success path (fs.rmSync with `force: true` in code is fine). Test: a fixture with a pre-existing manifest has none after the purge, and another plan's manifest stays.
  → accept: red before, green after.
- [ ] 2.3 Add a publish-level case to `scripts/tracker-purge.test.mjs`. After a purge of a plan whose keys were committed in `TRACKER.md`, the next `syncTrackerDoc`/publish renders without a `tracker_publish_refused` for those keys.
  → accept: green; it fails if the `tracker_purged` excusal in `ledger-keys.mjs` is removed (verify by temporarily reverting the excusal line, then restoring it with `git checkout -- scripts/lib/ledger-keys.mjs`).

### Step 3 — s3-outcome-family-sync (javascript, normal)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: s2-purge-fail-closed

- [ ] 3.1 `transition()` loads the plan index once (fail-open: `null` on throw) and passes it to both `warnUnclassified` and `manifestQuietly`.
  - `buildManifest`/`syncRunManifest` (`scripts/run-manifest.mjs:29,69`) accept an optional preloaded index, falling back to today's own load.
  - `manifestQuietly` also re-syncs the manifest of every ancestor slug of each changed plan (walk `parent` in the index), so a family's outcome stays current.
  → accept: 3.2 green; the existing run-manifest and tracker tests are unchanged and green.
- [ ] 3.2 `scripts/tracker-outcome.test.mjs`: on a fixture with plan X and derived `scrutinise-X`, a transition that adds a PENDING planned row to `scrutinise-X` changes `runs/X.json`'s `outcome.outcome` from `delivered` to `open`.
  → accept: red before 3.1, green after.
- [ ] 3.3 `slugOutcome` (`scripts/lib/plan-outcome.mjs`) treats a slug missing from the index as a family of one; its rows are classified against an empty planned set. `outcomeOf` then reports instead of throwing `unknown plan`. Test in `plan-outcome.test.mjs`, plus a CLI case in `tracker-outcome.test.mjs` for a slug with rows but no doc. An unknown slug with no rows still errors `outcome: unknown slug`.
  → accept: red before, green after.
- [ ] 3.4 `scripts/digest.mjs:49`: change `loadIndex(context.root)` to `loadIndex(mainCheckoutRoot(context.root))`. Test in `digest.test.mjs`: digest run with a linked-worktree root reads the main checkout's plan docs.
  → accept: red before, green after; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS.

### Follow-up units (promoted 2026-12-05 by `/craftsman:auto`; owner decisions recorded)

Decisions (owner, 2026-12-05, `/craftsman:auto` Phase A):
- **origin:** `transition` accepts an optional, validated `origin` (`plan` | `follow-up`). Callers keep the `followup-` prefix, and no command docs change.
- **unindexed manifest:** the manifest carries the outcome for an unindexed slug, so all three views agree. This matches ARCH-TRACKER-17 as written, with no rule change.
- **rows-less ancestor:** keep its `runs/<ancestor>.json` (family outcome, `features: []`) and test it.
- **purge manifest removal (repo convention, not asked):** derived writes are bookkeeping that never fails the ledger write (`manifestQuietly`, `syncQuietly`), so the removal stays inside the lock with its own try/catch.

Every unit follows the same rules as above: no file-removal commands, scratch files under the job tmp dir only, and never `tracker.mjs purge` on the real repo.

### Step 4 — followup-purge-nonstring-sid (javascript, high)
Tooling: implementer implementer · gates code-reviewer, security-auditor · skills test-driven-development
Depends on: s3-outcome-family-sync

- [ ] 4.1 `purgePlan` (`scripts/tracker.mjs:668`): `const bare = typeof input.session_id !== "string" || !input.session_id.trim();`, so any non-string `session_id` (`false`, `0`, `{}`, `null`) takes the any-session check.
  → accept: 4.2 green.
- [ ] 4.2 `scripts/tracker-purge.test.mjs:175`: the no-session_id refusal loop also covers `false`, `0` and `{}`. Each is refused while another session's marker is active.
  → accept: red before 4.1 (`false` and `0` proceed), green after. The existing purge tests are unchanged and green.
- [ ] 4.3 `anySessionAutoActive`'s comment (`scripts/tracker.mjs:647`) states that it lists session names under both roots, but `autoActive` reads markers only from `STATE_DIR` (`scripts/lib/core.mjs` `autoMarkerFile`).
  → accept: comment only; no behaviour change.

### Step 5 — followup-purge-manifest-rm-quiet (javascript, normal)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: followup-purge-nonstring-sid

- [ ] 5.1 `purgePlan` (`scripts/tracker.mjs:684`): wrap the manifest `fs.rmSync` in `try { … } catch { /* derived; the next sync regenerates or ignores it */ }`, still inside the lock.
  → accept: 5.2 green.
- [ ] 5.2 `scripts/tracker-purge.test.mjs`: in a fixture whose `.craftsman/runs/<slug>.json` is a non-empty **directory** (so `rmSync` without `recursive` throws), the purge succeeds. The plan's rows are gone, `tracker_purged` is logged, and the result lists the purged units.
  → accept: red before 5.1 (purge throws after the ledger rewrite and logs no `tracker_purged`), green after.

### Step 6 — followup-transition-origin (javascript, normal)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: followup-purge-manifest-rm-quiet

- [ ] 6.1 `writeTransition` (`scripts/tracker.mjs:374`) accepts an optional `input.origin`. Only `"plan"` or `"follow-up"` is allowed; anything else throws `origin must be "plan" or "follow-up"`. A valid value is stored on the event, and a later event without `origin` carries the previous one forward, as `scope_id` does. `renderBlock` output does not change (ARCH-TRACKER-02).
  → accept: 6.2 green; `tracker.test.mjs` is unchanged and green.
- [ ] 6.2 `scripts/tracker-outcome.test.mjs`:
  - a row registered with `origin:"follow-up"` whose unit is in the planned ids counts as a follow-up in `tracker.mjs outcome`;
  - a row with `origin:"plan"` named `followup-x` counts as planned;
  - an invalid origin is refused and the ledger is unchanged;
  - origin survives a later transition that omits it.
  → accept: red before 6.1, green after.

### Step 7 — followup-manifest-unindexed-outcome (javascript, normal)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: followup-transition-origin

- [ ] 7.1 `buildManifest` (`scripts/run-manifest.mjs:63`) adds the `outcome` key whenever an index loaded (`index` truthy), not only when the slug is indexed. An unindexed slug is a family of one (`slugOutcome`), as in `tracker.mjs outcome` and digest. With no index, the key is still omitted.
  → accept: 7.2 green; existing run-manifest tests unchanged and green.
- [ ] 7.2 `scripts/run-manifest.test.mjs`: for a slug with rows but no plan doc, `buildManifest` with a loaded index has an `outcome` equal to `slugOutcome(slug, rows, index)`. With `index = null`, there is no `outcome` key.
  → accept: red before 7.1, green after.
- [ ] 7.3 `scripts/digest.mjs:44-45`: the comment states that only an index that will not load keeps the plain percent line, and that an unindexed plan reports as a family of one.
  → accept: comment only.

### Step 8 — followup-ancestor-resync-coverage (javascript, normal)
Tooling: implementer implementer · gates code-reviewer · skills test-driven-development
Depends on: followup-manifest-unindexed-outcome

- [ ] 8.1 `scripts/tracker-outcome.test.mjs`, on a fixture with epic E, story S (`parent: E`) and feature F (`parent: S`), each with a plan doc and only F holding rows:
  - a transition on F writes `runs/S.json` and `runs/E.json`;
  - `runs/E.json` has `features: []` and an `outcome` equal to `tracker.mjs outcome E`;
  - adding a PENDING planned row to F moves E's manifest outcome from delivered to open.
  → accept: green. If the test exposes a defect in `manifestQuietly` (`scripts/tracker.mjs:352-371`), fix it there, keeping a red-before note.
- [ ] 8.2 Parent cycle: `loadIndex` refuses a parent cycle (`scripts/lib/plan-index.mjs:182-187`), so `manifestQuietly`'s `seen` guard is defence in depth. Test that on a fixture whose plan docs form a cycle (A's parent B, B's parent A), a transition on A still succeeds (fail open). A's manifest is written without an `outcome` key, and no ancestor manifest is written.
  → accept: green within the default test timeout.
- [ ] 8.3 `CHANGELOG.md`: edit the existing `[Unreleased]` "**Derived run outcome**" bullet to mention, in one clause, the optional validated `origin` on transitions and that ancestor manifests stay current. Do not add a new bullet.
  → accept: one bullet edited; full suite `node --test scripts/*.test.mjs scripts/lib/*.test.mjs` exit 0; `node scripts/arch-check.mjs lint` PASS; `node scripts/doc-size-policy.mjs` PASS.

## Verification background

CONSUMERS:
- `buildManifest(plan, rows, acceptanceText, index)` / `syncRunManifest`: called from `scripts/tracker.mjs` (`manifestQuietly`) and `scripts/run-manifest.mjs:76`. The change is additive (an optional preloaded index).
- `slugOutcome(slug, rows, index)`: called from `scripts/tracker.mjs` (`outcomeOf`), `scripts/run-manifest.mjs`, `scripts/digest.mjs`. An unindexed slug becomes a family of one; indexed slugs are unchanged.
- `purgePlan`: called only by the CLI dispatch in `scripts/tracker.mjs` and by `scripts/tracker-purge.test.mjs`. The new refusal adds no field.
- `fixture-root.mjs` `gitRootedTmp`: imported by digest, run-manifest, loop-smoke, tracker, tracker-purge, tracker-outcome and tracker-isolation tests. Clearing more variables on import affects only test processes.

Risk: 2.1 could refuse an owner purge made without a session id while some unrelated /auto run is live. That is intended: fail closed, and the owner passes their session_id.
