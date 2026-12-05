#!/usr/bin/env node
// The run manifest: .craftsman/runs/<slug>.json, one feature per plan unit
// (unit, status, criteria ticked/total, decision). It is DERIVED — the
// tracker ledger stays the source of truth and every transition regenerates
// this file from it plus .craftsman/acceptance.md, so a hand edit never
// survives the next transition (ARCH-TRACKER-01). /auto's Phase C can read
// the open decisions from here or straight from the ledger; both agree.
import fs from "node:fs";
import path from "node:path";
import {
  acceptanceCriteria, acceptancePath, atomicWrite, isMain, mainCheckoutRoot, projectContext, readStdin,
} from "./lib/core.mjs";
import { loadIndex } from "./lib/plan-index.mjs";
import { slugOutcome } from "./lib/plan-outcome.mjs";

export function planSlug(plan) {
  const slug = path.posix.basename(String(plan).split(path.sep).join("/"), ".md");
  if (!slug || slug === "." || slug === "..") throw new Error(`cannot derive a run slug from ${plan}`);
  return slug;
}

// Beside the ledger, in the main checkout, so every worktree sees one file.
export function manifestPath(context, plan) {
  return path.join(mainCheckoutRoot(context.root), ".craftsman", "runs", `${planSlug(plan)}.json`);
}

// Pure: the manifest for `plan` from ledger rows and acceptance.md text. An optional
// plan-index adds the additive `outcome` key (ARCH-TRACKER-17); without one it is omitted.
export function buildManifest(plan, rows, acceptanceText = "", index = null) {
  const criteria = acceptanceCriteria(acceptanceText).filter((c) => c.unit);
  const features = rows
    .filter((row) => row.plan === plan)
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((row) => {
      const ids = new Set([row.unit, row.scope_id].filter(Boolean));
      const own = criteria.filter((c) => ids.has(c.unit));
      return {
        unit: row.unit,
        ...(row.project && row.project !== "." ? { project: row.project } : {}),
        ...(row.feature ? { feature: row.feature } : {}),
        status: row.status,
        criteria: { ticked: own.filter((c) => c.done).length, total: own.length },
        decision: row.status === "PARKED" ? row.decision || null : null,
      };
    });
  // Units grouped by ledger `feature`; units without one belong to no group.
  const groups = new Map();
  for (const row of rows.filter((r) => r.plan === plan && r.feature)) {
    const group = groups.get(row.feature) || { feature: row.feature, feature_branch: row.feature_branch || null, units: [] };
    group.feature_branch = group.feature_branch || row.feature_branch || null;
    group.units.push(row.unit);
    groups.set(row.feature, group);
  }
  const feature_groups = [...groups.values()].sort((a, b) => a.feature.localeCompare(b.feature))
    .map((g) => ({ ...g, units: g.units.sort() }));
  return {
    generated_from: ".craftsman/tracker/events.jsonl",
    note: "Derived on every tracker transition; do not edit by hand.",
    plan,
    slug: planSlug(plan),
    features,
    feature_groups,
    // An unindexed slug is a family of one (slugOutcome); only no index at all omits the key.
    ...(index ? { outcome: slugOutcome(planSlug(plan), rows, index) } : {}),
  };
}

// Rewrite the manifest for `plan` whenever it differs from what the ledger
// says — including after a hand edit.
// An optional preloaded plan-index (null: none readable) saves the load; undefined loads here.
export function syncRunManifest(context, plan, rows, preloaded) {
  let text = "";
  try { text = fs.readFileSync(acceptancePath(context), "utf8"); } catch { /* no criteria yet */ }
  const file = manifestPath(context, plan);
  let index = preloaded ?? null;
  if (preloaded === undefined) {
    try { index = loadIndex(mainCheckoutRoot(context.root)); } catch { /* fail open: the outcome key is omitted */ }
  }
  let manifest;
  try { manifest = buildManifest(plan, rows, text, index); } catch { manifest = buildManifest(plan, rows, text); }
  const next = JSON.stringify(manifest, null, 2) + "\n";
  let current = null;
  try { current = fs.readFileSync(file, "utf8"); } catch { /* not created yet */ }
  if (current === next) return { file, changed: false };
  atomicWrite(file, next);
  return { file, changed: true };
}

if (isMain(import.meta.url)) {
  try {
    const input = JSON.parse(await readStdin() || "{}");
    const context = projectContext(input.project || ".");
    const { currentState } = await import("./tracker.mjs");
    const rows = currentState(context);
    const plans = input.plan ? [input.plan] : [...new Set(rows.map((row) => row.plan))];
    process.stdout.write(JSON.stringify(plans.map((plan) => syncRunManifest(context, plan, rows))) + "\n");
  } catch (error) {
    process.stderr.write(`craftsman: run manifest failed: ${error.message}\n`);
    process.exitCode = 2;
  }
}
