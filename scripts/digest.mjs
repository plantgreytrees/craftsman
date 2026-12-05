#!/usr/bin/env node
// /craftsman:digest — ADHD-friendly progress digest. Reads the same tracker
// ledger orchestrate/scrutinise already write to (scripts/tracker.mjs) and
// renders four things only: what shipped, what needs a human decision, what's
// next, and how far each plan is from COMPLETE. No new state to maintain.
import { isMain, loadConfig, mainCheckoutRoot, projectContext } from "./lib/core.mjs";
import { writeDashboard } from "./lib/dashboard.mjs";
import { writeNotes } from "./lib/export-notes.mjs";
import { loadIndex, slugOf } from "./lib/plan-index.mjs";
import { slugOutcome } from "./lib/plan-outcome.mjs";
import { currentState } from "./tracker.mjs";

const DONE_STATUSES = new Set(["COMPLETE"]);
const SHIPPED_STATUSES = new Set(["MERGED"]);
const DECISION_STATUSES = new Set(["BLOCKED", "PARKED"]);
const NEXT_STATUSES = new Set(["PENDING", "IN_PROGRESS", "FEATURE_MERGED"]);

function byRecency(a, b) {
  return new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
}

function byAge(a, b) {
  return new Date(a.updated_at || 0) - new Date(b.updated_at || 0);
}

function planPercents(rows) {
  const byPlan = new Map();
  for (const row of rows) {
    if (row.status === "CANCELLED") continue;
    const bucket = byPlan.get(row.plan) || { total: 0, complete: 0, merged: 0 };
    bucket.total += 1;
    if (row.status === "COMPLETE") bucket.complete += 1;
    if (row.status === "MERGED") bucket.merged += 1;
    byPlan.set(row.plan, bucket);
  }
  return [...byPlan.entries()].map(([plan, b]) => ({
    plan,
    percent: b.total ? Math.round((100 * b.complete) / b.total) : 0,
    shippedNotConfirmed: b.merged,
    total: b.total,
  }));
}

// ARCH-TRACKER-17/18: attach each plan's derived outcome. Fail-open: only an
// index that will not load keeps the plain percent line; a plan the index does
// not know reports as a family of one.
function withOutcomes(plans, rows, context) {
  let index;
  try {
    index = loadIndex(mainCheckoutRoot(context.root));
  } catch {
    return plans;
  }
  return plans.map((p) => {
    try {
      const o = slugOutcome(slugOf(p.plan), rows, index);
      return { ...p, outcome: o.outcome, followupsOpen: o.followups_open };
    } catch {
      return p;
    }
  });
}

export function buildDigest(context = projectContext(".")) {
  const rows = currentState(context);
  const done = rows.filter((r) => DONE_STATUSES.has(r.status)).sort(byRecency).slice(0, 5);
  const shipped = rows.filter((r) => SHIPPED_STATUSES.has(r.status)).sort(byRecency).slice(0, 5);
  const decisions = rows.filter((r) => DECISION_STATUSES.has(r.status)).sort(byRecency);
  const next = rows.filter((r) => NEXT_STATUSES.has(r.status)).sort(byAge).slice(0, 5);
  const plans = withOutcomes(planPercents(rows).sort((a, b) => a.plan.localeCompare(b.plan)), rows, context);
  return { done, shipped, decisions, next, plans };
}

function fmtRow(row) {
  const evidence = row.evidence ? ` — ${row.evidence}` : "";
  return `${row.plan}/${row.unit}${evidence}`;
}

export function renderDigest(digest) {
  const lines = [];
  if (!digest.plans.length) {
    lines.push("No tracker rows yet. Nothing has gone through /craftsman:plan or /craftsman:orchestrate in this repo.");
    return lines.join("\n");
  }

  lines.push("% complete (COMPLETE rows / total rows, per plan):");
  for (const p of digest.plans) {
    const merged = p.shippedNotConfirmed ? `, ${p.shippedNotConfirmed} shipped awaiting COMPLETE` : "";
    const outcome = p.outcome ? ` — ${p.outcome}, ${p.followupsOpen} follow-up${p.followupsOpen === 1 ? "" : "s"} open` : "";
    lines.push(`  ${p.plan}: ${p.percent}%${merged}${outcome}`);
  }

  lines.push("\n✅ Done recently:");
  lines.push(digest.done.length ? digest.done.map((r) => `  - ${fmtRow(r)}`).join("\n") : "  (nothing COMPLETE yet)");

  lines.push("\n📦 Shipped, awaiting COMPLETE:");
  lines.push(digest.shipped.length ? digest.shipped.map((r) => `  - ${fmtRow(r)}`).join("\n") : "  (none)");

  lines.push("\n⚠️ Decisions needed:");
  lines.push(digest.decisions.length ? digest.decisions.map((r) => `  - ${fmtRow(r)}`).join("\n") : "  (none — nothing BLOCKED/PARKED)");

  lines.push("\n📋 Next:");
  lines.push(digest.next.length ? digest.next.map((r) => `  - ${fmtRow(r)}`).join("\n") : "  (nothing PENDING/IN_PROGRESS)");

  return lines.join("\n");
}

// --html: writes dashboard.html and the notes folder under the export root and
// returns the lines to print. --publish only adds a final `publish: <path>` line
// for the command to act on; this script never publishes (ARCH-VIEWS-08).
export function htmlOutput(context, { publish = false } = {}) {
  if (loadConfig(context).export?.enabled === false) {
    return ["export disabled (export.enabled is false in config); nothing written."];
  }
  const file = writeDashboard(context);
  writeNotes(context);
  return publish ? [file, `publish: ${file}`] : [file];
}

if (isMain(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.includes("--html")) {
      process.stdout.write(htmlOutput(projectContext("."), { publish: args.includes("--publish") }).join("\n") + "\n");
    } else {
      process.stdout.write(renderDigest(buildDigest()) + "\n");
    }
  } catch (error) {
    process.stderr.write(`craftsman: digest failed: ${error.message}\n`);
    process.exitCode = 2;
  }
}
