// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { placePaths } from "../../lib/paths.mjs";

const workspace = mkdtempSync(join(tmpdir(), "paths-"));
after(() => rmSync(workspace, { recursive: true }));
for (const file of ["here/.claude/skills/board/SKILL.md", "garden.site/scripts/watch.sh", "garden.site/app/both.js", "sheets.site/app/both.js", "sheets.site/app/sheet.js", "garden.site/.claude/skills/board/SKILL.md"]) {
  mkdirSync(dirname(join(workspace, file)), { recursive: true });
  writeFileSync(join(workspace, file), "");
}
const here = join(workspace, "here");
const repositories = {
  kitchen: { name: "kitchen", folder: "sheets.site", path: join(workspace, "sheets.site") },
  garden: { name: "garden", folder: "garden.site", path: join(workspace, "garden.site") },
};
const place = (text) => placePaths(text, { here, repositories, first: "garden" });

test("a path gets its repository's folder, also inside a command", () => {
  assert.equal(place("Run `bash scripts/watch.sh now` first").text, "Run `bash ../garden.site/scripts/watch.sh now` first");
  assert.equal(place("Run `./scripts/watch.sh`").text, "Run `../garden.site/scripts/watch.sh`");
  assert.equal(place("See `scripts/watch.sh:12`").text, "See `../garden.site/scripts/watch.sh:12`");
});

test("the repository that the line names comes first, and garden comes before the others", () => {
  assert.equal(place("`app/both.js`").text, "`../garden.site/app/both.js`");
  assert.equal(place("`app/both.js` **Repository**: kitchen.").text, "`../sheets.site/app/both.js` **Repository**: kitchen.");
  assert.equal(place("`app/sheet.js`").text, "`../sheets.site/app/sheet.js`");
});

test("a path that is here too stays, and so does what is no path", () => {
  for (const text of ["`.claude/skills/board/SKILL.md`", "`claude/some-branch`", "`app/<name>.js`", "`npm test`", "scripts/watch.sh outside of code"]) {
    assert.deepEqual(place(text), { text, missing: [] });
  }
});

test("a second run changes nothing", () => {
  const once = place("`scripts/watch.sh` and `app/sheet.js`").text;
  assert.deepEqual(place(once), { text: once, missing: [] });
});

test("a path that no repository holds is named with its line", () => {
  assert.deepEqual(place("one\n`app/gone.js`").missing, [{ line: 2, path: "app/gone.js" }]);
  assert.deepEqual(place("`../garden.site/gone.sh`").missing, [{ line: 1, path: "../garden.site/gone.sh" }]);
});
