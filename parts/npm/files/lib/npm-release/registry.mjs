// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What npm holds: whether a version is there, and where the provenance of an installed one says that it was built.

const SLSA = "https://slsa.dev/provenance/v1";

// "unknown": npm has no such package. "absent": it has the package and not this version. Another answer than 200 and 404 is an
// error, so that a fault of the network is never read as "not published".
export async function versionState(registry, name, version) {
  const response = await fetch(`${registry}/${name.replace("/", "%2f")}`, { headers: { accept: "application/vnd.npm.install-v1+json" } });
  if (response.status === 404) return "unknown";
  if (!response.ok) throw new Error(`${registry} answers ${response.status} for ${name}`);
  const { versions = {} } = await response.json();
  return Object.hasOwn(versions, version) ? "published" : "absent";
}

// Reads the answer of `npm audit signatures --json --include-attestations`, in which npm has verified each signature.
// It gives the faults, each as one line, and undefined when npm shows no provenance for the version.
export function provenanceFaults(audit, { name, version, repository, tag, commit }) {
  const broken = [...(audit.invalid ?? []), ...(audit.missing ?? [])].filter((entry) => entry.name === name);
  if (broken.length > 0) return broken.map(({ code }) => `npm does not verify ${name}@${version}: ${code ?? "it has no signature of the registry"}`);
  const entry = (audit.verified ?? []).find((verified) => verified.name === name && verified.version === version);
  const attestation = entry?.attestationBundles?.find(({ predicateType }) => predicateType === SLSA);
  if (!attestation) return undefined;
  const { predicate } = JSON.parse(Buffer.from(attestation.bundle.dsseEnvelope.payload, "base64").toString("utf8"));
  const { externalParameters, resolvedDependencies = [] } = predicate.buildDefinition;
  const { workflow } = externalParameters;
  const wanted = [
    ["repository", workflow.repository, `https://github.com/${repository}`],
    ["ref", workflow.ref, tag && `refs/tags/${tag}`],
    ["commit", resolvedDependencies[0]?.digest?.gitCommit, commit],
  ];
  return wanted.filter(([, found, want]) => want && found !== want).map(([what, found, want]) => `the provenance of ${name}@${version} has the ${what} ${found}, and this release has ${want}`);
}
