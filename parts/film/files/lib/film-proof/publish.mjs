// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Keeps the films where they do not expire, and tells the pull requests of the deploy.
//
// One release, "films", holds the films of all deploys. A release for each deploy would bury the versions of the repository under
// them. GitHub takes 1000 files in a release, and sets no limit on their size together, so the oldest films go above 900 files.

import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MOST = 900;
const MARK = "<!-- deploy-film -->";

/** The files to remove, so that `more` new ones fit. The newest stay. */
export const tooOld = (assets, more) => [...assets].sort((one, two) => Date.parse(two.created_at) - Date.parse(one.created_at)).slice(Math.max(0, MOST - more));

const timeOf = (at) => `${at.slice(0, 16).replace("T", " ")} UTC`;

function textOf(version, made, failed, runUrl) {
  const lines = [`After the deploy of ${version}, these journeys were filmed on the live address.`, ""];
  for (const { record, film, captions } of made) lines.push(`- [${record.title}](${film}), ${Math.round(record.durationMs / 1000)} s, [captions](${captions}). The address served ${record.commit} at ${timeOf(record.servedAt)}.`);
  for (const name of failed) lines.push(`- \`${name}\`: **there is no film, because it failed.** [The run](${runUrl}) says why. The deploy is good, and it serves.`);
  return lines.join("\n");
}

export function publish({ films, folder, commits, version, runUrl, github, say }) {
  const made = [];
  const failed = [];
  const files = [];
  for (const name of films) {
    const at = (file) => join(folder, name, file);
    if (!existsSync(at(`${name}.film.json`))) {
      failed.push(name);
      continue;
    }
    const record = JSON.parse(readFileSync(at(`${name}.film.json`), "utf8"));
    const named = (ending) => `${name}-${record.commit.slice(0, 12)}.${ending}`;
    mkdirSync(join(folder, "assets"), { recursive: true });
    for (const [file, ending] of [[record.video, "mp4"], [record.captions, "vtt"], [`${name}.film.json`, "film.json"]]) {
      files.push(join(folder, "assets", named(ending)));
      copyFileSync(at(file), files.at(-1));
    }
    made.push({ record, named });
  }

  let links = [];
  if (made.length > 0) {
    const release = github.release(version);
    for (const asset of tooOld(github.assets(release), files.length)) {
      say(`The film file ${asset.name} goes, because a release holds 1000 files.`);
      github.remove(asset);
    }
    github.upload(files);
    const addresses = new Map(github.assets(release).map(({ name, browser_download_url: address }) => [name, address]));
    links = made.map(({ record, named }) => ({ record, film: addresses.get(named("mp4")), captions: addresses.get(named("vtt")) }));
    for (const { record, film } of links) say(`${record.name}: ${film}`);
  }

  const pulls = [...new Set(commits.flatMap((commit) => github.pulls(commit)))];
  if (pulls.length === 0) say("No pull request brought this change, so there is no comment.");
  for (const pull of pulls) {
    github.comment(pull, MARK, textOf(version, links, failed, runUrl));
    say(`The pull request #${pull} has the comment.`);
  }
}
