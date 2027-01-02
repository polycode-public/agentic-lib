// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Keeps the films where they do not expire, and tells the pull requests of the deploy.
//
// One release, "films", holds the films of all deploys. A release for each deploy would bury the versions of the repository under
// them. GitHub takes 1000 files in a release, and sets no limit on their size together, so the oldest films go above 900 files.

import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BOT } from "./github.mjs";

const MOST = 900;
const MARK = "<!-- deploy-film -->";

// A file that publish() wrote. Each other one on the release is a person's.
const isOwn = ({ name, uploader }) => uploader?.login === BOT && /^[a-z0-9][a-z0-9-]*-[0-9a-f]{12}\.(mp4|vtt|film\.json)$/.test(name);

/** The files to remove, so that `more` new ones fit. The newest stay, and those of a person. */
export function tooOld(assets, more) {
  const own = assets.filter(isOwn).sort((one, two) => Date.parse(two.created_at) - Date.parse(one.created_at));
  return own.slice(Math.max(0, MOST - more - (assets.length - own.length)));
}

// The job that opened the pages wrote the record, and this job can write to the repository. So the record gives no path and no mark of
// Markdown, and each value has its form.
function recordIn(file, name) {
  const { title, commit, servedAt, durationMs, ...record } = JSON.parse(readFileSync(file, "utf8"));
  const isRight = record.name === name && typeof title === "string" && /^[0-9a-f]{40}$/.test(commit) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(servedAt) && Number.isFinite(durationMs);
  if (!isRight) throw new Error(`The record of the film ${name} is not right, so nothing was published.`);
  return { name, commit, servedAt, durationMs, title: title.replace(/[[\]()<>@`\\\s]+/g, " ").trim().slice(0, 200) };
}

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
    const record = recordIn(at(`${name}.film.json`), name);
    const named = (ending) => `${name}-${record.commit.slice(0, 12)}.${ending}`;
    mkdirSync(join(folder, "assets"), { recursive: true });
    for (const ending of ["mp4", "vtt", "film.json"]) {
      const file = `${name}.${ending}`;
      if (!lstatSync(at(file)).isFile()) throw new Error(`${file} is no file, so nothing was published.`);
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
