// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The commands relay-* through new-cloud-session.sh of the part cloud-workers, with a real key and programs in the place of
// `aws` and `curl`. The signatures are read by the same code that the relay runs.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { parseSshEd25519PublicKey, verifySshSignature } from "../../infra/functions/collab-relay/ssh-signature.mjs";
import { HERE } from "../../lib/repositories.mjs";

const SKILL = ".claude/skills/new-cloud-session";
const work = mkdtempSync(join(tmpdir(), "relay-commands-"));
after(() => rmSync(work, { recursive: true, force: true }));

const factory = join(work, "app");
const programs = join(work, "programs");
const pub = join(factory, "worker/coordinator.pub");
for (const part of [`${SKILL}/new-cloud-session.sh`, "lib", "infra/lib"]) cpSync(join(HERE, part), join(factory, part), { recursive: true });
writeFileSync(join(factory, "repositories.toml"), '[supervisor]\nfolder = "app"\ngithub = "owner/app"\naws_account = "111122223333"\naws_profile = "sandbox"\naws_region = "eu-west-2"\n');
mkdirSync(programs);
mkdirSync(join(work, ".ssh"));
const program = (name, text) => {
  writeFileSync(join(programs, name), `#!/bin/sh\n${text}\n`);
  chmodSync(join(programs, name), 0o755);
};
program("aws", '[ -z "$SIGNED_OUT" ] || { echo "the token has expired" >&2; exit 255; }\necho "$*" >>"$WORK/aws"\ncase "$*" in *WebSocketUrl*) echo wss://ws.example.com/relay ;; *HttpUrl*) echo https://http.example.com ;; esac');
program("curl", 'for word in "$@"; do last=$word; done\necho "$last" >"$WORK/url"\ncat >"$WORK/body"\necho "{}"');

function script(args, more = {}) {
  const env = { ...process.env, HOME: work, WORK: work, PATH: `${programs}${delimiter}${process.env.PATH}` };
  for (const name of ["COLLAB_COORDINATOR_KEY", "RELAY_AWS_PROFILE", "AWS_PROFILE", "AWS_ACCESS_KEY_ID", "AWS_CONTAINER_CREDENTIALS_FULL_URI"]) delete env[name];
  Object.assign(env, more);
  const { status, stdout, stderr } = spawnSync("bash", [join(factory, SKILL, "new-cloud-session.sh"), ...args], { encoding: "utf8", env, cwd: factory });
  return { status, stdout, text: `${stdout}${stderr}` };
}
spawnSync("git", ["-C", factory, "init", "-q", "-b", "main"]);

const signed = (message, signature) => verifySshSignature({ message, signature, publicKeyLine: readFileSync(pub, "utf8").trim(), namespace: "app-collab" });

test("relay-key makes the key once, in the place that the name of the folder gives", () => {
  assert.match(script(["relay-url"]).text, /no coordinator key at .*\.ssh\/app-collab-coordinator/);
  assert.match(script(["relay-key", "--dry-run"]).text, /^dry-run: ssh-keygen/m);
  assert.equal(existsSync(pub), false);
  assert.equal(script(["relay-key"]).status, 0);
  const first = readFileSync(pub, "utf8");
  assert.ok(parseSshEd25519PublicKey(first.trim()));
  assert.match(script(["relay-key"]).text, /\(kept\)/);
  assert.equal(readFileSync(pub, "utf8"), first);
});

test("relay-url signs the connection, and reads the address from the stack of this repository", () => {
  const { status, stdout, text } = script(["relay-url"]);
  assert.equal(status, 0, text);
  const url = new URL(stdout.trim());
  assert.equal(url.origin + url.pathname, "wss://ws.example.com/relay");
  assert.ok(signed(`connect|coordinator|${url.searchParams.get("ts")}`, url.searchParams.get("sig")));
  assert.match(readFileSync(join(work, "aws"), "utf8"), /--profile sandbox --region eu-west-2 .*--stack-name app-collab-relay /);
});

test("relay-ack signs the ids that it sends", () => {
  const ids = ["0001700000000000.anvil", "0001700000000001.bellows"];
  const { status, text } = script(["relay-ack", ...ids]);
  assert.equal(status, 0, text);
  assert.equal(readFileSync(join(work, "url"), "utf8").trim(), "https://http.example.com/ack");
  const body = JSON.parse(readFileSync(join(work, "body"), "utf8"));
  assert.deepEqual(body.ids, ids);
  assert.ok(signed(`ack|coordinator|${body.ts}|${ids.join(",")}`, body.sig));
});

test("a sign-in that ended gives the command that signs in", () => {
  assert.match(script(["relay-url"], { SIGNED_OUT: "1" }).text, /cannot read app-collab-relay .*aws login --profile sandbox.*expired/);
});

test("with keys in the environment no command of the relay needs a profile", () => {
  const file = join(factory, "repositories.toml");
  const before = readFileSync(file, "utf8");
  writeFileSync(file, before.replace(/^aws_profile.*\n/m, ""));
  rmSync(join(work, "aws"), { force: true });
  const { status, text } = script(["relay-url"], { AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" });
  assert.equal(status, 0, text);
  assert.match(readFileSync(join(work, "aws"), "utf8"), /^--region eu-west-2 /);
  assert.match(script(["relay-url"]).text, /has no aws_profile in \[supervisor\]\. The skill aws-account/);
  writeFileSync(file, before);
});
