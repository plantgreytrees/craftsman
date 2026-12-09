---
area: mod
governs: ["hooks/register.js", "hooks/*.test.ts", "scripts/telemetry.mjs", "scripts/stats.mjs", ".claude-plugin/plugin.json", ".claude-plugin/marketplace.json", "scripts/self-update.mjs", "docs/mod-manifest.txt"]
human: docs/architecture/mod.md
source: docs/ideas/autonomous-e2e-loop.md
verified_at: 6489683342b42273e63fef84b3a411d3bf048151
updated: 2026-12-09
---
# ARCH mod — enforced rules

- **ARCH-MOD-01** [decided] The mod only launches, observes and draws: it MUST NOT register tool.call, tool.check or agent.spawn handlers, nor read env/settings beyond the workflow flags — check: committed docs/mod-manifest.txt from claude plugin validate, asserted by a test — cite: hooks/register.js:105-199
- **ARCH-MOD-02** [decided] Launch order: on turn end a new .craftsman/instructions/<slug>.goal.txt that craftsman recorded a token for this session (ARCH-SAFETY-09) triggers command.run("goal"), else prompt.submit as the user, else, while this session's /auto marker is live, a one-key /auto-go command (otherwise the band asks the user to paste the printed goal, owner decision 2026-12-09), else /auto prints the paste — check: mod test per path — cite: hooks/register.js:93-120, hooks/register.js:176-206
- **ARCH-MOD-03** [decided] Root-context telemetry MUST be appended to .craftsman/events.jsonl through scripts/telemetry.mjs as {ev:"context", sid, phase, unit, tokens, percent, cost}; stats.mjs reports root context per run — check: stats output test — cite: scripts/telemetry.mjs:52-69
- **ARCH-MOD-04** [decided] Workflow and mod support MUST be feature-detected at runtime, never by version string — check: grep for version comparisons — cite: hooks/register.js:122-135, hooks/register.js:201-206
- **ARCH-MOD-05** [decided] Mod tests run with claude plugin test; CI skips them with a notice when claude < 2.1.287 is present — check: CI step — cite: .github/workflows/ci.yml:101-110
- **ARCH-MOD-06** [decided] plugin.json and the marketplace entry carry no `version`: installs track commits, metadata.release equals the newest CHANGELOG heading (changelog.test), and /craftsman:upgrade is the update path; a pilot boundary is a `stable` branch the owner fast-forwards after the plugin's own loop passes, which Gleam installs as craftsman#stable while this repo tracks main; rollback moves stable back — check: changelog.test.mjs, self-update.test.mjs, no version key in either manifest — cite: scripts/self-update.mjs:4-9
