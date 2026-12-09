// The worktree and branch delete guard (ARCH-SAFETY-18): a Bash command that would delete a linked worktree or its branch without
// git's own safety is judged by the sweep's evidence (worktreeEvidence, branchEvidence in worktree-sweep.mjs, never a second test).
// Judged forms: `git worktree remove --force|-f <path>`, `git branch -D|--delete --force <name>`, and `rm` with a recursive flag
// whose literal target is or encloses a linked worktree. A target the guard cannot read (a variable, a glob, `find -delete`,
// `xargs rm`) is refused only when the command names `.worktrees`, `.claude/worktrees` or an existing worktree's path; other
// unreadable deletes are a stated limit (ARCH-SAFETY-19). This is accident prevention by a text scan, like the force block.
//
// worktreeDeleteVerdict(command, { root, cwd }) -> null (not judged, or safe) | { what, reason, fix }. The reason holds no name or
// path from the command (pre-guard logs it); the fix does, and is only written to stderr.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { shellSegments, UNEXPANDED } from "./shell-words.mjs";
import { branchEvidence, worktreeEvidence } from "../worktree-sweep.mjs";

// The cheap gate, before any parse or git call: a command with none of these words cannot be a judged form.
const DELETE_WORDS = /\brm\b|-delete\b/;
const BRANCH_DELETE = /\bbranch\b/;
const BRANCH_FLAG = /(?:^|[\s"'])-[A-Za-z]*[dD]|--d/;
const WORKTREE_WORD = /\bworktree\b/;
const REMOVE_WORD = /\bremove\b/;
const FORCE_FLAG = /(?:^|[\s"'])-[A-Za-z]*f|--f/;
const mayJudge = (text) =>
  DELETE_WORDS.test(text) || (BRANCH_DELETE.test(text) && BRANCH_FLAG.test(text)) || (WORKTREE_WORD.test(text) && REMOVE_WORD.test(text) && FORCE_FLAG.test(text));

const WRAPPERS = new Set(["sudo", "env", "command", "builtin", "exec", "nice", "nohup", "time", "xargs", "doas"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const MAX_DEPTH = 4;
const SWEEP = `node "\${CLAUDE_PLUGIN_ROOT}/scripts/worktree-sweep.mjs"`;
const CLEANUP = `node "\${CLAUDE_PLUGIN_ROOT}/scripts/repo-exec.mjs"`;

const base = (word) => String(word).split("/").pop();
const short = (word, letters) => /^-[A-Za-z0-9]+$/.test(word) && [...letters].some((l) => word.includes(l));
// git takes any unambiguous prefix of a long option; three characters keep `--for` from naming another option.
const long = (word, option) => { const name = word.split("=")[0]; return name.length >= 3 && option.startsWith(name); };

// The real path of an existing path; a missing tail is kept, resolved against the real path of its nearest existing ancestor.
function real(p) {
  const absolute = path.resolve(p);
  try { return fs.realpathSync(absolute); } catch { /* missing: resolve its parent */ }
  const parent = path.dirname(absolute);
  return parent === absolute ? absolute : path.join(real(parent), path.basename(absolute));
}
const encloses = (target, inner) => {
  const rel = path.relative(target, inner);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

// The git common dir of the repository holding `dir`, read from files (no spawn): a `.git` directory, or a gitfile followed to
// the `commondir` of a linked worktree (a submodule's gitdir is its own common dir). Null outside a repository.
function commonDirOf(dir) {
  if (!dir) return null;
  for (let d = real(dir); ; d = path.dirname(d)) {
    const dotGit = path.join(d, ".git");
    let stat = null;
    try { stat = fs.statSync(dotGit); } catch { /* none here */ }
    if (stat?.isDirectory()) return dotGit;
    if (stat) {
      try {
        const gitdir = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8"))?.[1];
        if (!gitdir) return null;
        const admin = path.resolve(d, gitdir.trim());
        try { return path.resolve(admin, fs.readFileSync(path.join(admin, "commondir"), "utf8").trim()); } catch { return admin; }
      } catch { return null; }
    }
    if (path.dirname(d) === d) return null;
  }
}

// Every linked worktree of the repository with this common dir that exists on disk, as the sweep's entry shape, from
// `<common>/worktrees/<id>/{gitdir,HEAD,locked}`. No spawn.
function linkedWorktrees(common) {
  const admin = path.join(common, "worktrees");
  let ids;
  try { ids = fs.readdirSync(admin); } catch { return []; }
  const found = [];
  for (const id of ids) {
    try {
      const wt = path.dirname(fs.readFileSync(path.join(admin, id, "gitdir"), "utf8").trim());
      if (!fs.existsSync(wt)) continue;
      let branch = null; // an unreadable HEAD keeps the worktree in the list: its git status then fails, and that is not safe
      try { branch = /^ref: refs\/heads\/(.+)$/m.exec(fs.readFileSync(path.join(admin, id, "HEAD"), "utf8").trim())?.[1] ?? null; } catch { /* unreadable */ }
      const lockFile = path.join(admin, id, "locked");
      const locked = fs.existsSync(lockFile);
      found.push({ path: wt, branch, locked, lock_reason: locked ? fs.readFileSync(lockFile, "utf8").trim() : "", prunable: false, common });
    } catch { /* an unreadable admin entry is not a worktree to judge */ }
  }
  return found;
}

// The checkout that owns a common dir: its parent when that is a `.git`, else the dir itself (a bare repository).
const repoRoot = (common) => (path.basename(common) === ".git" ? path.dirname(common) : common);

// Why deleting this worktree would lose something, or null: the sweep's worktree facts, read for any clean worktree and with no
// merge state (the branch survives an rm or a forced remove). Unreadable is not safe.
function worktreeProblem(entry) {
  let evidence;
  try { evidence = worktreeEvidence(repoRoot(entry.common), entry, { refs: [], all: true }); } catch { return "its state cannot be read"; }
  if (!evidence.exists) return null;
  if (evidence.dirty === null || evidence.ignored === null) return "its state cannot be read";
  if (evidence.dirty > 0) return `it holds ${evidence.dirty} uncommitted change(s)`;
  if (evidence.ignored.length) return "it holds ignored files that are not disposable (a .env, a local database)";
  if (entry.locked && evidence.ownerAlive !== false) return evidence.ownerAlive === null ? "it is locked" : "it is locked by a live session";
  return null;
}

const FRESH_PROBLEM = "it has no commit of its own yet: it is a unit about to start, not one that landed";

// Why deleting this branch would lose commits, or null (also null for a branch that does not exist: git refuses that itself).
function branchProblem(dir, common, name) {
  try { execFileSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`], { stdio: "ignore" }); }
  catch (error) { return error?.status === 1 ? null : "its state cannot be read"; }
  try {
    const { merged_into, fresh } = branchEvidence(repoRoot(common), name);
    if (!merged_into) return "it is not merged into a remote-tracking base branch, so its commits would be lost";
    if (fresh) return FRESH_PROBLEM;
    return null;
  } catch { return "its state cannot be read"; }
}

const sweepFix = (target) => `merged work: ${SWEEP} with {"action":"sweep","paths":[${JSON.stringify(target)}]}; a parked unit: ${CLEANUP} with {"action":"cleanup"} (it commits wip first); work being abandoned: ask the user to run it`;
// A branch at the base tip loses nothing, and git's own `-d` allows it; any other branch is landed or parked first.
const branchFix = (name, problem) => `${problem === FRESH_PROBLEM ? `it holds nothing to lose, so git allows ${JSON.stringify(`git branch -d ${name}`)}` : "merge or land the branch first"}; a parked unit: ${CLEANUP} with {"action":"cleanup"}; to abandon ${JSON.stringify(name)} unmerged, ask the user to run it`;
const READ_FIX = `${SWEEP} with {"action":"list"} shows each worktree and why it is kept; delete a worktree with a literal path, or ask the user to run it`;

// Words of one simple command after its assignments, wrappers and their flags: the program and its arguments.
function commandOf(words) {
  const wrappers = new Set();
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) i++;
    else if (WRAPPERS.has(base(word))) {
      wrappers.add(base(word));
      i++;
      while (i < words.length && words[i].startsWith("-")) i++;
    } else break;
  }
  // `xargs -n 1 rm -rf`: a flag's argument is not the program, so look for rm itself.
  if (wrappers.has("xargs")) {
    const at = words.findIndex((w, k) => k >= i && base(w) === "rm");
    if (at >= 0) i = at;
  }
  return { program: words[i] === undefined ? "" : base(words[i]), args: words.slice(i + 1), wrappers };
}

// `git [globals] <sub> <rest>`: the repository directory (`-C`, resolved against the tracked cwd) and the words after the subcommand.
function gitCommand(args, cwd) {
  let dir = cwd;
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    const word = args[i];
    if (word === "-C") {
      const given = args[i + 1];
      dir = dir === null || given === undefined || given === UNEXPANDED || UNREADABLE_WORD.test(given) ? null : path.resolve(dir, expandHome(given));
      i += 2;
    }
    else if (/^-c$|^--(?:git-dir|work-tree|namespace|attr-source|config-env)$/.test(word)) i += 2;
    else i++;
  }
  return { dir, sub: args[i], rest: args.slice(i + 1) };
}

const UNREADABLE_WORD = /[$`*?[]|^~[^/]/;

// `~` and `~/x` name the home directory; `~user` is already unreadable. The one expansion the `cd` scan, `-C` and rm targets share.
function expandHome(word) {
  return word === "~" ? os.homedir() : word.replace(/^~\//, `${os.homedir()}/`);
}

export function worktreeDeleteVerdict(command, { root, cwd = root } = {}) {
  const text = String(command ?? "");
  if (!mayJudge(text) || !root) return null;
  const state = { cwd: cwd ?? root, unreadable: false, dirs: new Set([cwd ?? root, root]) };
  const found = scan(text, state, 0, root);
  if (found) return found;
  if (!state.unreadable) return null;
  // An unreadable target: refused only when the command names a worktree directory.
  const linked = [...state.dirs].map(commonDirOf).filter(Boolean).flatMap(linkedWorktrees);
  if (!linked.length) return null;
  if (!/\.worktrees|\.claude\/worktrees/.test(text) && !linked.some((entry) => text.includes(entry.path) || text.includes(real(entry.path)))) return null;
  return { what: "a delete the guard cannot read that names a worktree directory", reason: "its target is a variable, a glob or a list the guard cannot resolve, and it names a worktree directory", fix: READ_FIX };
}

function scan(text, state, depth, root) {
  if (depth > MAX_DEPTH) { state.unreadable = true; return null; }
  for (const words of shellSegments(text)) {
    const { program, args, wrappers } = commandOf(words);
    let found = null;
    if (program === "cd" || program === "pushd") {
      const dest = args.find((a) => !a.startsWith("-") || a === "-");
      state.cwd = dest === undefined ? os.homedir() : UNREADABLE_WORD.test(dest) || dest === "-" || state.cwd === null ? null : path.resolve(state.cwd, expandHome(dest));
      if (state.cwd) state.dirs.add(state.cwd);
    } else if (program === "rm") found = judgeRm(args, wrappers, state, root);
    else if (program === "git") found = judgeGit(args, state, root);
    else if (program === "find") findDelete(args, state);
    else if (SHELLS.has(program)) {
      const flag = args.findIndex((a) => short(a, "c") && !a.startsWith("--"));
      const script = flag >= 0 ? args.slice(flag + 1).find((a) => !a.startsWith("-")) : undefined;
      if (script !== undefined) found = scan(script, state, depth + 1, root);
    } else if (program === "eval") found = scan(args.join(" "), state, depth + 1, root);
    if (found) return found;
  }
  return null;
}

// `find … -delete` and `find … -exec rm|sh …`: the targets come from the walk, so they cannot be read.
function findDelete(args, state) {
  const at = args.findIndex((a) => /^-(?:exec|execdir|ok|okdir)$/.test(a));
  if (args.includes("-delete") || (at >= 0 && (base(args[at + 1] ?? "") === "rm" || SHELLS.has(base(args[at + 1] ?? ""))))) state.unreadable = true;
}

function judgeRm(args, wrappers, state, root) {
  const targets = [];
  let recursive = false;
  let flags = true;
  for (const arg of args) {
    if (flags && arg === "--") flags = false;
    else if (flags && arg.startsWith("--")) recursive ||= long(arg, "--recursive");
    else if (flags && arg.startsWith("-") && arg.length > 1) recursive ||= short(arg, "rR");
    else targets.push(arg);
  }
  if (!recursive) return null;
  if (wrappers.has("xargs")) state.unreadable = true; // its arguments arrive on stdin
  for (const raw of targets) {
    if (raw === UNEXPANDED || UNREADABLE_WORD.test(raw) || (state.cwd === null && !path.isAbsolute(raw) && !raw.startsWith("~"))) { state.unreadable = true; continue; }
    const literal = expandHome(raw);
    const target = real(path.resolve(state.cwd ?? root, literal));
    const common = commonDirOf(state.cwd ?? root) ?? commonDirOf(root);
    for (const dir of new Set([common, commonDirOf(root)])) {
      if (!dir) continue;
      for (const entry of linkedWorktrees(dir)) {
        if (!encloses(target, real(entry.path))) continue;
        const problem = worktreeProblem(entry);
        if (problem) return { what: "rm of a linked worktree", reason: `the worktree it ${target === real(entry.path) ? "removes" : "removes with its parent directory"} would lose work: ${problem}`, fix: sweepFix(entry.path) };
      }
    }
  }
  return null;
}

function judgeGit(args, state, root) {
  const { dir, sub, rest } = gitCommand(args, state.cwd);
  if (sub === "worktree" && rest[0] === "remove") {
    const options = rest.slice(1).filter((w) => w.startsWith("-"));
    if (!options.some((w) => long(w, "--force") || (!w.startsWith("--") && short(w, "f")))) return null;
    // An unknown git directory (`cd "$P"`, `-C "$P"`): the repository is the root's, and the names-a-worktree-directory fallback decides.
    if (dir === null) { state.unreadable = true; state.dirs.add(root); return null; }
    const common = commonDirOf(dir);
    if (!common) return null;
    state.dirs.add(dir);
    for (const raw of rest.slice(1).filter((w) => !w.startsWith("-"))) {
      if (raw === UNEXPANDED || UNREADABLE_WORD.test(raw)) { state.unreadable = true; continue; }
      const target = real(path.resolve(dir, raw));
      const entry = linkedWorktrees(common).find((e) => real(e.path) === target);
      if (!entry) continue;
      const problem = worktreeProblem(entry);
      if (problem) return { what: "git worktree remove --force", reason: `the worktree would lose work: ${problem}`, fix: sweepFix(entry.path) };
    }
    return null;
  }
  if (sub === "branch") {
    const options = rest.filter((w) => w.startsWith("-"));
    const letters = (w) => (!w.startsWith("--") ? w : "");
    const remote = options.some((w) => long(w, "--remotes") || short(letters(w), "r"));
    const del = options.some((w) => long(w, "--delete") || short(letters(w), "dD"));
    const force = options.some((w) => long(w, "--force") || short(letters(w), "Df"));
    // Branches are repository-wide, so an unknown git directory is judged against the root.
    const where = dir ?? root;
    const common = commonDirOf(where);
    if (!del || !force || remote || !common) return null;
    state.dirs.add(where);
    for (const name of rest.filter((w) => !w.startsWith("-"))) {
      if (name === UNEXPANDED || UNREADABLE_WORD.test(name)) { state.unreadable = true; continue; }
      const problem = branchProblem(where, common, name);
      if (problem) return { what: "git branch -D", reason: `the branch would be lost: ${problem}`, fix: branchFix(name, problem) };
    }
  }
  return null;
}
