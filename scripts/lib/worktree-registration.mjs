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

// "registered": git lists the path as a worktree of `root`. "prunable": git lists it but its gitdir link is dead (git marks it
// prunable, or, on a git too old to print that, the directory exists but holds no `.git` entry), so `git worktree add` refuses the
// path until `git worktree prune`. "none": git answered and does not list the path, or an argument is missing. "unknown": git
// failed or timed out, so nothing is known about the path and a caller must not treat it as unregistered.
export function worktreeRegistration(root, worktreePath) {
  if (!root || !worktreePath) return "none";
  let listed;
  try {
    listed = execFileSync("git", ["-C", root, "worktree", "list", "--porcelain"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000 });
  } catch { return "unknown"; }
  return registrationIn(listed, worktreePath);
}

// The registration of `worktreePath` in the output of `git worktree list --porcelain`.
export function registrationIn(listed, worktreePath) {
  const wanted = resolved(worktreePath);
  for (const block of listed.split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const head = lines.find((line) => line.startsWith("worktree "));
    if (!head || resolved(head.slice(9)) !== wanted) continue;
    if (lines.some((line) => line === "prunable" || line.startsWith("prunable "))) return "prunable";
    const bare = lines.includes("bare");
    return !bare && fs.existsSync(wanted) && !fs.existsSync(path.join(wanted, ".git")) ? "prunable" : "registered";
  }
  return "none";
}
