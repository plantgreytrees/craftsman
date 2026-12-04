// ARCH-LAND-13: whether git registers a path as a worktree of a repository, shared by repo-exec's prepare and scope.mjs's release.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// The real path of an existing path; a path that no longer exists keeps its missing tail, resolved against the real path of
// its nearest existing ancestor, so a symlinked spelling of a deleted worktree still agrees with git's own spelling.
function resolved(target) {
  const absolute = path.resolve(target);
  try { return fs.realpathSync(absolute); } catch {}
  const parent = path.dirname(absolute);
  return parent === absolute ? absolute : path.join(resolved(parent), path.basename(absolute));
}

// "registered": git lists the path as a worktree of `root`. "prunable": git lists it but marks it prunable (its gitdir link is
// dead, so `git worktree add` refuses the path until `git worktree prune`). "none": not listed, a git failure, or no path.
export function worktreeRegistration(root, worktreePath) {
  if (!root || !worktreePath) return "none";
  let listed;
  try {
    listed = execFileSync("git", ["-C", root, "worktree", "list", "--porcelain"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000 });
  } catch { return "none"; }
  const wanted = resolved(worktreePath);
  for (const block of listed.split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const head = lines.find((line) => line.startsWith("worktree "));
    if (!head || resolved(head.slice(9)) !== wanted) continue;
    return lines.some((line) => line === "prunable" || line.startsWith("prunable ")) ? "prunable" : "registered";
  }
  return "none";
}
