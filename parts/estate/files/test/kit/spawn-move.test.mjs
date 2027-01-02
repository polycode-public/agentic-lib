// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// What bin/spawn-repository writes in the documents of a repository that moves under a supervisor. No disk and no GitHub is read.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { asSupervisor, boardIsIn, moveDocuments, newPathOf, tableOf, withBoardLine } from "../../lib/estate/move.mjs";
import { boardElsewhere, parseBoard } from "../../lib/state/board.mjs";

const PRODUCT = ["docs/my file.md", "docs/PLAN_WEB.md", "src", "src/a.js", "docs", "docs/b.md", "README.md", "lib", "lib/paths.mjs", ".github", ".github/workflows/check.yml"];
const move = (texts) =>
  moveDocuments(Object.fromEntries(Object.entries(texts).map(([path, text]) => [path, Buffer.from(text)])), {
    short: "app",
    folder: "the-app",
    isKit: (path) => ["lib/paths.mjs"].includes(path),
    has: (path) => PRODUCT.includes(path.replace(/\/$/, "")),
    exists: (path) => path === "../other/x.md",
  });
const line = (text, path = "NEXT.md") => {
  const { documents, problems } = move({ [path]: text, "PLAN_WEB.md": "", "PLAN_WEB_PAGES.md": "" });
  return [documents[0].bytes.toString("utf8"), ...problems.map(({ path: found }) => found)];
};

test("a plan gets the name of its repository first, and one that has it keeps its name", () => {
  const names = ["PLAN_WEB.md", "PLAN_APP.md", "PLAN_APP_WEB.md", "PLAN_APPLE.md", "plans/archive/PLAN_OLD_v2.md", "NEXT.md", "WAVE_SET_BRENT.md"];
  assert.deepEqual(names.map((name) => newPathOf(name, "app")), ["PLAN_APP_WEB.md", "PLAN_APP.md", "PLAN_APP_WEB.md", "PLAN_APP_APPLE.md", "plans/archive/PLAN_APP_OLD_v2.md", "NEXT.md", "WAVE_SET_BRENT.md"]);
  assert.throws(() => move({ "PLAN_WEB.md": "", "PLAN_APP_WEB.md": "" }), /would both be PLAN_APP_WEB\.md/);
});

test("a reference goes to the product, and a document that moves and a file of the kit stay", () => {
  assert.deepEqual(line("`src/a.js:12` and `./docs/b.md`, `README.md`, `.github/workflows/check.yml`"), ["`../the-app/src/a.js:12` and `../the-app/docs/b.md`, `../the-app/README.md`, `../the-app/.github/workflows/check.yml`"]);
  assert.deepEqual(line("`lib/paths.mjs` `NEXT.md` `npm test` `node` `origin/main` `../other/x.md` `<file>`"), ["`lib/paths.mjs` `NEXT.md` `npm test` `node` `origin/main` `../other/x.md` `<file>`"]);
  assert.deepEqual(line("PLAN_WEB.md, `PLAN_WEB_PAGES.md`, PLAN_WEBS.md, https://x.example/PLAN_WEB.md"), ["PLAN_APP_WEB.md, `PLAN_APP_WEB_PAGES.md`, PLAN_WEBS.md, https://x.example/PLAN_WEB.md"]);
  assert.deepEqual(line("`bin/in supervisor ls` `bin/merge gates 1 --repo supervisor` **Repository**: supervisor."), ["`bin/in app ls` `bin/merge gates 1 --repo app` **Repository**: app."]);
  assert.deepEqual(line("[b](../../docs/b.md#x) [w](../../PLAN_WEB.md) [site](https://x.example)", "plans/archive/PLAN_OLD.md"), ["[b](../../../the-app/docs/b.md#x) [w](../../PLAN_APP_WEB.md) [site](https://x.example)"]);
});

test("each reference that does not work is named, and the words of a person never change", () => {
  assert.deepEqual(line("`src/gone.js` `../gone/x`"), ["`src/gone.js` `../gone/x`", "src/gone.js", "../gone/x"]);
  assert.deepEqual(line("See (src/a.js), and/or that."), ["See (src/a.js), and/or that.", "src/a.js"]);
  assert.deepEqual(line("> Keep `src/a.js`, says PLAN_WEB.md."), ["> Keep `src/a.js`, says PLAN_WEB.md.", "src/a.js", "PLAN_WEB"]);
  assert.deepEqual(line("```bash\nnode src/a.js\n```"), ["```bash\nnode src/a.js\n```", "src/a.js"]);
  assert.deepEqual(line("| C1 | It reads `src/a.js` \\| more. | `node src/a.js` | a test |"), ["| C1 | It reads `src/a.js` \\| more. | `node ../the-app/src/a.js` | a test |"]);
});

test("a block of code is what Markdown says: with ~~~, with more marks than three, in a list, and not three marks in a line", () => {
  const inside = (open, close) => line(`${open}\nsrc/a.js \`src/a.js\`\n\`\`\`\n\`docs/b.md\`\n${close}\n\`src/a.js\``)[0].split("\n");
  for (const [open, close] of [["~~~", "~~~"], ["````md", "````"]]) assert.deepEqual(inside(open, close), [open, "src/a.js `src/a.js`", "```", "`docs/b.md`", close, "`../the-app/src/a.js`"]);
  assert.equal(line("- ```bash\n  node `src/a.js`\n  ```\n- `src/a.js`")[0], "- ```bash\n  node `src/a.js`\n  ```\n- `../the-app/src/a.js`");
  assert.equal(line("```src/a.js``` in a line\n\n- **Repository**: supervisor.")[0].split("\n")[2], "- **Repository**: app.");
});

test("the words of a person stay in a list, with no mark on the next line, and under a heading that says verbatim", () => {
  const same = (text) => assert.equal(line(text)[0], text);
  same("- > Keep `src/a.js`, says PLAN_WEB.md.");
  same("  > Keep `src/a.js`.");
  same("> Keep this small,\nas `src/a.js` of PLAN_WEB.md says.");
  same("## Operator assertions (verbatim)\n\n- Keep `src/a.js`, says PLAN_WEB.md.\n\n### The second day\n\n`src/a.js`");
  assert.equal(line("## His words (verbatim)\n\n`src/a.js`\n\n## Status\n\n`src/a.js`")[0], "## His words (verbatim)\n\n`src/a.js`\n\n## Status\n\n`../the-app/src/a.js`");
  assert.equal(line("> A word.\n\n`src/a.js`\n> A word.\n- `src/a.js`")[0], "> A word.\n\n`../the-app/src/a.js`\n> A word.\n- `../the-app/src/a.js`");
});

test("a name of a file with a space, and a link in each form of Markdown, go to the product", () => {
  assert.deepEqual(line("`docs/my file.md` [a](<docs/my file.md>) [b](docs/my%20file.md#x) [c](docs/b.md \"The title\")"), ["`../the-app/docs/my file.md` [a](<../the-app/docs/my file.md>) [b](../the-app/docs/my%20file.md#x) [c](../the-app/docs/b.md \"The title\")"]);
  assert.deepEqual(line("[looks]: docs/b.md#x"), ["[looks]: ../the-app/docs/b.md#x"]);
  assert.deepEqual(line('<img src="docs/b.md">'), ['<img src="docs/b.md">', "docs/b.md"]);
});

test("a document of the product with the name of a plan keeps its name, and a name can have each sign", () => {
  assert.deepEqual(line("`docs/PLAN_WEB.md` [x](docs/PLAN_WEB.md) ./PLAN_WEB.md"), ["`../the-app/docs/PLAN_WEB.md` [x](../the-app/docs/PLAN_WEB.md) ./PLAN_APP_WEB.md"]);
  const { documents } = move({ "NEXT.md": "PLAN_C++.md, PLAN_SHOP (old).md, PLAN_SHOP old", "PLAN_C++.md": "", "PLAN_SHOP (old).md": "" });
  assert.equal(documents[0].bytes.toString(), "PLAN_APP_C++.md, PLAN_APP_SHOP (old).md, PLAN_SHOP old");
  assert.deepEqual(documents.map(({ to }) => to), ["NEXT.md", "PLAN_APP_C++.md", "PLAN_APP_SHOP (old).md"]);
});

test("each byte that no change names stays: line ends, tabs, spaces at an end, and a file that is not UTF-8", () => {
  const board = "# NEXT\r\n\r\n## Machine-only\r\n\r\n- [ ] **AB1. A task.** `src/a.js`\tx  \r\n  **Repository**: supervisor.\r\n";
  const { documents, rows } = move({ "NEXT.md": board });
  assert.equal(documents[0].bytes.toString(), board.replace("`src/a.js`", "`../the-app/src/a.js`").replace("supervisor", "app"));
  assert.deepEqual(rows, ["Machine-only: AB1"]);
  assert.equal(line("## Waves\r\n\r\n### supervisor\r\n", "WAVE_SET_BRENT.md")[0], "## Waves\r\n\r\n### app\r\n");
  const latin = Buffer.from([35, 32, 99, 97, 102, 233, 10]);
  const moved = moveDocuments({ "PLAN_CAFE.md": latin }, { short: "app", folder: "the-app", isKit: () => false, has: () => false, exists: () => false });
  assert.deepEqual([moved.documents[0].bytes, moved.problems.length], [latin, 1]);
});

test("the heading of a wave set names the product, and the paths of its table stay", () => {
  const [text] = line("### supervisor\n\n## Waves\n\n### supervisor\n\n| x | ENG1 of PLAN_WEB.md | Opus | `src/` |\n", "WAVE_SET_BRENT.md");
  assert.equal(text, "### supervisor\n\n## Waves\n\n### app\n\n| x | ENG1 of PLAN_APP_WEB.md | Opus | `src/` |\n");
});

test("the board that is left has no row and names the other one, and CLAUDE.md gets one line, once", () => {
  const to = { folder: "factory", github: "org/factory" };
  assert.deepEqual(boardElsewhere(boardIsIn(to)), { file: "../factory/NEXT.md", github: "org/factory" });
  assert.deepEqual(parseBoard(boardIsIn(to)).rows, []);
  assert.equal(boardElsewhere("# NEXT: the open work\n"), null);
  const once = withBoardLine("# CLAUDE.md\n\nMine.\n", to);
  assert.match(once, /^# CLAUDE\.md\n\n\*\*The board of this repository is in `org\/factory`\*\*.*\n\nMine\.\n$/);
  assert.equal(withBoardLine(once, to), once);
});

test("the section of a new supervisor takes the place of the old one alone, once", () => {
  const text = asSupervisor("# C\n\nFirst.\n\n## This project\n\nNothing.\n\nMore.\n\n## Mine\n\nA rule.\n");
  assert.match(text, /^# C\n\nFirst\.\n\n## This project\n\nThis repository plans[^\n]*\n\n## Mine\n\nA rule\.\n$/);
  assert.equal(asSupervisor(text), text);
  assert.match(asSupervisor("# C\n\n## Mine\n"), /^# C\n\n## This project\n\n.*\n\n## Mine\n$/);
});

test("the table of a build repository has its values, and none that is about a supervisor", () => {
  const own = { name: "supervisor", path: "/x", folder: "old", github: "org/app", check: "npm test", worktrees: "../w", board_page: "https://x.example", compact_ready_remaining: "off" };
  assert.equal(tableOf("app", own, "clone"), '[app]\nfolder = "clone"\ngithub = "org/app"\ncheck = "npm test"\n');
});
