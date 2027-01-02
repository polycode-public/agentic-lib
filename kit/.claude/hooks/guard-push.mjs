#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// PreToolUse hook for Bash. It reads each git command of the line and the repository that it acts on, from
// `git -C <folder>`, from a `cd` before it, or from the folder of the call.
//
//   A push to main       is refused unless every file that is ahead of origin/main may go there directly
//                        (direct_to_main in repositories.toml), and unless the push is a command of its own.
//   A forced push, an interactive rebase, a deletion of main and a switch-off of the git hooks are refused.
//
// A push whose folder or branch the hook cannot read is refused, with what to write in its place.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { gitOf, readRepositories, repositoryOf } from "../../lib/repositories.mjs";

const DOCS = /(\.md$|^\.claude\/|^measures\/|^ccode$)/;
const BEFORE_A_COMMAND = ["env", "command", "exec", "time", "sudo", "then", "do", "else", "!"];

const decide = (permissionDecision, permissionDecisionReason) => {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason } }));
  process.exit(0);
};
const deny = (reason) => decide("deny", reason);

// A substitution between backticks that opens at `open`: bash takes one backslash off before it reads the text.
function readTicks(text, open) {
  let end = open + 1;
  while (end < text.length && text[end] !== "`") end += text[end] === "\\" ? 2 : 1;
  return { commands: readCommands(text.slice(open + 1, end).replace(/\\([`$\\])/g, "$1")).commands, end };
}

// The commands of the substitutions in the text of a heredoc.
function inHeredoc(body) {
  const found = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\") i++;
    else if (body[i] === "`" || body.startsWith("$(", i)) {
      const { commands, end } = body[i] === "`" ? readTicks(body, i) : readCommands(body, i + 2, ")");
      found.push(...commands);
      i = end;
    }
  }
  return found;
}

// Reads a command line from `start` as bash does, up to `stop` (the end, or the sign that closes a substitution). Answers
// { commands, end }. Each command is { words, before, inner, input }: `before` holds the signs between it and the one before it,
// `inner` the commands of its substitutions, which run too, and `input` the text that a heredoc or a here-string gives it. A word
// with a part that only bash can work out holds a "$".
function readCommands(text, start = 0, stop = null) {
  const make = (before = "") => ({ words: [], before, inner: [], input: null });
  const commands = [make()];
  const heredocs = [];
  let word = null;
  // What the next word is, when it is no word of the command: "file" after a redirection, "input" after <<<.
  let role = null;
  let depth = 0;
  let i = start;
  const last = () => commands.at(-1);
  const add = (more) => (word = (word ?? "") + more);
  const endWord = () => {
    if (word === null) return;
    if (role === "input") last().input = word;
    else if (role !== "file") last().words.push(word);
    [word, role] = [null, null];
  };
  const endCommand = (sign) => {
    endWord();
    role = null;
    if (last().words.length || last().inner.length) commands.push(make(sign));
    else last().before += sign;
  };
  // Where a word, a quote or the text of a heredoc opens a substitution: reads it, and moves behind its end.
  const isOpen = () => text.startsWith("$(", i) || text[i] === "`";
  const substitute = () => {
    const { commands: found, end } = text[i] === "`" ? readTicks(text, i) : readCommands(text, i + 2, ")");
    last().inner.push(...found);
    add("$");
    i = end;
  };

  const readDouble = () => {
    add("");
    for (i++; i < text.length && text[i] !== '"'; i++) {
      if (text[i] === "\\" && /["$`\\\n]/.test(text[i + 1] ?? "")) add(text[++i] === "\n" ? "" : text[i]);
      else if (isOpen()) substitute();
      else add(text[i]);
    }
  };
  const readSingle = (escapes) => {
    add("");
    for (i++; i < text.length && text[i] !== "'"; i++) add(escapes && text[i] === "\\" ? text[i++] + (text[i] ?? "") : text[i]);
  };
  // The tag of a heredoc. Its text starts on the next line.
  const readTag = () => {
    const [all, dash, tag] = text.slice(i).match(/^<<(-?)[ \t]*('[^'\n]*'|"[^"\n]*"|(?:\\.|[^\s;&|<>()'"])+)?/);
    if (tag) heredocs.push({ of: last(), tag: tag.replace(/['"\\]/g, ""), dash, quoted: /['"\\]/.test(tag) });
    i += all.length - 1;
  };
  // At the end of a line: takes the text of each heredoc of that line. One with no end is read as commands.
  const readHeredocs = () => {
    for (const { of, tag, dash, quoted } of heredocs.splice(0)) {
      const lines = text.slice(i + 1).split("\n");
      const at = lines.findIndex((line) => (dash ? line.replace(/^\t+/, "") : line) === tag);
      if (at < 0) continue;
      const body = lines.slice(0, at).join("\n");
      of.input = body;
      if (!quoted) of.inner.push(...inHeredoc(body));
      i += body.length + lines[at].length + (at > 0 ? 2 : 1);
    }
  };

  for (; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (c === stop && depth === 0) break;
    if (c === '"') readDouble();
    else if (c === "'") readSingle(false);
    else if (c === "$" && next === "'") {
      add("$");
      i++;
      readSingle(true);
    } else if (isOpen() || (/[<>]/.test(c) && next === "(")) substitute();
    else if (c === "#" && word === null) while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    else if (c === "\\" && next === "\n") i++;
    else if (c === "\\" && next !== undefined) add(text[++i]);
    else if (text.startsWith("<<", i) && text[i + 2] !== "<") {
      endWord();
      readTag();
    } else if (/[<>]/.test(c) || (c === "&" && next === ">")) {
      // The number before a redirection is no word.
      if (/^\d+$/.test(word ?? "")) word = null;
      endWord();
      role = text.startsWith("<<<", i) ? "input" : "file";
      while (/[<>&|]/.test(text[i + 1] ?? "")) i++;
    } else if (/[;&|\n()]/.test(c)) {
      depth += { "(": 1, ")": -1 }[c] ?? 0;
      endCommand(c);
      if (c === "\n") readHeredocs();
    } else if (/[{}]/.test(c) && word === null && /^(\s|[;&|)]|$)/.test(next ?? "")) endCommand(c);
    else if (/\s/.test(c)) endWord();
    else add(c);
  }
  endWord();
  return { commands: commands.filter(({ words, inner }) => words.length || inner.length), end: i };
}

const SHELLS = /(^|\/)(ba|da|k|z)?sh$/;
// The text that a command gives to a shell: { script }, { script: null } when the guard cannot see it, or null for another command.
function scriptOf({ words, input }, line) {
  const evil = words.indexOf("eval");
  if (evil >= 0 && words.slice(0, evil).every((word) => BEFORE_A_COMMAND.includes(word))) return { script: words.slice(evil + 1).join(" ") };
  const at = words.findIndex((word) => SHELLS.test(word));
  if (at < 0) return null;
  const rest = words.slice(at + 1);
  const flag = rest.findIndex((word) => /^-[a-z]*c[a-z]*$/.test(word));
  if (flag >= 0) return { script: rest.slice(flag + 1).find((word) => !/^[-+]/.test(word)) ?? "" };
  // A file of a script stays a file. With none, the shell reads its input.
  if (at > 0 && !BEFORE_A_COMMAND.includes(words[at - 1])) return null;
  if (rest.some((word) => !/^[-+]/.test(word))) return null;
  return input !== null ? { script: input } : /\bpush\b/.test(line) ? { script: null } : null;
}

const unreadable = (value) => /[$*?[{]/.test(value);

function folderFrom(base, value) {
  if (base === null || unreadable(value)) return null;
  const path = value === "~" || value.startsWith("~/") ? join(homedir(), value.slice(1)) : value;
  // ~name and - are folders that only the shell knows.
  if (path.startsWith("~") || path === "-") return null;
  return isAbsolute(path) ? path : resolve(base, path);
}

// The variables and the settings that send a git command to another place, or make it another command.
const MOVES = /^GIT_(DIR|WORK_TREE|COMMON_DIR|NAMESPACE|EXEC_PATH|CONFIG(_(COUNT|PARAMETERS|GLOBAL|SYSTEM|KEY_\d+|VALUE_\d+))?)=(?!\/dev\/null$)/;
const SETTINGS_OF_A_PUSH = /^(include|includeif|remote|url|push|branch)\./i;
const WITH_A_VALUE = ["--git-dir", "--work-tree", "--namespace", "--super-prefix", "--attr-source", "--config-env"];
// An alias never takes the place of one of these, which are the usual ones.
const BUILT_IN = ["add", "branch", "checkout", "clone", "commit", "config", "diff", "fetch", "log", "ls-files", "ls-remote", "merge", "pull", "push", "rebase", "remote", "reset", "restore", "rev-parse", "show", "stash", "status", "switch", "tag", "worktree"];

// The folder after `cd`, when `sign` comes after it. A cd in a pipe, in the background or before || says nothing of the next command.
function afterCd(folder, words, sign) {
  const to = words.slice(1).find((word) => !/^-[-LPe@]+$/.test(word));
  const target = to === undefined ? homedir() : folderFrom(folder, to);
  if (target === null || sign === "" || sign.startsWith("&&")) return target;
  return /^[;\n]/.test(sign) && existsSync(target) ? target : null;
}

// One git command from the words after `git`: { folder, verb, args, settings }.
function readGit(words, folder) {
  const rest = [...words];
  const settings = [];
  let where = folder;
  while (rest[0]?.startsWith("-")) {
    const option = rest.shift();
    if (option === "-C") where = folderFrom(where, rest.shift() ?? "");
    else if (option === "-c") settings.push(rest.shift() ?? "");
    else if (option.startsWith("--config-env=")) settings.push(option.slice(13));
    else if (WITH_A_VALUE.some((name) => option === name || option.startsWith(`${name}=`))) {
      const value = option.includes("=") ? "" : rest.shift();
      if (option === "--config-env") settings.push(value ?? "");
      else where = null;
    }
  }
  return rest.length ? { folder: where, verb: rest[0], args: rest.slice(1), settings } : null;
}

const isGit = (word) => word === "git" || word?.endsWith("/git");

// The git commands of a line, each with its folder (null when the hook cannot read it) and its words.
function gitCommands(commands, line, cwd) {
  const found = [];
  let folder = cwd;
  let hasMoved = false;
  const moves = commands.some(({ words }) => words.some((word, index) => MOVES.test(word) && !words.slice(0, index).some(isGit)));
  for (const [index, command] of commands.entries()) {
    const { words, inner, before } = command;
    // The end of a subshell takes its cd back.
    if (hasMoved && before.includes(")")) folder = null;
    const shell = scriptOf(command, line);
    if (shell?.script === null) found.push({ folder, verb: "unread", args: [], settings: [] });
    if (shell?.script) found.push(...gitCommands(readCommands(shell.script).commands, shell.script, folder));
    if (inner.length) found.push(...gitCommands(inner, line, folder));
    let rest = [...words];
    while (rest.length && (/^\w+=/.test(rest[0]) || BEFORE_A_COMMAND.includes(rest[0]))) rest.shift();
    if (unreadable(rest[0] ?? "") && rest.includes("push")) found.push({ folder, verb: "unread", args: [], settings: [] });
    if (["cd", "pushd", "popd"].includes(rest[0])) {
      folder = rest[0] === "popd" ? null : afterCd(folder, rest, commands[index + 1]?.before ?? "");
      hasMoved = true;
      continue;
    }
    const at = rest.findIndex(isGit);
    if (at < 0) continue;
    const isElsewhere = moves || rest.slice(0, at).some((word) => /^(-C|--chdir)/.test(word));
    rest = rest.slice(at + 1);
    // `sudo -u git git push`: the first word is a name.
    if (isGit(rest[0])) rest.shift();
    const one = readGit(rest, isElsewhere ? null : folder);
    if (one) found.push(one);
  }
  return found;
}

// The commands that run in place of an alias, or the command itself.
function withoutAlias(command, depth = 0) {
  const { folder, verb, args, settings } = command;
  if (BUILT_IN.includes(verb) || !/^[\w-]+$/.test(verb)) return [command];
  const value = git(folder ?? process.cwd(), "config", "--get", `alias.${verb}`);
  if (!value) return [command];
  if (depth === 9) return [{ ...command, verb: "unread" }];
  const quoted = args.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(" ");
  const text = value.startsWith("!") ? `${value.slice(1)} ${quoted}` : `git ${value} ${quoted}`;
  return gitCommands(readCommands(text).commands, text, folder).flatMap((one) => withoutAlias({ ...one, settings: [...one.settings, ...settings] }, depth + 1));
}

function git(folder, ...args) {
  const { status, stdout } = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8" });
  return status === 0 ? stdout.trim() : null;
}

// The long options of `git push` that the guard must know. git takes each unique start of a name too. Those of TAKES have a value.
const LONG = ["all", "atomic", "branches", "delete", "dry-run", "exec", "follow-tags", "force", "force-if-includes", "force-with-lease", "mirror", "no-verify", "porcelain", "progress", "prune", "push-option", "quiet", "receive-pack", "recurse-submodules", "repo", "set-upstream", "signed", "tags", "thin", "verbose"];
const TAKES = ["exec", "push-option", "receive-pack", "repo"];

// The words of a push: { options, remote, refs }, where `options` holds the long name of each one.
function readPush(args) {
  const options = new Set();
  const words = [];
  let repo = null;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === "--") {
      words.push(...args.slice(i + 1));
      break;
    }
    if (word.startsWith("--")) {
      const [name, value] = word.slice(2).split(/=(.*)/s);
      const starts = LONG.filter((one) => one.startsWith(name));
      const option = LONG.includes(name) || starts.length !== 1 ? name : starts[0];
      options.add(option);
      const given = TAKES.includes(option) ? (value ?? args[++i]) : value;
      if (option === "repo") repo = given;
    } else if (/^-./.test(word)) {
      for (let at = 1; at < word.length; at++) {
        if (word[at] === "o") {
          if (at === word.length - 1) i++;
          break;
        }
        options.add({ f: "force", d: "delete" }[word[at]] ?? word[at]);
      }
    } else words.push(word);
  }
  const [remote = repo, ...refs] = words;
  return { options, remote, refs };
}

// git finds the branch main of the other side by each of these names.
const isMain = (name) => /^(refs\/)?(heads\/)?main$/.test(name);

// The address that a push to a remote goes to. What is no name of a remote is an address itself.
const urlOf = (folder, remote) => git(folder, "remote", "get-url", "--push", remote) ?? remote;
const ownerAndName = (url) => url.toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:]/).slice(-2).join("/");

// What a push puts on main: the name of each commit, or none when it leaves main alone.
function sourcesOfMain(folder, { options, refs }) {
  if (["all", "branches", "mirror"].some((name) => options.has(name))) return ["refs/heads/main"];
  const isOnMain = () => git(folder, "symbolic-ref", "-q", "--short", "HEAD") === "main";
  if (refs.length === 0) return isOnMain() || /\/main$/.test(git(folder, "rev-parse", "--abbrev-ref", "@{push}") ?? "") ? ["HEAD"] : [];
  return refs.flatMap((ref) => {
    // One colon alone pushes each branch that both sides have.
    if (ref === ":") return ["refs/heads/main"];
    const at = ref.lastIndexOf(":");
    const source = at < 0 ? ref : ref.slice(0, at);
    const target = ref.slice(at + 1) || source;
    if (source === "") return [];
    if (["HEAD", "@"].includes(target)) return isOnMain() ? ["HEAD"] : [];
    return isMain(target) ? [source === "main" ? "refs/heads/main" : source] : [];
  });
}

function checkPush(command, isAlone) {
  const { folder, args } = command;
  const push = readPush(args);
  const { options, refs } = push;
  if (options.has("force") || options.has("mirror") || options.has("prune") || refs.some((ref) => ref.startsWith("+"))) {
    deny("A forced push is refused, and so are --mirror and --prune, which delete branches. After a rebase of a branch, use --force-with-lease, and never on main.");
  }
  if (options.has("no-verify")) deny("Do not turn off a repository's git hooks.");
  if (folder === null || args.some(unreadable)) {
    deny("The guard cannot read this push. Write the folder and the branch in full, as in git -C <folder> push origin main. In this repository git push origin main is enough");
  }
  const isDeleted = (ref) => (options.has("delete") ? isMain(ref) : /^:./.test(ref) && isMain(ref.slice(1)));
  if (refs.some(isDeleted)) deny("main is never deleted.");
  if (options.has("delete")) return;
  const sources = sourcesOfMain(folder, push);
  if (sources.length === 0) return;
  if (options.has("force-with-lease")) deny("A forced push to main is refused.");
  const repository = repositoryOf(folder);
  const url = urlOf(folder, push.remote ?? "origin");
  // A clone in another place, or a URL, can reach the main of a repository of the list.
  const reached = Object.values(readRepositories()).find(({ github }) => github && ownerAndName(url) === github.toLowerCase());
  if (!repository && !reached) return;
  if (!repository) deny(`This push reaches main of ${reached.name} from a folder that is not its checkout. Push from its checkout: ${gitOf(reached)} push origin main`);
  if (url !== urlOf(folder, "origin")) deny(`A push to main of ${repository.name} goes to its remote origin, so that the guard can compare the files: ${gitOf(repository)} push origin main`);
  if (!isAlone) deny("A push to main is a command of its own: commit first, then push, so that the pushed files can be checked.");
  if (repository.direct_to_main === "all") decide("allow", `${repository.name} takes every file on main directly.`);
  const files = sources.map((source) => git(folder, "diff", "--name-only", "--no-renames", `origin/main..${source}`));
  if (files.includes(null)) deny(`The files ahead of origin/main in ${repository.name} were not read. Run ${gitOf(repository)} fetch origin main first.`);
  const code = files.flatMap((text) => text.split("\n")).filter((file) => file && !DOCS.test(file));
  if (code.length > 0) deny(`Push to main of ${repository.name} refused, because these files need a pull request: ${code.slice(0, 5).join(" ")}`);
  decide("allow", `${repository.name}: every file ahead of origin/main is Markdown, under .claude/ or measures/, or the launcher.`);
}

function check(line, cwd) {
  const { commands } = readCommands(line);
  const isAlone = commands.length === 1 && commands[0].inner.length === 0 && !scriptOf(commands[0], line);
  const all = gitCommands(commands, line, cwd).flatMap((command) => withoutAlias(command));
  for (const command of all) {
    const { verb, args, settings } = command;
    if (verb === "unread" || unreadable(verb)) deny("The guard cannot read this git command. Write its words in full, with no variable, and give no shell a text that it reads from another command.");
    if (settings.some((one) => /^core\.hookspath=/i.test(one))) deny("Do not turn off a repository's git hooks.");
    // The next command of the line can use an alias that is not there yet.
    const makesAlias = verb === "config" && all.length > 1 && args.some((word) => /^alias\./i.test(word));
    if (makesAlias || settings.some((one) => /^alias\./i.test(one))) deny("The guard cannot read an alias that the same line makes. Write the command in full.");
    if (verb === "push" && settings.some((one) => SETTINGS_OF_A_PUSH.test(one) || unreadable(one))) deny("A setting of this line can send the push to another place. Write the remote and the branch in full.");
    if (["send-pack", "http-push"].includes(verb) || (verb === "subtree" && args[0] === "push" && args.some((word) => isMain(word)))) deny(`The guard reads git push, and not git ${verb}.`);
    if (verb === "rebase" && args.some((word) => word === "-i" || word === "--interactive")) deny("An interactive rebase does not run here.");
    if (verb === "branch" && args.some((word) => /^(-D|-d|--delete)$/.test(word)) && args.includes("main")) deny("main is never deleted.");
    if (verb === "push") checkPush(command, isAlone);
  }
}

const input = JSON.parse(readFileSync(0, "utf8"));
const line = input.tool_input?.command ?? "";
if (/\b(git|push)\b/.test(line)) check(line, input.cwd ?? process.cwd());
