// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Stand-ins for `gh api`, `claude` and `timeout`. Each one is a script of bash that asks a server in the process of the test, because a run
// makes about ten calls and a start of Node for each would be most of its time. GitHub is the object `world` there. So a call is one step
// that no other call comes into, and the server can hold an answer until other calls have come. A call that it does not know fails, so a
// new call of a program shows in the tests. claude does what world.claude says and costs nothing.

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

// The question: the length of each text in bytes, and the text. The texts are the address of the world, the name of the program, its folder, who
// calls, its input and its words. The answer: the status, a line for the error output and a line for the output.
const SCRIPT = `#!/bin/bash
LC_ALL=C
program=\${0##*/}
input=
case " $* " in *" --input - "* | *" -p "*) input=$(cat; printf .); input=\${input%.} ;; esac
exec 3<>"/dev/tcp/127.0.0.1/\${WORLD%%/*}"
{ for text in "$WORLD" "$program" "$PWD" "\${GITHUB_ACTIONS:-}" "$input" "$@"; do printf '%s\\n%s' "\${#text}" "$text"; done; printf 'end\\n'; } >&3
IFS= read -r status <&3 && IFS= read -r error <&3 && IFS= read -r output <&3 || { echo "the test world gave no answer" >&2; exit 70; }
[ -z "$error" ] || printf '%s\\n' "$error" >&2
[ -z "$output" ] || printf '%s\\n' "$output"
exit "$status"
`;

const shaOf = (text) => createHash("sha1").update(text).digest("hex");

// The texts of a question, or null when its end is not there yet.
function textsOf(data) {
  const texts = [];
  for (let from = 0; ; ) {
    const line = data.indexOf(10, from);
    if (line === -1) return null;
    const size = data.toString("utf8", from, line);
    if (size === "end") return texts;
    from = line + 1 + Number(size);
    if (data.length < from) return null;
    texts.push(data.toString("utf8", line + 1, from));
  }
}

// An end of a program that is no answer of GitHub.
class End extends Error {
  constructor(status, error, output = "") {
    super(error);
    Object.assign(this, { status, output });
  }
}
const fail = (text, output) => {
  throw new End(1, text, output);
};

function claude(world, { folder, input, words }) {
  world.asked.push({ words, prompt: input });
  const { write = {}, result, status = 0 } = world.claude;
  for (const [name, text] of Object.entries(write)) writeFileSync(join(folder, name), text);
  throw new End(status, "", result ? JSON.stringify(result) : "");
}

function gh(world, { isRun, input, words }) {
  const option = (name) => words[words.indexOf(name) + 1];
  const method = option("--method");
  const url = new URL(words.find((word) => word.startsWith("repos/")), "https://x/");
  const path = url.pathname.replace(/^\/repos\/owner\/app\/?/, "");
  const body = method === "GET" ? null : JSON.parse(input || "{}");
  const actor = { login: isRun ? "github-actions[bot]" : "owner" };
  const missing = () => fail("gh: Not Found (HTTP 404)", JSON.stringify({ message: "Not Found", status: "404" }));
  if (method !== "GET") world.writes.push(`${method} ${path}`);
  const moved = (type) => {
    const before = world.head;
    world.head = shaOf(`${before}${world.activity.length}`);
    world.activity.unshift({ before, after: world.head, actor, activity_type: type });
  };
  const month = path.match(/^contents\/(\d{4}-\d\d\.jsonl)$/)?.[1];
  const routes = [
    [/^GET $/, () => ({ owner: { id: world.owner ?? 7 } })],
    [/^GET collaborators\/.+\/permission$/, () => ({ permission: world.people[decodeURIComponent(path.split("/")[1])] ?? "read" })],
    [/^GET contents\/.+$/, () => (world.files?.[month] === undefined ? missing() : { encoding: "base64", sha: shaOf(world.files[month]), content: Buffer.from(world.files[month]).toString("base64") })],
    [/^PUT contents\/.+$/, () => {
      if (!world.files) missing();
      const now = world.files[month];
      if (now !== undefined && body.sha !== shaOf(now)) fail("gh: does not match (HTTP 409)");
      world.files[month] = Buffer.from(body.content, "base64").toString("utf8");
      moved("push");
      return {};
    }],
    // Each push has a number of its own, also two to one commit.
    [/^GET activity$/, () => world.activity.slice(0, 100).map((entry, index) => ({ id: world.activity.length - index, ...entry }))],
    [/^GET pulls$/, () => world.pulls],
    [/^POST pulls$/, () => (world.noPulls ? fail("gh: GitHub Actions is not permitted to create or approve pull requests (HTTP 403)") : world.pulls.push({ ...body, user: actor, html_url: "https://github.test/pull/9" }) && { html_url: "https://github.test/pull/9" })],
    [/^POST issues\/\d+\/comments$/, () => (world.noComments ? fail("gh: Unable to create comment because issue is locked (HTTP 403)") : 1) && world.comments.push({ issue: path.split("/")[1], ...body }) && {}],
    [/^GET actions\/secrets\/ANTHROPIC_API_KEY$/, () => (world.secret ? {} : missing())],
    [/^GET actions\/(organization-)?variables$/, () => ({ variables: Object.entries(path.includes("organization") ? world.shared : world.variables).map(([name, value]) => ({ name, value })).slice((url.searchParams.get("page") - 1) * 30, url.searchParams.get("page") * 30) })],
    [/^GET actions\/variables\/\w+$/, () => (path.split("/")[2] in world.variables ? {} : missing())],
    [/^(POST|PATCH) actions\/variables(\/\w+)?$/, () => ((world.variables[body.name] = body.value), {})],
    [/^GET actions\/workflows\/headless.yml\/runs$/, () => ({ workflow_runs: world.runs.filter(({ status }) => status === url.searchParams.get("status")) })],
    [/^POST actions\/runs\/\d+\/cancel$/, () => ({})],
    [/^GET git\/ref\/heads\/headless-ledger$/, () => (world.files ? {} : missing())],
    [/^POST git\/(trees|commits)$/, () => ({ sha: "made" })],
    [/^POST git\/refs$/, () => {
      world.files = {};
      world.activity.unshift({ before: "0", after: body.sha, actor, activity_type: "branch_creation" });
      return {};
    }],
  ];
  const route = routes.find(([shape]) => shape.test(`${method} ${path}`));
  if (!route) fail(`the test world does not know: ${method} ${path}`);
  return route[1]();
}

function answerOf(program, world, question) {
  try {
    return { status: 0, error: "", output: JSON.stringify({ claude, gh }[program](world, question)) };
  } catch (error) {
    return { status: error.status ?? 70, error: error.message, output: error.output ?? "" };
  }
}
const isRead = (program, words) => program === "gh" && words.includes("GET") && words.some((word) => /\/contents\/\d{4}-\d\d\.jsonl/.test(word));

// One server and one folder of programs for all worlds of a process.
const worlds = [];
const folder = mkdtempSync(join(tmpdir(), "headless-programs-"));
mkdirSync(folder, { recursive: true });
// A Mac has no program timeout.
for (const [name, text] of Object.entries({ gh: SCRIPT, claude: SCRIPT, timeout: '#!/bin/sh\nwhile [ "$1" != claude ]; do shift; done\nexec "$@"\n' })) {
  writeFileSync(join(folder, name), text);
  chmodSync(join(folder, name), 0o755);
}
const server = createServer((socket) => {
  const chunks = [];
  // A program that is stopped takes no answer.
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    chunks.push(chunk);
    const texts = textsOf(Buffer.concat(chunks));
    if (!texts) return;
    const [address, program, from, isRun, input, ...words] = texts;
    const place = worlds[Number(address.split("/")[1])];
    const say = ({ status, error, output }) => socket.end(`${status}\n${error.replaceAll("\n", " ")}\n${output}\n`);
    const answer = answerOf(program, place.world, { folder: from, isRun: isRun === "true", input, words });
    // A month that has no file yet is an answer too.
    if (!place.held || !isRead(program, words)) {
      say(answer);
      return;
    }
    place.held.push(() => say(answer));
    if (place.held.length < place.count) return;
    for (const sayOne of place.held) sayOne();
    place.held = undefined;
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

// Puts a world behind the programs. Gives { place, address, folder }: `address` is the variable WORLD of a program, and `folder` is for its PATH.
export function serve(world) {
  const place = { world };
  worlds.push(place);
  return { place, address: `${server.address().port}/${worlds.length - 1}`, folder };
}

// Holds the answer to each read of a month until `count` reads have come. Then each reader has the same version, before any of them writes.
export function holdReaders(place, count) {
  Object.assign(place, { held: [], count });
}
