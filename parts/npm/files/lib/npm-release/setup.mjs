// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The steps of a person for a package that npm does not have yet. npm sets a trusted publisher only on a package that exists,
// so a placeholder comes first. It holds no code. The environment comes before the trust that names it. Each real version then
// comes from the workflow, with provenance.

import { ENVIRONMENT, environmentCommands, TAGS } from "./environment.mjs";

// `npm trust` needs npm 11.15.0 or later. The machine of the person may have an older one.
const NPM = "npx -y npm@12";
export const PLACEHOLDER_VERSION = "0.0.0";

export function placeholderFiles({ name, license, repository }) {
  const text = `# ${name}\n\nThis version holds no code. It reserves the name until the first release.\n`;
  const manifest = { name, version: PLACEHOLDER_VERSION, description: "A placeholder until the first release.", ...(license && { license }), repository };
  return { "package.json": `${JSON.stringify(manifest, null, 2)}\n`, "README.md": text };
}

export function setupSteps({ name, version, repository, workflow, folder, program = "bin/npm-release" }) {
  const scope = name.startsWith("@") ? name.slice(1).split("/")[0] : undefined;
  const [owner, repo] = repository.split("/");
  const [make, letTagsIn] = environmentCommands(repository);
  return [
    "Sign in at https://www.npmjs.com/login. At https://www.npmjs.com/settings/~/profile turn on two-factor authentication.",
    ...(scope ? [`The scope @${scope} must be your user name or an organisation in which you can publish. Make an organisation at https://www.npmjs.com/org/create.`] : []),
    `Sign in to GitHub on this machine as an admin of ${repository}: gh auth login`,
    `Make the environment ${ENVIRONMENT} of GitHub, which lets nothing in yet: ${make}`,
    `Let the tags ${TAGS} into the environment, and no branch: ${letTagsIn}`,
    `Read the environment back: ${program} environment. Go on when it says that only the tags ${TAGS} come in.`,
    `Sign in on this machine: ${NPM} login --auth-type=web`,
    `Publish the placeholder: ${NPM} publish ${folder} --access public --provenance=false`,
    `Trust the workflow: ${NPM} trust github ${name} --file ${workflow} --repo ${repository} --env ${ENVIRONMENT} --allow-publish`,
    `Sign out, which ends the token of the sign-in: ${NPM} logout`,
    `At https://www.npmjs.com/package/${name}/access, under Publishing access, choose "Require two-factor authentication and disallow tokens". On the same page, Trusted publishing shows: organization ${owner}, repository ${repo}, workflow ${workflow}, environment ${ENVIRONMENT}, npm publish allowed.`,
    `Within 2 days of the trust, push the tag on main as it is on GitHub: git fetch origin main && git tag v${version} origin/main && git push origin v${version}. npm drops a trust that no release used in 2 days: then delete it on the page of the last step, and do the sign-in, the trust and the sign-out again.`,
  ];
}
