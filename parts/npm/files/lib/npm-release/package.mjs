// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What package.json must say before a release. Nothing here reads the network.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

export const REGISTRY = "https://registry.npmjs.org";

// npm signs in to the registry by OIDC from 11.5.1, and `npm audit signatures --include-attestations` is there from 11.12.0.
// An npm between the two publishes, and then no try finds the provenance.
const NPM_NEEDED = [11, 12, 0];

// "owner/name" on GitHub, from each form that npm accepts for `repository`, and undefined for another host.
export function githubOf(repository) {
  const url = typeof repository === "string" ? repository : repository?.url;
  const found = /^(?:(?:git\+)?(?:https|ssh|git):\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|github:)?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url ?? "");
  return found?.[1];
}

export function readPackage(folder) {
  const manifest = readJson(join(folder, "package.json"));
  const lock = join(folder, "package-lock.json");
  return { manifest, lockVersion: existsSync(lock) ? readJson(lock).version : undefined };
}

export const registryOf = (manifest) => (manifest.publishConfig?.registry ?? REGISTRY).replace(/\/$/, "");

// The faults that stop a release, each as one line. `repository` is owner/name of the run, and `tag` is its tag.
export function faultsOf({ manifest, lockVersion }, { tag, repository } = {}) {
  const { name, version, publishConfig = {} } = manifest;
  const own = githubOf(manifest.repository);
  const faults = [];
  if (!name) faults.push("package.json has no name");
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) faults.push(`the version of package.json is ${version}, and a release needs the form N.N.N`);
  if (tag !== undefined && tag !== `v${version}`) faults.push(`the tag ${tag} does not name the version of package.json, which is ${version}: the tag must be v${version}`);
  if (lockVersion !== undefined && lockVersion !== version) faults.push(`package-lock.json has the version ${lockVersion}, and package.json has ${version}: run npm install --package-lock-only`);
  if (manifest.private) faults.push("package.json has private: true, and npm publishes no such package");
  if (!own) faults.push("package.json needs repository.url with the address on GitHub, because npm compares it with the run");
  else if (repository && own !== repository) faults.push(`repository.url of package.json is ${own}, and the run is of ${repository}: npm needs the same text, capital letters too`);
  if (publishConfig.provenance === false) faults.push("publishConfig.provenance is false, and the release needs provenance");
  if (publishConfig.access === "restricted") faults.push("publishConfig.access is restricted, and provenance needs a public package");
  return faults;
}

export function npmFault(version) {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  const at = parts.findIndex((part, index) => part !== NPM_NEEDED[index]);
  return at === -1 || parts[at] > NPM_NEEDED[at] ? undefined : `npm is ${version}, and a release with no token and with a proof of its provenance needs ${NPM_NEEDED.join(".")} or later`;
}
