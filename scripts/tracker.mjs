#!/usr/bin/env node
// Structured tracker ledger. TRACKER.md remains the human-readable projection.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  isMain, atomicWrite, logEvent, projectContext, readStdin, sidOf,
  loadConfig, enabled, acceptancePath, acceptanceCriteria, uncheckedAcceptance,
  mainCheckoutRoot, loadWorkspaceManifest, autoActive, sessionDir,
} from "./lib/core.mjs";
import { syncRunManifest, manifestPath } from "./run-manifest.mjs";
import { parseBlockRows, archivedSlugsOf, planSlug, slugKey } from "./lib/ledger-rows.mjs";
import { BLOCK_BEGIN, BLOCK_END, BLOCK_RE, droppedKeys, generatedBlock } from "./lib/ledger-keys.mjs";
import { loadIndex, slugOf } from "./lib/plan-index.mjs";
import { classifyRow, slugOutcome } from "./lib/plan-outcome.mjs";
import { writeRollups } from "./lib/tracker-rollup.mjs";

export const STATUSES = ["PENDING", "IN_PROGRESS", "MERGED", "FEATURE_MERGED", "COMPLETE", "BLOCKED", "PARKED", "CANCELLED"];
const TRANSITIONS = {
  PENDING: new Set(["IN_PROGRESS", "CANCELLED", "BLOCKED"]),
  IN_PROGRESS: new Set(["MERGED", "FEATURE_MERGED", "BLOCKED", "PARKED", "CANCELLED"]),
  MERGED: new Set(["COMPLETE", "BLOCKED"]),
  // Landed on its feature branch; only land-feature promotes it (ARCH-TRACKER-06).
  // A land-feature park (ARCH-LAND-06) may park it, and it re-enters from PARKED.
  FEATURE_MERGED: new Set(["COMPLETE", "BLOCKED", "PARKED"]),
  COMPLETE: new Set(),
  BLOCKED: new Set(["PENDING", "IN_PROGRESS", "CANCELLED"]),
  PARKED: new Set(["PENDING", "IN_PROGRESS", "FEATURE_MERGED", "CANCELLED"]),
  CANCELLED: new Set(),
};

function keyOf(row) {
  return [row.project || ".", row.plan, row.unit].join("::");
}

function validateIdentity(row) {
  if (!row || typeof row !== "object") throw new Error("tracker row must be an object");
  for (const field of ["plan", "unit"]) {
    if (typeof row[field] !== "string" || !row[field].trim()) throw new Error(`tracker row needs ${field}`);
  }
  if (row.project !== undefined && (typeof row.project !== "string" || !row.project.trim())) {
    throw new Error("tracker row has an invalid project");
  }
  if (row.plan.startsWith("/") || row.plan.split(/[\\/]/).includes("..")) throw new Error("tracker plan must be relative");
}

function validateTransition(from, to, evidence) {
  if (!STATUSES.includes(to)) throw new Error(`invalid tracker status: ${to}`);
  if (from && from !== to && !TRANSITIONS[from]?.has(to)) throw new Error(`illegal tracker transition: ${from} -> ${to}`);
  if (["MERGED", "FEATURE_MERGED", "COMPLETE", "BLOCKED", "PARKED", "CANCELLED"].includes(to) && (!evidence || !String(evidence).trim())) {
    throw new Error(`${to} requires evidence`);
  }
}

// A PARKED row's open question for /auto's Phase C (ARCH-TRACKER-03,
// ARCH-ENGINE-07): what to ask, the real options, and optionally the one the
// runner would pick. Returns a clean copy; anything malformed is refused.
export function validateDecision(decision) {
  const text = (value) => typeof value === "string" && value.trim() !== "";
  if (!decision || typeof decision !== "object" || Array.isArray(decision)) throw new Error("decision must be an object {question, options[], recommended?}");
  if (!text(decision.question)) throw new Error("decision needs a question");
  if (!Array.isArray(decision.options) || decision.options.length < 2 || !decision.options.every(text)) {
    throw new Error("decision needs at least two non-empty options");
  }
  if (decision.recommended !== undefined && !text(decision.recommended)) throw new Error("decision.recommended must be a non-empty string");
  return {
    question: decision.question.trim(),
    options: decision.options.map((option) => option.trim()),
    ...(decision.recommended !== undefined ? { recommended: decision.recommended.trim() } : {}),
  };
}

// Input-only rules for the new fields; replaying old events never runs them.
// An autonomous run parks only with a decision and never cancels a unit
// (ARCH-TRACKER-03/04); a decision belongs to a PARKED row alone.
function validateParkInput(input, status) {
  if (input.autonomous !== undefined && typeof input.autonomous !== "boolean") throw new Error("autonomous must be a boolean");
  if (input.autonomous && status === "CANCELLED") throw new Error("CANCELLED refused: an autonomous run never cancels a unit; PARK it with a decision instead");
  if (input.decision !== undefined && input.decision !== null) {
    if (status !== "PARKED") throw new Error(`decision is only recorded on PARKED, not ${status}`);
    return validateDecision(input.decision);
  }
  if (input.autonomous && status === "PARKED") {
    throw new Error("PARKED refused: an autonomous park needs decision {question, options[], recommended?} for Phase C");
  }
  return null;
}

// A unit is not done while its own acceptance criteria are unticked: the
// transition fails and names what is left, before the Stop gate objects.
// Only `[unit:<id>]`-tagged lines count; untagged ones stay with the Stop gate.
function assertUnitAcceptance(input, status, context) {
  if (!["MERGED", "FEATURE_MERGED", "COMPLETE"].includes(status)) return;
  const cfg = loadConfig(context);
  if (!enabled(cfg, context) || cfg.stopGate?.enabled === false || cfg.stopGate?.requireAcceptanceCriteria === false) return;
  let text = "";
  try { text = fs.readFileSync(acceptancePath(context), "utf8"); } catch { return; }
  const ids = new Set([input.unit, input.scope_id].filter(Boolean));
  const open = uncheckedAcceptance(text).filter((c) => c.unit && ids.has(c.unit));
  if (open.length) {
    throw new Error(
      `${status} refused: unit ${input.unit} has ${open.length} unticked acceptance criteria in ` +
      `.craftsman/acceptance.md. Verify each against the merged code and tick it only if genuinely ` +
      `satisfied; otherwise implement it (or PARK/BLOCK the unit):\n${open.map((c) => c.line).join("\n")}`
    );
  }
}

// The unit's own `[unit:<id>]` lines as they stand at MERGED/COMPLETE. The
// acceptance file is per checkout and gitignored, so a unit's worktree copy
// dies with the worktree; the ledger (main checkout) keeps them instead.
function unitCriteria(ids, context) {
  let text = "";
  try { text = fs.readFileSync(acceptancePath(context), "utf8"); } catch { return []; }
  return acceptanceCriteria(text).filter((c) => c.unit && ids.has(c.unit)).map((c) => c.line);
}

// The ledger and its TRACKER.md view live in the MAIN checkout, never in the
// linked worktree a session happens to run in: every session (and every
// worktree) must see one tracker the moment it changes — not after a merge.
export function trackerRoot(context = projectContext(".")) {
  return mainCheckoutRoot(context.root);
}

export function ledgerPath(context = projectContext(".")) {
  return path.join(trackerRoot(context), ".craftsman", "tracker", "events.jsonl");
}

export function trackerDocPath(context = projectContext(".")) {
  return path.join(trackerRoot(context), "docs", "plans", "TRACKER.md");
}

// ---------------------------------------------------- TRACKER.md view ---
// The ledger rows are projected into a fenced, generated block of the root
// TRACKER.md on every ledger write (and by the tracker-sync hook as a
// backstop). Everything outside the fence stays hand-written; the fence
// itself is never hand-edited — pre-guard refuses any edit that changes it.
// BLOCK_BEGIN/BLOCK_END/BLOCK_RE/generatedBlock live in lib/ledger-keys.mjs (which must not import this file); re-exported for callers.
export { BLOCK_BEGIN, BLOCK_END, generatedBlock };

function cell(value, max = 0) {
  let text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (max && text.length > max) text = text.slice(0, max - 1) + "…";
  return text ? text.replaceAll("|", "\\|") : "—";
}

export function renderBlock(rows) {
  const multiProject = rows.some((row) => row.project && row.project !== ".");
  const header = [...(multiProject ? ["project"] : []), "plan", "unit", "module", "status", "evidence", "updated"];
  const lines = [
    BLOCK_BEGIN,
    "<!-- Generated from the tracker ledger (.craftsman/tracker/events.jsonl) after every transition. " +
      "Do not edit by hand: change a row with scripts/tracker.mjs. -->",
    "",
    `| ${header.join(" | ")} |`,
    `|${header.map(() => "---").join("|")}|`,
  ];
  for (const row of rows) {
    const plan = row.plan.split(path.sep).join("/");
    const link = path.posix.relative("docs/plans", plan);
    const unit = row.scope_id && row.scope_id !== row.unit ? `${row.unit} (${row.scope_id})` : row.unit;
    lines.push(`| ${[
      ...(multiProject ? [cell(row.project)] : []),
      `[${cell(path.posix.basename(plan, ".md"))}](${link.startsWith(".") ? link : `./${link}`})`,
      cell(unit), cell(row.module), row.status, cell(row.evidence, 80), cell(row.updated_at?.slice(0, 10)),
    ].join(" | ")} |`);
  }
  if (!rows.length) lines.push(`| ${header.map(() => "—").join(" | ")} |`);
  lines.push("", BLOCK_END);
  return lines.join("\n");
}

// Splice a freshly rendered block into `text`: replace the existing fence, or
// append a "Live ledger" section when the file has none yet.
export function spliceBlock(text, block) {
  if (generatedBlock(text) !== null) return text.replace(BLOCK_RE, () => block);
  const base = text.trimEnd();
  return `${base ? `${base}\n\n` : "# Execution tracker\n\n"}## Live ledger\n\n${block}\n`;
}

// Re-render TRACKER.md's block from the ledger; writes only on change, refuses to drop committed keys.
export function syncTrackerDoc(context = projectContext(".")) {
  const rows = renderState(context);
  const file = trackerDocPath(context);
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { /* not created yet */ }
  if (!rows.length && generatedBlock(text) === null) return { file, changed: false };
  let committed = "";
  try { committed = fs.readFileSync(trackerJsonlPath(context), "utf8"); } catch { /* none */ }
  const dropped = droppedKeys(rows, text, committed, context);
  if (dropped.length) { logEvent({ ev: "tracker_publish_refused", dropped }, context); return { file, changed: false, refused: `refusing to drop ${dropped.length} committed tracker row(s)` }; }
  const next = spliceBlock(text, renderBlock(rows));
  if (next === text) return { file, changed: false };
  atomicWrite(file, next);
  logEvent({ ev: "tracker_doc_synced", rows: rows.length }, context);
  return { file, changed: true };
}

// The published, derived copy of the ledger rows (ARCH-TRACKER-11/12). Written
// only by publish; read only to rehydrate an absent local ledger.
export function trackerJsonlPath(context = projectContext(".")) {
  return path.join(trackerRoot(context), "docs", "plans", "TRACKER.jsonl");
}

// Valid rows of the committed TRACKER.jsonl.
function jsonlRows(context) {
  let text = "";
  try { text = fs.readFileSync(trackerJsonlPath(context), "utf8"); } catch { return []; }
  const rows = [];
  for (const line of text.split("\n").filter(Boolean)) {
    try {
      const row = JSON.parse(line);
      if (row && typeof row.key === "string" && STATUSES.includes(row.status)) rows.push(row);
    } catch { /* skip */ }
  }
  return rows;
}

function rehydrateText(context) {
  const rows = jsonlRows(context);
  return rows.length ? rows.map((row) => JSON.stringify(row)).join("\n") + "\n" : "";
}

function blockRows(context) {
  try { return parseBlockRows(generatedBlock(fs.readFileSync(trackerDocPath(context), "utf8")), STATUSES); } catch { return []; }
}

function archivedSlugs(context) {
  try { return archivedSlugsOf(fs.readFileSync(archivePath(context), "utf8"), parseArchiveHeading); } catch { return new Set(); }
}

// `init` (ARCH-TRACKER-19/14): rehydrate an absent ledger; `merge` adds jsonl rows of unarchived
// plans, `from_block` adds the committed block rows; neither overwrites a held key.
export function initLedger(input, context = projectContext(".")) {
  const file = ledgerPath(context);
  const fromBlock = input.from_block === true || input["from-block"] === true;
  const merge = input.merge === true;
  if (!fromBlock && !merge) {
    if (!fs.existsSync(file)) atomicWrite(file, rehydrateText(context));
    return { ledger: file };
  }
  const added = withLock(file, () => {
    const held = new Set(readEvents(file).flatMap((e) => [e.key, slugKey(e.plan, e.unit)]));
    const archived = merge ? archivedSlugs(context) : new Set();
    const candidates = fromBlock
      ? blockRows(context).map((r) => ({
        key: keyOf(r), project: r.project, plan: r.plan, unit: r.unit, scope_id: null, goal: null,
        module: r.module, status: r.status, evidence: "rehydrated from TRACKER.md block",
        session_id: null, updated_at: new Date().toISOString(), decision: null, autonomous: false, criteria: null,
      }))
      : jsonlRows(context).filter((r) => !archived.has(planSlug(r.plan)));
    const out = [];
    for (const row of candidates) {
      if (held.has(row.key) || held.has(slugKey(row.plan, row.unit))) continue;
      held.add(row.key); held.add(slugKey(row.plan, row.unit));
      out.push(row);
    }
    if (out.length) fs.appendFileSync(file, out.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
    else if (!fs.existsSync(file)) atomicWrite(file, "");
    return out;
  });
  logEvent({ ev: "tracker_init", mode: fromBlock ? "from-block" : "merge", added: added.length }, context);
  return { ledger: file, added: added.length };
}

// Re-render the epic/story rollups (ARCH-TRACKER-10) from the ledger. Never
// touches the root TRACKER.md block.
export function syncRollups(context = projectContext(".")) {
  const root = trackerRoot(context);
  const files = writeRollups(root, loadIndex(root), renderState(context));
  if (files.length) logEvent({ ev: "tracker_rollup_synced", files: files.length }, context);
  return { files, changed: files.length > 0 };
}

// Bookkeeping after a ledger write — must never fail the write itself.
function syncQuietly(context) {
  try { syncRollups(context); } catch { /* a malformed plan index never blocks the ledger */ }
  try { return syncTrackerDoc(context); } catch { return null; }
}

function readEvents(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

export function currentState(context = projectContext(".")) {
  const state = new Map();
  for (const event of readEvents(ledgerPath(context))) {
    const previous = state.get(event.key);
    validateTransition(previous?.status, event.status, event.evidence);
    state.set(event.key, { ...previous, ...event });
  }
  return [...state.values()];
}

function withLock(file, action) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { fs.mkdirSync(lock); }
  catch (error) { throw new Error(`tracker ledger is busy: ${file}`); }
  try { return action(); }
  finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

export function transition(input, context = projectContext(input.project || ".")) {
  const event = writeTransition(input, context);
  // Order-independent trigger: criteria ticked before the merge are only
  // "met" for the tracker once the unit is MERGED, so reconcile right here.
  if (event.status === "MERGED" && event.previous_status !== "MERGED") {
    try { event.acceptance = reconcileAcceptance(context, input); } catch { /* bookkeeping — never fail the transition */ }
  }
  let index = null; // one plan-index load per transition; fail open
  try { index = loadIndex(mainCheckoutRoot(context.root)); } catch { /* the warning and the outcome key are skipped */ }
  if (!event.previous_status) warnUnclassified(context, event, index);
  delete event.previous_status;
  syncQuietly(context);
  manifestQuietly(context, [event.plan], index);
  return event;
}

// A row's first event that ARCH-TRACKER-17 would class unclassified, for a plan whose
// doc exists, is logged (ARCH-TRACKER-21). A warning only: it never refuses or fails.
function warnUnclassified(context, event, index) {
  try {
    if (!index) return;
    const root = mainCheckoutRoot(context.root);
    const slug = slugOf(event.plan);
    if (!fs.existsSync(path.join(root, "docs", "plans", `${slug}.md`))) return;
    const planned = new Set(index.get(slug)?.planned ?? []);
    if (classifyRow(event, planned) === "unclassified") logEvent({ ev: "tracker_row_unclassified", plan: event.plan, unit: event.unit }, context);
  } catch { /* fail open */ }
}

// A slug's derived outcome (ARCH-TRACKER-17): a bare slug or a docs/plans path.
export function outcomeOf(input, context = projectContext(input?.project || ".")) {
  const slug = slugOf(input?.slug);
  const index = loadIndex(mainCheckoutRoot(context.root));
  const rows = currentState(context);
  if (!slug || (!index.get(slug) && !rows.some((row) => slugOf(row.plan) === slug))) throw new Error(`outcome: unknown slug ${slug}`);
  const result = slugOutcome(slug, rows, index);
  logEvent({
    ev: "run_outcome", slug, outcome: result.outcome, planned_done: result.planned_done, planned_total: result.planned_total,
    followups_open: result.followups_open, unclassified: result.unclassified.length,
  }, context);
  return result;
}

// Pure: the plan paths to sync — each plan once, then its ancestors (a row's own plan path
// preferred over docs/plans/<slug>.md). The seen guard ends a parent cycle or a self-parent.
export function manifestTargets(plans, rows, index) {
  const targets = new Set();
  for (const plan of new Set(plans)) {
    targets.add(plan);
    const seen = new Set([slugOf(plan)]);
    for (let node = index?.get(slugOf(plan)); node?.parent && !seen.has(node.parent); node = index.get(node.parent)) {
      seen.add(node.parent);
      const own = rows.find((row) => slugOf(row.plan) === node.parent);
      targets.add(own?.plan ?? `docs/plans/${node.parent}.md`);
    }
  }
  return [...targets];
}

// The derived .craftsman/runs/<slug>.json (ARCH-TRACKER-01) — bookkeeping,
// so like the TRACKER.md view it never fails the ledger write.
// A changed plan's ancestors are re-synced too: a derived scrutinise-X row moves X's outcome.
// `index` undefined loads here; null (an unreadable index) skips the ancestors and the outcome key.
function manifestQuietly(context, plans, index) {
  try {
    const rows = currentState(context);
    if (index === undefined) {
      try { index = loadIndex(mainCheckoutRoot(context.root)); } catch { index = null; }
    }
    for (const plan of manifestTargets(plans, rows, index)) {
      try { syncRunManifest(context, plan, rows, index); } catch { /* one manifest never blocks the rest */ }
    }
  } catch { /* the next transition regenerates it */ }
}

function writeTransition(input, context) {
  validateIdentity(input);
  if (input.origin !== undefined && input.origin !== "plan" && input.origin !== "follow-up") throw new Error('origin must be "plan" or "follow-up"');
  const file = ledgerPath(context);
  return withLock(file, () => {
    const state = currentState(context);
    const key = keyOf(input);
    const previous = state.find((row) => row.key === key);
    // ARCH-TRACKER-17: classification is the owner's; checked before any append so a refusal leaves the ledger as it was.
    if (input.autonomous === true && input.origin !== undefined && input.origin !== previous?.origin) throw new Error("origin refused: an autonomous run never sets or changes a row's origin");
    // Nor does anyone while an /auto run is active, flag or not. Purge's fail-closed shape: a given
    // session_id keeps its own check, a missing or non-string one is refused by any session's marker.
    if (input.origin !== undefined && input.origin !== previous?.origin) {
      const bare = typeof input.session_id !== "string" || !input.session_id.trim();
      if (bare ? anySessionAutoActive(context) : autoActive(sidOf(input), context)) throw new Error("origin refused: a /craftsman:auto run is active; set origin before or after the run");
    }
    const status = input.status || (previous ? "IN_PROGRESS" : "PENDING");
    validateTransition(previous?.status, status, input.evidence);
    const decision = validateParkInput(input, status);
    const scopeId = input.scope_id || previous?.scope_id;
    if (previous?.status !== status) assertUnitAcceptance({ ...input, scope_id: scopeId }, status, context);
    const read = ["MERGED", "FEATURE_MERGED", "COMPLETE"].includes(status) ? unitCriteria(new Set([input.unit, scopeId].filter(Boolean)), context) : [];
    const event = {
      key,
      project: input.project || context.id,
      plan: input.plan,
      unit: input.unit,
      scope_id: input.scope_id || previous?.scope_id || null,
      goal: input.goal || previous?.goal || null,
      module: input.module || previous?.module || null,
      status,
      evidence: input.evidence || previous?.evidence || null,
      session_id: sidOf(input),
      updated_at: new Date().toISOString(),
      // Added fields (ARCH-TRACKER-02): null on every non-PARKED event so a
      // row that moves on never keeps a stale question.
      decision,
      autonomous: input.autonomous === true,
      // Carried forward: compaction keeps only the latest event per key.
      criteria: read.length ? read : previous?.criteria || null,
      // Optional feature grouping (ARCH-TRACKER-07): absent unless given, carried forward.
      ...(input.feature || previous?.feature ? { feature: input.feature || previous.feature } : {}),
      ...(input.feature_branch || previous?.feature_branch ? { feature_branch: input.feature_branch || previous.feature_branch } : {}),
      // Optional classification (ARCH-TRACKER-17): validated above, absent unless given, carried forward.
      ...(input.origin || previous?.origin ? { origin: input.origin || previous.origin } : {}),
    };
    fs.appendFileSync(file, JSON.stringify(event) + "\n", "utf8");
    logEvent({ ev: "tracker_transition", key, from: previous?.status || null, to: status, unit: input.unit }, context);
    return { ...event, previous_status: previous?.status || null };
  });
}

// The "all acceptance criteria met → update the tracker" trigger. Runs when
// acceptance.md is edited (quality-gate), when a unit lands on MERGED (above),
// and at Stop (catches ticks made through Bash). For every `[unit:<id>]` whose
// own criteria are all ticked:
//   - MERGED, and no open `[plan:<slug>]` line of that plan remains → COMPLETE
//     (open `[plan:<slug>]` lines hold that plan's MERGED rows; untagged lines
//     hold none, ARCH-TRACKER-15; "all rows MERGED" alone is not done);
//   - IN_PROGRESS → reported as ready to merge — the model's "you're done
//     implementing" signal; a merge can't be inferred from ticks.
// Untagged-only (legacy) files name no units, so nothing is transitioned.
export function reconcileAcceptance(context = projectContext("."), input = {}) {
  const cfg = loadConfig(context);
  if (!enabled(cfg, context) || cfg.stopGate?.enabled === false || cfg.stopGate?.requireAcceptanceCriteria === false) return null;
  let text;
  try { text = fs.readFileSync(acceptancePath(context), "utf8"); } catch { return null; }
  const criteria = acceptanceCriteria(text);
  if (!criteria.length) return null;
  const planWideOpen = criteria.some((c) => !c.unit && !c.done);
  const rowsNow = currentState(context);
  // ARCH-TRACKER-15: an open `[plan:<slug>]` line holds only that plan's rows. A legacy untagged
  // line (D-legacy) holds no row; it is reported through plan_wide_open only.
  const heldBy = (row) => criteria.some((c) => !c.unit && !c.done && c.plan && c.plan === planSlug(row.plan));
  const metUnits = [...new Set(criteria.filter((c) => c.unit).map((c) => c.unit))]
    .filter((unit) => criteria.every((c) => c.unit !== unit || c.done));
  const completed = [];
  const ready = [];
  for (const row of rowsNow) {
    const id = [row.unit, row.scope_id].find((candidate) => candidate && metUnits.includes(candidate));
    if (!id) continue;
    if (row.status === "IN_PROGRESS") ready.push({ plan: row.plan, unit: row.unit });
    if (row.status !== "MERGED" || heldBy(row)) continue;
    const count = criteria.filter((c) => c.unit === id).length;
    try {
      // The key's own project segment, not row.project: keyOf() used the
      // caller's project (often "."), and a different one would mint a new row.
      writeTransition({
        project: row.key.split("::")[0], plan: row.plan, unit: row.unit, status: "COMPLETE",
        evidence: `all ${count} acceptance criteria ticked${row.evidence ? `; ${row.evidence}` : ""}`,
        session_id: input.session_id,
      }, context);
      completed.push({ plan: row.plan, unit: row.unit });
    } catch { /* raced by another writer or refused — leave it for the model */ }
  }
  if (completed.length) {
    logEvent({ ev: "tracker_auto_complete", units: completed.map((c) => c.unit) }, context);
    syncQuietly(context);
    manifestQuietly(context, completed.map((c) => c.plan));
  }
  return { completed, ready, plan_wide_open: planWideOpen, all_met: criteria.every((c) => c.done) };
}

// One-paragraph notice for the model, or "" when there is nothing to say.
export function acceptanceNotice(result) {
  if (!result) return "";
  const name = (r) => `${r.plan}#${r.unit}`;
  const parts = [];
  if (result.completed.length) {
    parts.push(`craftsman: all acceptance criteria met → tracker ledger moved ${result.completed.map(name).join(", ")} MERGED → COMPLETE; the root docs/plans/TRACKER.md ledger block was re-rendered automatically.`);
  }
  if (result.ready.length) {
    parts.push(`craftsman: every acceptance criterion for ${result.ready.map(name).join(", ")} is ticked — implementation is done; merge it now (Phase X step 9: merge cleans up the worktree), then tracker → MERGED.`);
  }
  if (result.all_met && !result.completed.length && !result.ready.length) {
    parts.push("craftsman: every criterion in .craftsman/acceptance.md is ticked — run the Finalization block (worktree sweep, phase-tracker) before COMPLETE.");
  }
  return parts.join("\n");
}

export function renderState(context = projectContext(".")) {
  return currentState(context).sort((a, b) => a.key.localeCompare(b.key));
}

// The ledger is append-only and every read replays it in full, but only the latest event per key is ever consulted
// (validateTransition looks at the previous status only). Collapsing to one event per key, in first-seen order,
// cannot change any currentState()/transition() result, so compaction is always safe.
export function compactLedger(context = projectContext(".")) {
  const file = ledgerPath(context);
  return withLock(file, () => {
    const events = readEvents(file);
    const latest = new Map();
    for (const event of events) latest.set(event.key, event); // last write wins; file order preserves recency
    const compacted = [...latest.values()];
    if (compacted.length === events.length) return { events_before: events.length, events_after: events.length };
    atomicWrite(file, compacted.length ? compacted.map((e) => JSON.stringify(e)).join("\n") + "\n" : "");
    logEvent({ ev: "tracker_compacted", events_before: events.length, events_after: compacted.length }, context);
    return { events_before: events.length, events_after: compacted.length };
  });
}

export function archivePath(context = projectContext(".")) {
  return path.join(trackerRoot(context), "docs", "plans", "TRACKER-archive.md");
}

const headField = (value) => String(value ?? "").replace(/\s+/g, " ").trim().replaceAll(" · ", "; ").replaceAll(" — ", "; ");

// One heading grammar for TRACKER-archive.md (ARCH-TRACKER-09):
//   ## <plan> (<date>) [— <goal> · doc <sha> · landed <sha> [· archive <sha>]]
//   ## idea <slug> (<date>) — <verdict> · <deciding fact> · doc <sha>
export function formatArchiveHeading(f) {
  if (f.kind === "idea" || f.slug) {
    return `## idea ${f.slug} (${f.date}) — ${headField(f.verdict)} · ${headField(f.fact)} · doc ${f.doc}`;
  }
  if (f.goal && f.doc && f.landed) return `## ${f.plan} (${f.date}) — ${headField(f.goal)} · doc ${f.doc} · landed ${f.landed}${f.archive ? ` · archive ${f.archive}` : ""}`;
  return `## ${f.plan} (${f.date})`;
}

export function parseArchiveHeading(line) {
  let m = /^## idea (\S+) \((\d{4}-\d{2}-\d{2})\) — (.*) · (.*) · doc (\S+)$/.exec(line);
  if (m) {
    // verdict never holds " · " (sanitised), so the first separator ends it
    const [verdict, ...rest] = `${m[3]} · ${m[4]}`.split(" · ");
    return { kind: "idea", slug: m[1], date: m[2], verdict, fact: rest.join("; "), doc: m[5] };
  }
  m = /^## (\S+) \((\d{4}-\d{2}-\d{2})\) — (.*) · doc (\S+) · landed (\S+?)(?: · archive (\S+))?$/.exec(line);
  // `archive` is present only when the heading carries it, so older headings parse unchanged (ARCH-TRACKER-09).
  if (m) return { kind: "plan", plan: m[1], date: m[2], goal: m[3], doc: m[4], landed: m[5], ...(m[6] ? { archive: m[6] } : {}) };
  m = /^## (\S+) \((\d{4}-\d{2}-\d{2})\)$/.exec(line);
  if (m) return { kind: "plan", plan: m[1], date: m[2], goal: null, doc: null, landed: null };
  return null;
}

// Parsed archive heading for a plan path/basename or an idea slug; null on a miss.
export function lookupArchive(input, context = projectContext(".")) {
  const key = input.plan ?? input.slug;
  if (typeof key !== "string" || !key.trim()) throw new Error("lookup needs plan or slug");
  let text = "";
  try { text = fs.readFileSync(archivePath(context), "utf8"); } catch { return null; }
  let found = null;
  for (const line of text.split("\n")) {
    const rec = parseArchiveHeading(line);
    if (!rec) continue;
    const hit = rec.kind === "idea" ? rec.slug === key : rec.plan === key || path.posix.basename(rec.plan, ".md") === key;
    if (hit) found = rec;
  }
  if (found?.kind === "plan") {
    found = { ...found, archive: found.archive ?? null };
    const restore = found.archive ? restoreCommandFor(found, context) : null;
    if (restore) found.restoreCommand = restore;
  }
  return found;
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const KINDS = ["plans", "ideas"];

// ARCH-ARCHIVE-01/02/06 helpers; they live here so tracker.mjs has no archive import.
export function resolveArchive(context = null) {
  const id = loadConfig(context).archive?.project || "archive";
  let m;
  try { m = loadWorkspaceManifest(); } catch (e) { return { off: `workspace manifest unusable: ${e.message}` }; }
  if (!m) return { off: "no workspace manifest" };
  if (!Object.hasOwn(m.projects, id)) return { off: `archive project "${id}" is not registered in the workspace manifest` };
  if (m.projects[id].initialized === false) return { off: `archive project "${id}" is not checked out (uninitialised)` };
  return { id, root: m.projects[id].root };
}

export function archivePathFor({ productId, kind, slug, file }) {
  const bad = (msg) => { throw new Error(msg); };
  if (!KINDS.includes(kind)) bad(`archive kind must be one of ${KINDS.join(", ")}: ${kind}`);
  for (const [name, v] of [["productId", productId], ["slug", slug]]) if (typeof v !== "string" || !SEGMENT.test(v) || v.includes("..")) bad(`invalid archive ${name}: ${v}`);
  if (typeof file !== "string" || !file.trim()) bad("archive file is required");
  const raw = file.replaceAll("\\", "/");
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) bad(`archive file must be repo-relative: ${file}`);
  if (raw.split("/").includes("..")) bad(`archive file must not traverse: ${file}`);
  const clean = path.posix.normalize(raw).replace(/^(\.\/)+/, "");
  if (!clean || clean === "." || clean.startsWith("../") || clean.split("/").includes(".git")) bad(`invalid archive file: ${file}`);
  if (clean === "docs/architecture" || clean.startsWith("docs/architecture/")) bad(`architecture rules docs are never archived (ARCH-ARCHIVE-06): ${file}`);
  return `${productId}/${kind}/${slug}/${clean}`;
}

export function productIdFor(context) {
  const root = fs.realpathSync(mainCheckoutRoot(context.root));
  try { return Object.entries(loadWorkspaceManifest()?.projects ?? {}).find(([, p]) => p.root === root)?.[0] ?? path.basename(root); }
  catch { return path.basename(root); }
}

export function restoreCommand(archiveRoot, sha, file) {
  const q = (s) => (/^[A-Za-z0-9_@%+=:,./~-]+$/.test(s) ? s : `'${String(s).replaceAll("'", "'\\''")}'`);
  return `git -C ${q(archiveRoot)} show ${q(`${sha}:${file}`)}`;
}

// ARCH-ARCHIVE-04: restore command for the archived doc; null without an archive or a sha.
function restoreCommandFor(rec, context) {
  try {
    const archive = resolveArchive(context);
    if (!archive.root || !/^[0-9a-f]{7,40}$/.test(rec.archive)) return null;
    const productId = productIdFor(context);
    const own = path.posix.basename(rec.plan, ".md");
    // A sibling (scrutinise-/investigate-) is archived under its owning plan's folder (doc-retire).
    const owner = own.replace(/^(?:scrutinise|investigate)-/, "");
    const at = (slug) => archivePathFor({ productId, kind: "plans", slug, file: rec.plan });
    let slug = owner;
    if (owner !== own) {
      try { // a plan that is itself named scrutinise-*: the archive tree says which folder holds it
        const tree = execFileSync("git", ["-C", archive.root, "ls-tree", "-r", "--name-only", rec.archive], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n");
        if (!tree.includes(at(owner)) && tree.includes(at(own))) slug = own;
      } catch { /* sha not resolvable: keep the owner */ }
    }
    return restoreCommand(archive.root, rec.archive, at(slug));
  } catch { return null; }
}

// Retire a finished plan: every row must be COMPLETE or CANCELLED. Its rows
// leave the ledger and the live TRACKER.md block; a one-line entry per unit,
// with the criteria it closed on, goes to the committed TRACKER-archive.md.
export function archivePlan(input, context = projectContext(".")) {
  if (typeof input.plan !== "string" || !input.plan.trim()) throw new Error("archive needs plan");
  const file = ledgerPath(context);
  const archived = withLock(file, () => {
    const rows = currentState(context).filter((row) => row.plan === input.plan);
    // An epic or story with no rows is vacuously closed; doc-retire vouches for it with `hierarchy`.
    if (!rows.length && input.hierarchy !== true) throw new Error(`archive refused: no tracker rows for ${input.plan}`);
    const open = rows.filter((row) => !["COMPLETE", "CANCELLED"].includes(row.status));
    if (open.length) throw new Error(`archive refused: ${open.map((r) => `${r.unit}=${r.status}`).join(", ")} not COMPLETE or CANCELLED`);
    const keys = new Set(rows.map((row) => row.key));
    const kept = readEvents(file).filter((event) => !keys.has(event.key));
    const day = new Date().toISOString().slice(0, 10);
    const entries = rows.sort((a, b) => a.key.localeCompare(b.key)).map((row) => [
      `- ${day} **${path.posix.basename(row.plan, ".md")}#${row.unit}** ${row.status} — ${cell(row.evidence, 160)}`,
      ...(row.criteria || []).map((line) => `  ${line}`),
    ].join("\n"));
    const doc = archivePath(context);
    let text = "";
    try { text = fs.readFileSync(doc, "utf8"); } catch { text = "# Tracker archive\n\nRows retired from the live ledger by `tracker.mjs archive`.\n"; }
    atomicWrite(doc, `${text.trimEnd()}\n\n${formatArchiveHeading({ plan: input.plan, date: day, goal: input.goal, doc: input.doc, landed: input.landed, archive: input.archive })}\n\n${entries.join("\n")}\n`);
    atomicWrite(file, kept.length ? kept.map((e) => JSON.stringify(e)).join("\n") + "\n" : "");
    return rows.map((row) => row.unit);
  });
  logEvent({ ev: "tracker_archived", plan: input.plan, units: archived.length }, context);
  syncQuietly(context);
  return { plan: input.plan, archived, archive: archivePath(context) };
}

// True when any session named under the context's or the default sessions dir has an active /auto
// marker. The names come from both roots, but autoActive reads each marker only from STATE_DIR
// (autoMarkerFile in lib/core.mjs), so only a marker under STATE_DIR counts.
function anySessionAutoActive(context) {
  const roots = new Set([path.dirname(sessionDir("x", context)), path.dirname(sessionDir("x"))]);
  for (const root of roots) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    if (names.some((name) => autoActive(name, context))) return true;
  }
  return false;
}

// Drop a plan's rows with no archive heading (ARCH-TRACKER-19): owner-run cleanup of a
// plan whose doc and archive entry are both gone. Refuses an autonomous caller, an active
// /auto run, a plan doc or archive heading that still exists, and a plan with no rows.
export function purgePlan(input, context = projectContext(".")) {
  if (typeof input.plan !== "string" || !input.plan.trim()) throw new Error("purge needs plan");
  if (typeof input.reason !== "string" || !input.reason.trim()) throw new Error("purge refused: needs a reason");
  if (input.autonomous === true) throw new Error("purge refused: autonomous callers may not purge; the owner runs it");
  // Fail closed: with no session_id sidOf reads the shared id, which says nothing about the
  // other sessions, so any session's active /auto marker refuses. A given id keeps its own check.
  // A non-string session_id (false, 0, {}, null) is absent too, never a given id.
  const bare = typeof input.session_id !== "string" || !input.session_id.trim();
  if (bare) {
    if (anySessionAutoActive(context)) throw new Error("purge refused: no session_id and a /craftsman:auto run is active");
  } else if (autoActive(sidOf(input), context)) throw new Error("purge refused: a /craftsman:auto run is active for this session");
  const slug = planSlug(input.plan);
  const doc = path.join(mainCheckoutRoot(context.root), "docs", "plans", `${slug}.md`);
  if (fs.existsSync(doc)) throw new Error(`purge refused: plan doc docs/plans/${slug}.md exists; retire it with archive instead`);
  if (archivedSlugs(context).has(slug)) throw new Error(`purge refused: TRACKER-archive.md already has a heading for ${slug}`);
  const file = ledgerPath(context);
  const removed = withLock(file, () => {
    const events = readEvents(file);
    const rows = currentState(context).filter((row) => row.plan === input.plan);
    if (!rows.length) throw new Error(`purge refused: no tracker rows for ${input.plan}`);
    const kept = events.filter((event) => event.plan !== input.plan);
    atomicWrite(file, kept.length ? kept.map((e) => JSON.stringify(e)).join("\n") + "\n" : "");
    // The derived run manifest goes with its rows; another plan's manifest is untouched.
    // A failed removal never fails the purge (the manifest is derived); it is flagged, not driven.
    let manifestError = null;
    try { fs.rmSync(manifestPath(context, input.plan), { force: true }); } catch (error) { manifestError = error?.code || "unknown"; }
    return { units: rows.map((row) => row.unit), manifestError };
  });
  const { units, manifestError } = removed;
  logEvent({ ev: "tracker_purged", plan: input.plan, units: units.length, reason: input.reason.trim() }, context);
  if (manifestError) logEvent({ ev: "tracker_purge_manifest_kept", plan: input.plan, error: manifestError }, context);
  syncQuietly(context);
  return manifestError ? { plan: input.plan, purged: units, manifest_kept: true } : { plan: input.plan, purged: units };
}

if (isMain(import.meta.url)) {
  try {
    const input = JSON.parse(await readStdin() || "{}");
    const context = projectContext(input.project || ".");
    let output;
    if (input.action === "status" || input.action === "list") output = renderState(context);
    else if (input.action === "transition") output = transition(input, context);
    else if (input.action === "init") {
      output = initLedger(input, context);
    } else if (input.action === "compact") output = compactLedger(context);
    else if (input.action === "rollup") output = syncRollups(context);
    else if (input.action === "sync") output = syncTrackerDoc(context);
    else if (input.action === "archive") output = archivePlan(input, context);
    else if (input.action === "purge") output = purgePlan(input, context);
    else if (input.action === "lookup") output = lookupArchive(input, context);
    else if (input.action === "outcome") output = outcomeOf(input, context);
    else if (input.action === "publish") import("./tracker-publish.mjs").then((m) => process.stdout.write(JSON.stringify(m.publishTracker(input, context)) + "\n")).catch((e) => { process.stderr.write(`craftsman: tracker failed: ${e.message}\n`); process.exitCode = 2; });
    else throw new Error("action must be init, transition, status, list, compact, sync, rollup, archive, purge, lookup, outcome, or publish");
    if (input.action !== "publish") process.stdout.write(JSON.stringify(output ?? null) + "\n");
    const notice = acceptanceNotice(output?.acceptance);
    if (notice) process.stdout.write(notice + "\n");
  } catch (error) {
    process.stderr.write(`craftsman: tracker failed: ${error.message}\n`);
    process.exitCode = 2;
  }
}
