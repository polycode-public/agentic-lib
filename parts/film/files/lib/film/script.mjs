// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Reads a scene script, films/<name>.js, and gives the steps of the film. The steps themselves are those of the behaviour
// tests. The script adds only words to them, by the name of the step, so a step that changes there changes here.

import { captionLines } from "./captions.mjs";

const KEYS = ["title", "description", "steps", "words"];
const WORDS = ["chapter", "caption", "headline", "keyWord"];
const HEADLINE = 40;

const isText = (value) => typeof value === "string" && value.trim() !== "";

/**
 * @param {{title: string, description: string, steps: {name: string, run: Function}[], words?: object}} film
 * @returns {{name: string, run: Function, chapter?: string, caption: string, headline?: string, keyWord?: string}[]}
 */
export function stepsOfFilm(film) {
  const faults = [];
  const { title, description, steps = [], words = {} } = film ?? {};
  for (const key of Object.keys(film ?? {})) if (!KEYS.includes(key)) faults.push(`it has an unknown key "${key}"`);
  if (!isText(title)) faults.push("it has no title");
  if (!isText(description)) faults.push("it has no description");
  if (steps.length === 0) faults.push("it has no steps");

  const names = steps.map(({ name }) => name);
  for (const name of new Set(names.filter((name, index) => names.indexOf(name) !== index))) faults.push(`two steps have the name "${name}"`);
  for (const [name, own] of Object.entries(words)) {
    // A step that got another name would lose its words with no sign of it.
    if (!names.includes(name)) faults.push(`it has words for the step "${name}", and the journey has no such step`);
    for (const key of Object.keys(own)) if (!WORDS.includes(key)) faults.push(`the words of "${name}" have an unknown key "${key}"`);
    for (const key of WORDS) if (key in own && !isText(own[key])) faults.push(`the ${key} of "${name}" is empty`);
    if (own.headline?.length > HEADLINE) faults.push(`the headline of "${name}" is longer than ${HEADLINE} characters`);
    if (own.keyWord && !own.headline?.split(/\s+/).includes(own.keyWord)) faults.push(`the headline of "${name}" has no word "${own.keyWord}"`);
  }

  // A step with no words of its own still has a caption: its name says what the person does.
  const all = steps.map(({ name, run }) => ({ name, run, caption: name, ...words[name] }));
  for (const { name, caption } of all) {
    try {
      if (isText(caption)) captionLines(caption);
    } catch (error) {
      faults.push(`the caption of "${name}" ${error.message}`);
    }
  }
  if (all.length > 0 && all.some(({ chapter }) => chapter) && !all[0].chapter) faults.push("its first step starts no chapter, and a later one does");
  if (faults.length > 0) throw new Error(["The scene script has a fault.", ...faults.map((fault) => `  ${fault}`)].join("\n"));
  if (!all[0].chapter) all[0].chapter = title;
  return all;
}
