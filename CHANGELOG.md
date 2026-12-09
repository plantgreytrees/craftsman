# Changelog

All notable changes to craftsman are documented here. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/); versions follow [SemVer](https://semver.org/).


## [Unreleased]

### Added

- **Derived run outcome** (ARCH-TRACKER-17, ARCH-AUTO-12): `tracker.mjs outcome <slug>` prints one line, `delivered` or what is left, over the slug's plans; follow-up rows never hold the loop. Transitions take an optional validated `origin`, which an autonomous caller never sets or changes and nobody changes while an `/auto` run is active; ancestor manifests stay current. `/auto` Finish and `/goal` print that line, not "every row COMPLETE", `tracker.mjs purge` clears stale rows, `/digest` counts only COMPLETE as done and lists MERGED as shipped, and tests use an isolated ledger.

- **Service-scoped gates for a multi-service workspace** (ARCH-STATE-19..21, 24, 25, ARCH-LAND-37, 38; see EXTENDING.md): `languages.<lang>.cwd = "nearest:<marker,...>"` runs a language's tools in the nearest service folder (`{file}` and `{dir}` are relative to it, a path starting with `-` gets `./`; one notice per session when it falls back to the root). `{changed}` and `{changedDirs}` in `stopGate.commands`, `stopGate.extraChecks` and the pre-merge gate expand to the in-root files the session (or the branch, against the branch it lands onto) changed, as whole argv tokens with no shell: an empty set skips (an embedded placeholder or a deletion-only branch fails the pre-merge gate instead; deleted files, directories and links outside the root drop out), past 128 KiB of arguments the gate fails and says to run unscoped, they are never snapshotted, and a failure blocks as `SCOPED TESTS FAILED`. The merge gate finds a scoped command's marker anywhere in the tree and gates a `land-unit` on the unit branch. `gate`, `stop` and `stop-tests-skipped` events carry `project`, and `stop-tests-skipped` names why: `clean`, `no-command`, `red-at-start`, `snapshot-pending`, `snapshot-dropped`, `no-changes` or `changes-unknown`. Under a unit worktree Stop finds the session baseline in the root's session directory, and a test command whose program is not installed is skipped.

- **Behaviour evals** (ARCH-EVALS-01,02,04..06,08..10, ARCH-SLIM-18): `evals/` holds a `claude plugin eval` suite, run by hand before moving `stable` and after description or skill trims, never in CI: one firing case per skill under `skills/` and one SessionStart hook case, deterministic graders only. `scripts/evals.test.mjs` checks its shape; README documents `claude plugin eval . --ablation none --max-cost-usd 5 --no-publish`. The vendored `systematic-debugging`, `test-driven-development` and `verification-before-completion` skills are removed: one "Use when…" rewrite each passed its own case but not fresh paraphrases (ARCH-EVALS-09/10).
  Evals: 2026-11-24, 3 runs each, $1.56 — hook-guards-line 1.00 · skill-fires-deep-research 1.00 · skill-fires-systematic-debugging 0.00 · skill-fires-test-driven-development 0.00 · skill-fires-verification-before-completion 0.00.
  Rewrites: 2026-11-25, $4.19 (baseline · ceiling · after · paraphrases · near-miss) — systematic-debugging 0/3 · 3/3 · 2/3 · 3/3, 0/3 · 0/3; test-driven-development 0/3 · n/a · 3/3 · 0/3, 0/3 · 0/3; verification-before-completion 0/3 · n/a · 2/3 · 0/3, 0/3 · 0/3; deep-research after 3/3.

### Changed

- The ui gate is routed through `scripts/ui-gate.mjs` to the optional Artist plugin (ARCH-SLIM-15, ARCH-GATES-01..07); `ui-ux-reviewer` is reduced to an accessibility floor and the `design-review` skill is removed.
- **Sub-projects and unit worktrees inherit the workspace root's config** (ARCH-STATE-19): `loadConfig` layers the defaults, user config, the workspace root's `craftsman.config.json` and `craftsman.project.json`, then the project's own; a project `null` drops an inherited entry and `{}` changes nothing. A command in the workspace root's config that names a root-relative file (`python3 scripts/check_arch.py`) now runs from the sub-project's folder, so write it with `{workspaceRoot}` (`python3 {workspaceRoot}/scripts/check_arch.py`). Inside a unit worktree of the workspace root's own repository `{workspaceRoot}` is that worktree, so the pre-merge gate and Stop run the branch's own copy of a gate file.

### Fixed

- **A unit bound to another repository's worktree can commit there; `git clean` cannot delete guarded docs.** Under a worktree binding, read-only git runs anywhere; any other git call passes only when pre-guard proves it runs in the bound worktree, and is otherwise blocked with a message naming `git -C <worktree>`. Without doc-write authority, a `git clean` the guard cannot prove safe is refused however it is spelled: a glob or quoted `git`, a wrapper, ANSI-C or locale quoting, a line continuation, or a misspelt subcommand an alias could turn into `clean` while config indirection (`include.path`, `includeIf`, `GIT_CONFIG*`, `--config-env`, `HOME`, `XDG_CONFIG_HOME`, `GIT_DIR`, `--git-dir`) is in play. An alias in another repository's config, reached through `git -C` or `cd`, stays with the sandbox (ARCH-SAFETY-15). `scope.mjs release` refuses a worktree with uncommitted changes or one git cannot read, and names the fix; `/craftsman:account-switch` enters only this repository's worktrees and reaches a sibling's with `git -C`.
- **Unit worktrees stop writing the sandbox-protected repo config; a half-configured sandbox is named; sandbox bypasses are counted.** `repo-exec` creates unit and feature branches with `--no-track` and pushes without `-u`, so no `branch.<name>.*` entry is written (the sandbox keeps that file read-only, and the failed write left a stale lock that sent models into unsandboxed retries). SessionStart now names a sandbox that is on but lacks the git host in `allowedDomains`, a docker exclusion, or a valid `excludedCommands` entry. pre-guard counts `dangerouslyDisableSandbox` retries (`sandbox_bypass`) and `/craftsman:stats` reports them per session and by command. A reversed bracket range in a glob target (`rm L[a-1]`) no longer makes pre-guard fail with "could not decide". `commands/init.md` no longer lists the `rm` asks the sandbox block dropped. A scoped Read may now take temp-dir and job-dir scratch, never inside a scope root. Phase 2 of that sandbox flow: `/craftsman:init` offers the origin hosts of every registered project for `sandbox.network.allowedDomains` and, separately and only after a diff, one user-scope `autoMode.allow` entry for root's network step; the network drain validates every queued push and delete before it touches origin (pushes to `feat/` and `feature/`, the base branch only in direct-land mode, deletes only of `feat/` branches; a refusal is logged and parks) and the queue under the git common dir is protected from tool calls; command records last the session (only `toggle` expires, after an hour); the scope-required marker is armed only by a hand-off with units left and ends with its run; a scoped Write and Edit may take the same scratch files (NotebookEdit, Glob and Grep may not); and a quoted heredoc fed to `cat`, `tee`, `python3`, `python` or `node` that merely names a safety variable is no longer refused. Review rounds closed gaps on that surface: a unit hand-off must carry `remaining_units`; the queue, a submodule's or linked worktree's git config, hooks and gitfile are protected from every root while ordinary `.git/worktrees/<wt>` files stay removable; `cp -l`, `rsync --link-dest` and an attached `-tDIR` are judged like `ln`; and the link check answers in linear time.
- **Stop gate scoped to its own plans; pre-guard and force-block read command words, not quoted text; `/auto` no longer locks Phase A; the sandbox block without `rm` asks.** Whole-plan criteria carry `[plan:<slug>]` and hold only that plan (`/plan`, `/instruction`, `/merge` say so); quoted grep/echo/printf text no longer trips the guards, but stays checked whenever the same command could repoint the program, run the text or read it back (`hash`, `PATH=`, `$_`, history), and every GNU in-place, variable-word and sed `w`/`W` write of craftsman state is refused.
- **`workspace-init --update` no longer corrupts the manifest.** Existing entries were written back with the loader's
  absolute `root` and internal fields, and the file was left on disk when post-write validation failed; they now keep
  their declared relative root, and absolute roots are refused before writing.

## [2.3.1] - 2026-10-25

### Fixed

- **Landing capability hardened** (ARCH-DOCS-18, ARCH-LAND-33, superseding DOCS-17 and LAND-32): the capability is not
  exported as a value and is obtainable only through `landingCapability()`, and a wiring test limits who may name it. A
  caller-injected seam now receives a marker `retire` refuses, a landing retire with no archive project refuses before
  removing anything, and it copies into the archive it resolved at its guard. The `indexAt` size and header checks fail
  closed, and the test for them now fails on the old code.
- **Unit merges respect approval.** With the approval gate on, a unit merge to base needs approval (ARCH-LAND-28).
- **Claims anchor at the main checkout.** Account switch lists and adopts claims there (ARCH-STATE-03), and the unit
  runner's helper runs from the project root so workspace mode resolves it.

### Changed

- The UI gate routes to the Artist agent or an accessibility fallback, and its critic step names the screenshots folder.

## [2.3.0] - 2026-10-25

### Changed

- **README rewritten** around how craftsman works (hooks, quality layers, the loop, state on disk) with a
  step-by-step full-update guide: upgrade, reload, re-init, built-in check, baseline, architecture, docs, verify.

### Added

- **Landing capability for the automatic archive** (ARCH-DOCS-18, ARCH-LAND-33): `land-feature` retires a closed
  plan only through an in-process capability that `doc-retire.mjs` does not export; `auto: true` alone is ignored.

- **Approval before base** (ARCH-APPROVAL-03..09, ARCH-LAND-28/29/30/31). With `planning.featureBranches` on, `land-feature`
  lands only against an approval record the artifact owner decided on a private page (`scripts/approval.mjs`,
  `scripts/lib/approval-page.mjs`, `commands/_approval.md`): Merge now or Open PR, with the recommendation, attention list
  (env keys, migrations, CI), evidence, risk and rollback. The record's `head_sha` must equal the feature head; a moved base
  re-merges and re-gates. New defaults `repoExec.approval.required: true` and `tracker.publish: "on-approve"` (publishes only
  for an approved run whose record is landed, once, or a `manual:true` `/sync-docs --tracker`). With feature branches off, units merge straight to base.
- **Dashboard, notes and archive** (ARCH-DOCS-14, ARCH-ARCHIVE-09/10): the dashboard (with an archive tab) and a
  notes folder render at Stop by default, or on demand with `/digest --html`; a `NEXT.md` queue; local auto-archive
  of a finished plan at `land-feature`; and `/sync-docs --archive` / `--prune --archive` to retire closed plans.
- **Ledger guard** (ARCH-TRACKER-13/14): publish and sync refuse to drop a committed row unless an archive event names its plan; `tracker.mjs init --merge`/`--from-block` repair the ledger.
- **Measurement** (ARCH-SLIM-10): a per-session baseline context sample; `stats.mjs` reports baseline, peak, growth and blocks
  by reason; the SessionStart context has a 3 KB cap test. **Docs budgets** (ARCH-DOCS-11/15): the `docs.budgets` ratchet is
  enforced by `arch-check lint`; scrutinise docs keep one rolling summary; `retireCheck` logs `doc_retire_candidate` (nothing is deleted).
- **Tool slots** (ARCH-ENGINE-22): `just check` leads `stopGate.commands`; `docs.checks` (empty by default) run via `scripts/doc-checks.mjs`; `pre-commit` runs once at the verification point.
- Skills `test-driven-development`, `systematic-debugging`, `verification-before-completion` (from obra/superpowers, MIT); `maxTurns` on reviewers; `toggle` and `builtin-check` hidden from the model; `/init --update` scaffolds `.claude/rules/craftsman-loop.md`; `craftsman#stable` documented.
- **Own-branch lease** (ARCH-LAND-31): `force-block.mjs` allows `--force-with-lease` only as an unquoted top-level
  `src:refs/heads/<own>` push to a path-free remote word. The force block is a best-effort text scan; the rewrite is the follow-up
  `force-block-wordlevel`. **Plugin settings** (ARCH-PLAN-07): `userConfig` `autonomyLevel`, `reviewDepth`, `modelTier`
  (reserved), `budgetsEnforce` set defaults a project config overrides; this repo sets `claudeMdLines`/`openPlans` in
  `craftsman.project.json`. The red-run TDD step is in `unit-runner` and the reviewers (ARCH-ENGINE-21). `.gitleaks.toml`
  allowlists craftsman state and sibling checkouts only.
- Stop and SessionEnd report **unpushed** work in the main checkout and every worktree, from local refs only; `stopGate.blockOnUnpushed` (default `false`) makes Stop block on it. Stop also reports guarded docs that changed without passing the doc guard.
- SessionStart says whether the guards are on, or off and why, and notes when no settings scope enables the **sandbox**. `/craftsman:init --settings-diff` and `--settings-write` merge `sandbox.enabled` and ask rules into `.claude/settings.json` without overwriting anything.
- The launcher skips node for Read, Glob and Grep when `pre-guard` cannot act (about 0.5 ms instead of about 25 ms), with a parity table pinning every verdict.
- README `Safety` section, `docs/architecture/safety.md` and ARCH-SAFETY-01 to 11. New keys: `stopGate.blockOnUnpushed`, `worktrees.disposable`, `worktrees.sweepClaudeWorktrees`.

### Fixed

- **Review fixes for the approval flow and ledger guards.** `tracker.mjs publish` no longer exits 13 on its own
  import; the merge gate skips a `stopGate.commands` marker whose tool or recipe is missing (a project sets a
  marker to `null` to drop it); `tracker.mjs sync` refuses to drop committed ledger rows; `land-feature` takes
  the feature lock before the approval gate and lands the approved head; the approval scan reads the approved
  head in a detached tree; existing plans may grow up to the `docs.budgets` default; `stats.mjs` reports
  time-to-approve; a unit `merge` logs retire candidates.
- **Sandboxed unit runners can build in repos whose remote needs auth** (ARCH-LAND-19).
  Runners hold no credentials and the sandbox is unchanged. `repo-exec` now works
  offline from the `origin/<base>` that root fetched (`{"action":"network","step":"fetch"}`),
  queues every push as a plain, pinned, never-forced refspec, and root pushes them with
  `{"action":"network","step":"drain"}` outside the sandbox. A step that cannot run offline
  exits 3 with one message naming the fix and a `needs_network` action; `craftsman:run`
  stops cleanly on it (`NEEDS_NETWORK`) and resumes via `landed`/`resume`/`featureWorktrees`/
  `featuresDone`. Credentials are scrubbed from every message. See `commands/_network.md`.
  New config: `repoExec.offlineMaxFetchAgeMinutes` (120), `repoExec.attachDetached` (true).
- `scripts/run-args.mjs` builds `craftsman:run` args from a plan and `acceptance.md`, one run per
  project in plan-graph order (a plan path is no longer passed as `args`).
- `project:` and `bumps:` accept a project's root path as well as its manifest id.
- A worktree whose submodules are not checked out no longer breaks `plan-graph`, `scope`,
  `tracker` or `arch-check`; selecting such a project says to run `git submodule update --init`.
- `scope.mjs` and `pre-guard` share the main checkout's session state when run from a linked worktree.
- Reads of the plugin's own reference files pass under an active scope (never writes).
- `repo-exec` attaches a detached submodule when HEAD is `origin/<base>` and local `<base>` is an ancestor.
- `scripts/state-write.mjs` writes `acceptance.md` and goal files into the main checkout for background sessions.
- **Guards fail closed.** Every hook now runs through `hooks/run.sh`: with node missing a safety hook blocks the call and the others warn once per session. `pre-guard`, `agent-mode-guard` and `orchestrate-scope-guard` deny on bad JSON, empty input, an uncaught error or a failed config load instead of silently passing; the advisory hooks still fail open but say so once.
- **The model cannot switch safety off.** Only `CRAFTSMAN_SAFETY=off` in your environment does; `CRAFTSMAN=off`, `.craftsman/off` and `enabled: false` now switch off the quality, doc and tracker machinery only. A tool call can no longer create the off flag, edit `hooks/hooks.json` or the `safety`/`stopGate` config keys, write a grant or marker, or run `toggle.mjs off` / `doc-write.mjs on` outside its command. Safety stays on outside a git repository.
- **The worktree sweep is evidence-based and reversible.** A branch counts as merged only into a remote-tracking ref; worktrees holding non-disposable ignored files (`worktrees.disposable`) or living under `.claude/worktrees` (`worktrees.sweepClaudeWorktrees`) are kept; every deleted branch is logged with its sha in `.craftsman/sweep-log.jsonl`.
- The mod launches a goal only if `/instruction` or `/auto` recorded it this session (`scripts/goal-token.mjs`).
- The hook-bypass check also catches `git commit -n`, clustered and abbreviated flags, `-ccore.hooksPath=...`, `--config-env` and other spellings of the gpgsign override.
- ESLint 9: checks use `--format json`, and a crashed tool is "unavailable", never a finding. Docs-only turns no longer re-run the suite at Stop. Hooks and `allowed-tools` use current tool names. `release` identity: `metadata.release` follows the changelog (2.2.0).
- `/` menu and context: the nine internal partials are hidden from the menu, every command and agent description is a routing sentence of at most 90 characters (descriptions total 4.5 KB, was 9 KB), the root-only instruction story is stated once, and questions to the user go through `AskUserQuestion`.
- The Linux `rm ~` test cases pin `HOME`. Steps 24-26 of the guard-failclosed plan (`scrutinise-feature-branch-plans`) are ticked against their tests.

## [2.2.0] - 2026-10-18

### Added

- Finished plans retire to one archive line with their commit ids, stale docs can be pruned safely, and every craftsman file has an enforced size cap.
- **Plan hierarchy: epic, story and feature levels.** Plans take `level`,
  `parent`, `children` and `priority`; `/orchestrate` and `/auto` accept
  `--level` and `--feature`. Epics and stories get generated rollup
  `TRACKER.md` files, and `tracker.publish` pushes progress to the base
  branch. New keys `planning.featureBranches` (off), `planning.featureUnitCap`,
  `execution.maxSubagents` (0) and `execution.maxSessions` (reserved) change
  nothing until set. See EXTENDING.md.
- `/craftsman:account-switch`: carry a session across an account or org switch via a handoff note (`prepare`, `restore`, `recover`, `adopt`).
- `/craftsman:auto`: one entry for the whole loop, with a light root.
- `/craftsman:merge`: saying "merge" now lands the branch.
- Units can land through an auto-merging pull/merge request.
- Built-in skills and agents run under craftsman's rules (pilot).
- `/idea`, `/architect` and `/instruction`: a front end for the loop.
- `/craftsman:upgrade`: take a plugin update everywhere with one command.
- `/architect --backfill [area]`: architecture rules for an existing project.
- `/craftsman:init` audits architecture.
- `/orchestrate` typed by the user now arms the scope guard too.
- Tests for `session-context.mjs` marker clearing.

### Changed

- Installs track commits instead of a pinned version.
- Architecture ownership is by pair, not by directory.
- One tracker, in the main checkout, kept current by hooks.
- Commands hand off to each other as one loop, idea to sync-docs.
- `/scrutinise` reviews through one isolated, fresh-context reviewer.

### Fixed

- `/craftsman:init` detects each stack's own test command from CI; `--write`/`--update` no longer gut shipped files, misreport quality tools or overwrite stop-gate config.
- Runs no longer stop after every unit waiting for a manual `/compact`; the hand-off gate no longer bricks idle sessions.
- `/goal` prompts from `/instruction` could loop at the Stop hook.
- `/scrutinise` could not write its tracker chips; logic gaps closed.
- Agent-mode guard also registered on the `Agent` tool name.
- Worktree removal is enforced by hooks; merged worktrees no longer linger and the sweep is session-local.
- `/plan` decomposition no longer fails on an unknown agent type; `plan-reviewer` model mismatch fixed.
- Command docs no longer call stdin-only scripts with argv.
- `learnedRules.enabled` is honoured.
- The secrets gate no longer blocks on its own test fixtures.

## [2.1.0] - 2026-09-09

Token-efficiency and mechanical-enforcement pass — every rule below moved from
prose ("the model should…") to something a hook actually blocks or forces.

- **Root-only agent mode, mechanically enforced.** New `execution.agentMode`
  config (default `root-only`). `agent-mode-guard.mjs` (`PreToolUse` on
  `Task`) hard-blocks subagent delegation/fan-out except `/plan`'s single
  decomposition step (`plan-strategist`, kept on `opus`; everything else in
  `/plan` runs on `sonnet`). Set `agentMode: "subagents"` to restore fan-out.
- **Model cost redistribution** — most agents downgraded to `haiku`;
  `implementer` and `security-auditor` stay on `sonnet`.
- **Mechanical auto-compact.** A hand-off (`handoff.mjs`) or a terminal
  tracker transition (`MERGED`/`BLOCKED`/`PARKED`/`COMPLETE`/`CANCELLED`) now
  marks the session compact-required; `compact-gate.mjs` hard-blocks every
  other tool call until a real `/compact` or `/clear` fires. Fires at the end
  of every plan "step"/unit, success or park — not just at final hand-off.
- **Mechanical worktree sweep.** `stop-gate.mjs` now hard-blocks completion if
  any non-primary worktree's branch is already fully merged but still present.
- **Mechanical scope activation for `/orchestrate`.** `orchestrate-scope-guard.mjs`
  (`PostToolUse` on `SlashCommand`) sets the scope-required flag the instant
  `/orchestrate` is invoked, so every Read/Write/Edit/Bash call is blocked
  until a scope is actually activated — no longer dependent on the command
  remembering to say so.
- **Gate-before-merge.** `repo-exec.mjs`'s `merge()` independently re-runs the
  project's own detected test command inside the worktree before allowing a
  merge (`repoExec.verifyTestsBeforeMerge`, on by default) — closes the gap
  where git-mechanics passed but nothing had actually re-checked tests.
- **`--no-verify`/`--no-gpg-sign` commit/push bypass is now a hard block**
  (`pre-guard.mjs`), not just a convention.
- **Plan memory is strictly relevance-gated.** `tags` (≥1) are now required on
  every record, summaries are capped at 220 chars, and `recallMemory` never
  blanket-dumps — an empty/no-match query returns nothing. Records are
  auto-pruned (`pruneAllMemory`, rate-limited from `SessionStart`).
- **Tracker ledger auto-compaction** (`compactLedger`) and a `TRACKER.md`
  size nudge, both rate-limited from `SessionStart`.
- **Doc size policy** (`scripts/doc-size-policy.mjs`) — a build-time char
  budget per file category (shared machinery, per-unit execution loop,
  commands, agents, skills), wired into `/craftsman:init`'s health check and
  CI, so an oversized shipped doc fails the same way a broken one would.
  `_shared-machinery.md`, `_shared-execution.md`, and `orchestrate.md`
  trimmed under their new budgets.
- **`SessionStart` injection trimmed** for token efficiency (measured ~327 →
  ~142 tokens on a test project); CLAUDE.md generation template reduced to a
  near-empty placeholder.
- **`docs/errors/KNOWN_ISSUES.md`** (machine-generated, write-only debt log)
  added to the generated `.claudeignore` — no command ever reads it back.
- **New regression tests** for the mechanical-enforcement hooks added this
  pass: `agent-mode-guard.test.mjs`, `orchestrate-scope-guard.test.mjs`,
  `compact-gate.test.mjs` (covers both `compact-nudge.mjs`/`compact-gate.mjs`).

## [2.0.0] - 2026-09-07

- **Fixed a self-inflicted cost regression** — `performance-reviewer` and
  `observability-reviewer` had been added as unconditional members of every
  ESCALATE-routed review panel, re-growing `_shared-execution.md` past the
  exact word count `docs/plans/token-efficiency.md` had trimmed it from.
  They're now gated the same way as the other four specialists: dispatched
  only when `scripts/gate-select.mjs` (or a reviewer's own judgment) actually
  flags the concern.
- **`scripts/gate-select.mjs`** — a deterministic backstop for step 5's
  mandatory specialist gates (`ui`/`migration`/`api`/`dependency`/
  `performance`/`observability`). Previously these were prose rules the
  orchestrating turn had to apply correctly, diff by diff, with nothing to
  catch a missed one; the script reads the actual diff (added-lines DDL/route/
  loop/outbound-call heuristics plus file-path/manifest matching) and is a
  floor under the prose rules, not a replacement for them.
- **Specialist-reviewer telemetry** — `scripts/log-specialist.mjs` + a new
  `/craftsman:stats` section report dispatch count and finding-rate per
  specialist agent, closing the gap where the six agents added over the last
  few rounds were invisible to the plugin's own "delete what doesn't earn its
  keep" philosophy.
- **Wiring tests** (`scripts/wiring.test.mjs`) — every
  `${CLAUDE_PLUGIN_ROOT}/...` path and every agent name referenced across
  `commands/`/`agents/` is now checked against the real file set, so a typo'd
  or orphaned reference fails CI instead of silently doing nothing.
- **React Native coverage** — new `react-native.md` checklist (supplements
  `javascript.md`/`typescript.md`: platform split files, re-render/list-perf,
  native-module/bridge safety, `StyleSheet.create` vs. inline styles,
  RN-flavored accessibility). Detected via a `react-native`/`expo` dependency
  in `package.json`; native build dirs (`ios/Pods/`, `android/build/`,
  `.expo/`, etc.) are added to the generated `.claudeignore`. `ui-ux-reviewer`
  now loads this checklist and treats RN's accessibility/responsive
  vocabulary (no DOM) as first-class rather than flagging non-issues.
- **Path-scoped language detection** — `languages.*` blocks can now match by
  project-relative path glob (`paths`), not just extension/filename, so a
  directory-scoped stack like Kubernetes manifests (`k8s/`, `manifests/`,
  Helm `templates/`) can be linted without colliding with unrelated YAML.
  `detectLang` takes an optional `context` so the glob resolves against the
  right project root.
- **Mobile and data/ML idiom checklists** — new `swift.md` and `kotlin.md`
  references (plus `craftsman.config.json` format/check wiring and stack
  detection for both), a `kubernetes.md` checklist for the new path-scoped
  language, and a `data-science.md` checklist for notebooks/pipelines
  (data leakage, reproducibility, notebook hygiene) that any Python-heavy
  ML repo can load alongside `python.md`.
- **Migration/API/dependency triggers now content-aware, not just file-pattern**
  — `review-router` escalates on raw schema-altering SQL or an
  unconventionally-located route/handler even without a migration file or
  routes-directory match, and `_shared-execution.md` states explicitly that
  the file-pattern gates are a floor, not a ceiling.
- **Built-in secrets-scan fallback** — if the configured scanner (`gitleaks` by
  default) isn't on `PATH`, the Stop gate now falls back to a dependency-free
  built-in scanner (`scripts/secrets-scan.mjs`, common key/token/private-key
  patterns) instead of just blocking on a missing tool. Opt out per-repo with
  `security.builtinFallback: false`.
- **Five new specialist agents** closing domain gaps beyond code
  correctness/security/UI: `migration-reviewer` (schema/migration safety —
  reversibility, data loss, lock risk), `api-reviewer` (REST/GraphQL/gRPC
  contract design and versioning), `dependency-auditor` (license/vulnerability/
  maintenance risk on a new or upgraded package), `performance-reviewer`
  (N+1 queries, unbounded work, missing pagination), and
  `observability-reviewer` (silent failure paths, missing instrumentation).
  Migration/API/dependency gates are mandatory-on-trigger like `security-auditor`;
  performance/observability join the advisory ESCALATE panel alongside
  `idiom-reviewer`. All five are wired into `/orchestrate` and
  `/scrutinise --deep`, and `review-router` now escalates on a manifest/lockfile
  change too.
- **Wider language coverage** — idiom-aware checklists added for PHP, Shell, and
  C/C++ (previously linted but falling through to the generic checklist), plus
  new Terraform and Dockerfile checklists. `craftsman.config.json` now ships
  format/check commands for Elixir, Dart, Terraform, and Dockerfile (the last
  via a new filename-based `languages.*.filenames` match, not just extensions).
- **`/craftsman:digest`** — an ADHD-friendly progress digest (`scripts/digest.mjs`)
  that reads the existing tracker ledger and reports only what shipped, what
  needs a human decision (BLOCKED/PARKED rows), what's next, and % complete per
  plan. No new state file; it's a read-only projection of `scripts/tracker.mjs`.
- **`ui-ux-reviewer` agent + `design-review` skill** — closes the UI/UX review
  gap: a diff touching component/view/template files or styles now gets a
  mandatory, advisory-only design pass (hierarchy, spacing, accessibility,
  generic-AI-slop patterns, responsive breakage) alongside the existing
  `security-auditor` gate in `/orchestrate`, and in `/scrutinise --deep`.
- **Repeatable `/craftsman:init` upgrades** — init now runs a deterministic audit,
  detects repository-specific test commands and package managers, reports missing
  quality tools, migrates older full-default configs to compact project overrides,
  and repairs missing `.claude/CLAUDE.md`/`.gitignore` structure without overwriting
  user-owned context. The migration is covered by an idempotence test.
- **Project-aware `.claudeignore` generation** — init now maintains a clearly
  delimited managed block covering dependencies, secrets, caches, build outputs,
  generated artifacts, and language-specific noise without overwriting custom
  ignore rules.
- **Transactional init modes** — init now supports `--check`, `--diff`, and
  `--write`; writes use temporary files, back up existing managed files, and roll
  back the in-memory originals if a write fails.
- **Full `/craftsman:init --update` pass** — update refreshes every project-owned
  Craftsman surface, reports the active plugin version, and inventories shipped
  commands, agents, hooks, scripts, skills, and defaults so an overhaul cannot
  silently leave an incomplete installation; every shipped `.mjs` is syntax
  checked and every shipped `.json` is parsed before changes are applied.
  - **Plan-aware updates** — `--update` now orders `docs/plans/` from active and
    unfinished work toward historical plans, audits every plan, and stamps
    canonical frontmatter with the current Craftsman version without rewriting
    task prose or tracker state.
- **Scoped multi-phase execution hardening** — plans now carry per-unit read/docs/write
  manifests enforced by `PreToolUse`; missing dependencies require explicit re-analysis
  and scope activation. Hand-offs and claims are session-scoped and atomic, and resumed
  sessions must activate a fresh unit scope before reading implementation context.
- **Model and fan-out efficiency** — scrutiny now uses a supported model, deterministic
  bookkeeping runs on `haiku`, deep review uses one comprehensive reviewer per module
  with a 12-call round cap, and `scripts/model-policy.mjs` rejects unknown model names.
- **Repository-local workspace execution** — selected projects now get their own
  base-branch discovery, worktree, merge lock, merge/push, and cleanup lifecycle;
  cross-repository steps cannot operate on the controller checkout.

## [1.2.0] - 2026-08-28

Self-review of the craftsman engine: closes five gaps found by reviewing the
plugin against its own standards.

### Added
- **C#/Java/C++ tooling wired up** — `csharp` now runs `dotnet format`, `java`
  now runs `google-java-format`/`checkstyle`, and a new `cpp` language block
  runs `clang-format`/`clang-tidy` (`clang-format` was already probed for but
  unused).
- **Review-router visibility in `/craftsman:stats`** — `review-router`'s
  ESCALATE/SKIP decisions and the learned-rules store are now surfaced as new
  "Review router" and "Learned rules" sections instead of being invisible.
- **`scripts/lib/core.mjs` unit tests** — a new `scripts/lib/core.test.mjs`
  suite (Node's built-in `node:test`) covering `globToRe`, `deepMerge`, and
  `normLine`, the engine's previously untested hand-rolled logic.
- **Multi-runner `stopGate.commands`** — a monorepo can list more than one
  test-runner marker (e.g. `package.json` and `go.mod`) and every matched
  command now runs at session start and is re-checked at Stop, instead of only
  the first match.
- **`/orchestrate` reads less per run** — `--step`'s pre-approval plan summary
  no longer reads the 1,780-word `_shared-machinery.md` protocol before the
  user has even approved the step; the resume loop now re-reads a plan doc's
  full task text only at request-resolution, post-compaction, or immediately
  before executing a unit, instead of on every loop iteration.
- **`/scrutinise` skips the LLM review panel on whitespace-only diffs** — a
  new `scripts/diff-triviality.mjs` fast path short-circuits the router +
  `code-reviewer` + panel for a provably whitespace-only change; it always
  still runs the mechanical floor (format/lint/typecheck/test), excludes
  Python/YAML/Makefiles (where `git diff -w` can't be trusted — indentation is
  semantic there), and fails safe to "review as normal" on any error or an
  option-like argument. The `--deep` exhaustive-audit protocol (Phase D) moved
  out of the always-loaded command body into `commands/_scrutinise-deep.md`,
  read only when `--deep` is passed.
- **`planning.blindRederivation` config knob** — `/plan`'s independent
  second-derivation double-check can now be forced `"always"` or turned
  `"never"` off per repo instead of only following the built-in size
  heuristic (`"auto"`, the unchanged default).
- **All craftsman state anchors to the actual project root, not `cwd`** —
  `scripts/lib/core.mjs` now resolves `PROJECT_ROOT` via `git rev-parse
  --show-toplevel` (falling back to `$CLAUDE_PROJECT_DIR`, then `cwd`) once,
  and every script, check invocation, and config/marker lookup uses it
  instead of `process.cwd()`. Fixes a real split where a session opened one
  directory above a repo wrote hook state to the wrong `.craftsman/`, so the
  acceptance-criteria gate silently never enforced anything and stack
  detection reported "unknown" for a fully-recognized repo. Marker detection
  (`markerPresent`) is also now git-tracked-file based, so a `*.csproj` two
  directories down or a monorepo's `go.mod` in a service folder is found —
  previously only the literal repo root was checked.
- **`plan-reviewer` (renamed from `design-reviewer`) is now actually
  dispatched** — from `/plan` Phase 1, once per unit (or once for a small
  plan), where its `ACCEPTANCE CRITERIA:` output is merged into
  `.craftsman/acceptance.md` instead of being hand-authored a second time.
  Previously the agent that reviews *plans* was being invoked for *rendered
  UI conformance* (`/orchestrate`, `/scrutinise`, the `--deep` audit), work
  its own definition never covered, while the one caller it was built for
  never called it. All UI-conformance dispatch and the `/design` planner it
  depended on (referenced in three places but never implemented) are removed
  rather than half-wired further; a UI-surface request now routes to `/plan`
  like everything else.
- **`standards-keeper` is wired into `/scrutinise`'s review panel** (both the
  default pass and `--deep`), audit mode, scoped to the touched
  module/family — previously defined but dispatched from nowhere. It now
  derives a standard inline for one pass when none is persisted, instead of
  only bouncing back "run derive mode" with no caller for that either.
- **`protectedPaths` no longer hard-blocks real source** — `**/bin/**` and
  `**/obj/**` matched `src/bin/main.rs`, `bin/cli.js`, and `bin/rails` and
  refused edits to them outright. Both stay in `ignore` (skip linting only,
  no edit block) and are dropped from the hard-block list, which now covers
  only genuinely unambiguous generated/vendored/lock/secret paths.
- **Secrets scan targets the working tree, not the index** —
  `gitleaks protect --staged` scanned whatever was staged, which is normally
  nothing mid-turn (the implementer never runs `git add`), so the "secrets
  scanning runs before your turn ends" promise in the session-start prompt
  was checking an empty set. Now `gitleaks dir .`.
- **A slow check no longer reports as a finding you wrote** —
  `runChecks` separates `timedOut` from `failures`; a tool that hits the
  per-check timeout (e.g. whole-crate `clippy` on a big file) is logged and
  silently skipped instead of being fed back as "1 new issue introduced."
  Project/package-scoped checks (`go vet ./{dir}`, `staticcheck`, `cargo
  clippy --all-targets` — new `languages.*.projectScoped: true` flag) now
  keep only output lines attributable to the file that was actually edited,
  so a sibling file's pre-existing issue can't be misattributed as new.
- **Command frontmatter no longer overrides your chosen model** by default —
  `/understand`, `/investigate`, and `/fix-tests` dropped their `model: opus`
  pin (all mechanical fan-out/triage, not reasoning-bound); `/plan` keeps
  `opus` as the one command where the case is strongest.
- **Stop gate skips the test suite when nothing changed** — the PostToolUse
  gate drops a per-session "dirty" marker on every real edit; Stop only
  re-runs the session-start-green test commands when that marker is present,
  and clears it once it has (a question-only turn, or a second Stop right
  after a passing one, no longer re-runs a multi-minute suite for nothing).
  `stopGate.testTimeoutMs` default lowered 300000→250000ms so a full-length
  run has headroom inside the Stop hook's own 300s ceiling instead of being
  killed by it.
- **Blast-radius tracing runs once, not three times per feature** —
  `/plan` now persists `consumer-tracer`'s findings into the plan doc's
  Verification background as a `CONSUMERS:` block; `/orchestrate` Phase B
  reads that instead of re-deriving the same contract's consumers before a
  line of code has changed. The post-merge drift check (Phase D, over the
  *merged* set, genuinely new information) is unchanged.
- **`/orchestrate`'s per-unit review is routed** — Phase X step 8 now runs
  `review-router` before `code-reviewer`, the same SKIP/ESCALATE pattern
  `/scrutinise` already used; a small, low-risk unit that already passed the
  deterministic gate skips the LLM review pass instead of paying for it on
  every unit regardless of size. This is the highest-volume review path in
  the plugin, so it's where routing pays for itself the most.
- **`_shared-machinery.md` split** — the per-unit execution protocol (Phase
  L locking, Phase X's 11-step loop, Finalization — the expensive ~1,500
  words) moved to a new `_shared-execution.md`, read only once `/orchestrate`
  Phase C is actually about to run it. `_shared-machinery.md` keeps just the
  Standing constraints, MCP conventions, and the tooling-manifest contract —
  needed by every execution-adjacent command, cheap enough to read
  unconditionally. `/scrutinise` and `/sync-docs`, which only ever needed
  the light half, get smaller for free.
- **`--deep` audit fan-out is capped** — the defect-class × module matrix
  now caps at the top 12 modules by changed-line count (logged if any are
  dropped), and the loop-until-dry re-fan only continues on Warning/Major+
  findings, with a hard 4-round ceiling regardless of dryness.
- **C# per-file check dropped** — `dotnet format --verify-no-changes` run
  immediately after `dotnet format` on the same file can never fail (the
  format step already fixed it), so it was pure MSBuild latency for a gate
  that couldn't gate anything. `csharp` now formats only; regression
  detection is the Stop-gate's `dotnet test`.
- **Doc-write guard narrowed to `docs/plans/**`** (from all of `docs/`) —
  that's the surface with real concurrency stakes (the tracker, plan docs);
  the rest of `docs/` (architecture, README, standards) is now freely
  editable rather than hard-blocked behind a session grant for routine prose
  fixes. Widen it back to `["docs/**"]` in config if your project wants the
  stricter default.
- **Learned-rules signature extraction is tool-aware, and rules decay by
  age** — `recordFailure`'s signature regex previously matched only
  uppercase-code-style identifiers, so every ESLint finding (kebab-case rule
  ids) collapsed onto one generic signature; it now also recognizes ESLint's
  trailing `[Error/rule-id]`/`[Warning/rule-id]` (its `--format unix`, this
  plugin's default), a bare trailing `(rule-id)` some other formatters use,
  and ruff/mypy-style leading codes. `topRules` now
  also requires a hit within `learnedRules.maxAgeMs` (default 30 days) —
  previously a mistake seen 3 times, ever, was narrated in every future
  session forever.
- **Session-start tool probing is scoped to the detected stack** — the
  "not installed" line probed a fixed 22-tool list regardless of what the
  repo actually uses; it now probes only the tools relevant to the languages
  actually detected (plus `gitleaks`/`shellcheck`, which apply regardless),
  fewer subprocess spawns and a line that means something for this repo. The
  weekly tooling cache is now keyed to the scoped tool list, so it can't
  serve a stale probe set after langs change.
- **Path handling fixes** — `tokenize()` substitutes `{file}`/`{dir}` into
  each already-split argument instead of splitting the filled template
  afterward, so a path containing a space no longer becomes two arguments.
  `PLUGIN_ROOT` resolves via `fileURLToPath` instead of a raw `.pathname`
  read, fixing a leading-slash bug on Windows.
- **Unused `userConfig` removed** — `PLANS_DIR`/`DOCS_DIR` were prompted for
  at install but never read anywhere; removed rather than wired to a
  substitution mechanism speculative enough to risk silently breaking `docs/`
  resolution if the assumption were wrong.
- **Cross-file `Read` instructions use `${CLAUDE_PLUGIN_ROOT}`** — several
  commands pointed at sibling files with a bare relative Markdown link
  (`[_shared-machinery.md](_shared-machinery.md)`), resolvable by a human
  reading the repo but not by the model, which doesn't know the command
  file's own location; the Bash lines in the same files already used
  `${CLAUDE_PLUGIN_ROOT}` correctly. Now consistent throughout.
- **`scripts/lib/core.test.mjs` extended** — new coverage for `tokenize`
  (via `filterAttributed`), `filterAttributed`, `extractSig`, and
  `markerPresent`, the additions from this pass most likely to regress
  silently. **`.github/workflows/ci.yml` added** — runs `node --test` and
  `node --check` on every script, plus a config JSON-parse check, on push/PR.
- **`/craftsman:baseline` now records what it skips** — pre-existing
  findings were always excluded from the quality gate, but previously only
  survived in the gitignored `.craftsman/baseline/` snapshot (opaque,
  per-file, local-only). It now also writes `docs/errors/KNOWN_ISSUES.md`: a
  single worst-first table (file, language, tool, finding count, a truncated
  sample), regenerated wholesale on every baseline run, tracked in git so
  the whole team — and future sessions — can see and prioritize the debt
  instead of it silently disappearing. New `baseline.errorsDoc` config key
  (default `"docs/errors/KNOWN_ISSUES.md"`; set to `false` to disable).
  `/sync-docs --arch` excludes it from reconciliation — it's machine-managed
  by `/craftsman:baseline`, not hand-authored architecture prose.
- **Stop-gate secrets scan skips a clean tree, never silently on an
  incomplete one** — `git status --porcelain --ignored` (not the
  Write/Edit-only session `dirty` marker, which a Bash-created file never
  sets) now gates whether the mandatory secrets scan runs on a given Stop,
  instead of running unconditionally every time. A session-scoped guarantee
  still forces at least one real scan per session regardless of dirtiness,
  so an already-committed secret that predates the session can't go
  permanently unscanned, and the marker is keyed to a signature of
  `security.check` so a mid-session config change forces a fresh scan too —
  and the marker only ever reflects a scan that actually finished (tracked
  batch-wide across every configured `security.check` command), never one
  that was cut short. A scan that gets killed for any reason — the shared
  time budget, its own configured timeout, or never even starting because
  the budget was already exhausted — hard-blocks with a `SECRETS SCAN
  INCOMPLETE` message instead of either being silently treated as clean or
  misreported as a confirmed hit; "secrets are always a hard block, never
  baselined" now holds for an unfinished scan too, not just a finished one
  that found something. `.craftsman/`, the plugin's own always-present,
  constantly-changing runtime-state directory, is excluded from the dirty
  check so it stops making every tree read as dirty.
- **Stop-gate commands run concurrently under one shared budget** — the
  secrets scan, every matched test runner, and every `extraChecks` entry now
  dispatch together under a single `stopGate.totalBudgetMs` (default
  280000ms) instead of three independent sequential loops each getting their
  own full timeout, fixing a real case where one test runner's
  `testTimeoutMs` (250000ms) plus the secrets scan (60000ms) could already
  exceed the Stop hook's 300s ceiling in `hooks/hooks.json` with only one
  configured test command. A test/guard command cut short by the shared
  budget (rather than genuinely failing) is now correctly logged and
  skipped instead of being misreported as a test regression or guard
  failure.
- **Quote-safe command splitting in `stop-gate.mjs`/`snapshot.mjs`** — both
  now use a new `splitCmd` export (`scripts/lib/core.mjs`), sharing the
  quote-aware logic `tokenize()` already had, instead of a naive
  `cmd.split(" ")` that broke on any quoted or spaced argument.
  `snapshot.mjs`'s `testTimeoutMs` fallback default also now matches
  `stop-gate.mjs`'s (`250000`, was `180000`).
- **Marker detection sees untracked-but-not-ignored files** —
  `gitTrackedFiles()` (used by stack detection, Stop-gate runner selection,
  and `/craftsman:baseline`, which now shares this helper instead of its own
  duplicate implementation) reports a freshly scaffolded `package.json`/
  `go.mod` immediately instead of only after it's committed.
- **Tool-presence probing distinguishes "not installed" from "can't
  check"** — `which()` and `session-context.mjs`'s tool probe no longer
  silently treat a missing `which`/`where` binary the same as a missing
  target tool; they now warn once when it's the probe itself that's absent.
  `session-context.mjs`'s probe also gained the Windows (`win32` →
  `"where"`) branch it previously lacked entirely, where every tool
  unconditionally read as absent.
- **`cacheKey()` covers `format`/`projectScoped`** — a changed formatter
  config or `projectScoped` setting now busts the check cache the same way a
  changed `check` config already did, instead of silently leaving
  already-cached files unformatted under the new rules.
- **`/understand`, `/investigate`, and `/sync-docs --tracker` fan-out is
  capped** — bounded to ~15 modules/segments/rows with explicit logging of
  what's excluded, matching the discipline `/scrutinise --deep` already had,
  instead of an unbounded fan-out that risked runaway cost on a
  densely-coupled or monorepo-wide target.

## [1.0.0]

The generalized, stack-agnostic evolution of the craftsman v0.2 starter.

### Added
- **Doc-first command loop** — `understand`, `plan`, `orchestrate`, `investigate`,
  `scrutinise`, `sync-docs`, `fix-tests`, plus `_shared-machinery`.
- **`/craftsman:init`** — fingerprints a repo's stack (languages, real test command,
  package manager, CI, installed vs missing tools) and scaffolds a project config +
  starter `CLAUDE.md`.
- **Language-aware planning** skill with idiom references for Python, TypeScript,
  JavaScript, Go, Rust, Java, C#, Ruby, and a generic fallback, plus a canonical
  plan template.
- **Generic agent set** — implementer, code-reviewer, security-auditor, build-doctor,
  consumer-tracer, docs-curator, phase-tracker, standards-keeper, review-router,
  design-reviewer, idiom-reviewer.
- **Doc-write authority guard** — only `/plan`, `/orchestrate`, `/sync-docs` may edit
  `docs/`, enforced deterministically per session.
- **Concurrency safety** — per-session state under `.craftsman/sessions/<id>/`; a
  session's Stop clears only its own authority; separate worktrees isolate automatically.
- **Non-blocking session start** — the test-green snapshot runs in the background;
  tool detection cached weekly; the two PreToolUse checks share one Node spawn.

### Carried over from craftsman v0.2
- Regression-only reporting with a per-file baseline and content-hash cache.
- Feedback loop via `exit 2`; secrets + test-regression + acceptance-criteria Stop gate.
- Escape hatches (`CRAFTSMAN=off`, `/craftsman:toggle`, per-project config deep-merge)
  and `/craftsman:stats` cost/benefit reporting.

### Notes
- Supersedes the craftsman v0.2 starter — do not run both (shared `.craftsman/`
  state and `craftsman` plugin name).
