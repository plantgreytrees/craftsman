// A slug's derived outcome (ARCH-TRACKER-17). Pure: takes ledger rows and a plan-index, reads nothing.
import { descendantSlugs, slugOf } from "./plan-index.mjs";

export const OUTCOMES = Object.freeze({
  DELIVERED: "delivered",
  STOPPED: "stopped — needs you",
  NOT_DETERMINED: "not determined",
  OPEN: "open",
});

const has = (set, v) => (set ? (typeof set.has === "function" ? set.has(v) : Array.isArray(set) && set.includes(v)) : false);

// "follow-up" | "planned" | "unclassified": origin, else the followup- prefix, else planned-id membership.
export function classifyRow(row, plannedSet) {
  if (row?.origin === "plan") return "planned";
  if (row?.origin === "follow-up") return "follow-up";
  const unit = String(row?.unit ?? "");
  if (unit.startsWith("followup-")) return "follow-up";
  if (has(plannedSet, unit) || (row?.scope_id != null && has(plannedSet, String(row.scope_id)))) return "planned";
  return "unclassified";
}

const open = (status) => status !== "COMPLETE" && status !== "CANCELLED";

export function slugOutcome(slug, rows, index) {
  // A slug the index does not know (rows, no doc) is a family of one.
  const family = new Set([slug, ...(index.get(slug) ? descendantSlugs(slug, { index }) : [])]);
  const plannedRows = [];
  const followups = [];
  const unclassified = [];
  for (const row of rows || []) {
    const plan = slugOf(row.plan);
    if (!family.has(plan)) continue;
    const kind = classifyRow(row, new Set(index.get(plan)?.planned ?? []));
    const item = { plan, unit: String(row.unit), status: row.status };
    if (kind === "planned") { if (row.status !== "CANCELLED") plannedRows.push(item); }
    else if (kind === "follow-up") followups.push(item);
    else if (open(row.status)) unclassified.push(item);
  }
  const planned_total = plannedRows.length;
  const planned_done = plannedRows.filter((r) => r.status === "COMPLETE").length;
  const blocked = plannedRows.filter((r) => r.status === "PARKED" || r.status === "BLOCKED");
  const followups_open = followups.filter((r) => open(r.status)).length;
  const followups_total = followups.length;
  let outcome;
  if (planned_total >= 1 && planned_done === planned_total && !unclassified.length) outcome = OUTCOMES.DELIVERED;
  else if (blocked.length) outcome = OUTCOMES.STOPPED;
  else if (unclassified.length) outcome = OUTCOMES.NOT_DETERMINED;
  else outcome = OUTCOMES.OPEN;
  let line = `OUTCOME: ${outcome} — planned ${planned_done}/${planned_total} COMPLETE; follow-ups: ${followups_open} open`;
  if (unclassified.length) line += `; unclassified: ${unclassified.map((r) => `${r.plan}#${r.unit}`).join(",")}`;
  return { slug, outcome, planned_done, planned_total, followups_open, followups_total, unclassified, blocked, line };
}
