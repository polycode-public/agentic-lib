// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The commands of bin/npm-release in the order of the workflow, against a registry on this machine.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { audit, FILES, manifest, RUN, SOURCE, world } from "./world.mjs";

const INSTALLED = ["--run", join(FILES, "test/npm/installed.mjs")];

// Runs `use` in a world, and removes the world after it.
const within = (options, use) => async () => {
  const here = await world(options);
  try {
    await use(here);
  } finally {
    here.close();
  }
};
const passes = ({ code, out }) => assert.equal(code, 0, out);
const fails = ({ code, out }, cause) => {
  assert.equal(code, 1, out);
  assert.match(out, cause);
};

test("a release goes from the tag to npm, and a second run publishes nothing and is green", within({ hidden: 2 }, async ({ run, calls, versions, repo }) => {
  const release = async () => {
    const checked = await run(["check", "v1.2.3"], RUN);
    passes(checked);
    passes(await run(["pack", ...INSTALLED], RUN));
    const published = await run(["publish", "target/npm-release"], RUN);
    passes(published);
    const proved = await run(["prove", "--wait", "0", ...INSTALLED], RUN);
    passes(proved);
    return { checked: checked.out, published: published.out, proved: proved.out };
  };
  const first = await release();
  assert.match(first.checked, /state: absent/);
  assert.match(first.published, /^published @owner\/app@1\.2\.3$/m);
  assert.match(first.proved, /does not show @owner\/app@1\.2\.3 yet: try 1/);
  assert.match(first.proved, /its provenance names owner\/app, v1\.2\.3, c{40}/);
  assert.deepEqual(calls("publish").map((args) => args.slice(2)), [["--access", "public", "--provenance"]]);
  const [file] = readdirSync(join(repo, "target/npm-release"));
  assert.deepEqual(versions.get("1.2.3"), readFileSync(join(repo, "target/npm-release", file)), "npm has the file that was proved");

  const second = await release();
  assert.match(second.checked, /state: published/);
  assert.match(second.published, /has @owner\/app@1\.2\.3 already\. This run publishes nothing/);
  assert.equal(calls("publish").length, 1);
}));

test("check stops at a tag of another version, and at a package that npm does not have", within({}, async ({ run, forget }) => {
  fails(await run(["check", "v1.2.4"], RUN), /the tag must be v1\.2\.3/);
  forget();
  fails(await run(["check", "v1.2.3"], RUN), /bin\/npm-release setup/);
}));

test("check stops at a tag whose commit is not on the default branch", within({ onMain: false }, async ({ run }) => {
  fails(await run(["check", "v1.2.3"], RUN), /the commit of v1\.2\.3 is not on the default branch/);
  passes(await run(["check"], RUN));
}));

test("a registry that is down is an error, and not a version that is absent", within({}, async ({ run, repo, calls }) => {
  passes(await run(["pack", ...INSTALLED], RUN));
  writeFileSync(join(repo, "package.json"), JSON.stringify(manifest({ publishConfig: { registry: "http://127.0.0.1:1" } })));
  fails(await run(["publish", "target/npm-release"], RUN), /fetch failed/);
  assert.equal(calls("publish").length, 0);
}));

test("pack fails when a file that the program needs is not in the package", within({ pkg: manifest({ exports: undefined, files: ["app.mjs"] }) }, async ({ run }) => {
  fails(await run(["pack", ...INSTALLED], RUN), /app --help ends with 1[\s\S]*ends with 1 on the installed package/);
}));

test("pack fails when the entry does not load, and when nothing of the package runs", async () => {
  await within({ pkg: manifest({ bin: undefined }), source: { ...SOURCE, "index.mjs": 'import "./absent.mjs";\n' } }, async ({ run }) => fails(await run(["pack", ...INSTALLED], RUN), /import "@owner\/app" fails/))();
  await within({ pkg: manifest({ bin: undefined, exports: undefined }) }, async ({ run }) => fails(await run(["pack", ...INSTALLED], RUN), /no program and no entry/))();
});

test("an entry for import alone is enough", within({ pkg: manifest({ bin: undefined, exports: { import: "./index.mjs" } }) }, async ({ run }) => {
  passes(await run(["pack", ...INSTALLED], RUN));
}));

const released = async ({ run }) => {
  passes(await run(["pack", ...INSTALLED], RUN));
  passes(await run(["publish", "target/npm-release"], RUN));
  return run(["prove", "--wait", "0", ...INSTALLED], RUN);
};
const NONE = { invalid: [], missing: [], verified: [] };

test("prove waits for a late provenance", within({ audits: [NONE, audit()] }, async (here) => {
  const proved = await released(here);
  passes(proved);
  assert.match(proved.out, /does not show the provenance of @owner\/app@1\.2\.3 yet: try 1/);
}));

test("prove fails on a provenance of another commit, and when there is none", async () => {
  await within({ audits: [audit({ commit: "d".repeat(40) })] }, async (here) => fails(await released(here), /has the commit d{40}/))();
  await within({ audits: [NONE] }, async (here) => fails(await released(here), /does not show the provenance of @owner\/app@1\.2\.3 after 40 tries/))();
});

test("setup prints numbered steps, and the placeholder that they name is there", within({}, async ({ run, repo }) => {
  const { code, out } = await run(["setup"]);
  assert.equal(code, 0, out);
  const folder = /publish (\S+) --access public/.exec(out)[1];
  assert.ok(existsSync(join(repo, folder, "package.json")));
  assert.match(out, /^1\. Sign in at/);
  assert.match(out, /--file npm-release\.yml --repo owner\/app/);
  assert.match((await run(["setup", "--workflow", "release.yml"])).out, /--file release\.yml/);
}));

test("wrong usage ends with 2", within({}, async ({ run }) => {
  for (const args of [[], ["release"], ["publish"], ["prove", "--wait", "soon"], ["pack", "--other"]]) assert.equal((await run(args)).code, 2, args.join(" "));
}));
