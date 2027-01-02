// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/onboard, which describes its use.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { projectOf } from "../../infra/lib/names.mjs";
import { published, templateText } from "../onboard/access.mjs";
import { readAccess, textOf } from "../onboard/read.mjs";
import { HERE, readRepositories } from "../repositories.mjs";

// A read that GitHub answers with 404 is absent. Each other failure says that it could not be read, and never "absent".
function gh(path) {
  try {
    return { value: JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })) };
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("gh is not installed", { cause: error });
    const text = `${error.stderr ?? error.message}`.trim();
    return /HTTP 404/.test(text) ? { absent: true } : { refused: text.split("\n")[0] };
  }
}
const get = (address) => execFileSync("curl", ["-fsS", "--max-time", "20", address], { stdio: ["ignore", "pipe", "pipe"] });
const textAt = (path) => (existsSync(join(HERE, path)) ? readFileSync(join(HERE, path), "utf8") : "");

try {
  const { values } = parseArgs({ options: { "provider": { type: "string", default: "make" }, "bootstrap": { type: "string", default: "make" }, "site-bootstrap": { type: "string", default: "make" }, "add-site": { type: "boolean" } } });
  if (!["make", "there"].includes(values["site-bootstrap"])) throw new Error("--site-bootstrap is make or there");
  const facts = readRepositories().supervisor;
  const access = readAccess({
    gh,
    get,
    own: (path) => (existsSync(join(HERE, path)) ? readFileSync(join(HERE, path)) : Buffer.alloc(0)),
    facts,
    project: projectOf(facts.folder),
    catalogue: textAt(".agentic-lib/PARTS.md"),
    packages: JSON.parse(textAt("package-lock.json") || "{}").packages ?? {},
    template: JSON.parse(templateText()),
    published: published(),
    choose: { provider: values.provider, bootstrap: values.bootstrap, siteBootstrap: values["site-bootstrap"], addSite: values["add-site"] },
  });
  console.log(textOf(access));
  process.exitCode = access.step ? 1 : 0;
} catch (error) {
  console.error(`bin/onboard: ${error.message}`);
  process.exitCode = 2;
}
