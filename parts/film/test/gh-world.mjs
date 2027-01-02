#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A stand-in for gh: the runs, the release, the pull requests and the comments of one repository, in the JSON file GH_WORLD.

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const file = process.env.GH_WORLD;
const world = JSON.parse(readFileSync(file, "utf8"));
const words = process.argv.slice(2);
world.calls.push(words.slice(0, 4).join(" "));
world.next ??= 100;
const save = () => writeFileSync(file, JSON.stringify(world));
const answer = (value) => {
  save();
  console.log(JSON.stringify(value));
};
function absent() {
  save();
  console.error("gh: Not Found (HTTP 404)");
  process.exit(1);
}

if (words[0] === "release" && words[1] === "upload") {
  const files = words.slice(3, words.indexOf("--clobber"));
  if (words[2] !== world.release?.tag_name) absent();
  for (const path of files) {
    const name = basename(path);
    world.assets = world.assets.filter((asset) => asset.name !== name);
    world.assets.push({ id: (world.next += 1), name, uploader: { login: "github-actions[bot]" }, created_at: new Date().toISOString(), browser_download_url: `https://github.example/${name}`, size: readFileSync(path).length });
  }
  save();
} else {
  const method = words[words.indexOf("--method") + 1];
  const url = new URL(words.find((word) => word.startsWith("repos/")), "https://api.github.example/");
  const path = url.pathname.replace(/^\/repos\/owner\/app\//, "");
  const body = words.includes("--input") ? JSON.parse(readFileSync(0, "utf8")) : undefined;
  const page = (list) => list.slice((Number(url.searchParams.get("page") ?? 1) - 1) * 100).slice(0, 100);
  const [, number] = /^issues\/(\d+)\/comments$/.exec(path) ?? [];
  const [, comment] = /^issues\/comments\/(\d+)$/.exec(path) ?? [];
  const [, asset] = /^releases\/assets\/(\d+)$/.exec(path) ?? [];
  const [, commit] = /^commits\/(\w+)\/pulls$/.exec(path) ?? [];
  const [, run] = /^actions\/runs\/(\d+)$/.exec(path) ?? [];
  if (run) world.sources?.[run] ? answer(world.sources[run]) : absent();
  else if (path === "actions/workflows/deploy.yml/runs") {
    // Each question takes one answer, and the last one stays.
    answer({ workflow_runs: world.runs.length > 1 ? world.runs.shift() : world.runs[0] });
  } else if (path === "releases/tags/films") world.release ? answer(world.release) : absent();
  else if (path === "releases" && method === "POST") answer((world.release = { id: 1, author: { login: "github-actions[bot]" }, ...body }));
  else if (path === "releases/1/assets") answer(page(world.assets));
  else if (asset && method === "DELETE") {
    world.assets = world.assets.filter(({ id }) => id !== Number(asset));
    save();
  } else if (commit) answer(page((world.pulls[commit] ?? []).map((pull) => ({ base: { ref: "main" }, ...pull }))));
  else if (number && method === "GET") answer(page(world.comments.filter(({ pull }) => pull === Number(number))));
  else if (number) {
    world.comments.push({ id: (world.next += 1), pull: Number(number), user: { login: "github-actions[bot]" }, ...body });
    answer({});
  } else if (comment && method === "PATCH") {
    Object.assign(world.comments.find(({ id }) => id === Number(comment)), body);
    answer({});
  } else absent();
}
