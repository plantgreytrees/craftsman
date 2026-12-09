#!/usr/bin/env node
// PreToolUse (Read|Glob|Grep|Write|Edit|NotebookEdit): deterministic
// checks in a SINGLE process (one Node spawn per tool call) —
//   1. hard-block edits to protected / generated / lock / secret paths
//   2. enforce that only the doc-writing commands (/plan, /orchestrate,
//      /sync-docs, /idea, /architect) may edit the guarded docs/ paths
// Doc authority is SESSION-SCOPED: each session holds its own grant, so
// concurrent sessions never block or leak into one another.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { hasDocWriteGrant, loadConfig, enabled, safetyEnabled, commandInvoked, mintNonce, DOC_WRITER_COMMANDS, globToRe, STATE_DIR, PROJECT_ROOT, sidOf, sessionDir, logEvent, readStdin, readWorktreeBinding, readWorktreeBindings, mainCheckoutRoot, autoForceBlock } from "./lib/core.mjs";
import { blankProse, forceBlocked, ownBranchesOf } from "./lib/force-block.mjs";
import { shellSegments, UNEXPANDED } from "./lib/shell-words.mjs";
import { SELF_SCOPED, SELF_NEVER, WRITER_VERBS, NEVER_TEXT, heldNever, heldScoped, namesProtected, safetyProjection, gitCommonDir, commonRel } from "./lib/self-protect.mjs";
import { activeScopes, insidePluginRoot, readScope, scopeRequired } from "./scope.mjs";
import { generatedBlock } from "./tracker.mjs";
import { rollupBlock } from "./lib/tracker-rollup.mjs";

const T0 = Date.now();
// Authority scripts this command invokes; their nonces are left only when the whole command is allowed (ARCH-SAFETY-05).
const pendingNonces = [];
// ARCH-SAFETY-02/03: a safety hook that cannot decide denies. An uncaught error or a rejected
// top-level await would otherwise exit 1, which Claude Code treats as a non-blocking failure.
const GUARD = "pre-guard";
function failClosed(why) {
  process.stderr.write(`craftsman: ${GUARD} could not decide (${why}), so the call is denied.\n`);
  process.exit(2);
}
process.on("uncaughtException", (error) => failClosed(error?.message || String(error)));
process.on("unhandledRejection", (error) => failClosed(error?.message || String(error)));

let input = {};
const rawInput = await readStdin();
try { input = JSON.parse(rawInput); } catch { failClosed(rawInput.trim() ? "bad JSON on stdin" : "empty stdin"); }
if (!input || typeof input !== "object" || Array.isArray(input)) failClosed("stdin is not a JSON object");
// Test-only: lets the suite prove an exception denies. It can only ever deny.
if (process.env.CRAFTSMAN_TEST_THROW === GUARD) throw new Error("forced by CRAFTSMAN_TEST_THROW");
const file = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path; // NotebookEdit names its file notebook_path
const tool = input.tool_name || "";
const toolInput = input.tool_input || {};
const target = file || toolInput.path;
const command = typeof toolInput.command === "string" ? toolInput.command : "";

function mutatesGit(value) {
  const command = value.replace(/\r?\n/g, ";");
  return /(?:^|[;&|]\s*)\s*git\s+(?:(?:-[A-Za-z]+\s+[^\s]+)\s+)*(?:add|apply|checkout|clean|commit|merge|mv|rebase|revert|rm|restore|reset|stash|switch|cherry-pick|push)\b|(?:^|[;&|]\s*)\s*git\s+branch\s+-[dD]\b|(?:^|[;&|]\s*)\s*git\s+worktree\s+(?:remove|move|prune)\b/.test(command);
}

function usesAlternateGitRoot(command) {
  return /\bgit\b[^;&|]*(?:--git-dir|--work-tree|--separate-git-dir)(?:[=\s])|\bGIT_(?:DIR|WORK_TREE|COMMON_DIR|OBJECT_DIRECTORY|INDEX_FILE)\s*=/.test(command);
}

// An unquoted-tag heredoc body is expanded by sh: keep only its $(...) and
// backtick substitutions (as lines of their own) so they are still parsed.
function heredocSubstitutions(body) {
  let res = "";
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\") { i++; continue; }
    if (body[i] === "`") {
      let j = i + 1;
      while (j < body.length && body[j] !== "`") j += body[j] === "\\" ? 2 : 1;
      res += body.slice(i + 1, j) + "\n"; i = j;
    } else if (body[i] === "$" && body[i + 1] === "(") {
      let j = i + 2, depth = 1;
      while (j < body.length && depth) { if (body[j] === "(") depth++; else if (body[j] === ")") depth--; j++; }
      res += "$(" + body.slice(i + 2, j) + (depth ? ")" : "") + "\n"; i = j - 1;
    } else if (body[i] === "$" && body[i + 1] === "{" && /[\s|]/.test(body[i + 2] ?? "")) res += "${ }\n"; // a current-shell substitution (bash 5.3): the tokenizer refuses it
  }
  return res;
}

// Drop heredoc bodies (and their terminator lines) so their text is never
// parsed as shell. Quote-aware: a `<<` inside single quotes is not a heredoc,
// while one inside `"$( ... )"` is. Unterminated bodies run to the end, as in sh.
function arithmeticEnd(text, i) { // index of the `)` / `]` closing arithmetic opened at i, else text.length
  if (text[i + 1] === "[") { const j = text.indexOf("]", i + 2); return j === -1 ? text.length : j; }
  let j = i + 1, depth = 0;
  for (; j < text.length; j++) { if (text[j] === "(") depth++; else if (text[j] === ")" && --depth === 0) break; }
  return j;
}

// The heredoc delimiter at `from`: a full shell word, quotes and backslashes removed
// (`E"OF"` is EOF, `E@F` is E@F). `quoted` when any of it was quoted or escaped.
function heredocWord(text, from) {
  let tag = "", quoted = false, j = from;
  while (j < text.length) {
    const c = text[j];
    if (c === "'") { const e = text.indexOf("'", j + 1); if (e === -1) return null; tag += text.slice(j + 1, e); quoted = true; j = e + 1; }
    else if (c === '"') {
      let k = j + 1, body = "";
      while (k < text.length && text[k] !== '"') { if (text[k] === "\\" && /["\\$`]/.test(text[k + 1] ?? "")) k++; body += text[k++]; }
      if (k >= text.length) return null;
      tag += body; quoted = true; j = k + 1;
    }
    else if (c === "\\") { if (j + 1 >= text.length || text[j + 1] === "\n") return null; tag += text[j + 1]; quoted = true; j += 2; }
    else if (/[\s;&|<>()]/.test(c)) break;
    else { tag += c; j++; }
  }
  return tag === "" && !quoted ? null : { tag, quoted, end: j };
}

function stripHeredocs(text) {
  let out = "", pending = [];
  const stack = ["cmd"]; // "cmd" | "dq"
  let sq = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], top = stack[stack.length - 1];
    if (sq) { out += c; if (c === "'") sq = false; continue; }
    if (c === "\\" && i + 1 < text.length) { out += c + text[++i]; continue; }
    if (top === "dq") {
      if (c === "$" && ((text[i + 1] === "(" && text[i + 2] === "(") || text[i + 1] === "[")) { // arithmetic: a shift, never a heredoc
        const j = arithmeticEnd(text, i); out += text.slice(i, j + 1); i = j; continue;
      }
      if (c === '"') stack.pop();
      else if (c === "$" && text[i + 1] === "(") { stack.push("cmd"); out += "$("; i++; continue; }
      out += c; continue;
    }
    if (c === "'") { sq = true; out += c; continue; }
    if (c === '"') { stack.push("dq"); out += c; continue; }
    // Arithmetic `$(( ))` / `(( ))`: its `<<` is a shift, never a heredoc.
    if ((c === "$" && ((text[i + 1] === "(" && text[i + 2] === "(") || text[i + 1] === "[")) || (c === "(" && text[i + 1] === "(" && text[i - 1] !== "$")) {
      const j = c === "$" ? arithmeticEnd(text, i) : arithmeticEnd(text, i - 1);
      out += text.slice(i, j + 1); i = j; continue;
    }
    if (c === "#" && (i === 0 || /[\s;&|(]/.test(text[i - 1]))) { // comment: to end of line
      let j = text.indexOf("\n", i); if (j === -1) j = text.length;
      out += text.slice(i, j); i = j - 1; continue;
    }
    if (c === "$" && text[i + 1] === "(") { stack.push("cmd"); out += "$("; i++; continue; }
    if (c === "<" && text.startsWith("<<<", i)) { out += "<<<"; i += 2; continue; } // here-string
    if (c === ")" && stack.length > 1) { stack.pop(); out += c; continue; }
    if (c === "<" && text[i + 1] === "<" && text[i + 2] !== "<") {
      const m = /^<<(-?)[ \t]*/.exec(text.slice(i));
      const w = m && heredocWord(text, i + m[0].length);
      if (w) { pending.push({ tabs: m[1] === "-", tag: w.tag, quoted: w.quoted }); out += text.slice(i, w.end); i = w.end - 1; continue; }
    }
    if (c === "\n" && pending.length) {
      out += c;
      let pos = i + 1;
      for (const { tabs, tag, quoted } of pending) {
        let body = "";
        for (;;) {
          if (pos >= text.length) break;
          let end = text.indexOf("\n", pos);
          if (end === -1) end = text.length;
          const line = text.slice(pos, end);
          pos = Math.min(end + 1, text.length);
          if ((tabs ? line.replace(/^\t+/, "") : line) === tag) break;
          body += line + "\n";
        }
        if (!quoted) out += heredocSubstitutions(body);
      }
      pending = [];
      i = pos - 1;
      continue;
    }
    out += c;
  }
  return out;
}

// Realpath of a directory, or its plain resolution when it does not exist.
function realDir(dir) { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } }
function realRoot() { return realDir(activeRoot); }
// A linked worktree keeps its session's state (scope manifests, command records, grants) in the MAIN checkout's .craftsman, shared
// through the git common dir (scope.mjs). Paths there are not under this session's root, so every root-relative check misses them:
// name such a path relative to the main checkout, and only when it is craftsman state a tool call must never write (ARCH-SAFETY-05, and the network queue in the main .git, ARCH-SAFETY-13).
function mainRelOf(abs) {
  let main;
  try { main = fs.realpathSync(mainCheckoutRoot(activeRoot)); } catch { return null; }
  if (main === realRoot()) return null;
  const rel = path.relative(main, abs).split(path.sep).join("/");
  return rel && !rel.startsWith("..") ? rel : null;
}
// A submodule session keeps its git dir, and so its push queue, in the superproject: .git/modules/<name>. `git worktree list` names that git dir as the
// session's main checkout, so a name relative to it has lost the `.git/modules/<name>` the queue pattern holds. The same path named from the
// superproject's work tree keeps it (ARCH-SAFETY-13). The superprojects, nearest first (a submodule inside a submodule has two), are looked up once.
let superRootsMemo;
function superprojectRoots() {
  if (superRootsMemo) return superRootsMemo;
  superRootsMemo = [];
  for (let dir = activeRoot, depth = 0; depth < 8; depth++) {
    let up = ""; // empty outside a submodule, and realpathSync("") is the cwd, so an empty answer ends the walk before it
    try { up = execFileSync("git", ["-C", dir, "rev-parse", "--show-superproject-working-tree"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { break; }
    if (!up) break;
    try { dir = fs.realpathSync(up); } catch { break; }
    superRootsMemo.push(dir);
  }
  return superRootsMemo;
}
// The first name `abs` has, from a root that keeps this session's state outside its own work tree, for which `test` holds: relative to the main checkout
// (a linked worktree), to a superproject (a submodule) or to the git common dir (a linked worktree of a submodule); the last two only for a path outside this session's root.
function outerRelWhere(abs, test) {
  const up = (rel) => rel === ".." || rel.startsWith("../");
  const main = mainRelOf(abs);
  if (main && test(main)) return main;
  if (!up(path.relative(realRoot(), abs).split(path.sep).join("/"))) return null;
  for (const sup of superprojectRoots()) {
    const rel = path.relative(sup, abs).split(path.sep).join("/");
    if (rel && !up(rel) && test(rel)) return rel;
  }
  const common = commonRel(gitCommonDir(activeRoot), abs); // a linked worktree of a submodule has no superproject, and its main checkout is the git dir: the queue is judged where git says it is
  return common && test(common) ? common : null;
}
const mainStateRel = (abs) => outerRelWhere(abs, (rel) => selfKind(rel) === "never");
// The directories that hold craftsman state for this session: its own root, the main checkout it shares session state with, the git common dir (the push queue) and the superprojects of a submodule. A link whose
// source is, or lies above, one of them makes a second name for every file of its state; holds() does not count the project root itself, so they are asked for directly. Asked once: a guard process judges one command.
let stateHoldersMemo;
function stateHolders() {
  if (stateHoldersMemo) return stateHoldersMemo;
  const out = new Set([realRoot()]);
  try { out.add(fs.realpathSync(mainCheckoutRoot(activeRoot))); } catch { /* no main checkout to name */ }
  const common = gitCommonDir(activeRoot);
  if (common) out.add(common);
  for (const sup of superprojectRoots()) out.add(sup);
  return (stateHoldersMemo = [...out]);
}
// The directories whose contents are state: the state directory and the .git of each holder, and the git common dir itself (a git dir under no `.git`).
let stateAreasMemo;
const stateAreas = () => (stateAreasMemo ??= [...new Set([...stateHolders().flatMap((holder) => [path.join(holder, ".craftsman"), path.join(holder, ".git")]), ...[gitCommonDir(activeRoot)].filter(Boolean)])]);
// A regular file named .git is a gitfile, `gitdir: <path>`: it tells git where the repository is, so a rewritten one hands every git command, and the guard's own lookup of the queue, a forged directory's config, hooks and
// queue (ARCH-SAFETY-13). Judged by real path, so a symlink to one is the same file; the directory `.git` is the repository itself, and a name that does not exist yet is no file to rewrite.
const GITFILE_HIT = ".git (a file that names the repository)";
function isGitFile(abs) {
  if (path.basename(abs).toLowerCase() !== ".git") return false;
  try { return fs.statSync(abs).isFile(); } catch { return false; }
}
// The hit a link source gets when it holds state (linkSourceHoldsState); the loop over the hits in the Bash check names it.
const LINKED_STATE_HIT = ".craftsman (linked source)";

// `p` resolved from `cwd`, each component through realpath while it exists, so a
// symlink (`d -> docs`) is followed; the rest of a missing tail stays lexical.
function realResolve(cwd, p) {
  let cur = path.isAbsolute(p) ? path.parse(p).root : realDir(cwd);
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") { cur = path.dirname(cur); continue; }
    const next = path.join(cur, part);
    try { cur = fs.realpathSync(next); } catch { cur = followDangling(next); }
  }
  return cur;
}
// A symlink whose target does not exist yet still decides where a write lands (it creates the target), so follow
// it by hand, one link at a time, up to 40 hops. Anything that is not a dangling link stays as it is.
function followDangling(p) {
  let cur = p;
  for (let hops = 0; hops < 40; hops++) {
    let target;
    try { if (!fs.lstatSync(cur).isSymbolicLink()) return cur; target = fs.readlinkSync(cur); } catch { return cur; }
    const next = path.resolve(path.dirname(cur), target);
    try { return fs.realpathSync(next); } catch { cur = next; }
  }
  return cur;
}

const WRAPPERS = new Set(["command", "builtin", "exec", "nohup", "time", "env", "sudo", "doas", "nice", "timeout", "busybox", "stdbuf", "ionice"]);
const KEYWORDS = new Set(["if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "in", "select", "function", "time", "coproc", "!", "{", "}", "[["]);

// Literal directory prefix of a guarded glob: "docs/plans/**" -> "docs/plans".
function guardedBase(glob) {
  const parts = [];
  for (const part of glob.replace(/^\.\//, "").split("/")) { if (/[*?[{]/.test(part)) break; parts.push(part); }
  return parts.join("/");
}

// Does removing/moving this path delete or alter a guarded doc? True for a
// guarded path itself, anything under it, or any ancestor of one (incl. ".").
// A glob in the LAST path segment (`*.log`, `d*`) matches against the guarded
// bases instead of collapsing to its parent directory.
function segmentRe(seg, flags = "") {
  let re = "";
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "[" && seg.indexOf("]", i + 2) !== -1) { const e = seg.indexOf("]", i + 2); re += bracketClass(seg.slice(i + 1, e).replace(/^!/, "^").replace(/\\/g, "\\\\"), "[^/]", "\\[" + seg.slice(i + 1, e).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\]"); i = e; }
    else if (c === "{" && seg.indexOf("}", i) !== -1) { const e = seg.indexOf("}", i); re += "(?:" + seg.slice(i + 1, e).split(",").map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")"; i = e; }
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + re + "$", flags);
}

function lastSegmentGlob(arg, cwd, docPaths) {
  const slash = arg.lastIndexOf("/");
  const dir = slash === -1 ? "" : arg.slice(0, slash + 1), seg = arg.slice(slash + 1);
  if (!/[*?[{]/.test(seg) || /[*?[{]/.test(dir)) return undefined; // not a last-segment-only glob
  const abs = realResolve(cwd, dir || ".");
  const rel = path.relative(realRoot(), abs).split(path.sep).join("/");
  if (rel === ".." || rel.startsWith("../")) {
    return path.relative(abs, realRoot()).startsWith("..") ? null : (rel || ".");
  }
  const dirParts = rel === "" ? [] : rel.split("/");
  const re = segmentRe(seg);
  const sample = [...dirParts, seg.replace(/[*?[\]{},!]/g, "x")].join("/");
  let entries = null;
  try { entries = fs.readdirSync(path.join(realRoot(), ...dirParts)); } catch { entries = []; }
  for (const p of docPaths) {
    if (!p.includes("**")) {
      // No `**`: test the real directory entries the glob expands to, not a sample.
      const hit = entries.find((e) => re.test(e) && [[...dirParts, e].join("/"), "./" + [...dirParts, e].join("/")].some((c) => globToRe(p).test(c)));
      if (hit !== undefined) return [...dirParts, hit].join("/");
    } else if (globToRe(p).test(sample) || globToRe(p).test("./" + sample)) return sample;
    const base = guardedBase(p).split("/").filter(Boolean);
    if (base.length > dirParts.length && dirParts.every((d, k) => base[k] === d) && re.test(base[dirParts.length])) return [...dirParts, base[dirParts.length]].join("/");
  }
  return null;
}

// git pathspec globs match across `/` (`*.md` reaches docs/plans/x.md). The
// glob is tested against every guarded base, its ancestors and its real contents.
function pathspecHit(arg, cwd, docPaths) {
  if (!/[*?[]/.test(arg)) return null;
  const pre = path.relative(realRoot(), realDir(cwd)).split(path.sep).join("/");
  if (pre === ".." || pre.startsWith("../")) return null;
  let re = "";
  for (const c of (pre ? pre + "/" : "") + arg.replace(/^\.\//, "")) re += c === "*" ? ".*" : c === "?" ? "." : c === "[" || c === "]" ? c : c.replace(/[.+^${}()|\\]/g, "\\$&");
  let rx;
  try { rx = new RegExp("^" + re.replace(/\[([^\]]*)\]/g, (whole, body) => bracketClass(body, ".", "\\[" + body + "\\]")) + "$"); } catch { return "(git pathspec the parser cannot read: " + arg + ")"; }
  let budget = 20000, found = null;
  const visit = (rel) => {
    if (found || --budget < 0) return;
    if (rx.test(rel)) { found = rel; return; }
    let entries;
    try { entries = fs.readdirSync(path.join(activeRoot, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) visit(rel + "/" + e.name);
  };
  for (const p of docPaths) {
    const base = guardedBase(p).split("/").filter(Boolean);
    for (let n = 1; n <= base.length && !found; n++) { const r = base.slice(0, n).join("/"); if (rx.test(r)) found = r; }
    if (!found && base.length) visit(base.join("/"));
    if (found) break;
  }
  if (budget < 0 && !found) return "(git pathspec too broad to scan: " + arg + ")";
  return found;
}

function expandHome(arg) { return arg === "~" || arg?.startsWith("~/") ? path.join(os.homedir(), arg.slice(1)) : arg; }

function touchesGuarded(arg, cwd, docPaths) {
  if (!arg) return null;
  const lastSeg = lastSegmentGlob(arg, cwd, docPaths);
  if (lastSeg !== undefined) return lastSeg;
  const cut = arg.search(/[*?[{]/);
  const literal = cut === -1 ? arg : arg.slice(0, cut).replace(/[^/]*$/, "") || ".";
  const abs = realResolve(cwd, literal); // through realpath of the longest existing prefix
  const rel = path.relative(realRoot(), abs).split(path.sep).join("/");
  if (rel === ".." || rel.startsWith("../")) {
    // An ancestor of the project root contains every guarded doc.
    return path.relative(abs, realRoot()).startsWith("..") ? null : (rel || ".");
  }
  if (rel === "") return ".";
  if (docPaths.some((p) => [rel, "./" + rel, rel + "/x"].some((c) => globToRe(p).test(c)))) return rel;
  if (docPaths.some((p) => { const base = guardedBase(p); return base === rel || base.startsWith(rel + "/"); })) return rel;
  return null;
}

// True when a `find` rooted ABOVE the guarded docs (never inside them) selects
// only by -name/-iname (`names`, compiled) and no existing guarded file or
// directory matches any pattern. No name, or a start inside a guarded path,
// fails closed (false).
function findNamesMiss(names, start, cwd, docPaths) {
  if (!names.length) return false;
  const startRel = path.relative(realRoot(), realResolve(cwd, start)).split(path.sep).join("/");
  if (startRel.startsWith("..")) return false;
  const inside = (r) => docPaths.some((p) => [r, "./" + r, r + "/x"].some((c) => globToRe(p).test(c)));
  if (startRel && inside(startRel)) return false;
  let budget = 20000;
  const visit = (rel) => {
    if (names.some((re) => re.test(path.basename(rel)))) return true;
    if (--budget < 0) return true;
    let entries;
    try { entries = fs.readdirSync(path.join(activeRoot, rel), { withFileTypes: true }); } catch { return false; }
    return entries.some((e) => visit(rel + "/" + e.name));
  };
  for (const p of docPaths) {
    const base = guardedBase(p).split("/").filter(Boolean);
    const sr = startRel ? startRel.split("/") : [];
    if (!sr.every((d, k) => base[k] === d)) continue;
    for (let n = sr.length + 1; n <= base.length; n++) {
      if (names.some((re) => re.test(base[n - 1]))) return false;
    }
    if (base.length && visit(base.join("/")) ) return false;
  }
  return true;
}

// ARCH-DOCS-07: a Bash command whose text holds a removal-capable word (quoted
// or not) is blocked without the doc-write grant unless proveSafe() understands
// all of it: simple commands joined by ; && || | & or newline, literal or quoted
// words, no $ ` or ~ in a removal target, no env-assignment prefix, no shell
// keyword, { ( or function definition, and every removal target resolved
// (cwd, `git -C`, `cd X &&`) outside the guarded bases and their ancestors.
// Anything else with a removal word present is reported as a hit.
const REMOVAL_WORD = /\b(?:rm|unlink|rmdir|mv|shred|truncate|rsync|find|xargs|eval|clean)\b/;
// `clean` alone is prose (`echo clean`); as a removal word it counts only after a `git` in the same simple command.
const REMOVAL_GATE_NOCLEAN = /\b(?:rm|unlink|rmdir|mv|shred|truncate|rsync|find|xargs|eval)\b/;
const gitThenClean = (t) => t.split(/[;&|\n]/).some((seg) => { const g = seg.search(/\bgit\b/); return g >= 0 && /\bclean\b/.test(seg.slice(g)); }); // linear: no nested scan
// `clean` counts after a `git` only when the whole command tokenizes and no word is dynamic (`$G clean`, `git $x`): else any `clean` does.
// A glob character in ANY word may spell the program, its subcommand or a wrapper's target: not plain either.
const plainWords = (t) => { const cmds = tokenize(stripHeredocs(t), () => {}); return !!cmds && cmds.every((c) => c.words.every((w) => !/[$`*?[{]/.test(w))); };
// The git autocorrect setting (by option or environment) lets git run a misspelt subcommand: it fails closed like a removal word.
// Structural, not a guess at what a glob matches: a simple command holding a git command word (basename `git`, or a glob word that may spell it) and any glob word opens the gate; git() then refuses a globbed subcommand.
const GLOB_CHAR = /[*?[{]/;
const globbedGit = (t) => { const cmds = tokenize(stripHeredocs(t), () => {}); return !!cmds && cmds.some((c) => c.words.some((w, n) => path.basename(w) === "git" || (GLOB_CHAR.test(path.basename(w)) && (n === 0 || globMayBeGit(w)))) && c.words.some((w) => GLOB_CHAR.test(w))); };
const globMayBeGit = (w) => { if (/\[.+\]/.test(w)) return true; try { return new RegExp("^" + path.basename(w).replace(/[.+^$()|\\]/g, "\\$&").replace(/\{[^}]*\}/g, ".*").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\[!/g, "[^") + "$").test("git"); } catch { return true; } };
// Config indirection (an include, GIT_CONFIG_*, --config-env, a HOME or XDG_CONFIG_HOME assignment, another repository's config through GIT_DIR,
// GIT_COMMON_DIR or --git-dir) can alias a misspelt subcommand to clean.
// Only a subcommand that is not a git builtin can run an alias (a builtin is never shadowed), so a known builtin leaves the gate shut.
const CONFIG_INDIRECT = /include\.path|includeif|GIT_CONFIG|--config-env|--git-dir|\b(?:HOME|XDG_CONFIG_HOME|GIT_(?:COMMON_)?DIR)\b/i;
const PRINTF_V = /\s-v\s*["']?[^\s;&|'"]*[$`]/g, DECL_NAME = /\s["']?[^\s=;&|'"(]*[$`]/g, DECL_NREF = /\s-[A-Za-z]*n\b/g, DECL_INT = /\s-[A-Za-z]*i/g;
const firstFrom = (re, s, k) => { re.lastIndex = k; const m = re.exec(s); return m ? m.index : -1; };
// Bash evaluates arithmetic in `((…))`, `$((…))`, `$[…]`, `let`, an array subscript `a[…]` set or expanded, a `${x:…}` substring offset or length, the
// operands of `[[ … -eq … ]]` and an assignment to an integer (`declare -i`), and an arithmetic `NAME = …` sets any variable. A `$` or backtick inside one
// may build HOME, XDG_CONFIG_HOME or GIT_CONFIG* (`${n}ME = 1`); arithmetic also evaluates the value of each name it reads, which a `$` in a value set
// elsewhere may have built (`v=${n}ME=1; (( v ))`). Either counts as a built name, for the whole text: the value can be set in one simple command and read
// in another. Only a context that reads a name (a letter inside it) can do the latter. One linear pass over the raw text (a stack of the open
// brackets, each closed by its match; one left open counts), then one per simple command.
const SETTER = String.raw`(?:^|\s)([A-Za-z_]\w*)(?:\[[^\][]*\])?\+?=|\$\{([A-Za-z_]\w*)(?:\[[^\]]*\])?:?=`; // an assignment or a default assignment (an array element too); readArith's SETS shares it
const SETS_VALUE = new RegExp(String.raw`\b(?:read|mapfile|readarray|getopts|for|select|declare|typeset|local|export|readonly)\b|` + SETTER);
const LET_CMD = /(?:^|[\s;&|({!`])let\s/; // a `let` word anywhere (behind if, while, elif, !, time, builtin, command …), read with quotes and backslashes removed
// A value arithmetic reads can also be set with no `$` at all: a `NAME+=` string append outside arithmetic, `printf -v`, or read, mapfile, readarray,
// getopts, for and select, which set a name from input or a word list, or the uppercase attribute (`declare -u v=home=1`; typeset, local)
// (`v=HO; v+=ME=1; let v`, `read v <<< HOME=1; (( v ))`).
const V_OPT = /\s-v/g, DECL_UPPER = /\s-[A-Za-z]*u/g;
const upperAttr = (s) => { const d = s.search(/\b(?:declare|typeset|local)\b/); return d >= 0 && firstFrom(DECL_UPPER, s, d) >= 0; };
const builtBy = (x) => { const p = x.search(/\bprintf\b/); return /\b(?:read|mapfile|readarray|getopts)\b|\b(?:for|select)\s+[A-Za-z_]/.test(x) || (p >= 0 && firstFrom(V_OPT, x, p) >= 0) || x.split(/[;&|\n]/).some(upperAttr); };
const intAttr = (s) => { const d = s.search(/\b(?:declare|typeset|local)\b/); return d >= 0 && firstFrom(DECL_INT, s, d) >= 0; };
const arithDyn = (t) => {
  const open = [];
  let arith = 0, seen = LET_CMD.test(t.replace(/['"\\]/g, "")) || t.split(/[;&|\n]/).some(intAttr), cond = null, inLet = false, append = false; // cond: inside `[[ … ]]`, an arithmetic comparison (cmp), a `$` or backtick (dyn)
  const closeCond = () => { const dyn = !!cond?.cmp && cond.dyn; if (cond?.cmp) seen = true; cond = null; return dyn; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i], top = open[open.length - 1];
    if (top?.param && !/[\w#!@*[]/.test(c) && !(i === top.at && /[-$?]/.test(c))) { top.param = false; if (c === ":" && !/[-=+?]/.test(t[i + 1] ?? "")) { top.arith = true; arith++; } } // `${name:`, `${a[i]:` or `${-:` (a special parameter): a substring
    if (arith > 0 && top && /[A-Za-z_]/.test(c)) top.name = true;
    if (arith === 0) { // outside arithmetic: a `let` makes the rest of its simple command arithmetic; a `NAME+=` elsewhere appends a string (append)
      if (/[;&|\n]/.test(c)) inLet = false;
      else if (c === "l" && t.startsWith("let", i) && /^[\s;&|({!`]?$/.test(t[i - 1] ?? "") && /\s/.test(t[i + 3] ?? "")) inLet = true;
      else if (c === "+" && t[i + 1] === "=" && !inLet && /[\w\]]/.test(t[i - 1] ?? "")) append = true;
    }
    if (c === "$" || c === "`") { if (arith > 0) return true; if (cond) cond.dyn = true; }
    else if (c === "[" && t[i + 1] === "[" && /^[\s;&|(!]?$/.test(t[i - 1] ?? "") && /\s/.test(t[i + 2] ?? "")) cond = { cmp: false, dyn: false };
    else if (c === "]" && t[i + 1] === "]" && cond) { if (closeCond()) return true; }
    else if (c === "-" && cond && /^-(?:eq|ne|lt|le|gt|ge)(?!\S)/.test(t.slice(i, i + 4))) cond.cmp = true;
    if (c === "(" || c === "[" || c === "{") {
      const a = c === "(" ? t[i + 1] === "(" : c === "[" && /[\w$]/.test(t[i - 1] ?? "");
      open.push({ arith: a, param: c === "{" && t[i - 1] === "$", at: i + 1, sub: c === "[" && a && t[i - 1] !== "$", name: false });
      if (a) arith++;
    } else if ((c === ")" || c === "]" || c === "}") && open.length) {
      const e = open.pop(), up = open[open.length - 1];
      if (e.arith) arith--;
      if (e.name && up) up.name = true;
      if (e.arith && e.name && (!e.sub || t[i + 1] === "=" || t.startsWith("+=", i + 1) || up?.param)) seen = true; // it reads a name (a subscript: when set or expanded)
    }
  }
  return closeCond() || ((seen || arith > 0) && (append || builtBy(t) || builtBy(t.replace(/['"\\]/g, "")) || t.split(/[;&|\n]/).some((s) => /[$`]/.test(s) && (SETS_VALUE.test(s) || intAttr(s)))));
};
// The raw-text hint for dynamicName: a built name in arithmetic (arithDyn, which needs no `$`); else, with a `$` or backtick in the text, `${!`, a current-shell
// substitution (`${ cmd; }`, `${| cmd; }`: the tokenizer refuses it), `for`/`select` or `getopts` setting a `$` name, or, within one simple command (split at ; & | and newlines), a `$` or backtick after `read`, `mapfile`, `readarray` or `let`,
// in the `printf -v` name, in a word after export/declare/typeset/local/readonly before its `=` (`${x}ME` and `HO${x}` alike; a `NAME=$value` value does not
// count) or after their nameref option. Each part scans once from its first keyword, so the hint is linear in the text.
const SETTER_HINT = /\$\{!|\$\{[\s|]|\b(?:for|select)\s+["']?[$`]|\bgetopts\s+\S+\s+["']?[^\s;&|'"]*[$`]/;
const dynNameHint = (t) => arithDyn(t) || (/[$`]/.test(t) && (SETTER_HINT.test(t) || t.split(/[;&|\n]/).some((s) => {
  const last = Math.max(s.lastIndexOf("$"), s.lastIndexOf("`"));
  const reader = s.search(/\b(?:read|mapfile|readarray|let)\b/), printf = s.search(/\bprintf\b/), decl = s.search(/\b(?:export|declare|typeset|local|readonly)\b/);
  if (reader >= 0 && reader < last) return true;
  if (printf >= 0 && firstFrom(PRINTF_V, s, printf) >= 0) return true;
  if (decl < 0) return false;
  const nref = firstFrom(DECL_NREF, s, decl);
  return firstFrom(DECL_NAME, s, decl) >= 0 || (nref >= 0 && nref < last);
})));
// Judged per simple command: an environment assignment of HOME, XDG_CONFIG_HOME or GIT_CONFIG* (`=` or `+=`) in a prefix or after export/declare/env/a wrapper, a HOME, XDG_CONFIG_HOME or GIT_CONFIG* word that is not a plain read, a name built from a variable (dynamicName),
// or an include, --config-env or GIT_CONFIG word in a command that holds a git word (anywhere in it: wrappers, keywords and their options are read through,
// a `$` or backtick word among the leading wrappers may be git, and a substitution body is judged on its own). `echo HOME=/x` is prose.
const ENV_CONFIG = /^(?:HOME|XDG_CONFIG_HOME|GIT_CONFIG\w*|GIT_(?:COMMON_)?DIR)\+?=/i;
const ENV_CONFIG_NAME = /^(?:HOME|XDG_CONFIG_HOME|GIT_CONFIG\w*|GIT_(?:COMMON_)?DIR)(?![\w}]|\+?=)|[^\w$](?:HOME|XDG_CONFIG_HOME|GIT_CONFIG\w*|GIT_(?:COMMON_)?DIR)(?![\w}])/; // the name, not a plain `$NAME`/`${NAME}` read nor a leading `NAME=` (ENV_CONFIG judges that): `for NAME in`, `read NAME`, `printf -v NAME`, a nameref `-n R=NAME`, `${NAME:=x}`
const ASSIGN_WORD = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const cmdIndex = (words) => { let k = 0; while (k < words.length && (ASSIGN_WORD.test(words[k]) || KEYWORDS.has(words[k]))) k++; return k; };
const ENV_SETTER = /^(?:export|declare|typeset|readonly|local|env|let)$/;
// A name built from a `$` or backtick word where a setter takes a variable name (`printf -v ${x}ME`, `read $n`, `mapfile`, `export ${n}ME=`,
// `declare -n R=${n}ME`, `getopts s $n`, `for $n in`, `${!n:=x}`) cannot be read: it may be HOME, XDG_CONFIG_HOME or GIT_CONFIG*, so it counts (fail closed).
const DYN = /[$`]/;
const NAME_SETTERS = new Set(["printf", "read", "mapfile", "readarray", "export", "declare", "typeset", "local", "readonly", "getopts", "let"]);
const dynamicName = (words) => {
  const k = cmdIndex(words);
  if (words.some((w) => /\$\{![^}]*=/.test(w)) || (k > 0 && /^(?:for|select)$/.test(words[k - 1]) && DYN.test(words[k] ?? ""))) return true;
  const s = words.findIndex((w, i) => i >= k && NAME_SETTERS.has(path.basename(w)));
  if (s < 0) return false;
  const name = path.basename(words[s]), rest = words.slice(s + 1);
  if (name === "printf") return rest.some((w, i) => (w === "-v" && DYN.test(rest[i + 1] ?? "")) || (/^-v./.test(w) && DYN.test(w)));
  if (name === "getopts") return DYN.test(rest[1] ?? "");
  if (name !== "export" && !/^(?:declare|typeset|local|readonly)$/.test(name)) return rest.some((w) => DYN.test(w)); // read, mapfile, readarray, let
  const nameref = name !== "export" && rest.some((w) => /^-[A-Za-z]*n/.test(w));
  return rest.some((w) => !w.startsWith("-") && DYN.test(nameref ? w : w.split("=")[0]));
};
const envConfigIn = (c) => { const k = cmdIndex(c.words); return dynamicName(c.words) || c.words.some((w) => ENV_CONFIG_NAME.test(w)) || c.words.slice(0, k).some((w) => ENV_CONFIG.test(w)) || c.words.some((w, j) => j > k && ENV_CONFIG.test(w) && c.words.slice(k, j).some((x) => ENV_SETTER.test(path.basename(x)) || WRAPPERS.has(path.basename(x)))); };
const ownConfig = (c) => c.words.some((w) => /include\.path|includeif|GIT_CONFIG|--config-env|--git-dir/i.test(w));
const NUMERIC_ARG = /^\d+(?:\.\d+)?[smhd]?$/;
const gitWordsIn = (words) => { const at = words.flatMap((w, i) => (path.basename(w) === "git" ? [i] : [])); for (let i = cmdIndex(words); i < words.length; i++) { const w = words[i], b = path.basename(w); if (/[$`]/.test(w)) at.push(i); else if (!(WRAPPERS.has(b) || b === "xargs" || w.startsWith("-") || ASSIGN_WORD.test(w) || NUMERIC_ARG.test(w) || (i > 0 && words[i - 1].startsWith("-")))) break; } return at; };
// env runs its -S string as a command line; GNU env takes any unambiguous prefix of --split-string (`--s` on), the value after `=` or as the next word.
const ENV_SPLIT = /^-[A-Za-z]*S|^--s(?:p(?:l(?:i(?:t(?:-(?:s(?:t(?:r(?:i(?:ng?)?)?)?)?)?)?)?)?)?)?(?:=|$)/;
const envSplitString = (words) => words.some((w, i) => path.basename(w) === "env" && words.slice(i + 1).find((a) => !(a.startsWith("-") && !ENV_SPLIT.test(a)) && !ASSIGN_WORD.test(a))?.match(ENV_SPLIT)); const configIndirectIn = (cmds, inherited = false, depth = 0) => { const env = inherited || cmds.some(envConfigIn); return cmds.some((c) => envSplitString(c.words) || ((env || ownConfig(c)) && gitWordsIn(c.words).some((i) => { const sub = gitSub(c.words.slice(i + 1)); return sub !== undefined && !GIT_BUILTINS.has(sub); })) || c.substs.some((s) => { const inner = depth < 5 && tokenize(stripHeredocs(s), () => {}); return inner ? configIndirectIn(inner, env, depth + 1) : mayReachGit("$(" + s + ")"); })); };
// An alias is tried only after the builtins and the dashed externals, so these names always run as themselves. Checked against git 2.56 (`git --list-cmds=builtins`, and
// `git -c alias.NAME='!echo X' NAME` for every name below): an alias DOES override scalar, daemon and the deprecated builtins whatchanged and pack-redundant, so they are not listed.
const GIT_BUILTINS = new Set("add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore checkout cherry cherry-pick clean clone commit config describe diff difftool fetch for-each-ref format-patch fsck gc grep hash-object help init log ls-files ls-remote ls-tree maintenance merge merge-base mergetool mv name-rev notes pull push range-diff rebase reflog remote repack replace reset restore rev-list rev-parse revert rm shortlog show show-ref sparse-checkout stash status submodule switch symbolic-ref tag update-index update-ref version worktree write-tree bugreport checkout-index column commit-graph commit-tree count-objects credential diff-files diff-index diff-tree fast-export fast-import fetch-pack filter-branch for-each-repo get-tar-commit-id index-pack interpret-trailers mailinfo mailsplit merge-file merge-index mktag mktree multi-pack-index pack-objects pack-refs patch-id prune prune-packed read-tree receive-pack request-pull rerere send-pack show-branch stripspace unpack-file unpack-objects update-server-info upload-pack var verify-commit verify-pack verify-tag".split(" "));
// The global git options whose next word is skipped (`--opt=value` is one word), shared by gitSub and the doc guard's git(). All but bare `--exec-path`
// take it as their value; bare `--exec-path` prints the exec path and ends git before any subcommand runs, so skipping its next word is harmless.
const GIT_VALUED_OPTS = /^(?:-[Cc]|--(?:git-dir|work-tree|namespace|super-prefix|config-env|attr-source|shallow-file|exec-path))$/;
const gitSub = (rest) => { let i = 0; while (i < rest.length && rest[i].startsWith("-")) i += GIT_VALUED_OPTS.test(rest[i]) ? 2 : 1; return rest[i]; };
// Text the tokenizer rejects (a `(`, `((`, a function, a case or a `${ cmd; }`) can still reach git only through a `git` word, a backtick, a shell or `source` that runs
// a string, an `env -S` string (a command line), or a `$` or glob word where a command starts: after ; & | ( ) a newline or a lone { or }, behind keywords, assignments, wrappers, their options
// and redirections (a quoted or escaped word keeps the scan going). Arithmetic itself runs no command (a value it reads may expand a substitution, `x='a[$(cmd)]'; (( x ))`,
// but that text is scanned where the value is set), so a `((…))` or `$((…))` holding no substitution (`$(`, a backtick, a current-shell `${ `), quote or escape reads as `:` or `0` first. Text that cannot reach git leaves the gate shut (`for (( i=0; i<$n; i++ ))`); text that can fails closed.
const blankArith = (t) => {
  let out = "", p = 0;
  for (let n = 0, i = t.indexOf("(("); i >= 0 && n < 256; i = t.indexOf("((", p), n++) {
    const j = matchParen(t, i);
    if (j < 0) break;
    const dollar = t[i - 1] === "$", arith = matchParen(t, i + 1) === j - 1 && !/\$\(|\$\{[\s|]|[`'"\\]/.test(t.slice(i + 2, j - 1));
    out += arith ? t.slice(p, dollar ? i - 1 : i) + (dollar ? "0" : ":") : t.slice(p, j + 1);
    p = j + 1;
  }
  return out + t.slice(p);
};
const leadDyn = (seg) => {
  const words = seg.replace(/[<>]+[&|]?\s*[^\s<>;&|()]*/g, " ").split(/\s+/).filter(Boolean);
  let env = false; // an `env` among the leading words: its -S option runs its string as a command line
  for (let i = 0; i < words.length; i++) {
    const w = words[i], b = path.basename(w), bare = w.replace(/['"\\]/g, "");
    if (w === "[" || w === "[[") return false;
    if (/[$*?[{]/.test(w) || (env && ENV_SPLIT.test(bare))) return true;
    if (path.basename(bare) === "env") env = true;
    if (!(KEYWORDS.has(w) || WRAPPERS.has(b) || b === "xargs" || /^-|['"\\=]/.test(w) || NUMERIC_ARG.test(w) || (i > 0 && words[i - 1].startsWith("-")))) return false;
  }
  return false;
};
const mayReachGit = (t, gitWord = true) => (gitWord && /\bgit\b/.test(t)) || /`|\b(?:sh|bash|zsh|dash|ksh|source)\b|(?:^|[\s;&|(])\.\s/.test(t) || blankArith(t).split(/[;&|\n()]|(?<![^\s;&|()])[{}](?![^\s;&|()])/).some(leadDyn);
// The text bash evaluates as arithmetic: `((…))`, `$((…))`, `$[…]`, a subscript `a[…]`, a `${x:…}` offset or length, the rest of a `let` command, a `[[ … ]]`
// test holding -eq, -ne, -lt, -le, -gt or -ge, and the whole text once an integer attribute is set (declare -i). One linear pass with arithDyn's bracket stack.
const arithText = (t) => {
  if (t.split(/[;&|\n]/).some(intAttr)) return t;
  const open = [];
  let out = "", arith = 0, inLet = false, cond = -1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i], top = open[open.length - 1];
    if (top?.param && !/[\w#!@*[]/.test(c) && !(i === top.at && /[-$?]/.test(c))) { top.param = false; if (c === ":" && !/[-=+?]/.test(t[i + 1] ?? "")) { top.arith = true; arith++; } }
    if (arith > 0 || inLet) out += c;
    if (arith === 0) {
      if (/[;&|\n]/.test(c)) inLet = false;
      else if (c === "l" && t.startsWith("let", i) && /^[\s;&|({!`]?$/.test(t[i - 1] ?? "") && /\s/.test(t[i + 3] ?? "")) inLet = true;
    }
    if (c === "[" && t[i + 1] === "[" && cond < 0 && /^[\s;&|(!]?$/.test(t[i - 1] ?? "") && /\s/.test(t[i + 2] ?? "")) { cond = i + 2; i++; continue; }
    if (c === "]" && t[i + 1] === "]" && cond >= 0) { const body = t.slice(cond, i); if (/\s-(?:eq|ne|lt|le|gt|ge)\b/.test(body)) out += " " + body; cond = -1; i++; continue; }
    if (c === "(" || c === "[" || c === "{") {
      const a = c === "(" ? t[i + 1] === "(" : c === "[" && /[\w$]/.test(t[i - 1] ?? "");
      open.push({ arith: a, param: c === "{" && t[i - 1] === "$", at: i + 1 });
      if (a) arith++;
    } else if ((c === ")" || c === "]" || c === "}") && open.length && open.pop().arith) arith--;
  }
  return out;
};
// Names whose value comes from outside the text: read, mapfile and readarray (every name-like word after them, REPLY, MAPFILE), getopts (and OPTARG), and
// for or select over a list holding a `$`, backtick or glob, or over the positional parameters; a name assigned from one of them inherits it. Arithmetic
// evaluates a value it reads, and a `$(…)` in an array subscript there runs (`a[$(cmd)]`), so arithmetic that reads such a name may run a command the
// text never shows. A name set beside a command substitution (`declare w="$(cat f)"`, `printf -v v %s "$(cat f)"`) holds such a value too, and arithmetic
// re-evaluates a bare name (`y=l; (( y ))`) and follows a nameref (`declare -n z=l`), so every name-like word of a command that sets a name flows into it.
// A `for` list and a default assignment (`${z=l}`) set a name the same way, and `set` hands a read value to the positional parameters (`$1`, `$@`).
// `${#name}` is a length: bash never evaluates the value. Linear: one pass per simple command, then a bounded fixpoint over the assignments.
const SETS = new RegExp(SETTER + String.raw`|\s-v\s*([A-Za-z_]\w*)|\b(?:for|select)\s+([A-Za-z_]\w*)\s+in\b`, "g"), setsOf = (s) => [...s.matchAll(SETS)].map((x) => x[1] ?? x[2] ?? x[3] ?? x[4]);
const setsIn = (s) => (/(?:^|\s)set\s/.test(s) ? [...setsOf(s), "@"] : setsOf(s)); // `@` stands for the positional parameters
const lengthless = (s) => s.replace(/\$\{#[A-Za-z_]\w*/g, "");
const readArith = (t) => {
  const segs = t.split(/[;&|\n]/), names = new Set();
  for (const s of segs) {
    const m = /\b(read|mapfile|readarray|getopts)\b/.exec(s);
    if (m) { for (const w of s.slice(m.index + m[0].length).match(/[A-Za-z_]\w*/g) ?? []) names.add(w); names.add({ read: "REPLY", getopts: "OPTARG" }[m[1]] ?? "MAPFILE"); }
    const f = /\b(?:for|select)\s+([A-Za-z_]\w*)(?:\s+in\b(.*))?/.exec(s);
    if (f && (f[2] === undefined || /[$`*?[]/.test(f[2]))) names.add(f[1]);
    if (/\$\((?!\()|`/.test(s)) for (const n of setsIn(s)) names.add(n);
  }
  if (!names.size) return false;
  const flows = segs.map((s) => ({ refs: lengthless(s).match(/[A-Za-z_]\w*/g) ?? [], sets: setsIn(s) })).filter((x) => x.refs.length && x.sets.length);
  let grew = true;
  for (let k = 0; grew && k < 16; k++) { grew = false; for (const x of flows) if (x.refs.some((r) => names.has(r))) for (const n of x.sets) if (!names.has(n)) { names.add(n); grew = true; } }
  if (grew) return true; // a longer chain than the bound: fail closed
  const a = lengthless(arithText(t));
  return (a.match(/[A-Za-z_]\w*/g) ?? []).some((n) => names.has(n)) || (names.has("@") && /\$\{?[1-9@*]/.test(a));
};
// Bash joins a backslash-newline before it reads a word, so every hint reads that joined text as well as the raw one. A current-shell substitution, or
// arithmetic reading a value from outside the text (readArith), fails closed whenever the text can reach git. Text that only arithmetic makes unreadable
// (`(( n++ ))`) is read again with each plain `((…))` as `:` (blankArith): its git words are judged as if a config name were set (the blanked arithmetic
// may have held `(( HOME = 1 ))`), so only a built-in subcommand passes, and every other way to reach git (mayReachGit without its plain `git` word) still
// fails closed. Other unreadable text fails closed when it can reach git.
const configIndirectGit = (t) => {
  // Bash joins first and decodes `$'…'` after, so a word split by both (`help.$'auto'c\<newline>orrect`) is whole only in the decoded joined text.
  const j = t.includes("\\\n") ? t.replace(/\\\n/g, "") : t, views = j === t ? [t] : [t, j, decodeAnsiC(j), decodeAnsiC(j, false)], both = (f) => views.some(f);
  if (!both((x) => CONFIG_INDIRECT.test(x)) && !both(dynNameHint)) return false;
  if (both((x) => /\$\{[\s|]/.test(x)) || both(readArith)) return both((x) => mayReachGit(x));
  const s = stripHeredocs(t), cmds = tokenize(s, () => {});
  if (cmds) return configIndirectIn(cmds, both(arithDyn));
  const blanked = tokenize(blankArith(s), () => {});
  return blanked ? configIndirectIn(blanked, true) || both((x) => mayReachGit(x, false)) : both((x) => mayReachGit(x));
};
const removalGate = (t) => REMOVAL_GATE_NOCLEAN.test(t) || globbedGit(t) || configIndirectGit(t) || /help\.autocorrect/i.test(t) || (plainWords(t) ? gitThenClean(t) : REMOVAL_WORD.test(t));
const SHELL_C = /\b(?:sh|bash|zsh|dash|ksh)\b[\s\S]*\s-\w*c\b/; // `sh|bash|zsh -c`, wherever the flag sits
const CANDIDATES = new Set(["rm", "unlink", "rmdir", "mv", "shred", "truncate", "rsync", "find", "xargs", "eval", "git", "sh", "bash", "zsh", "dash", "ksh"]);
const RM_LIKE = new Set(["rm", "unlink", "rmdir", "mv", "shred", "truncate", "rsync"]);
// Writers beyond the removal words; only the self-protection scan (removedDocs `writes`) reads them as write targets.
// Both lists come from the one WRITER_VERBS in lib/self-protect.mjs.
const WRITE_VERBS = new Set(WRITER_VERBS.filter((verb) => !RM_LIKE.has(verb)));
// Writers whose target is not a plain operand: they edit in place, patch or unpack. Read only by the self-protection scan.
const OTHER_WRITERS = new Set(["awk", "gawk", "ed", "patch", "tar", "unzip"]);
// sed and perl count only in their in-place form (-i, -…i, --in-place), as the word-based verb check below does.
const INPLACE_TEXT = String.raw`\b(?:sed|perl)\b[^;&|\n]*?\s(?:-[A-Za-z0-9]*i|--i(?:n(?:-(?:p(?:l(?:a(?:c(?:e)?)?)?)?)?)?)?(?=[\s=]|$))`;
// A sed `w` command or `w` flag writes the file it names; read from the raw text (fail closed), it only counts when a guarded name is mentioned.
const SED_W_TEXT = /\bsed\b[^&|\n]*?[wW]\s*[^\s'";}]/;
const VARIABLE_WORD = /(?:^|[;&|(]\s*)\$\{?\w+\}?(?=\s)/; // a command word that is a variable
const WRITE_ANY_TEXT = { test: (t) => VARIABLE_WORD.test(t) && new RegExp(`\\b(?:${[...WRITER_VERBS, ...OTHER_WRITERS].join("|")})\\b`).test(t) }; // plain sed and perl too: a variable command word may be either
const emptyQuoted = (text) => text.replace(/'[^']*'|"[^"]*"/g, '""'); // a quoted ; | & cannot end an in-place scan
const WRITE_TEXT = new RegExp(`\\b(?:${[...WRITER_VERBS, ...OTHER_WRITERS].filter((verb) => verb !== "sed" && verb !== "perl").join("|")})\\b|${INPLACE_TEXT}`);
const WRITER_AT_COMMAND = new RegExp(`(?:^|[\\s;&|(])(?:${WRITER_VERBS.filter((verb) => verb !== "sed" && verb !== "perl").join("|")})(?=\\s)`);
// Where a command word stands: after a separator, a brace, a subshell or a case pattern, after then, do, else, if, time, `!`, and after assignment prefixes.
const AT_COMMAND = String.raw`(?:^|[;&|(){\n\x60]|(?<![\w.-])(?:then|do|else|elif|if|while|until|time|command|builtin|!)(?=\s))[ \t]*(?:\w+=(?:[^\s;&|()\x60"']|"[^"\n]*"|'[^'\n]*')*[ \t]+)*`;
// A link into the state directory, read from the text: `ln` or `link` as a whole word, wherever it stands, in a command that names `.craftsman` is refused, so a wrapper no list names (`setsid`, `chrt`, `flock`, `taskset`,
// `strace`, `unshare`, `fakeroot`, `watch`) hides nothing. A command that only searches for or prints the word is exempt: it is cut at `;`, `&`, `|`, a newline, a backtick and a parenthesis, and every piece that holds the word
// must start with a read-only head. Plain string operations and one linear pattern, with no backtracking: this runs in front of every Bash call. The parser still judges a link it can read, whatever this check says. The name of the state directory is compared case-folded, as selfKind compares (a case-insensitive filesystem reaches `.Craftsman` as it), and the caller
// passes the command with the bodies of inert heredocs left out (blankInertHeredocs): prose in a quoted heredoc that names the word and the directory is not a link, a real link beside it is.
const LINK_WORD = /(?:^|[\s;&|(){\x60])(?:ln|link)(?=\s)/;
const SEGMENT_BREAK = /[;&|\n\r()\x60]/;
const READ_ONLY_HEADS = new Set(["grep", "egrep", "fgrep", "rg", "echo", "printf", "cat", "git log"]);
const ACTING_OPTIONS = ["--pre", "--hostname-bin", "--output"]; // rg runs a program, git log writes a file: the head is no longer read-only
const readOnlySegment = (segment) => {
  const words = segment.trim().split(/[ \t]+/);
  return READ_ONLY_HEADS.has(words[0] === "git" ? `git ${words[1]}` : words[0]) && !words.some((w) => ACTING_OPTIONS.some((o) => w === o || w.startsWith(o + "=")));
};
const linksIntoState = (command) => /\.craftsman/i.test(command) && LINK_WORD.test(command)
  && !command.split(SEGMENT_BREAK).every((segment) => !LINK_WORD.test(segment + " ") || readOnlySegment(segment));
// Does this `cp` make links instead of copies: -l / --link (hard links), -s / --symbolic-link (symlinks), alone, in a cluster of short options (-al, -sl, -alt../d) or as an abbreviation getopt
// reads (--li, --sy)? Options end at `--`. A letter that takes a value (-t, -S) ends the letters of its cluster, the rest of it being that value: `-St` holds no `l` or `s`, and `-alt../d` holds both.
const linksNotCopies = (rest) => (rest.includes("--") ? rest.slice(0, rest.indexOf("--")) : rest).some((a) => (/^-[^-]/.test(a) && /[ls]/.test(a.slice(1).split(/[tS]/)[0]))
  || (a.startsWith("--") && a.length > 2 && ("link".startsWith(a.slice(2)) || (a.length > 3 && "symbolic-link".startsWith(a.slice(2))))));
// The short options of cp, mv, ln and install that take a value, as GNU getopt reads them: `-S SUFFIX`, `-t DIR`, and for install `-m MODE`, `-o OWNER`, `-g GROUP`. rsync is not here: its `-t` keeps times and takes no value.
const VALUED_SHORT = { cp: "tS", mv: "tS", ln: "tS", install: "tSmog" };
// The target-directory option of `cp`, `mv`, `ln` and `install`, read the way getopt reads it: `-t DIR`, an attached `-tDIR`, a cluster that ends in t (`-ft DIR`) or carries the directory (`-ft.git/x`), and
// `--target-directory=DIR`, `--target-directory DIR` or an abbreviation of it (`--target`, `--t`). A letter that takes a value swallows the rest of its cluster, or the next word when it ends one, so `-St` is a suffix
// and `-m 644 src dst` has no operand 644. Options end at `--`. Every -t is returned (the last wins in cp, but a reading that differs from getopt's in an odd spelling must not hide one). `used` holds the indexes of
// the words that these options took (a `--target-directory=DIR` word, a value given as the next word), which are no operands.
function targetDirOptions(rest, valued) {
  const dirs = [], used = new Set();
  if (!valued) return { dirs, used };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--") break;
    if (a.startsWith("--")) {
      const name = a.slice(2).split("=")[0];
      if (name === "" || !"target-directory".startsWith(name)) continue;
      used.add(i);
      if (a.includes("=")) dirs.push(a.slice(a.indexOf("=") + 1));
      else if (i + 1 < rest.length) { used.add(i + 1); dirs.push(rest[++i]); }
      continue;
    }
    if (!/^-[^-]/.test(a)) continue;
    for (let k = 1; k < a.length; k++) {
      if (!valued.includes(a[k])) continue;
      let value = a.slice(k + 1);
      if (value === "" && i + 1 < rest.length) { used.add(i + 1); value = rest[++i]; }
      if (a[k] === "t" && value !== "") dirs.push(value);
      break;
    }
  }
  return { dirs, used };
}
// The commands whose target is gone afterwards (so an ancestor of a protected path is as bad as the path).
const REMOVER_LABELS = /^(?:rm|unlink|rmdir|shred|truncate|rsync|mv|git rm|git mv|git clean|holds)$/;
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const SAFE_HEADS = new Set(["echo", "printf", "grep", "egrep", "fgrep"]);
const DECLARERS = new Set(["export", "declare", "typeset", "readonly", "local"]);
const DYNAMIC = /[$`~]/;
const ASSIGNMENT = /^[A-Za-z_][\w[\]]*\+?=/;
const XARGS_ARG = new Set(["-a", "-d", "-E", "-I", "-L", "-n", "-P", "-s"]);
const FIND_ACTION = /^-(?:delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/;
const FIND_ARG = new Set(["-name", "-iname", "-type", "-maxdepth", "-mindepth", "-mtime", "-mmin", "-atime", "-amin", "-ctime", "-cmin", "-size", "-newer", "-user", "-group", "-perm"]);
const FIND_FLAG = new Set(["-empty", "-print", "-print0", "-a", "-and", "-depth", "-xdev", "-mount", "-readable", "-writable", "-executable", "-true"]);

// Index of the `)` matching the `(` at i (quote-aware), or -1.
function matchParen(t, i) {
  let depth = 0;
  for (; i < t.length; i++) {
    const c = t[i];
    if (c === "\\") i++;
    else if (c === "'") { i = t.indexOf("'", i + 1); if (i === -1) return -1; }
    else if (c === '"') {
      for (i++; i < t.length && t[i] !== '"'; i++) {
        if (t[i] === "\\") i++;
        else if (t[i] === "$" && t[i + 1] === "(") { i = matchParen(t, i + 1); if (i === -1) return -1; }
      }
      if (i >= t.length) return -1;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

// Strict tokenizer for the safe subset: [{ words, sep, redirOut, redirIn, substs }]
// or null (after fail(why)) for anything outside it: `(` `)` a lone `&` `;;`,
// process substitution, an unclosed quote or substitution.
// Bash `$'...'` (ANSI-C quoting): the text between the quotes with its escapes decoded; j is the closing quote, or -1.
function ansiCEnd(text, i) { for (let j = i + 2; j < text.length; j++) { if (text[j] === "\\") j++; else if (text[j] === "'") return j; } return -1; }
function ansiCDecode(body, cut = true) {
  const simple = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", e: "\x1b", E: "\x1b", "\\": "\\", "'": "'", '"': '"', "?": "?" };
  const out = body.replace(/\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|c(.)|([\s\S]))/g, (m, x, u, U, o, ctl, ch) => {
    if (x !== undefined) return String.fromCharCode(parseInt(x, 16));
    if (u !== undefined || U !== undefined) { try { return String.fromCodePoint(parseInt(u ?? U, 16)); } catch { return ""; } }
    if (o !== undefined) return String.fromCharCode(parseInt(o, 8) & 255);
    if (ctl !== undefined) return String.fromCharCode(ctl.charCodeAt(0) & 31);
    return simple[ch] ?? m;
  });
  const nul = out.indexOf("\0"); // bash ends a $'...' string at a NUL: a decoded \0, \x00, \u0000, \U00000000 or \c@ drops the rest of the body
  return nul < 0 || !cut ? out : out.slice(0, nul);
}
const decodeAnsiC = (text, cut = true) => { let out = "", i = 0; while (i < text.length) { if (text[i] === "$" && text[i + 1] === '"') { i++; continue; } const j = text[i] === "$" && text[i + 1] === "'" ? ansiCEnd(text, i) : -1; if (j === -1) out += text[i++]; else { out += ansiCDecode(text.slice(i + 2, j), cut); i = j + 1; } } return out; };
function tokenize(text, fail) {
  const cmds = [], n = text.length;
  const fresh = (sep) => ({ words: [], sep, redirOut: [], redirIn: false, substs: [] });
  let cur = fresh(null), word = null, pending = null;
  const endWord = () => {
    if (word === null) return;
    if (pending === "out") cur.redirOut.push(word); else if (!pending) cur.words.push(word);
    pending = null; word = null;
  };
  const endCmd = (op) => {
    endWord();
    if (pending) return false;
    if (cur.words.length || cur.redirOut.length || cur.redirIn) cmds.push(cur);
    cur = fresh(op);
    return true;
  };
  const redirect = (kind) => { // an operator: an all-digit word before it is its fd
    if (word !== null && /^\d+$/.test(word)) word = null; else endWord();
    pending = kind;
    if (kind !== "out") cur.redirIn = true;
  };
  for (let i = 0; i < n; i++) {
    const c = text[i];
    if (c === "\\") { if (text[i + 1] === "\n") i++; else word = (word ?? "") + (i + 1 < n ? text[++i] : "\\"); }
    else if (c === "'") {
      const j = text.indexOf("'", i + 1);
      if (j === -1) { fail("an unclosed quote"); return null; }
      word = (word ?? "") + text.slice(i + 1, j); i = j;
    } else if (c === '"') {
      word ??= "";
      for (i++; i < n && text[i] !== '"'; i++) {
        const d = text[i];
        if (d === "\\" && i + 1 < n) { const e = text[++i]; if (e !== "\n") word += '"\\$`'.includes(e) ? e : "\\" + e; }
        else if (d === "$" && text[i + 1] === "(") {
          const j = matchParen(text, i + 1);
          if (j === -1) { fail("an unclosed substitution"); return null; }
          cur.substs.push(text.slice(i + 2, j)); word += text.slice(i, j + 1); i = j;
        } else if (d === "$" && text[i + 1] === "{" && /[\s|]/.test(text[i + 2] ?? "")) { fail("a current-shell substitution"); return null;
        } else if (d === "`") {
          let j = i + 1; while (j < n && text[j] !== "`") j += text[j] === "\\" ? 2 : 1;
          if (j >= n) { fail("an unclosed substitution"); return null; }
          cur.substs.push(text.slice(i + 1, j)); word += text.slice(i, j + 1); i = j;
        } else word += d;
      }
      if (i >= n) { fail("an unclosed quote"); return null; }
    } else if (c === "$" && text[i + 1] === '"') {
      // `$"..."` is the locale-translated string: untranslated it is the plain double-quoted word, so the `$` is dropped and the quote that follows is read as usual.
    } else if (c === "$" && text[i + 1] === "'") {
      const j = ansiCEnd(text, i);
      if (j === -1) { fail("an unclosed quote"); return null; }
      word = (word ?? "") + ansiCDecode(text.slice(i + 2, j)); i = j;
    } else if (c === "$" && text[i + 1] === "(") {
      const j = matchParen(text, i + 1);
      if (j === -1) { fail("an unclosed substitution"); return null; }
      cur.substs.push(text.slice(i + 2, j)); word = (word ?? "") + text.slice(i, j + 1); i = j;
    } else if (c === "$" && text[i + 1] === "{" && /[\s|]/.test(text[i + 2] ?? "")) { fail("a current-shell substitution"); return null; // bash 5.3 runs `${ cmd; }` and `${| cmd; }` in this shell
    } else if (c === "`") {
      let j = i + 1; while (j < n && text[j] !== "`") j += text[j] === "\\" ? 2 : 1;
      if (j >= n) { fail("an unclosed substitution"); return null; }
      cur.substs.push(text.slice(i + 1, j)); word = (word ?? "") + text.slice(i, j + 1); i = j;
    } else if (c === "#" && word === null && (i === 0 || /[\s;&|<>]/.test(text[i - 1]))) { while (i + 1 < n && text[i + 1] !== "\n") i++; }
    else if (c === " " || c === "\t" || c === "\r") endWord();
    else if (c === "\n") { if (!endCmd("\n")) { fail("a redirect without a target"); return null; } }
    else if (c === ";") {
      if (text[i + 1] === ";" || text[i + 1] === "&") { fail("a case terminator"); return null; }
      if (!endCmd(";")) { fail("a redirect without a target"); return null; }
    } else if (c === "&") {
      if (text[i + 1] === "&") { i++; if (!endCmd("&&")) { fail("a redirect without a target"); return null; } }
      else if (text[i + 1] === ">") { i++; if (text[i + 1] === ">") i++; redirect("out"); }
      else if (!endCmd("&")) { fail("a redirect without a target"); return null; }
    } else if (c === "|") {
      if (text[i + 1] === "&") { fail("a |& pipe"); return null; }
      const op = text[i + 1] === "|" ? "||" : "|"; if (op === "||") i++;
      if (!endCmd(op)) { fail("a redirect without a target"); return null; }
    } else if (c === "(" || c === ")") { fail("a subshell, group or function definition"); return null; }
    else if (c === "<") {
      if (text[i + 1] === "(") { fail("process substitution"); return null; }
      if (text[i + 1] === "<") { i++; if (text[i + 1] === "<") i++; else if (text[i + 1] === "-") i++; redirect("skip"); }
      else if (text[i + 1] === ">") { i++; redirect("out"); }
      else if (text[i + 1] === "&") { i++; const m = /^(?:\d+|-)/.exec(text.slice(i + 1)); if (m) i += m[0].length; else redirect("skip"); }
      else redirect("skip");
    } else if (c === ">") {
      if (text[i + 1] === "(") { fail("process substitution"); return null; }
      if (word !== null && /^\d+$/.test(word)) word = null; else endWord();
      if (text[i + 1] === ">" || text[i + 1] === "|") i++;
      if (text[i + 1] === "&") { i++; const m = /^(?:\d+|-)/.exec(text.slice(i + 1)); if (m) i += m[0].length; else pending = "out"; }
      else pending = "out";
    } else word = (word ?? "") + c;
  }
  if (!endCmd("")) { fail("a redirect without a target"); return null; }
  return cmds;
}

function removedDocs(cmd, docPaths, { writes = false } = {}) {
  // A quoted grep/printf/echo argument next to a loop keyword is prose: its `rm` text is not a removal (blankProse leaves
  // anything that could run it as it is; with a backslash, which it does not read, the raw text is judged: fail closed).
  if (/\b(?:for|while|until)\b/.test(cmd) && !cmd.includes("\\")) cmd = blankProse(cmd);
  const hits = [];
  const unsafe = (why) => { hits.push("(command the parser cannot prove safe: " + why + ")"); };
  // The gate reads the text with its quotes and backslashes removed as well as the
  // raw text, so `r''m`, `r\m` and `"r"m` are removal words; a `>` redirect onto a
  // guarded (or unresolvable) path, read from the de-quoted targets, is one too.
  // decodeAnsiC does not see quotes, so a `$'` inside double quotes is decoded too: the NUL cut would drop the commands up to
  // the next `'` (`echo "$'\0"; git ... ; echo "'"`) and an escape would rewrite an unquoted word (`cle\an`), so the gate reads
  // the cut decoding, the uncut decoding, the undecoded text, the text with each backslash-newline joined and both decodings of it, as bash reads it (fail closed).
  const joined = cmd.replace(/\\\n/g, ""), bare = [...new Set([decodeAnsiC(cmd), decodeAnsiC(cmd, false), cmd, joined, decodeAnsiC(joined), decodeAnsiC(joined, false)])].join("\n").replace(/['"\\]/g, "");
  const cdPresent = /\b(?:cd|pushd)\b/.test(bare);
  // A dynamic target ($VAR) is judged by the full analysis, and only when a removal word is present.
  // (self-protection also asks selfKind, which compares case-folded, so `> .CLAUDE/settings.local.json` is not waved through)
  const foldedSelf = (t) => {
    const abs = realResolve(process.cwd(), expandHome(t));
    const rel = path.relative(realRoot(), abs).split(path.sep).join("/");
    return (rel !== "" && !rel.startsWith("..") && !!selfKind(rel)) || !!mainStateRel(abs) || isGitFile(abs); // a redirect onto a gitfile reaches the parser, which refuses it in target()
  };
  const redirectBad = (t) => t && !/[$`]/.test(t) && !/^~[^/]/.test(t) && (touchesGuarded(expandHome(t), process.cwd(), docPaths) || (cdPresent && !path.isAbsolute(expandHome(t))) || (writes && foldedSelf(t)));
  const redirectsOntoDocs = () => {
    for (const m of cmd.matchAll(/>>?\|?\s*(?:"([^"]*)"|'([^']*)'|([^\s;&|<>()]*))/g)) {
      if (redirectBad(m[1] ?? m[2] ?? m[3] ?? "")) return true;
    }
    const walk = (text, depth) => {
      if (depth > 5) return true;
      const cmds = tokenize(stripHeredocs(text), () => {});
      return !!cmds && cmds.some((c) => c.redirOut.some(redirectBad) || c.substs.some((x) => walk(x, depth + 1)));
    };
    return walk(cmd, 0);
  };
  if (!removalGate(cmd) && !removalGate(bare) && !SHELL_C.test(cmd) && !SHELL_C.test(bare)
      && !(writes && (WRITE_TEXT.test(bare) || WRITE_ANY_TEXT.test(bare))) && !redirectsOntoDocs()) return hits;
  const fork = (st) => ({ cwds: st.cwds && st.cwds.slice() });

  // One removal target, resolved from every directory the command may run in.
  const ancestorOfGuarded = (root) => { // is this absolute dir the project root, above it, or a guarded base or its ancestor?
    const rel = path.relative(realRoot(), root).split(path.sep).join("/");
    if (rel === "") return true;
    if (rel === ".." || rel.startsWith("../")) return !path.relative(root, realRoot()).startsWith("..");
    return docPaths.some((p) => { const base = guardedBase(p); return base === rel || base.startsWith(rel + "/"); });
  };
  function target(arg, st, label, env) {
    if (env.exec && arg.includes("{}")) return;
    if (env.execdir && env.roots && !path.isAbsolute(arg) && env.roots.some(ancestorOfGuarded)) {
      return hits.push("(" + label + " target relative to a find -execdir directory under a root above a guarded path: " + arg + ")");
    }
    arg = expandHome(arg);
    if (DYNAMIC.test(arg)) return hits.push("(" + label + " target the parser cannot resolve: " + arg + ")");
    if (!st.cwds) return hits.push("(" + label + " in a directory the parser cannot resolve)");
    if (env.execdir && /(?:^|\/)\.\.(?:\/|$)/.test(arg)) return hits.push("(" + label + " target above a find -execdir directory: " + arg + ")");
    for (const cwd of st.cwds) { const h = touchesGuarded(arg, cwd, docPaths); if (h) hits.push(label === "redirect" ? "redirect:" + h : h); }
    // Self-protection only: touchesGuarded matches the patterns in their exact case, so a target such as `.Craftsman/OFF`
    // (reachable on a case-insensitive filesystem) is also judged by selfKind, which compares case-folded.
    if (writes && !/[*?[{]/.test(arg)) {
      for (const cwd of st.cwds) {
        const abs = realResolve(cwd, arg);
        const rel = path.relative(realRoot(), abs).split(path.sep).join("/");
        if (rel !== "" && !rel.startsWith("..") && selfKind(rel) && !hits.includes(rel)) hits.push(rel);
        const stateRel = mainStateRel(abs); // the main checkout's session state, reached from a linked worktree
        if (stateRel && !hits.includes(stateRel)) hits.push(stateRel);
        if (isGitFile(abs) && !hits.includes(GITFILE_HIT)) hits.push(GITFILE_HIT); // a gitfile rewritten, replaced or moved away: whatever it named is no longer the repository the guards found
      }
    }
    // Self-protection only: a path that is removed or moved takes everything under it along, so a directory that
    // HOLDS a protected path counts too (touchesGuarded sees only ancestors of a literal base, not of a wildcard one).
    if (writes && REMOVER_LABELS.test(label) && !/[*?[{]/.test(arg)) {
      for (const cwd of st.cwds) {
        const abs = realResolve(cwd, arg);
        const rel = path.relative(realRoot(), abs).split(path.sep).join("/");
        if (rel !== "" && !rel.startsWith("..")) hits.push("remove:" + rel);
        // the main checkout's session state, removed from a linked worktree (a removed scope-required flag is a removed gate)
        const held = outerRelWhere(abs, heldNever);
        if (held) hits.push("remove:" + held);
      }
    }
  }
  const targetsOf = (rest) => {
    const out = []; let dashes = false;
    for (const a of rest) {
      if (dashes) out.push(a);
      else if (a === "--") dashes = true;
      else if (a.startsWith("--") && a.includes("=")) out.push(a.slice(a.indexOf("=") + 1));
      else if (!a.startsWith("-")) out.push(a);
    }
    return out;
  };
  // Where `cp|install|ln|mv SOURCE... DEST` leaves its files. A DEST that is a directory (an existing one, a trailing
  // slash, `.`/`..`, or the `-t` directory) receives DEST/basename(SOURCE) for every source, so the path to judge is
  // the joined one: `cp x .claude/` writes `.claude/x`, which is `.claude/settings.json` when x is named that.
  const destIsDir = (dest, st) => /\/$/.test(dest) || dest === "." || dest === ".."
    || (st.cwds || []).some((cwd) => { try { return fs.statSync(realResolve(cwd, expandHome(dest))).isDirectory(); } catch { return false; } });
  // Every file under a directory, relative to it, up to a budget (null: unreadable or larger than the budget).
  function listTree(abs, budget = { n: 2000 }) {
    const out = [];
    const walk = (dir, prefix) => {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
      for (const e of entries) {
        if (--budget.n < 0) return false;
        const rel = prefix ? prefix + "/" + e.name : e.name;
        out.push(rel);
        if (e.isDirectory() && !e.isSymbolicLink() && walk(path.join(dir, e.name), rel) === false) return false;
      }
      return true;
    };
    return walk(abs, "") === false ? null : out;
  }
  const isDirAt = (abs) => { try { return fs.statSync(abs).isDirectory(); } catch { return false; } };
  // `recursive` is true for cp -r/-R/-a, for rsync and for mv: a directory source then brings every file under it, so
  // DEST/<each file> is judged as well as DEST/basename(SOURCE). A directory that cannot be listed is `unlisted`.
  function placements(rest, st, recursive = false, verb = "cp") {
    const { dirs: dirOpts, used } = targetDirOptions(rest, VALUED_SHORT[verb]);
    const operands = targetsOf(rest.filter((_, i) => !used.has(i)));
    // `ln TARGET`, with one operand and no -t, makes a link named for TARGET in the working directory: that name is where the link lands.
    const single = verb === "ln" && dirOpts.length === 0 && operands.length === 1;
    const sources = dirOpts.length || single ? operands : operands.slice(0, -1);
    const dests = dirOpts.length ? dirOpts : single ? [path.basename(operands[0].replace(/\/+$/, "")) || operands[0]] : operands.slice(-1);
    const dest = dests[dests.length - 1];
    if (dest === undefined) return { sources: [], placed: [], unlisted: [], dest: undefined };
    const placed = [], unlisted = [];
    const deep = recursive || rest.some((a) => (/^-[A-Za-z]*[rRa]/.test(a) && !a.startsWith("--")) || a === "--recursive" || a === "--archive");
    for (const d of dests) { // every -t is judged: a second one is read as getopt might not
      const asDir = dirOpts.length > 0 || (!single && destIsDir(d, st));
      const dd = d.replace(/\/+$/, "") || d;
      const join = (s) => dd + "/" + path.basename(s.replace(/\/+$/, ""));
      for (const p of !sources.length ? [d] : asDir ? sources.map(join) : [d]) placed.push(p);
      if (deep) for (const s of sources) {
        const dirs = (st.cwds || []).map((cwd) => realResolve(cwd, expandHome(s))).filter(isDirAt);
        if (!dirs.length) continue;
        const listing = dirs.map((x) => listTree(x)).find(Boolean);
        if (!listing) { unlisted.push(dd, join(s)); continue; }
        for (const e of listing) { placed.push(dd + "/" + e); if (asDir) placed.push(join(s) + "/" + e); }
      }
    }
    return { sources, dest, placed, unlisted };
  }
  // A source of links that is a directory holding craftsman state, or may name one. holds() leaves out the project root itself and target() reads no glob, so neither judged `cp -al .`, `cp -al ..` or `cp -l .crafts*an/...`.
  // A literal source holds state when it is, or lies above, the project root, the main checkout, the git common dir or a superproject. A source with a glob character is read by the names it can match, from the longest
  // literal directory before it: it may name state when that directory lies inside a state area (the state directory or a .git), or when its segments match the names on the way down to one (`.crafts*an` matches
  // `.craftsman`; a leading `*` matches no dot name, unless the command sets dotglob or GLOBIGNORE), however many segments follow. No file has to exist, since the shell expands the glob later. A brace group that spans a `/` or holds a glob character, an unclosed one and an extglob group are not read: they count.
  function linkSourceHoldsState(source, cwd) {
    const arg = expandHome(source);
    const cut = arg.search(/[*?[{]/);
    if (cut === -1) {
      const abs = realResolve(cwd, arg);
      return stateHolders().some((holder) => holder === abs || holder.startsWith(abs.endsWith(path.sep) ? abs : abs + path.sep));
    }
    if (/\{[^}]*(?:[\/*?[]|$)|[@+!?*]\(/.test(arg)) return true;
    const lead = arg.slice(0, cut).replace(/[^/]*$/, "");
    const dir = realResolve(cwd, lead === "" ? "." : lead);
    const segs = arg.slice(lead.length).split("/").filter((seg) => seg !== "" && seg !== ".");
    if (segs.includes("..")) return true;
    const dotted = /dotglob|GLOBIGNORE/i.test(cmd);
    const matches = (seg, name) => segmentRe(seg, "i").test(name) && (!name.startsWith(".") || dotted || /^[.[{\\]/.test(seg));
    try {
      return stateAreas().some((area) => {
        if (area === dir || area.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep)) {
          const down = path.relative(dir, area).split(path.sep).filter(Boolean);
          return down.slice(0, segs.length).every((name, n) => matches(segs[n], name));
        }
        return dir.startsWith(area + path.sep);
      });
    } catch { return true; } // a glob the parser cannot read is not shown to miss the state
  }
  // The sources of a link (`ln`, `link`, `cp -l`, `cp -s`): what each one names is a path a later write can reach under the link's name, so it is judged like a write to it.
  // A symlink holds the source as written and resolves it from the link's directory; a hard link takes the file `ln` or `cp` finds from the working directory. Both are judged.
  // `label` is "holds" for a directory whose every file is linked (rsync --link-dest), so a directory that holds protected state is judged too.
  function linkedSources(sources, placed, st, env, label = "write") {
    sources.forEach((source, i) => {
      for (const cwd of st.cwds || []) {
        const linkAbs = realResolve(cwd, expandHome(placed[placed.length === sources.length ? i : 0] ?? source));
        const aimed = path.isAbsolute(source) ? source : path.resolve(path.dirname(linkAbs), source);
        target(aimed, { cwds: [cwd] }, label, env);
        if (!path.isAbsolute(source)) target(source, { cwds: [cwd] }, label, env);
        // the project root, the main checkout, a directory above them, or a glob that may name the state directory: neither holds() nor target() reaches it
        if ((linkSourceHoldsState(aimed, cwd) || (!path.isAbsolute(source) && linkSourceHoldsState(source, cwd))) && !hits.includes(LINKED_STATE_HIT)) hits.push(LINKED_STATE_HIT);
      }
    });
  }
  // A link whose name lands in the state directory would let a later Write reach the state under another name: every name that resolves into it, from each working directory, is a hit.
  // From a linked worktree the state is the main checkout's (ARCH-SAFETY-13), so a name under that one counts as well.
  function namesIntoState(names, st) {
    const inState = (rel) => /^\.craftsman(?:\/|$)/i.test(rel); // case-folded, as selfKind compares: a case-insensitive filesystem reaches `.Craftsman` as it
    for (const a of names) for (const cwd of st.cwds || []) {
      const abs = realResolve(cwd, expandHome(a));
      const main = mainRelOf(abs);
      if (inState(path.relative(realRoot(), abs).split(path.sep).join("/")) || (main && inState(main))) hits.push(".craftsman (link)");
    }
  }
  // `cp|install|rsync SOURCE... DEST`: DEST receives the joined and expanded names. `linking` is a cp that links (-l, -s, linksNotCopies): each SOURCE is then a second
  // name for the file, judged as the source of `ln` is, and a directory SOURCE (cp -al) names every file under it again, so it is judged as one that holds protected state.
  // `linkDirs` are the directories an rsync is told to link its files to (--link-dest): each is a source of links, and a relative one is read from the destination directory as well as from the working directory.
  function copyTargets(rest, st, env, recursive = false, linking = false, linkDirs = [], verb = "cp") {
    const { sources, dest, placed, unlisted } = placements(rest, st, recursive, verb);
    for (const p of placed) target(p, st, "write", env);
    for (const u of unlisted) target(u, st, "holds", env);
    if (linkDirs.length) {
      const into = dest === undefined ? [] : [(dest.replace(/\/+$/, "") || dest) + "/link-dest"]; // a file of the destination directory: its directory is where a relative DIR is read from
      linkedSources(linkDirs, into, st, env, "holds");
    }
    if (!linking) return;
    linkedSources(sources, placed, st, env);
    for (const source of sources) target(source, st, "holds", env);
    namesIntoState(placed, st); // the name of the link, as the name of an `ln` is judged
  }
  // `rsync SOURCE... DEST` with --link-dest=DIR or --link-dest DIR (any number, anywhere before a `--`): rsync makes a file of DEST a hard link to the same file under DIR, so DIR is judged as a source of links.
  function rsyncTargets(rest, st, env) {
    const linkDirs = [], others = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === "--") { others.push(...rest.slice(i)); break; }
      if (a === "--link-dest") { if (i + 1 < rest.length) linkDirs.push(rest[++i]); } else if (a.startsWith("--link-dest=")) linkDirs.push(a.slice(12)); else others.push(a);
    }
    copyTargets(others, st, env, true, false, linkDirs.filter(Boolean), "rsync");
  }
  // `mv SOURCE... DEST`: every source is gone afterwards (a removal), and DEST receives the joined names (a write).
  function moveTargets(rest, st, env) {
    const { sources, placed, unlisted } = placements(rest, st, true, "mv");
    for (const source of sources) target(source, st, "mv", env);
    for (const p of placed) target(p, st, "write", env);
    for (const u of unlisted) target(u, st, "holds", env);
  }
  // Writers that edit in place, patch or unpack (`awk -i inplace`, `ed`, `patch`, `tar -x`, `unzip`): the files they name, and
  // for an archive the directory it is unpacked into. What an archive or a patch on stdin contains is not read.
  // The destination of an extraction cannot be read, so the command is refused whatever it names (the cost is a legitimate unusual
  // spelling; the message says how to write it so the guard can read it).
  function denyArchive(verb, word) {
    denySelfDisable(`archive extraction with an option the guard cannot read (${verb} ${word || "?"})`,
      `spell the destination as -C DIR / -d DIR, or ask the user to run it. The guard reads only plain spellings because a clustered or ` +
      `abbreviated one can hide where the archive is unpacked.`);
  }
  function otherWriters(verb, rest, st, env) {
    const operands = (valued = []) => {
      const out = [];
      for (let i = 0; i < rest.length; i++) { if (valued.includes(rest[i])) { i++; continue; } if (!rest[i].startsWith("-")) out.push(rest[i]); }
      return out;
    };
    let files = [];
    if (verb === "awk" || verb === "gawk") {
      // In-place mode is the xgawk `inplace` library: `-i inplace`, `-iinplace`, `--include inplace`, `--include=inplace`.
      if (!rest.some((a, i) => ((a === "-i" || a === "--include") && /^inplace/.test(rest[i + 1] || "")) || /^-iinplace/.test(a) || /^--include=inplace/.test(a))) return;
      const ops = operands(["-i", "--include", "-f", "--file", "-v", "--assign", "-F", "--field-separator"]);
      files = rest.some((a) => a === "-f" || a === "--file" || a.startsWith("--file=")) ? ops : ops.slice(1);
    } else if (verb === "ed") files = operands();
    else if (verb === "patch") {
      if (rest.some((a) => a === "--dry-run" || a === "--check" || a === "-C")) return;
      files = operands(["-i", "--input", "-p", "--strip", "-d", "--directory", "-o", "--output", "-r", "--reject-file", "-B", "-V", "-z", "-D"]);
    } else if (verb === "tar") {
      const first = rest[0] ?? "";
      const extracts = rest.some((a) => /^-[A-Za-z]*x/.test(a) || a === "--extract" || a === "--get") || (!first.startsWith("-") && /^[A-Za-z]*x[A-Za-z]*$/.test(first));
      if (!extracts) return;
      // An allowlist, not a parser of every spelling: only the option words below are read exactly. Any other word (a cluster that
      // holds C, an abbreviated or unknown long option, --transform) leaves the destination unknown, and the command is refused.
      const flags = /^-?[xvzjJpkoOmPSwa]+f?$/, longFlags = /^--(?:extract|get|verbose|gzip|gunzip|xz|bzip2|keep-old-files|overwrite|no-same-owner|same-owner|preserve-permissions|keep-newer-files|skip-old-files|totals|wildcards|no-same-permissions|strip-components=\d+)$/;
      const dirs = [];
      let known = true, bad = "";
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (i === 0 && !a.startsWith("-") && /^[A-Za-z]+$/.test(a)) { if (flags.test(a)) { if (a.endsWith("f")) i++; } else { known = false; bad ||= a; } continue; }
        if (a.startsWith("-") && !a.startsWith("--") && flags.test(a)) { if (a.endsWith("f")) i++; continue; }
        if (a === "-f" || a === "--file") { i++; continue; }
        if (a.startsWith("--file=") || longFlags.test(a)) continue;
        if (a === "-C" || a === "--directory") { if (rest[i + 1] === undefined) { known = false; bad ||= a; } else dirs.push(rest[++i]); continue; }
        if (a.startsWith("--directory=")) { dirs.push(a.slice(12)); continue; }
        if (/^-C./.test(a)) { dirs.push(a.slice(2)); continue; }
        if (a.startsWith("-")) { known = false; bad ||= a; continue; }
      }
      if (known) {
        // Each -C is relative to the one before it, so every directory on the way is judged, not only the first or the last.
        let here = ".";
        if (!dirs.length) target(here, st, "holds", env);
        for (const dir of dirs) {
          here = dir.startsWith("/") ? dir : path.posix.join(here, dir);
          target(here, st, "holds", env);
        }
        return;
      }
      denyArchive(verb, bad);
    } else if (verb === "unzip") {
      // No list-only skip. Every list of "letters that write nothing" was wrong in some round: options take values (-P, -O, -I), negate each
      // other (--l), and member patterns after the zipfile look like options. Only the allowlist below decides, and it refuses what it
      // cannot read. The cost is that `unzip -l a.zip` is refused too (ARCH-SAFETY-05, safety.md).
      // The same allowlist: clusters of argument-free letters, `-d DIR` / `-dDIR`, and operands. Anything else leaves the destination
      // unknown, and the command is refused.
      const dirs = [];
      let known = true, bad = "";
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (/^-[oqnjufaLVb]+$/.test(a)) continue;
        if (a === "-d") { if (rest[i + 1] === undefined) { known = false; bad ||= a; } else dirs.push(rest[++i]); continue; }
        if (/^-d./.test(a)) { dirs.push(a.slice(2)); continue; }
        if (a.startsWith("-")) { known = false; bad ||= a; }
      }
      if (known) { for (const dir of dirs.length ? dirs : ["."]) target(dir, st, "holds", env); return; }
      denyArchive(verb, bad);
    }
    for (const f of files) if (f && f !== "-") target(f, st, verb, env);
  }
  // The files a writer other than a removal word writes (self-protection scan only): the words are already
  // de-quoted, so `o""ff` is `off`, and the working directories come from the `cd` tracking above.
  function writeTargets(verb, rest, st, env) {
    const args = targetsOf(rest);
    let files = [];
    if (verb === "touch" || verb === "tee" || verb === "mkdir") files = args;
    else if (verb === "ln" || verb === "link") { // coreutils `link SOURCE NAME` is a hard link, `ln` without -s: the same operands, judged the same way
      const { sources, placed } = placements(rest, st, false, verb);
      files = placed;
      linkedSources(sources, placed, st, env); // what each link points at is a path a later write can reach under another name
      namesIntoState(args, st); // a link into the state directory would let a later Write reach it under another name
      namesIntoState(placed, st); // and where the link lands: the one-operand form names it in the working directory, -t names the directory
    } else if (verb === "cp" || verb === "install") return copyTargets(rest, st, env, false, verb === "cp" && linksNotCopies(rest), [], verb);
    else if (verb === "dd") files = rest.filter((a) => a.startsWith("of=")).map((a) => a.slice(3));
    else if (verb === "sed" || verb === "perl") {
      if (!rest.some((a) => /^-[A-Za-z]*i/.test(a) || /^--in-place(?:=|$)/.test(a))) return; // without -i or --in-place neither writes a named file
      let script = false;
      const operands = [];
      for (let i = 0; i < rest.length; i++) {
        if (/^-[A-Za-z]*[ef]$/.test(rest[i])) { script = true; i++; } else if (!rest[i].startsWith("-")) operands.push(rest[i]);
      }
      files = script ? operands : operands.slice(1);
    }
    for (const f of files) if (f && f !== "-") target(f, st, verb, env);
  }
  const noteRemoval = (verb, rest, env) => {
    if (!env.exec) return;
    env.exec.removal = true;
    if (verb !== "mv") env.exec.mvOnly = false;
    if (rest.some((a) => a.includes("{}"))) env.exec.brace = true;
  };

  function git(rest, st, env) {
    let i = 0, cwds = st.cwds, bad = null, always = null;
    while (i < rest.length && rest[i].startsWith("-")) {
      const o = rest[i];
      if (o === "-C") {
        const d = rest[i + 1];
        cwds = d === undefined || DYNAMIC.test(d) || !cwds ? null : cwds.map((c) => path.resolve(c, d));
        i += 2;
      } else if (o === "-c") { if (/^alias\./i.test(rest[i + 1] || "")) bad = always = "a git alias override"; i += 2; }
      else {
        if (/^--config-env\b/.test(o)) bad = always = "git " + o + " (a config override)";
        if (/^--(?:icase-pathspecs|work-tree|git-dir|separate-git-dir)\b/.test(o)) bad = "git " + o;
        i += GIT_VALUED_OPTS.test(o) ? 2 : 1;
      }
    }
    const sub = rest[i];
    if (/GIT_CONFIG/.test(cmd) || /GIT_CONFIG/.test(bare)) bad = always = "a GIT_CONFIG_* variable (a config override)";
    if (sub !== undefined && !GIT_BUILTINS.has(sub) && (configIndirectGit(cmd) || configIndirectGit(bare))) bad = always = "a git config indirection (include, HOME or XDG_CONFIG_HOME) beside a non-builtin subcommand";
    if (/help\.autocorrect/i.test(cmd) || /help\.autocorrect/i.test(bare)) bad = always = "git autocorrect (it may run a removal subcommand)";
    if (sub !== undefined && /[*?[{]/.test(sub)) bad = always = "a globbed git subcommand: " + sub;
    if (sub !== "rm" && sub !== "mv" && sub !== "clean") {
      if (always) return unsafe(always);
      const args = rest.slice(i + 1);
      const message = sub === "commit" || sub === "tag";
      const named = args.filter((a, n) => REMOVAL_WORD.test(a) && !(message && (/^-[A-Za-z]*[mF]$|^--(?:message|file)$/.test(args[n - 1] || "") || /^(?:-[mF]|--message=|--file=)/.test(a))));
      if (named.length) unsafe("git " + (sub || "") + " given an argument naming a removal word (" + named[0] + ")");
      return;
    }
    const after = rest.slice(i + 1);
    noteRemoval(sub, after, env);
    if (env.unseen) return unsafe("git " + sub + " with input the parser cannot see");
    if (bad) return unsafe(bad);
    if (/GIT_ICASE_PATHSPECS|GIT_DIR|GIT_WORK_TREE/.test(cmd) || /GIT_ICASE_PATHSPECS|GIT_DIR|GIT_WORK_TREE/.test(bare)) return unsafe("a git environment variable that changes pathspec matching or the work tree");
    if (after.some((a) => /^--pathspec-from-file/.test(a))) return unsafe("git pathspecs read from a file");
    const specs = targetsOf(after);
    if (sub === "clean" && !specs.length) specs.push(".");
    const at = { cwds };
    for (const spec of specs) {
      if (spec.startsWith(":")) { unsafe("git pathspec magic: " + spec); continue; }
      if (env.exec && spec.includes("{}")) continue;
      const before = hits.length;
      target(spec, at, "git " + sub, env);
      if (hits.length === before && cwds) for (const cwd of cwds) { const h = pathspecHit(spec, cwd, docPaths); if (h) hits.push(h); }
    }
  }

  function find(rest, st, depth) {
    let s = 0; while (s < rest.length && /^-[HLP]$/.test(rest[s])) s++;
    let e = s; while (e < rest.length && !rest[e].startsWith("-") && rest[e] !== "(" && rest[e] !== "!") e++;
    const starts = rest.slice(s, e), exprs = rest.slice(e);
    if (!exprs.some((x) => FIND_ACTION.test(x))) return; // selects only: removes nothing
    const names = [], pathRes = []; let kind = null, execdir = false, execCmd = [];
    for (let i = 0; i < exprs.length && kind === null;) {
      const t = exprs[i];
      if (FIND_ARG.has(t)) {
        const a = exprs[i + 1];
        if (a === undefined || DYNAMIC.test(a)) return unsafe("find " + t + " argument");
        if (t === "-name" || t === "-iname") { try { names.push(segmentRe(a, t === "-iname" ? "i" : "")); } catch { return unsafe("find pattern " + a); } }
        // -path selects by the whole path, where `*` also crosses `/`.
        if (t === "-path" || t === "-ipath" || t === "-wholename") {
          pathRes.push(new RegExp("^" + a.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", t === "-ipath" ? "i" : ""));
        }
        i += 2;
      } else if (FIND_FLAG.has(t)) i++;
      else if (writes && ["!", "-not", "-o", "-or", "(", ")"].includes(t)) i++; // self-protection: the selection is then read as "everything"
      else if (t === "-delete" && i === exprs.length - 1) kind = "delete";
      else if (writes && t === "-delete") { names.length = 0; pathRes.length = 0; kind = "delete"; } // not last: it acts before later tests, so it selects everything
      else if (t === "-exec" || t === "-execdir") {
        let m = i + 1;
        while (m < exprs.length && exprs[m] !== ";" && !(exprs[m] === "+" && exprs[m - 1] === "{}")) m++;
        if (m !== exprs.length - 1) {
          if (!writes || m >= exprs.length) return unsafe("find " + t + " not ending the expression"); // no terminator at all: malformed
          names.length = 0; pathRes.length = 0; // self-protection: later tests cannot be relied on, so everything is selected
        }
        kind = "exec"; execdir = t === "-execdir"; execCmd = exprs.slice(i + 1, m);
      } else return unsafe("find expression " + t + " outside the -name/-type ... -delete|-exec form");
    }
    if (kind === null) return;
    const roots = starts.length ? starts : ["."];
    if (roots.some((r) => DYNAMIC.test(r))) return unsafe("find start path " + roots.join(" "));
    if (!st.cwds) return unsafe("find in a directory the parser cannot resolve");
    let deletes = kind === "delete";
    if (kind === "exec") {
      const exec = { removal: false, mvOnly: true, brace: false };
      const rootDirs = st.cwds.flatMap((d) => roots.map((r) => realResolve(d, r)));
      const cwds = execdir ? [...st.cwds, ...rootDirs] : st.cwds;
      dispatch(execCmd, {}, null, { cwds }, depth, { exec, execdir, roots: execdir ? rootDirs : undefined });
      deletes = exec.removal && (!exec.mvOnly || exec.brace);
    }
    if (deletes) for (const r of roots) for (const cwd of st.cwds) {
      const h = touchesGuarded(r, cwd, docPaths);
      if (h && !findNamesMiss(names, r, cwd, docPaths)) hits.push(h);
      // Self-protection: every existing protected file under this start root that the -name tests select goes with it.
      if (writes) {
        const rootRel = path.relative(realRoot(), realResolve(cwd, r)).split(path.sep).join("/");
        for (const f of existingProtectedFiles()) {
          const under = rootRel === "" || f === rootRel || f.startsWith(rootRel + "/");
          // A negation or an alternative (`!`, `-not`, `-o`) makes the selection unreadable: assume it selects everything.
          const selectsAll = exprs.some((x) => x === "!" || x === "-not" || x === "-o" || x === "-or");
          const selected = selectsAll || ((!names.length || names.some((re) => re.test(path.basename(f)))) && (!pathRes.length || pathRes.some((re) => re.test("./" + f))));
          if (under && selected) hits.push("remove:" + f);
        }
      }
    }
  }
  // The protected files that exist now (relative to the project root): the self-scoped ones, and the never-written
  // ones under .craftsman and .git/hooks, found by walking them (bounded).
  function existingProtectedFiles() {
    const base = realRoot(), out = [];
    for (const name of SELF_SCOPED) if (fs.existsSync(path.join(base, name))) out.push(name);
    for (const rel of [".git/config", ".git/config.worktree"]) if (fs.existsSync(path.join(base, rel))) out.push(rel);
    let budget = 3000;
    const walk = (dirRel, depth) => {
      let entries;
      try { entries = fs.readdirSync(path.join(base, dirRel), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (--budget < 0 || depth > 6) return;
        const rel = dirRel + "/" + e.name;
        if (e.isDirectory() && !e.isSymbolicLink()) walk(rel, depth + 1);
        else if (heldNever(rel)) out.push(rel);
      }
    };
    walk(".craftsman", 0);
    walk(".git/hooks", 0);
    return out;
  }

  // Every word that may be the command is examined: leading wrappers, their
  // options and option values (`env -u find rm`, `sudo -u x rm`, `timeout 5 rm`)
  // are read through, and a candidate that could be an option value does not end
  // the scan. The first word that is none of those is the command; one outside
  // the known-safe list is unsafe when an argument of it names a removal word.
  function dispatch(words, c, prev, st, depth, env) {
    for (let i = 0; i < words.length; i++) {
      const w = words[i], b = path.basename(w), afterOption = i > 0 && words[i - 1].startsWith("-");
      if (CANDIDATES.has(b) || (writes && (WRITE_VERBS.has(b) || OTHER_WRITERS.has(b)))) { dispatchAt(words, i, c, prev, st, depth, env); if (!afterOption) return; continue; }
      if (WRAPPERS.has(b) || w.startsWith("-") || ASSIGNMENT.test(w) || afterOption || /^\d+(?:\.\d+)?[smhd]?$/.test(w)) continue;
      if (b !== "[" && b !== "[[" && GLOB_CHAR.test(b) && globMayBeGit(w)) return unsafe("a globbed command word that may spell git");
      const args = words.slice(i + 1);
      const safe = SAFE_HEADS.has(b) || (b === "node" && args.length > 0 && /(?:^|\/)scripts\/[\w.-]+\.mjs$/.test(args[0]));
      const named = args.find((a) => REMOVAL_WORD.test(a));
      if (!safe && named !== undefined) unsafe("an argument naming a removal word is given to " + b + " (" + named + ")");
      return;
    }
  }

  function dispatchAt(words, k, c, prev, st, depth, env) {
    const verb = path.basename(words[k]), rest = words.slice(k + 1);
    if (RM_LIKE.has(verb)) {
      noteRemoval(verb, rest, env);
      if (env.unseen) return unsafe(verb + " with input the parser cannot see");
      if (writes && verb === "mv") return moveTargets(rest, st, env);
      if (writes && verb === "rsync") return rsyncTargets(rest, st, env);
      for (const t of targetsOf(rest)) target(t, st, verb, env);
    } else if (writes && WRITE_VERBS.has(verb)) writeTargets(verb, rest, st, env);
    else if (writes && OTHER_WRITERS.has(verb)) otherWriters(verb, rest, st, env);
    else if (verb === "git") git(rest, st, env);
    else if (verb === "find") find(rest, st, depth);
    else if (verb === "xargs") {
      let i = 0; while (i < rest.length && rest[i].startsWith("-")) i += XARGS_ARG.has(rest[i]) ? 2 : 1;
      const tail = rest.slice(i);
      if (!tail.length) return; // bare xargs only echoes
      const opts = rest.slice(0, i);
      const feeder = prev && c.sep === "|" ? path.basename(prev.words[0] || "") : "";
      const fed = prev ? prev.words.slice(1) : [];
      // xargs splits on blanks, honours quotes, and -d/-0/-E/-I change what it reads;
      // printf formats and echo escapes build text the parser cannot see.
      const reshaped = opts.some((o) => /^-(?!-)[A-Za-z0-9]*[d0EIi]|^--(?:delimiter|null|eof|replace)/.test(o) || /^-a|^--arg-file/.test(o))
        || fed.some((x) => /['"]/.test(x) || (feeder === "printf" ? /[%\\]/.test(x) : /\\/.test(x)))
        || (feeder === "echo" && fed.some((x) => /^-[A-Za-z]*e/.test(x)));
      const visible = (feeder === "echo" || feeder === "printf") && !c.redirIn && !reshaped;
      const extra = visible ? fed.filter((x) => !x.startsWith("-")).flatMap((x) => x.split(/\s+/)).filter(Boolean) : [];
      dispatch([...tail, ...extra], {}, null, st, depth, { ...env, unseen: !visible });
    } else if (SHELLS.has(verb) || verb === "eval") {
      let body;
      if (verb === "eval") body = rest.join(" ");
      else {
        const found = shellBodyAfter(rest);
        if (!found.c) return unsafe("a shell running a script or input the parser cannot see");
        body = found.body;
        if (body === null) return unsafe("a shell -c without a command");
      }
      analyze(body, fork(st), depth + 1, { exec: env.exec, execdir: env.execdir, roots: env.roots });
    }
  }

  function run(c, prev, st, depth, env) {
    for (const s of c.substs) analyze(s, fork(st), depth + 1, {});
    for (const t of c.redirOut) if (t !== "/dev/null") target(t, st, "redirect", {});
    const w = c.words;
    if (!w.length) return;
    if (ASSIGNMENT.test(w[0])) return unsafe("an environment assignment prefix (" + w[0] + ")");
    if (KEYWORDS.has(w[0])) return unsafe("the shell keyword " + w[0]);
    if (/[$`]/.test(w[0])) return unsafe("a command name the parser cannot resolve");
    const head = path.basename(w[0]);
    if (DECLARERS.has(head) && w.slice(1).some((a) => ASSIGNMENT.test(a))) return unsafe("an assignment given to " + head);
    if (head === "cd" || head === "pushd" || head === "popd") {
      let arg = w.slice(1).find((a) => !a.startsWith("-"));
      if (arg === "~" || arg?.startsWith("~/")) arg = path.join(os.homedir(), arg.slice(1));
      if (head === "popd" || !arg || arg === "-" || DYNAMIC.test(arg)) st.cwds = null;
      else if (st.cwds) st.cwds = [...new Set([...st.cwds, ...st.cwds.map((d) => path.resolve(d, arg))])];
      return;
    }
    if (WRAPPERS.has(head) && w.some((a) => /[$`]/.test(a))) return unsafe("a wrapped command the parser cannot resolve");
    // `env -C`/`sudo -D` change the working directory; `env -S` splits a string into a command.
    let at = st;
    if (WRAPPERS.has(head)) {
      let wrapper = "";
      for (const a of w) {
        const b = path.basename(a);
        if (CANDIDATES.has(b)) break;
        if (b === "env" || b === "sudo") { wrapper = b; continue; }
        if (!a.startsWith("-") || a === "--") continue;
        if (wrapper === "env" && ENV_SPLIT.test(a)) return unsafe("env -S splits a string into a command");
        if ((wrapper === "env" && /^(?:-[A-Za-z]*C|--chdir)/.test(a)) || (wrapper === "sudo" && /^(?:-[A-Za-z]*D|--chdir)/.test(a))) at = { cwds: null };
      }
    }
    dispatch(w, c, prev, at, depth, env);
  }

  function analyze(text, st, depth, env) {
    if (depth > 5) return unsafe("nesting too deep");
    const cmds = tokenize(stripHeredocs(text), unsafe);
    if (cmds) cmds.forEach((c, i) => run(c, cmds[i - 1] || null, st, depth, env));
  }

  analyze(cmd, { cwds: [process.cwd()] }, 0, {});
  return hits;
}

function allowed(entry, candidate) {
  const pattern = entry.replaceAll(path.sep, "/").replace(/^\.\//, "");
  return globToRe(pattern).test(candidate) || globToRe(pattern).test("./" + candidate);
}

function searchRootAllowed(scope, candidate) {
  return scope.some((entry) => {
    const pattern = entry.replaceAll(path.sep, "/").replace(/^\.\//, "");
    return pattern.endsWith("/**") && candidate === pattern.slice(0, -3).replace(/\/$/, "");
  });
}

function scopeViolation(scope, candidates, buckets) {
  return candidates.find((candidate) => !buckets.some((bucket) =>
    scope[bucket].some((entry) => allowed(entry, candidate))
  ));
}

function orchestrationMetadataAllowed(active, candidate) {
  if (candidate === "docs/plans/TRACKER.md" || candidate === active.plan) return true;
  // The authoritative tracker sits in the main checkout, outside a unit's worktree.
  const root = path.resolve(active.project_root || PROJECT_ROOT);
  return path.resolve(root, candidate) === path.join(mainCheckoutRoot(root), "docs", "plans", "TRACKER.md");
}

// The checkout-relative docs/plans/TRACKER.md this absolute path IS, as
// { root, main } — or null when it is any other file.
function trackerTarget(absolute) {
  if (!/(?:^|[\\/])docs[\\/]plans[\\/]TRACKER\.md$/.test(absolute)) return null;
  let dir = path.dirname(absolute);
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  let root;
  try { root = execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return null; }
  const real = path.resolve(fs.realpathSync(dir), path.relative(dir, absolute));
  if (path.relative(root, real).split(path.sep).join("/") !== "docs/plans/TRACKER.md") return null;
  return { root, main: mainCheckoutRoot(root), real };
}

// A generated rollup docs/plans/<slug>/TRACKER.md (ARCH-TRACKER-10), or null.
function rollupTarget(absolute) {
  if (!/(?:^|[\\/])docs[\\/]plans[\\/][^\\/]+[\\/]TRACKER\.md$/.test(absolute)) return null;
  let dir = path.dirname(absolute);
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  try {
    const root = execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const real = path.resolve(fs.realpathSync(dir), path.relative(dir, absolute));
    return /^docs\/plans\/[^/]+\/TRACKER\.md$/.test(path.relative(root, real).split(path.sep).join("/")) ? { root, real } : null;
  } catch { return null; }
}

// The file as it would read after this Write/Edit, or null when the
// edit can't apply (the tool then fails on its own; nothing to guard).
function afterEdit(current) {
  if (tool === "Write") return typeof toolInput.content === "string" ? toolInput.content : null;
  const edits = [toolInput];
  let text = current;
  for (const edit of edits) {
    if (typeof edit?.old_string !== "string" || typeof edit?.new_string !== "string" || !text.includes(edit.old_string)) return null;
    text = edit.replace_all ? text.split(edit.old_string).join(edit.new_string) : text.replace(edit.old_string, () => edit.new_string);
  }
  return text;
}

function projectAllowed(active, candidate) {
  const root = path.resolve(active.project_root || PROJECT_ROOT);
  const absolute = path.resolve(root, candidate);
  let ancestor = absolute;
  while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
  let resolved;
  try { resolved = path.resolve(fs.realpathSync(ancestor), path.relative(ancestor, absolute)); }
  catch { return false; }
  const realRoot = fs.realpathSync(root);
  return resolved === realRoot || resolved.startsWith(realRoot + path.sep);
}

// Is one file-tool call inside the active unit scope? In order: 1. tracker/
// plan-doc reads pass; 2. outside the project root fails; 3. no target fails
// closed; 4. a Glob/Grep rooted under a declared `<dir>/**` passes; 5. else
// every candidate must match its bucket (read+docs, or write).
function scopeVerdict(activeScope, tool, bucket, buckets, candidates) {
  if (bucket === "read" && candidates.length &&
      candidates.every((candidate) => orchestrationMetadataAllowed(activeScope, candidate))) {
    return null; // (1) tracker/plan metadata read
  }
  const projectViolation = candidates.find((candidate) => !projectAllowed(activeScope, candidate));
  if (projectViolation) return projectViolation; // (2) project-boundary violation

  if (!candidates.length) return "(missing target path)"; // (3) no target

  const isSearchTool = bucket === "read" && tool !== "Read";
  if (isSearchTool && searchRootAllowed(buckets.flatMap((name) => activeScope.scope[name]), candidates[0])) {
    return null; // (4) search root itself is a declared `**` allow-list entry
  }
  return scopeViolation(activeScope.scope, candidates, buckets); // (5) per-entry scope check
}

// Active scopes are created by /orchestrate immediately before delegation.
// Once present, this is fail-closed for implementation context: a missing or
// incorrect dependency must trigger re-analysis and an explicit scope refresh.
const activeScope = readScope(input);
const binding = readWorktreeBinding(input, activeScope?.project_root
  ? { root: activeScope.project_root, stateDir: path.join(activeScope.project_root, ".craftsman"), worktreePath: activeScope.worktree_path }
  : null);
const activeRoot = activeScope?.project_root || PROJECT_ROOT;
const activeContext = { root: activeRoot, stateDir: path.join(activeRoot, ".craftsman"), offFlag: path.join(activeRoot, ".craftsman", "off") };
const cfg = loadConfig(activeContext);
if (!safetyEnabled()) process.exit(0); // ARCH-SAFETY-05: CRAFTSMAN_SAFETY=off in the user's environment only
// A sandbox-bypass retry (dangerouslyDisableSandbox) is what auto mode refuses: counted for /craftsman:stats, before any verdict, never judged.
if (tool === "Bash" && toolInput.dangerouslyDisableSandbox === true) logEvent({ ev: "sandbox_bypass", sid: sidOf(input), head: commandHead(command) });
// The doc-write authority and tracker checks belong to the doc side, which follows enabled(): off for
// CRAFTSMAN=off, .craftsman/off, enabled:false, and outside a git repo (ARCH-SAFETY-08). Everything else
// in this file is safety and runs whatever enabled() says.
const docSide = enabled(cfg, activeContext);
const rel = target ? path.relative(activeRoot, target).split(path.sep).join("/") : "";
if (activeScope && ["Read", "Glob", "Grep", "Write", "Edit", "NotebookEdit"].includes(tool) && !(["Read", "Write", "Edit"].includes(tool) && insideScratchRoots(file, activeRoot, input, tool))) { // ARCH-STATE-18: a scratch Read, Write or Edit passes the scope and the ambiguity refusal, a Write that creates the file too (NotebookEdit, Glob and Grep never); the checks below still judge a Write or Edit target
  if (activeScope.scope_ambiguous) {
    process.stderr.write(`craftsman: ${tool} blocked because more than one active project scope matches this session. Activate the intended project scope explicitly before retrying.\n`);
    process.exit(2);
  }
  const bucket = ["Write", "Edit", "NotebookEdit"].includes(tool) ? "write" : "read";
  const candidates = [];
  if (tool === "Read" || bucket === "write") {
    if (file) candidates.push(path.relative(activeRoot, file).split(path.sep).join("/"));
  } else {
    const searchRoot = toolInput.path || ".";
    candidates.push(path.relative(activeRoot, searchRoot).split(path.sep).join("/") || ".");
  }
  const buckets = bucket === "read" ? ["read", "docs"] : ["write"];
  // Read-only access to the plugin's own reference files (never a write).
  const pluginRead = bucket === "read" && insidePluginRoot(tool === "Read" ? file : path.resolve(activeRoot, toolInput.path || "."), activeRoot);
  const violation = pluginRead ? null : scopeVerdict(activeScope, tool, bucket, buckets, candidates);
  if (violation) {
    const message = `craftsman: ${tool} blocked outside active unit scope (${activeScope.unit}). ` +
      `Required target: ${violation}. Stop and re-analyse the unit dependencies; add the exact ` +
      `source/doc path to the plan scope, then refresh it with ` +
      `node "${process.env.CLAUDE_PLUGIN_ROOT || "<plugin-root>"}/scripts/scope.mjs" ` +
      `using the session scope JSON before retrying. Repository-wide searches are forbidden.`;
    logEvent({ ms: Date.now() - T0, ev: "scope_blocked", sid: sidOf(input), tool, unit: activeScope.unit, target: violation });
    process.stderr.write(message + "\n");
    process.exit(2);
  }
}

// ARCH-LAND-05: /auto holds standing git authority (LAND-01) but never a
// destructive one. While its run lasts (autoForceBlock; Phase C ends the marker, auto-force
// keeps the block through Phase C), force pushes (flags or a +refspec), hard resets and forced
// worktree removal are blocked; a plain `git push origin HEAD:main` is not.
// orchestrate-scope-guard.mjs writes the marker at this same (sid) path.
// It runs before every other Bash check, so none can stall it past the timeout.
if (tool === "Bash" && autoForceBlock(sidOf(input))) {
  const destructive = await forceBlocked(command, { ownBranches: ownBranchesOf(binding, activeScope) });
  if (destructive) {
    logEvent({ ms: Date.now() - T0, ev: "auto_force_blocked", sid: sidOf(input), command });
    process.stderr.write(
      `craftsman: ${destructive} is BLOCKED while /craftsman:auto is active (ARCH-LAND-05). Land with a plain ` +
      `push or repo-exec merge; a rejected push or conflict PARKs the unit with a decision for Phase C.\n`
    );
    process.exit(2);
  }
}

// The same rule read by token (shell-words, no new parser): `commit -n` and clustered short flags (`-an`,
// `-nm msg`), abbreviated long flags git accepts (`--no-ver`), `-ccore.hooksPath=...`, `--config-env=`, any
// case of the config key, and every falsy spelling of commit.gpgsign. Only `git [wrappers] [globals] commit|push`
// at command position counts, so a message or an argument that merely holds `-n` does not. A command the lexer
// cannot read with certainty returns false here and meets the text check above and below.
// Options of a wrapper that take a value: the next word is that value, not the wrapped command.
const WRAPPER_VALUE_SHORT = { env: "uCS", sudo: "ugCDhprtUTR", doas: "uC", nice: "n", timeout: "sk", stdbuf: "ioe", ionice: "cnpt", time: "fo", xargs: "adEILnPs" };
const WRAPPER_VALUE_LONG = new Set(["--unset", "--chdir", "--split-string", "--user", "--group", "--host", "--prompt", "--role", "--type", "--other-user", "--chroot", "--signal", "--kill-after"]);
const COMMIT_VALUE_SHORT = new Set(["m", "F", "C", "c", "t"]); // value: the rest of the cluster, else the next word
const COMMIT_ATTACHED_SHORT = new Set(["S", "u"]); // value is attached or absent
const COMMIT_VALUE_LONG = new Set(["--message", "--file", "--author", "--date", "--reuse-message", "--reedit-message", "--template", "--cleanup", "--fixup", "--squash", "--pathspec-from-file", "--trailer"]);
const ASSIGNMENT_WORD = /^[A-Za-z_][A-Za-z0-9_]*=/;
// The index of the first word that is one of `targets`, looking through assignments and the shared WRAPPERS
// (with their options, and the values of those that take one).
function commandWordIndex(words, targets, wrappers = WRAPPERS) {
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (ASSIGNMENT_WORD.test(word)) continue;
    const base = word.split("/").pop();
    if (targets.has(base)) return i;
    if (!wrappers.has(base)) return -1;
    const valued = WRAPPER_VALUE_SHORT[base] || "";
    while (i + 1 < words.length && (words[i + 1].startsWith("-") || /^\d+[smhd]?$/.test(words[i + 1]) || ASSIGNMENT_WORD.test(words[i + 1]))) {
      i++;
      const opt = words[i];
      if ((/^-[A-Za-z]$/.test(opt) && valued.includes(opt[1])) || WRAPPER_VALUE_LONG.has(opt) || (base === "env" && opt.startsWith("--") && !opt.includes("=") && ENV_SPLIT.test(opt))) i++;
    }
  }
  return -1;
}
const GIT_ONLY = new Set(["git"]);
const gitWordIndex = (words) => commandWordIndex(words, GIT_ONLY);
// The one extractor of a shell's command string, from the words AFTER the shell: `sh|bash|zsh|dash|ksh
// [options] -c [options] [--] <body>`. A cluster holding c (-c, -lc, -ec) sets `c`; -o/+o/-O/+O take a value;
// the first operand is the body when -c was given, else a script the parser cannot see. Both the bypass
// check and the removal analysis read shell bodies through here.
function shellBodyAfter(rest) {
  let c = false;
  for (let j = 0; j < rest.length; j++) {
    const word = rest[j];
    if (word === "--") return { c, body: c ? rest[j + 1] ?? null : null };
    if (!/^[-+]/.test(word)) return { c, body: c ? word : null };
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(word)) c = true;
    if (word === "-o" || word === "+o" || word === "-O" || word === "+O") j++;
  }
  return { c, body: null };
}
// The body of `sh -c '<body>'` (any wrapper before the shell), else null.
function shellBody(words) {
  const at = commandWordIndex(words, SHELLS);
  return at < 0 ? null : shellBodyAfter(words.slice(at + 1)).body;
}
const SKIP_SUBCOMMANDS = new Set(["commit", "push", "merge", "rebase", "am", "cherry-pick"]);
const HOOK_ENV = /\bGIT_CONFIG_(?:KEY_\d+|PARAMETERS)=\S*?(?:core\.hookspath|commit\.gpgsign|include\.path|includeif\.\S*?\.path)/i;
// A config file git is told to read instead of (or besides) the usual ones can set core.hooksPath without the command
// naming it. /dev/null (or nothing) reads as an empty file, which sets nothing.
const HOME_ASSIGN = /^(?:HOME|XDG_CONFIG_HOME)=(?!\/dev\/null$)(?=.)/;
// `read HOME`, `printf -v HOME x`, `mapfile HOME`, `getopts o HOME` set a variable without any `NAME=` word. The value is not known,
// so it counts as set (a `read` of /dev/null is refused too).
const HOME_SETTER = /^(?:read|mapfile|readarray|getopts|printf)$/;
const setsHomeByName = (words) => HOME_SETTER.test(words[0]) && (words[0] !== "printf" || words.includes("-v")) && words.some((w) => w === "HOME" || w === "XDG_CONFIG_HOME");
// The names the authority scripts and the state paths trust. A command sets one by assignment (`NAME=`, `${NAME:=}`, a program's `.NAME =`
// or `[NAME] =`), by a builtin that takes the name (`read NAME`, `printf -v NAME`, `declare/export NAME`, `env NAME=`), or by naming it in a
// variable for a later `"$X=value"`. A `$NAME` or `${NAME}` expansion, `printenv NAME` and a comparison set nothing.
const SAFETY_VARS = "CLAUDE_CODE_SESSION_ID|CLAUDE_PROJECT_DIR|CRAFTSMAN_SAFETY";
const SETS_SAFETY_VAR = [
  new RegExp(`(?<![\\w$])(?:${SAFETY_VARS})\\+?=|[.\\[](?:${SAFETY_VARS})\\]?[ \\t]*\\+?=(?!=)`),
  new RegExp(`\\$\\{(?:${SAFETY_VARS}):?=`),
  new RegExp(`(?:^|[\\s;&|(])\\w+\\+?=(?:${SAFETY_VARS})(?!\\w)`),
  new RegExp(`\\b(?:read|mapfile|readarray|getopts|declare|typeset|export|readonly|local|env|printf\\s+-v)\\b[^;&|\\n]*(?<![\\w\${])(?:${SAFETY_VARS})\\b`),
];
const CONFIG_FILE_ENV = /\bGIT_CONFIG(?:_GLOBAL|_SYSTEM)?=(?!\/dev\/null(?:[\s"';&|)]|$))(?=\S)/;
// `include.path` and `includeIf.<condition>.path` pull in another config file (key lowercased).
const isIncludeKey = (key) => key === "include.path" || /^includeif\..*\.path$/.test(key);
// `git config` that points hooks elsewhere, or defines an alias that itself skips them.
function configBypasses(args) {
  if (args.some((a) => /^(?:--get\S*|--unset\S*|--list|-l|--remove-section|--rename-section)$/.test(a))) return false;
  const operands = [];
  for (let k = 0; k < args.length; k++) {
    if (["-f", "--file", "--blob", "--type", "--default"].includes(args[k])) k++;
    else if (!args[k].startsWith("-")) operands.push(args[k]);
  }
  // git 2.46+ subcommands: `git config set <key> <value>` writes like the old form; get, unset, list and edit do not set one.
  // (A config key always holds a dot, so these words are never a key.)
  if (["get", "unset", "list", "edit", "rename-section", "remove-section"].includes(operands[0])) return false;
  if (operands[0] === "set") operands.shift();
  const key = (operands[0] ?? "").toLowerCase();
  const value = operands.slice(1).join(" ");
  if (key === "core.hookspath" || isIncludeKey(key)) return true;
  if (key.startsWith("alias.") && value) return bypassesHooks("git " + value, 1) || bypassesHooks(value.replace(/^!/, ""), 1);
  return false;
}
function bypassesHooks(text, depth = 0) {
  if (depth > 3) return true; // nesting this deep is not a commit
  // The key text can be quote-split (`core.hoo""ksPath`), so the regex also reads the text with its quotes removed.
  if (HOOK_ENV.test(text) || HOOK_ENV.test(text.replace(/['"\\]/g, ""))) return true;
  const configFileEnv = CONFIG_FILE_ENV.test(text);
  let segments;
  try { segments = shellSegments(text); } catch { return false; }
  let homeSet = false; // HOME or XDG_CONFIG_HOME set (exported or assigned) earlier in this command
  for (const words of segments) {
    if (words.includes(UNEXPANDED)) continue;
    const body = shellBody(words);
    if (body !== null && bypassesHooks(body, depth + 1)) return true;
    if ((words.length && words.every((w) => ASSIGNMENT_WORD.test(w)) || ["export", "declare", "typeset", "readonly"].includes(words[0])) && words.some((w) => HOME_ASSIGN.test(w)) || setsHomeByName(words)) homeSet = true;
    const at = gitWordIndex(words);
    if (at < 0) continue;
    const configs = [];
    let i = at + 1;
    for (; i < words.length; i++) {
      const word = words[i];
      if (word === "-c" || word === "--config-env") configs.push(words[++i] ?? "");
      else if (word.startsWith("--config-env=")) configs.push(word.slice("--config-env=".length));
      else if (word.startsWith("-c") && !word.startsWith("--")) configs.push(word.slice(2));
      else if (["-C", "--git-dir", "--work-tree", "--namespace", "--super-prefix"].includes(word)) i++;
      else if (!word.startsWith("-")) break;
    }
    const sub = words[i];
    if (sub === "config" && configBypasses(words.slice(i + 1))) return true;
    // `-c alias.X=<value>` defines the alias for this one command, like `git config alias.X <value>`.
    for (const config of configs) {
      const eq = config.indexOf("=");
      if (eq > 0 && /^alias\./i.test(config) && config.length > eq + 1) {
        const value = config.slice(eq + 1);
        if (bypassesHooks("git " + value, depth + 1) || bypassesHooks(value.replace(/^!/, ""), depth + 1)) return true;
      }
    }
    // The subcommands that run commit-msg, pre-commit-style hooks and take the skip flag.
    if (!SKIP_SUBCOMMANDS.has(sub)) continue;
    if (configFileEnv) return true; // GIT_CONFIG[_GLOBAL|_SYSTEM]=<file> with a hook-running subcommand
    // HOME / XDG_CONFIG_HOME pointing anywhere but /dev/null makes git read a config the command (or an earlier one) can write.
    if (homeSet || words.slice(0, at).some((w) => HOME_ASSIGN.test(w))) return true;
    for (const config of configs) {
      const eq = config.indexOf("=");
      const key = (eq < 0 ? config : config.slice(0, eq)).toLowerCase();
      const value = eq < 0 ? "" : config.slice(eq + 1).toLowerCase();
      if (key === "core.hookspath" || isIncludeKey(key) || (key === "commit.gpgsign" && ["false", "no", "off", "0"].includes(value))) return true;
    }
    const rest = words.slice(i + 1);
    for (let j = 0; j < rest.length; j++) {
      const word = rest[j];
      if (word === "--") break;
      if (word.startsWith("--")) {
        const name = word.split("=")[0];
        if (name.length >= 6 && "--no-verify".startsWith(name)) return true;
        if (name.length >= 6 && "--no-gpg-sign".startsWith(name)) return true;
        if (COMMIT_VALUE_LONG.has(word)) j++;
      } else if (sub === "commit" && /^-[A-Za-z]/.test(word)) {
        const cluster = word.slice(1);
        for (let k = 0; k < cluster.length; k++) {
          if (cluster[k] === "n") return true;
          if (COMMIT_VALUE_SHORT.has(cluster[k])) { if (k === cluster.length - 1) j++; break; }
          if (COMMIT_ATTACHED_SHORT.has(cluster[k])) break;
        }
      }
    }
  }
  return false;
}

// A hook rejection is fixed, never bypassed (--no-verify is forbidden):
// unconditional, for every commit/push with or without a worktree binding.
// The flag test is linear; the commit/push one retries per `git`, so only a
// command under 16 KB reaches it — a larger one with a bypass flag is blocked.
if (tool === "Bash" && ((/--no-verify\b|--no-gpg-sign\b|-c\s+commit\.gpgsign=false|-c\s+core\.hooksPath=/.test(command)
    && (command.length > 16384 || /\bgit\s+(?:-[A-Za-z]+(?:=\S+|\s+[^-\s]\S*)?\s+)*(?:commit|push)\b/.test(command)))
    || (command.length <= 16384 && bypassesHooks(command)))) {
  logEvent({ ms: Date.now() - T0, ev: "verify_bypass_blocked", sid: sidOf(input), command });
  process.stderr.write(
    `craftsman: Git commit/push hook bypass BLOCKED (--no-verify, commit -n, --no-gpg-sign, gpgsign=false / ` +
    `core.hooksPath override). Fix the underlying hook failure instead of skipping it — this is a ` +
    `hard rule, not a suggestion.\n`
  );
  process.exit(2);
}

// Where each mutating `git` of a command runs, proven from the text: the directory the command starts in, the
// chained `cd`/`pushd` before it (joined only by `&&`, `;` or a newline), then each `-C`. Returns { dirs } or
// { why }: anything it cannot prove (a variable, `~`, a subshell, a group, `&`, `|`, `popd`, a missing path) blocks.
// A `cd` counts only when it provably ran in this shell: not before `||`, `|` or `&`, and not when an earlier command of
// its `&&` chain may have skipped it before a `;` or newline. Wrappers (`env`, `sudo`, `xargs` ...) are looked through;
// `eval`, `source`, `.`, `builtin cd` and `sh -c` are not resolved: with a mutating git verb in the text they block.
const GIT_RESERVED = new Set(["{", "}", "if", "then", "else", "elif", "fi", "do", "done", "while", "until", "for", "case", "esac", "function", "!"]);
const CHAINED = new Set([null, "&&", ";", "\n"]);
const GIT_WRAPPERS = new Set([...WRAPPERS, "xargs"]);
const CD_WORDS = new Set(["cd", "pushd", "popd"]);
const UNRESOLVED_HEADS = new Set(["eval", "source", "."]);
const MUTATING_VERBS = new Set(["add", "apply", "checkout", "clean", "commit", "merge", "mv", "rebase", "revert", "rm", "restore", "reset", "stash", "switch", "cherry-pick", "push"]);
const NAMES_MUTATION_RE = /\bgit\b[\s\S]*?(?:\b(?:add|apply|checkout|clean|commit|merge|mv|rebase|revert|rm|restore|reset|stash|switch|cherry-pick|push)\b|\bbranch\s+-[dD]\b|\bworktree\s+(?:remove|move|prune)\b)/;
// The raw text or the text with its quotes and backslashes removed (`g''it`, `"git"`) names a git mutation.
const namesMutation = (t) => NAMES_MUTATION_RE.test(t) || NAMES_MUTATION_RE.test(t.replace(/['"\\]/g, ""));
const ENV_ONLY = new Set(["env"]);
const GIT_VALUED_LONG = new Set(["--git-dir", "--work-tree", "--namespace", "--config-env", "--attr-source", "--super-prefix", "--exec-path"]);
const GIT_FLAG_LONG = new Set(["--no-pager", "--paginate", "--bare", "--no-replace-objects", "--literal-pathspecs", "--glob-pathspecs", "--noglob-pathspecs", "--icase-pathspecs", "--no-optional-locks", "--no-lazy-fetch", "--html-path", "--man-path", "--info-path", "--version", "--help"]);
const GROUP_OPEN = new Set(["if", "for", "while", "until", "case", "{"]);
const GROUP_CLOSE = new Set(["fi", "done", "esac", "}"]);
// A command that names a git mutation passes only when its git call is found and resolved; these hide or redirect one:
// a dynamic command word, an unknown wrapper before a `git` word, `env -S`, and any GIT_* assignment.
function unresolvedConstruct(words, all) {
  const gitAt = commandWordIndex(words, GIT_ONLY, GIT_WRAPPERS);
  if (all.slice(0, all.length - words.length + (gitAt < 0 ? words.length : gitAt)).some((w) => /^GIT_[A-Z_]*=/.test(w))) return "a GIT_* variable moves the repository";
  if (/[$`]/.test(words[0])) return "a command word that is not literal";
  if (gitAt < 0 && words.slice(1).some((w) => w.split("/").pop() === "git")) return `"${words[0]}" is an unknown wrapper before git`;
  const envAt = commandWordIndex(words, ENV_ONLY, GIT_WRAPPERS);
  if (envAt >= 0) {
    for (let j = envAt + 1; j < words.length && (words[j].startsWith("-") || ASSIGNMENT_WORD.test(words[j])); j++) {
      if (ENV_SPLIT.test(words[j])) return "env -S runs a command string";
    }
  }
  return "";
}
function gitTargets(text, start) {
  let why = "";
  const cmds = tokenize(stripHeredocs(text), (w) => { why = w; });
  if (!cmds) return { why: why || "unparsable command", unparsed: true };
  const dynamic = (w) => /[$`~*?\[{]/.test(w);
  const dirs = [];
  let dir = start;
  let cdInChain = false, softCd = false, reserved = false, depth = 0;
  const stat = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
  const named = namesMutation(text);
  for (let n = 0; n < cmds.length; n++) {
    const cmd = cmds[n];
    if (cmd.sep === ";" || cmd.sep === "\n") { if (softCd) dir = null; softCd = false; cdInChain = false; }
    else if ((cmd.sep === "||" || cmd.sep === "|" || cmd.sep === "&") && cdInChain) dir = null;
    if (cmd.substs.some((x) => mutatesGit(x))) return { why: "a git mutation inside a substitution" };
    let words = [...cmd.words];
    for (;;) {
      if (words.length && ASSIGNMENT_WORD.test(words[0])) words.shift();
      else if (words.length && GIT_RESERVED.has(words[0])) {
        const w = words.shift();
        reserved = true;
        if (GROUP_OPEN.has(w)) depth++;
        else if (GROUP_CLOSE.has(w) && --depth <= 0) { depth = 0; reserved = false; } // a closed construct no longer taints a later `cd W && git …`
      }
      else break;
    }
    if (!words.length) continue;
    const shellAt = commandWordIndex(words, SHELLS, GIT_WRAPPERS);
    if (named) {
      const why = unresolvedConstruct(words, cmd.words);
      if (why) return { why };
    }
    if (named && (UNRESOLVED_HEADS.has(words[0]) || commandWordIndex(words, CD_WORDS, GIT_WRAPPERS) > 0 || (shellAt >= 0 && shellBodyAfter(words.slice(shellAt + 1)).c))) {
      return { why: `"${words[0]}" cannot be resolved to a directory` };
    }
    const chained = CHAINED.has(cmd.sep);
    if (words[0] === "cd" || words[0] === "pushd") {
      const after = n + 1 < cmds.length ? cmds[n + 1].sep : "";
      if (!chained || reserved || after === "||" || after === "|" || after === "&") { dir = null; cdInChain = true; continue; }
      if (cmd.sep === "&&") softCd = true;
      cdInChain = true;
      const arg = words.length === 2 ? words[1] : null;
      if (dir === null || arg === null || arg === "-" || arg.startsWith("-") || dynamic(arg)) { dir = null; continue; }
      const next = realResolve(dir, arg);
      dir = stat(next) ? next : null;
      continue;
    }
    if (words[0] === "popd") { dir = null; continue; }
    const gitAt = commandWordIndex(words, GIT_ONLY, GIT_WRAPPERS);
    if (gitAt < 0) {
      continue;
    }
    const lead = words.slice(0, gitAt);
    words = words.slice(gitAt);
    let at = dir, i = 1, unknown = false;
    // a wrapper that changes directory (`env -C`, `sudo -D`, `--chdir`) moves the call somewhere unproven
    if (lead.some((w) => /^(?:-[CDR]|--chdir|--chroot)/.test(w))) at = null;
    for (; i < words.length && words[i].startsWith("-"); i++) {
      const name = words[i].split("=")[0];
      if (words[i] === "-C") {
        const arg = words[++i];
        if (at === null || arg === undefined || dynamic(arg)) { at = null; continue; }
        const next = realResolve(at, arg);
        at = stat(next) ? next : null;
      } else if (words[i] === "-c") i++;
      else if (GIT_VALUED_LONG.has(name)) { if (!words[i].includes("=")) i++; }
      else if (words[i].startsWith("--") && !GIT_FLAG_LONG.has(name)) unknown = true;
    }
    if (unknown && words.slice(i).some((w) => MUTATING_VERBS.has(w))) return { why: "an unknown git option before a mutating verb" };
    const sub = words[i];
    const mutating = mutatesGit(["git", sub ?? ""].join(" ")) || (sub === "branch" && /^-[dD]$/.test(words[i + 1] ?? "")) || (sub === "worktree" && /^(remove|move|prune)$/.test(words[i + 1] ?? ""));
    if (!mutating) continue;
    if (!chained) return { why: "a mutating git call joined by & or |" };
    if (at === null) return { why: "a git directory that cannot be proven" };
    dirs.push(at);
  }
  return { dirs };
}

if (tool === "Bash" && binding && namesMutation(command)) {
  const rawMutation = mutatesGit(command);
  const res = gitTargets(command, realDir(process.cwd()));
  // Named, it passes only when proven: unparsed or unresolved blocks; else the calls found must all resolve to the worktree.
  if (rawMutation || res.dirs?.length || res.why || (usesAlternateGitRoot(command) && namesMutation(command))) {
    const gitOut = (cwd, args) => { try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
    let realWorktree = null;
    try { realWorktree = fs.realpathSync(path.resolve(binding.worktree_path)); } catch {}
    let target = null, bad = !!res.why || !res.dirs.length || realWorktree === null || usesAlternateGitRoot(command);
    if (!bad) {
      for (const d of res.dirs) {
        target = d;
        let top = "";
        try { top = fs.realpathSync(gitOut(d, ["rev-parse", "--show-toplevel"])); } catch {}
        if (!top || top !== realWorktree) { bad = true; break; }
      }
    }
    if (bad) {
      logEvent({ ms: Date.now() - T0, ev: "git_guard_blocked", sid: sidOf(input), unit: binding.unit, command, target });
      process.stderr.write(
        `craftsman: Git mutation blocked outside the active worktree (${binding.worktree_path}). ` +
        `Run each git call in it: \`git -C ${binding.worktree_path} …\`, or \`cd ${binding.worktree_path} && git …\` in the same command.\n`
      );
      process.exit(2);
    }
    const branch = gitOut(target, ["branch", "--show-current"]);
    if (!branch || branch !== binding.branch) {
      logEvent({ ms: Date.now() - T0, ev: "git_guard_blocked", sid: sidOf(input), unit: binding.unit, command, branch, target });
      process.stderr.write(
        `craftsman: Git mutation blocked because the active worktree is on branch "${branch || "(detached)"}", ` +
        `not the bound branch "${binding.branch}".\n`
      );
      process.exit(2);
    }
  }
}

const pluginReadOnly = ["Read", "Glob", "Grep"].includes(tool) && insidePluginRoot(tool === "Read" ? file : path.resolve(activeRoot, toolInput.path || "."), activeRoot);
if (!activeScope && !pluginReadOnly && scopeRequired(input) && ["Read", "Glob", "Grep", "Write", "Edit", "NotebookEdit"].includes(tool)) {
  process.stderr.write(
    `craftsman: ${tool} blocked because this session requires an active unit scope. ` +
    `Re-analyse the unit boundary, activate scripts/scope.mjs with the exact read/docs/write ` +
    `manifest, then retry.\n`
  );
  process.exit(2);
}

// ARCH-SAFETY-05: a tool call cannot switch the guards off. Token matching only; anything the parser
// cannot read stays with the sandbox. "never" paths are written by craftsman's own scripts, never by a
// tool call. "scoped" paths can be edited by a unit whose scope manifest (made by /orchestrate) names them.
const selfKind = (relPath) => {
  const r = String(relPath).replace(/^\.\//, "");
  const lower = r.toLowerCase(); // a case-insensitive filesystem reaches `.Claude` as `.claude`
  if (SELF_NEVER.some((p) => globToRe(p.toLowerCase()).test(lower))) return "never";
  return SELF_SCOPED.some((p) => lower === p || lower.endsWith("/" + p)) ? "scoped" : null;
};
const scopeNames = (relPath) => (activeScope?.scope?.write || []).some((entry) => allowed(entry, String(relPath).replace(/^\.\//, "")));
function safetyKeysChanged(current, next, relPath) {
  // An edit that cannot be computed fails on its own, except a notebook edit: it has no after-state to compare.
  if (next === null) return tool === "NotebookEdit";
  let after;
  try { after = JSON.parse(next); } catch { return true; } // a result that is not JSON cannot be shown safe
  let before = {};
  try { before = JSON.parse(current); } catch { /* an unreadable current file counts as empty */ }
  return JSON.stringify(safetyProjection(relPath, before)) !== JSON.stringify(safetyProjection(relPath, after));
}
function denySelfDisable(what, advice, extra) {
  logEvent({ ms: Date.now() - T0, ev: "selfguard", sid: sidOf(input), what, result: "blocked", ...extra });
  process.stderr.write(
    `craftsman: ${what} is blocked: ` +
    (advice || `craftsman's own guards cannot be switched off or rewritten by a tool call. ` +
    `Ask the user to make this change themselves, or run the craftsman command that owns it.`) + `\n`
  );
  process.exit(2);
}
if (tool === "Bash" && command) {
  // A quoted-delimiter heredoc body fed to cat or tee, or to node or python with no NODE_E_LIVE-like word, is inert (blankInertHeredocs); the link check and the bypass scan below read what is left.
  const NODE_E_LIVE = /require|import|process|spawn|exec|eval|Function|child|constructor|globalThis|Reflect|\bfs\b/;
  const live = blankInertHeredocs(command, NODE_E_LIVE);
  // A link into the state directory would let a later Write reach it under another name. This cheap text check runs first: the parser below can need seconds for a long command, and the hook has a timeout.
  if (linksIntoState(live)) denySelfDisable("a command that links into .craftsman");
  // Both gates are derived from lib/self-protect.mjs (the writer verbs, the never-written paths), so they cannot drift.
  const verb = WRITER_AT_COMMAND.test(command) || new RegExp(INPLACE_TEXT).test(command.includes("\\") ? command : blankProse(command)) || new RegExp(INPLACE_TEXT).test(emptyQuoted(command)) || SED_W_TEXT.test(command); // blankProse does not read escaped quotes: with a backslash, test the raw text (fail closed)
  const never = NEVER_TEXT.test(command);
  const sedW = SED_W_TEXT.test(command);
  const scopedMentioned = SELF_SCOPED.filter((name) => new RegExp(`(?:^|[\\s"'=/${sedW ? "wW" : ""}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`, "i").test(command));
  const allHits = removedDocs(command, [...SELF_NEVER, ...SELF_SCOPED, ...SELF_SCOPED.map((p) => "**/" + p)], { writes: true });
  const concrete = allHits.filter((h) => !h.startsWith("(")).map((h) => h.replace(/^redirect:/, ""));
  // A "(...)" hit means the parser gave up on part of the command (a subshell, a construct it cannot read): what it
  // writes is unknown. Fail closed when such a command can write and also names craftsman state.
  const bare = command.replace(/['"\\]/g, ""), unreadable = allHits.find((h) => h.startsWith("("));
  // ARCH-SAFETY-21: the event holds the parser's reason, the first condition that made it a write, and the command head; never the command text.
  const wrote = command.includes(">") ? "redirect" : WRITE_TEXT.test(bare) ? (unreadable ? writerKind(bare) : "writer-word") : WRITE_ANY_TEXT.test(bare) ? "removal-word" : "";
  if (unreadable && wrote && namesProtected(command)) {
    denySelfDisable("a command the guard cannot read that writes and names craftsman state", undefined, { reason: unreadableReason(unreadable), wrote, head: commandHead(command) });
  }
  if (never && verb) denySelfDisable("a command that writes a craftsman grant, marker or off flag");
  for (const hit of concrete) {
    if (hit === ".craftsman (link)") denySelfDisable("a command that links into .craftsman");
    if (hit === LINKED_STATE_HIT) denySelfDisable("a command that links a directory or a glob that holds .craftsman state", "link the files you need by name: the project root, the main checkout, the git dir and a glob that can name .craftsman or .git each hold craftsman state, and a link is a second name for every file in it.");
    if (hit === GITFILE_HIT) denySelfDisable("a command that writes, replaces or moves a .git file, which tells git where the repository is");
    if (hit.startsWith("remove:")) {
      // A removed or moved path takes everything under it along: a directory that holds craftsman state is as
      // protected as the state. Scoped files (hooks.json, the config, the settings) may go when a unit scope names them.
      const gone = hit.slice(7);
      if (heldNever(gone)) denySelfDisable(`a command that removes or moves ${gone}, which holds craftsman state`);
      const unscoped = heldScoped(gone).filter((name) => !scopeNames(name));
      if (unscoped.length) denySelfDisable(`a command that removes or moves ${gone}, which holds ${unscoped.join(", ")}`);
      continue;
    }
    const kind = selfKind(hit);
    if (kind === "never") denySelfDisable(`a command that writes ${hit}`);
    if (kind === "scoped" && !scopeNames(hit)) denySelfDisable(`a command that writes ${hit}`);
  }
  if (verb) for (const name of scopedMentioned) if (!scopeNames(name)) denySelfDisable(`a command that writes ${name}`);
  // The scripts that grant doc authority or flip the gates run only after the command that owns them.
  // Every `node … <name>.mjs` invocation counts, whatever node options precede it; `node --check` only parses.
  // Read from the text with its quotes removed, so `tog""gle.mjs` is `toggle.mjs`, and with each backslash-newline joined as well, as bash reads it.
  const unquotedOf = (t) => (t.includes("\\\n") ? t + "\n" + t.replace(/\\\n/g, "") : t).replace(/['"\\]/g, "");
  const unquoted = unquotedOf(command);
  const invocations = (name) => [...unquoted.matchAll(new RegExp(`\\bnode\\b([^;&|\\n]*?)[^\\s;&|]*\\b${name}\\.mjs(?:[ \\t]+([^\\s;&|)]*))?`, "g"))]
    .filter((m) => !/(?:^|\s)(?:--check|-c)(?=\s|$)/.test(m[1]))
    .map((m) => m[2] || "");
  // The authority scripts trust CLAUDE_CODE_SESSION_ID (and the state paths CLAUDE_PROJECT_DIR) from the environment, so a
  // command that sets either could borrow another session's record or point the state somewhere else.
  // CRAFTSMAN_SAFETY is read by SessionStart from the user's environment, so a command that sets it gains nothing there; it is
  // refused anyway so no script ever sees a spoofed one. A plain mention (`"$NAME"`, `printenv NAME`, a comparison) sets nothing.
  // A quoted grep/printf/echo argument (blankProse) or a plain `node -e '<code>'` literal that names `NAME=` assigns nothing; any text
  // that could run it (pipe, redirect, substitution, eval, a node body that can spawn or load) is read as it stands.
  const NODE_E_LITERAL = /(\bnode\s+(?:-e|-p|--eval|--print)\s+)'([^']*)'/g;
  const inertNodeE = (text) => /[|>`<]|\$\(|\b(?:eval|source)\b/.test(text) ? text
    : text.replace(NODE_E_LITERAL, (all, head, body) => NODE_E_LIVE.test(body) ? all : head + "'x'");
  // The bypass scan reads the command with those inert heredoc bodies left out (live, above).
  const safetyText = live.includes("\\") ? unquotedOf(live) : inertNodeE(blankProse(live)).replace(/['"\\]/g, "");
  if (SETS_SAFETY_VAR.some((re) => re.test(unquoted) && re.test(safetyText))) {
    denySelfDisable("a command that sets CLAUDE_CODE_SESSION_ID, CLAUDE_PROJECT_DIR or CRAFTSMAN_SAFETY, which the authority scripts and the state paths trust");
  }
  if (invocations("goal-token").length && !commandInvoked(sidOf(input), ["instruction", "auto"], { context: { stateDir: STATE_DIR } })) {
    denySelfDisable("goal-token.mjs outside /craftsman:instruction or /craftsman:auto");
  }
  // auto-end.mjs ends the run's marker (clearAutoMarker), which removes the runner grants and the tracker origin refusal;
  // the copy it leaves in auto-force keeps the force block (autoForceBlock, scripts/lib/core.mjs:406).
  // So only root may run it, after /craftsman:auto and outside any unit (ARCH-AUTO-10).
  // Stated limit (ARCH-SAFETY-19): this reads the command text only, so another spelling (`nodejs`) or a direct import
  // of core.mjs's clearAutoMarker is not caught.
  if (invocations("auto-end").length) {
    const inUnit = readWorktreeBindings(input).some((b) => b?.worktree_path && fs.existsSync(b.worktree_path)) || activeScopes(input).some((scope) => scope.worktree_path);
    if (typeof input.agent_id === "string" && input.agent_id.trim()) denySelfDisable("auto-end.mjs from a subagent");
    if (inUnit) denySelfDisable("auto-end.mjs under a live unit worktree binding or scope");
    if (!commandInvoked(sidOf(input), ["auto"], { context: { stateDir: STATE_DIR } })) denySelfDisable("auto-end.mjs outside /craftsman:auto");
  }
  if (invocations("doc-write").some((arg) => arg !== "off") && !commandInvoked(sidOf(input), DOC_WRITER_COMMANDS, { context: { stateDir: STATE_DIR } })) {
    denySelfDisable("doc-write.mjs on outside /craftsman:plan, /craftsman:orchestrate, /craftsman:sync-docs, /craftsman:idea, /craftsman:architect or /craftsman:builtin-check");
  }
  if (invocations("toggle").some((arg) => arg !== "on") && !commandInvoked(sidOf(input), ["toggle"], { context: { stateDir: STATE_DIR }, via: "prompt" })) {
    denySelfDisable("toggle.mjs off unless the user typed /craftsman:toggle");
  }
  // Allowed so far; each script the command runs gets its one-shot nonce, but only once every later check has passed.
  if (invocations("goal-token").length) pendingNonces.push("goal-token");
  if (invocations("doc-write").some((arg) => arg !== "off")) pendingNonces.push("doc-write");
  if (invocations("toggle").some((arg) => arg !== "on")) pendingNonces.push("toggle");
}

// What a doc-guard refusal tells the model to do. A session that already ran a doc-writing command only lacks the grant
// (it lapsed or was never taken), so the redirect to /craftsman:plan would send it round in a circle: lead with the re-grant.
// A session with a live unit scope (worktree_path set) is an implementer: its doc-writer record is the root's, so the re-grant
// is not its to run and the /craftsman:plan redirect stays.
// Text only: the allow/deny decision and the exit code are not read from here (ARCH-STATE-16).
function docGuardAdvice(sid, kind) {
  const grant = `node "\${CLAUDE_PLUGIN_ROOT}/scripts/doc-write.mjs" on`;
  const inUnit = activeScopes(input).some((scope) => scope.worktree_path);
  if (!inUnit && commandInvoked(sid, DOC_WRITER_COMMANDS, { context: { stateDir: STATE_DIR } }))
    return `this session already ran a doc-writing command; re-grant with: ${grant}`;
  return kind === "write"
    ? `Do NOT write it directly. Hand the change to /craftsman:plan (plan docs + tracker rows) — or whichever command this repo's config designates for this path. If you ARE that command, first run: ${grant}`
    : `Hand the change to /craftsman:plan, or if you ARE that command, first run: ${grant}`;
}

// Deleting a guarded doc is a write: `rm` / `git rm` (also chained) needs the grant.
if (tool === "Bash" && command && docSide && cfg.docWriteGuard?.enabled !== false) {
  const docPaths = cfg.docWriteGuard?.docPaths || ["docs/**"];
  const hit = removedDocs(command, docPaths);
  if (hit.length && !hasDocWriteGrant({ sid: sidOf(input), claim: true }, { ...activeContext, grantStateDir: STATE_DIR })) {
    logEvent({ ms: Date.now() - T0, ev: "docguard", file: hit[0], sid: sidOf(input), result: "blocked" });
    const first = hit[0], ask = docGuardAdvice(sidOf(input), "ask") + "\n";
    process.stderr.write(
      first.startsWith("(redirect target the parser cannot resolve")
        ? `craftsman: this command holds a removal word and redirects to a target the guard cannot resolve ${first}; ` +
          `without doc-write authority it is blocked. Redirect to a literal path, or: ${ask}`
      : first.startsWith("(")
        ? `craftsman: this command holds a removal word and the guard cannot prove it safe ${first}; ` +
          `without doc-write authority it is blocked. Rewrite it with literal targets, or: ${ask}`
        : first.startsWith("redirect:")
          ? `craftsman: this command writes with a redirect (>) to "${first.slice(9)}", which matches this repo's guarded ` +
            `doc path(s) (docWriteGuard.docPaths); writing it needs doc-write authority. ${ask}`
          : `craftsman: "${first}" matches this repo's guarded doc path(s) (docWriteGuard.docPaths); ` +
            `removing it with rm / git rm needs doc-write authority. ${ask}`
    );
    process.exit(2);
  }
}
if (tool === "Bash" && command) await worktreeDeleteVerdictGate(); // ARCH-SAFETY-18: after the self-protection scan and the /auto force block; the gate is below the last cited range
// The permission prompt that can still follow is not covered; the nonce expires after 60 seconds.
for (const name of pendingNonces) mintNonce(sidOf(input), name, { context: { stateDir: STATE_DIR } });
if (!file) process.exit(0); // no file: nothing to time or log

if (["Write", "Edit", "NotebookEdit"].includes(tool)) {
  // The target by its real path too: a symlinked directory (`cs -> .craftsman/sessions`) is the same file.
  const realTarget = path.relative(realRoot(), realResolve(activeRoot, file)).split(path.sep).join("/");
  const kinds = [selfKind(rel), selfKind(realTarget), mainStateRel(realResolve(activeRoot, file)) ? "never" : null];
  if (kinds.includes("never")) denySelfDisable(`writing ${rel}`);
  // A regular file named .git (a gitfile) says where the repository is; judged by its real path, so a symlink to one is the same file (the Bash writers are judged by target()).
  if (isGitFile(realResolve(activeRoot, file))) denySelfDisable(`writing ${rel}, a file that tells git where the repository is`);
  // The exemption is for a scope that names the file itself (by its real path); a name that only reaches it through a
  // symlink the session made does not count. hooks.json is judged by both spellings of its path.
  if (kinds.includes("scoped") && !scopeNames(realTarget)) {
    if ([rel, realTarget].some((p) => p.toLowerCase().endsWith("hooks/hooks.json"))) denySelfDisable(`editing ${rel}`);
    let current = "";
    try { current = fs.readFileSync(path.resolve(activeRoot, file), "utf8"); } catch {}
    if (safetyKeysChanged(current, afterEdit(current), realTarget)) denySelfDisable(`editing the safety settings of ${rel}`);
  }
}

// 0) One tracker, in the main checkout: a worktree's TRACKER.md is never
//    written, and the root's generated ledger block is never hand-edited.
const tracker = docSide && ["Write", "Edit", "NotebookEdit"].includes(tool) ? trackerTarget(path.resolve(activeRoot, file)) : null;
if (tracker) {
  if (path.resolve(tracker.main) !== path.resolve(tracker.root)) {
    const rootDoc = path.join(tracker.main, "docs", "plans", "TRACKER.md");
    logEvent({ ms: Date.now() - T0, ev: "tracker_guard", sid: sidOf(input), file: tracker.real, result: "worktree-copy" });
    process.stderr.write(
      `craftsman: this worktree's docs/plans/TRACKER.md is BLOCKED — the tracker lives only in the main ` +
      `checkout so every session sees it: ${rootDoc}. Register or move rows with ` +
      `node "\${CLAUDE_PLUGIN_ROOT}/scripts/tracker.mjs" (the root file's ledger block re-renders itself); ` +
      `edit hand-written sections of ${rootDoc} directly.\n`
    );
    process.exit(2);
  }
  {
    let current = "";
    try { current = fs.readFileSync(tracker.real, "utf8"); } catch {}
    const next = afterEdit(current);
    if (next !== null && generatedBlock(next) !== generatedBlock(current)) {
      logEvent({ ms: Date.now() - T0, ev: "tracker_guard", sid: sidOf(input), file: tracker.real, result: "generated-block" });
      process.stderr.write(
        `craftsman: edit BLOCKED — it changes TRACKER.md's generated ledger block (between the ` +
        `craftsman:ledger markers). That block is rendered from .craftsman/tracker/events.jsonl: move the ` +
        `row with node "\${CLAUDE_PLUGIN_ROOT}/scripts/tracker.mjs" and it updates itself. Edit only the ` +
        `hand-written sections outside it.\n`
      );
      process.exit(2);
    }
  }
}

const rollup = docSide && ["Write", "Edit", "NotebookEdit"].includes(tool) ? rollupTarget(path.resolve(activeRoot, file)) : null;
if (rollup) {
  let current = "";
  try { current = fs.readFileSync(rollup.real, "utf8"); } catch {}
  const next = afterEdit(current);
  if (next !== null && rollupBlock(next) !== rollupBlock(current)) {
    logEvent({ ms: Date.now() - T0, ev: "tracker_guard", sid: sidOf(input), file: rollup.real, result: "rollup-block" });
    process.stderr.write(
      `craftsman: edit BLOCKED — it changes a generated rollup block (between the craftsman:rollup markers) ` +
      `in ${rollup.real}. It is rendered from the tracker ledger: move a row with ` +
      `node "\${CLAUDE_PLUGIN_ROOT}/scripts/tracker.mjs" (or its rollup action) and it updates itself.\n`
    );
    process.exit(2);
  }
}

// 1) Protected paths — generated / vendored / lock / secret.
const hit = (cfg.protectedPaths || []).find((p) => globToRe(p).test(rel));
if (hit) {
  logEvent({ ms: Date.now() - T0, ev: "preguard", file: rel, pattern: hit, result: "blocked" });
  process.stderr.write(
    `craftsman: ${rel} is a protected path (matches "${hit}") — generated, vendored, ` +
    `lock, or secret file. Do not edit it directly. Change the source that generates it, ` +
    `or ask the user to make this change themselves.\n`
  );
  process.exit(2);
}

// 2) Doc-write authority — session-scoped.
const g = cfg.docWriteGuard || {};
const writeTool = ["Write", "Edit", "NotebookEdit"].includes(tool);
if (g.enabled !== false && writeTool && docSide) {
  const docPaths = g.docPaths || ["docs/**"];
  // The root tracker counts as a doc even when edited from a linked worktree,
  // where its worktree-relative path ("../../docs/…") matches no doc glob.
  const isDoc = Boolean(tracker) || docPaths.some((p) => globToRe(p).test(rel) || globToRe(p).test("./" + rel));
  if (isDoc) {
    const sid = sidOf(input);
    // Grants live with the root project, whichever worktree is being edited
    // (ARCH-STATE-06); core owns the check and claims/refreshes the marker.
    const ok = hasDocWriteGrant({ sid, claim: true }, { ...activeContext, grantStateDir: STATE_DIR });

    if (!ok) {
      logEvent({ ms: Date.now() - T0, ev: "docguard", file: rel, sid, result: "blocked" });
      process.stderr.write(
        `craftsman: "${rel}" matches this repo's guarded doc path(s) (docWriteGuard.docPaths). ` +
        `${docGuardAdvice(sid, "write")}\n`
      );
      process.exit(2);
    }
  }
}

logEvent({ ms: Date.now() - T0, ev: "preguard", sid: sidOf(input), tool, file: rel, result: "allowed" });
process.exit(0);

// The first command word of a Bash call, for the sandbox_bypass event: skips leading `cd <dir> &&` and plain `NAME=value`
// prefixes and any path, and answers "?" for anything else, so an argument, a quoted value or a secret never reaches the log.
function commandHead(text) {
  let rest = String(text).trim();
  for (;;) {
    const next = rest.replace(/^cd\s+\S+\s*(?:&&|;)\s*/, "").replace(/^[A-Za-z_][A-Za-z0-9_]*=[\w./:@+,-]*\s+/, "");
    if (next === rest) break;
    rest = next;
  }
  const word = (rest.split(/\s+/)[0] || "").split("/").pop();
  return !rest.split(/\s+/)[0].includes("=") && /^[\w.+-]{1,40}$/.test(word) ? word : "?";
}

// A bracket class from a glob word, for segmentRe and pathspecHit. A reversed range (`[a-1]`, `[z-a]`) is legal in a shell, where it
// matches nothing and so the word is passed on literally: it is not a valid RegExp class. The word is therefore read both ways, as one
// wildcard character (`any`) and as the literal text with its brackets (`literal`), so a file really named `L[a-1].md` stays caught
// as well as its one-character twins; command text can never make the guard throw.
function bracketClass(body, any = "[^/]", literal = "") {
  const cls = "[" + body + "]";
  try { new RegExp(cls); return cls; } catch { return literal ? "(?:" + any + "|" + literal + ")" : any; }
}

// ARCH-STATE-18 lets Read, Write and Edit take scratch files under the OS temp dir or $CLAUDE_JOB_DIR/tmp (NotebookEdit, Glob and Grep never).
// Passing here skips only the scope check and the ambiguous-scope refusal: protectedPaths, the doc-write guard and the self-protection of a Write or Edit target run after it.
// Judged by the real path the OS resolves (a `..` after a symlink included), against EVERY active scope of the session, not the
// one readScope happens to pick: a file whose real path lies inside any scope's root or the session checkout stays governed there, and a scratch
// root that is, or encloses, any scope's root (a TMPDIR pointing at the home dir, at /, or holding a unit worktree) never
// qualifies. A relative path and a root that cannot be resolved fail closed, and so does a file that does not exist, except for a Write: it
// creates the file, so it is judged by the real path of its nearest existing ancestor plus the missing rest (createdPath), by these same tests.
// An existing Write or Edit target with more than one link is refused: the real path of a hard link does not show the other names of its inode,
// so a hard link of the scope manifest, or of any protected file, would otherwise pass as a scratch file. The scopes are read only for a target
// that really is under a scratch root, so an ordinary Read, Write or Edit costs what it did before (a Write that creates a file adds the stat calls that find its ancestor).
function insideScratchRoots(target, project, hookInput, tool) {
  if (typeof target !== "string" || !path.isAbsolute(target)) return false;
  let real;
  try { real = fs.realpathSync.native(target); } catch { real = tool === "Write" ? createdPath(target) : ""; }
  if (!real) return false;
  if (tool === "Write" || tool === "Edit") {
    let st = null;
    try { st = fs.statSync(real); } catch (error) { if (error?.code !== "ENOENT") return false; } // a path to be created has no inode yet
    if (st && !st.isDirectory() && st.nlink > 1) return false; // a directory counts its subdirectories as links, so only a file is judged by its link count
  }
  const within = (dir, entry) => entry.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
  const resolved = (root) => { try { return root ? fs.realpathSync.native(root) : ""; } catch { return ""; } };
  const scratch = [os.tmpdir(), process.env.CLAUDE_JOB_DIR ? path.join(process.env.CLAUDE_JOB_DIR, "tmp") : ""].map(resolved).filter((root) => root && within(root, real));
  if (!scratch.length) return false;
  let governed;
  try { governed = [project, PROJECT_ROOT, ...activeScopes(hookInput).map((scope) => scope.worktree_path || scope.project_root)].map((dir) => fs.realpathSync.native(dir)); } catch { return false; }
  return scratch.some((root) => governed.every((dir) => dir !== root && !within(root, dir) && dir !== real && !within(dir, real)));
}

// The real path a Write would create: the real path of the nearest existing ancestor plus the missing rest, "" when it cannot be told.
// A symlink counts as existing even when it dangles (lstat, not exists): it is judged by where it leads, and a dangling one fails closed
// instead of being taken for a missing name. A rest holding `..` is refused: the OS does not walk a missing directory, so the text is no path.
function createdPath(target) {
  const rest = [];
  let ancestor = target;
  for (;;) {
    try { fs.lstatSync(ancestor); break; } catch (error) { if (error?.code !== "ENOENT") return ""; }
    rest.unshift(path.basename(ancestor));
    const parent = path.dirname(ancestor);
    if (parent === ancestor) return "";
    ancestor = parent;
  }
  if (rest.includes("..")) return "";
  try { return path.join(fs.realpathSync.native(ancestor), ...rest); } catch { return ""; }
}

// ARCH-SAFETY-13 / ARCH-SAFETY-15 / ARCH-STATE-16: the setter check that ends in denySelfDisable reads command text, and a quoted-delimiter
// heredoc body is inert text there: the shell expands nothing in it, and the program it feeds only stores, prints or interprets it. This returns
// the command with those bodies removed (the hook-bypass scan keeps reading the whole command; stripHeredocs is not reusable, it drops unquoted
// bodies too). A body goes only when EVERY one of these holds; a heredoc that fails any one stays in the text and is read as it stands:
//   - its tag is quoted or escaped (<<'EOF', <<"EOF", <<-'EOF'): an unquoted body is expanded by the shell;
//   - it is not inside $(...), backticks or a subshell: the substitution's output can be run;
//   - its command word is cat, tee, python3, python or node, bare (no path, no assignment prefix, no bash, sh, eval, source, env or wrapper),
//     alone on its line up to the operator, or after `cd DIR &&`, with plain words and redirects before it and nothing else (no separator,
//     no second heredoc, no substitution);
//   - fed to node or python, which RUN the body, it also holds none of the words that let code set a variable (nodeLive, the `node -e` live-word
//     test, and PY_LIVE, its python counterpart): `process.env.X = 'off'` there is a setter and stays in the text, a printed line is prose;
//   - the body has a terminator line (an unterminated one is not provably a body);
//   - the rest of the command, those bodies aside, has no pipe, no process substitution, no way to shadow a program name (a function, alias,
//     hash, enable or a PATH change) and no command word that makes the shell read text it holds (source, a lone dot, eval, coproc), so neither
//     a pipeline, a redefined `cat` nor `cat <<'EOF' > f` followed by `. f` can carry the body to a shell.
// The tracking of quotes, comments, arithmetic and $(...) follows stripHeredocs; a `case` pattern's `)` ends the pattern, not a substitution, and a first pattern spelled esac ends the list (a bash syntax error, so nothing in it runs).
// Stated limits (ARCH-SAFETY-15), not read: a stored body run by file name (bash f, ./f, node f) or by a later command, a call that is not an
// assignment (os.putenv, os.environ.update) and a name built at run time. Files an interpreter writes stay with the sandbox (ARCH-SAFETY-01).
function blankInertHeredocs(text, nodeLive) {
  const INERT = new Set(["cat", "tee", "python3", "python", "node"]);
  const PY_LIVE = /import|exec|eval|compile|open|environ|putenv|system|popen|spawn|subprocess|getattr|globals|locals|builtins|ctypes|\bos\b|\bsys\b/;
  const RUNS_BODY = { node: nodeLive, python3: PY_LIVE, python: PY_LIVE };
  const WORD = String.raw`(?:[\w./:=@%+,~$-]|'[^'\n]*'|"(?:[^"\\\`$\n]|\$(?=[\w"]))*")+`;
  const HEAD = new RegExp(String.raw`^[ \t]*(?:cd[ \t]+${WORD}[ \t]*&&[ \t]*)*([\w-]+)(?:[ \t]+(?:\d?>>?[ \t]*)?${WORD})*[ \t]*$`);
  const REACHES_SHELL = new RegExp(String.raw`\||[<>]\(|(?<![\w.-])(?:alias|unalias|function|hash|enable)(?=\s)|\bPATH\+?=|\w\s*\(\s*\)|${AT_COMMAND}(?:source|eval|coproc|\.)(?=[ \t\n]|$)`);
  const stack = ["cmd"], pending = [], bodies = [], cases = [];
  let sq = false, stmt = 0, depth = 0, ticks = false;
  // An open `case`: its pattern list ends each pattern with a `)` that closes nothing, so the depth count must not take it for a substitution's end.
  // state: head (up to `in`), pat (between a pattern's start and its `)`), body (up to `;;` or `esac`); frame: the stack height it opened at.
  const atCommand = (at) => new RegExp(`${AT_COMMAND}$`).test(text.slice(0, at));
  const unwind = () => { while (cases.length && cases[cases.length - 1].frame > stack.length) cases.pop(); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i], top = stack[stack.length - 1];
    if (sq) { if (c === "'") sq = false; continue; }
    if (c === "\\" && i + 1 < text.length) { i++; continue; }
    if (top === "dq") {
      if (c === "$" && ((text[i + 1] === "(" && text[i + 2] === "(") || text[i + 1] === "[")) { i = arithmeticEnd(text, i); continue; }
      if (c === '"') { stack.pop(); unwind(); }
      else if (c === "$" && text[i + 1] === "(") { stack.push("cmd"); depth++; i++; }
      continue;
    }
    if (c === "'") { sq = true; continue; }
    if (c === '"') { stack.push("dq"); continue; }
    const kase = cases[cases.length - 1], here = kase && kase.frame === stack.length;
    const opens = here && kase.state === "pat" && kase.fresh; // nothing yet in this pattern: an esac here ends the list, after `(` or `|` it is a word
    if (here && kase.state === "pat") {
      if (c === "(") { if (kase.fresh) kase.fresh = false; else kase.paren++; continue; } // a leading `(`, else an extglob group
      if (c === ")") { if (kase.paren) kase.paren--; else kase.state = "body"; continue; }
      if (!/\s/.test(c) && !(c === "#" && (i === 0 || /[\s;&|(]/.test(text[i - 1])))) kase.fresh = false; // a comment is no pattern
    }
    if (here && kase.state === "body" && c === ";" && (text[i + 1] === ";" || text[i + 1] === "&")) { // `;;`, `;&` or `;;&`: the next pattern
      i += text[i + 1] === ";" && text[i + 2] === "&" ? 2 : 1;
      kase.state = "pat"; kase.fresh = true; kase.paren = 0;
      continue;
    }
    if (c >= "a" && c <= "z" && (i === 0 || /[\s;&|(){}`]/.test(text[i - 1]))) {
      const word = /[a-z]+(?![\w.\/=$@%+,:~-])/y;
      word.lastIndex = i;
      const found = word.exec(text)?.[0];
      if (found === "case" && !(here && kase.state === "pat") && atCommand(i)) cases.push({ frame: stack.length, state: "head", paren: 0, fresh: true });
      else if (found === "in" && here && kase.state === "head") { kase.state = "pat"; kase.fresh = true; kase.paren = 0; }
      else if (found === "esac" && here && (opens || (kase.state === "body" && atCommand(i)))) cases.pop();
      if (found) { i += found.length - 1; continue; }
    }
    if ((c === "$" && ((text[i + 1] === "(" && text[i + 2] === "(") || text[i + 1] === "[")) || (c === "(" && text[i + 1] === "(" && text[i - 1] !== "$")) {
      i = c === "$" ? arithmeticEnd(text, i) : arithmeticEnd(text, i - 1); continue;
    }
    if (c === "#" && (i === 0 || /[\s;&|(]/.test(text[i - 1]))) { const j = text.indexOf("\n", i); i = (j === -1 ? text.length : j) - 1; continue; }
    if (c === "$" && text[i + 1] === "(") { stack.push("cmd"); depth++; i++; continue; }
    if (c === "`") { ticks = !ticks; continue; }
    if (c === "(") { stack.push("sub"); depth++; continue; } // a subshell, an array literal or an extglob group: its own `)` pops it
    if (c === ")") { if (stack.length > 1) { stack.pop(); unwind(); } if (depth) depth--; continue; }
    if (c === "<" && text.startsWith("<<<", i)) { i += 2; continue; }
    if (c === "<" && text[i + 1] === "<" && text[i + 2] !== "<") {
      const op = /<<(-?)[ \t]*/y;
      op.lastIndex = i;
      const m = op.exec(text), w = m && heredocWord(text, i + m[0].length);
      if (w) { pending.push({ tabs: m[1] === "-", tag: w.tag, quoted: w.quoted, head: text.slice(stmt, i), nested: depth > 0 || ticks }); i = w.end - 1; continue; }
    }
    if (c === "\n") {
      let pos = i + 1;
      for (const { tabs, tag, quoted, head, nested } of pending) {
        const start = pos;
        let end = pos, found = false;
        while (pos < text.length) {
          end = pos;
          let eol = text.indexOf("\n", pos);
          if (eol === -1) eol = text.length;
          const line = text.slice(pos, eol);
          pos = Math.min(eol + 1, text.length);
          if ((tabs ? line.replace(/^\t+/, "") : line) === tag) { found = true; break; }
        }
        const word = HEAD.exec(head);
        if (quoted && !nested && found && word && INERT.has(word[1]) && !RUNS_BODY[word[1]]?.test(text.slice(start, end))) bodies.push([start, end]);
      }
      pending.length = 0;
      stmt = pos;
      i = pos - 1;
    }
  }
  if (!bodies.length) return text;
  let live = "", from = 0;
  for (const [start, end] of bodies) { live += text.slice(from, start); from = end; }
  live += text.slice(from);
  return REACHES_SHELL.test(live) ? text : live;
}

// ARCH-SAFETY-21: like commandHead, the parser's "(" hit is cut to a fixed phrase so no argument of the command reaches the selfguard event. Many hits embed the
// argument they could not read (a target, a pathspec, a find pattern, a word the command used), so only a phrase listed here is logged as the
// parser wrote it; every other hit falls to the generic phrase of its kind.
function unreadableReason(hit) {
  // Declared inside the function: this file ends after process.exit(0) has run, so a top-level const down here is never initialised.
  const ARG_FREE_WHY = new Set([
    "an unclosed quote", "an unclosed substitution", "a current-shell substitution", "a redirect without a target", "a case terminator", "a |& pipe",
    "a subshell, group or function definition", "process substitution", "a git environment variable that changes pathspec matching or the work tree",
    "git pathspecs read from a file", "a globbed command word that may spell git", "a shell running a script or input the parser cannot see",
    "a shell -c without a command", "a command name the parser cannot resolve", "a wrapped command the parser cannot resolve",
    "env -S splits a string into a command", "nesting too deep", "find in a directory the parser cannot resolve",
  ]);
  const ARG_FREE_HIT = [
    [/^\(missing target path\)$/, "(missing target path)"],
    [/^\(git pathspec the parser cannot read: /, "(git pathspec the parser cannot read)"],
    [/^\(git pathspec too broad to scan: /, "(git pathspec too broad to scan)"],
    [/ target relative to a find -execdir directory under a root above a guarded path: /, "(a target relative to a find -execdir directory under a root above a guarded path)"],
    [/ target above a find -execdir directory: /, "(a target above a find -execdir directory)"],
    [/ target the parser cannot resolve: /, "(a target the parser cannot resolve)"],
    [/ in a directory the parser cannot resolve\)$/, "(a write in a directory the parser cannot resolve)"],
  ];
  const why = /^\(command the parser cannot prove safe: ([^]*)\)$/.exec(hit);
  if (why) return ARG_FREE_WHY.has(why[1]) ? hit : "(command the parser cannot prove safe)";
  for (const [pattern, phrase] of ARG_FREE_HIT) if (pattern.test(hit)) return phrase;
  return "(a construct the parser cannot read)";
}

// ARCH-SAFETY-18: a Bash command that would delete a linked worktree or its branch without git's own safety is refused unless the
// sweep's evidence holds. Exit 2 with the reason and the fix, never a hook ask (ARCH-STATE-16); the event holds the verdict's own
// words and the command head, never the command text. Runs with safety on, whatever the doc-write grants say.
async function worktreeDeleteVerdictGate() {
  const { worktreeDeleteVerdict } = await import("./lib/worktree-delete.mjs");
  const verdict = worktreeDeleteVerdict(command, { root: activeRoot, cwd: process.cwd() });
  if (!verdict) return;
  logEvent({ ms: Date.now() - T0, ev: "worktree_delete_blocked", sid: sidOf(input), what: verdict.what, reason: verdict.reason, head: commandHead(command), result: "blocked" });
  process.stderr.write(`craftsman: ${verdict.what} is blocked: ${verdict.reason}. ${verdict.fix}\n`);
  process.exit(2);
}

// ARCH-SAFETY-21: which kind of writer made a cannot-read command a write, for the selfguard event only (the refusal never reads it).
// A removal verb (the RM_LIKE verbs) standing at command position, with no other writer in the text, is the removal-word; the rest
// are writer-words. Called only when the parser gave up (`unreadable`), so an ordinary Bash call pays nothing.
function writerKind(bare) {
  const removal = new RegExp(`${AT_COMMAND}(?:${[...RM_LIKE].join("|")})(?=[ \\t\\n]|$)`);
  const other = new RegExp(`\\b(?:${[...WRITE_VERBS, ...OTHER_WRITERS].filter((verb) => verb !== "sed" && verb !== "perl").join("|")})\\b|${INPLACE_TEXT}`);
  return removal.test(bare) && !other.test(bare) ? "removal-word" : "writer-word";
}
