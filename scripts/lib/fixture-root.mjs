// Test fixture roots that call tracker.mjs must be their own git root
// (ARCH-TRACKER-20). tracker.mjs resolves its ledger through the main checkout
// of the root, so a bare temp dir inside another repository (TMPDIR in a repo)
// would write that repository's ledger. An inherited GIT_DIR/GIT_WORK_TREE
// overrides git's repo discovery altogether, so a git-init alone cannot stop
// that case: every variable that relocates discovery, the index or the object
// store is cleared on import.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

// Explicit list: each of these makes git look somewhere other than the fixture.
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_CEILING_DIRECTORIES"]) delete process.env[name];

export function gitRootedTmp(prefix) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  return root;
}
