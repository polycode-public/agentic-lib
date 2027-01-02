// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// One issue on GitHub while a film is gone. The label finds it, because a person who is not a member of the repository
// cannot set one. The list is by label and not by search, because the search of GitHub is some minutes behind.

export const LABEL = "film-gone";
export const TITLE = "A film is gone from YouTube";

const bodyOf = (gone) =>
  [
    "A person who opens one of these films sees nothing:",
    "",
    ...gone.map(({ name, text }) => `- \`${name}\`: ${text}`),
    "",
    "Look at the film in YouTube Studio. The skill `youtube` says how to put a film back.",
    "The workflow `youtube-check` closes this issue when each film is there.",
  ].join("\n");

/** What to do with the issue, from the states of the films. */
export function issueSteps(films, gh) {
  const open = JSON.parse(gh(["issue", "list", "--label", LABEL, "--state", "open", "--limit", "100", "--json", "number,title,body"]))
    .filter(({ title }) => title === TITLE)
    .sort((one, two) => one.number - two.number);
  const [first, ...more] = open;
  // A film of the issue stays in it until people see it again. One whose upload.json was deleted waits for its new upload, and one that
  // Google holds is private. A film that nobody wants any more has no folder, so it is not in the list.
  const isNamed = ({ name }) => first?.body.includes(`\n- \`${name}\`: `);
  const gone = films.filter((film) => film.state === "gone" || (["waits", "held"].includes(film.state) && isNamed(film)));
  const steps = more.map(({ number }) => ({ do: "close", number, text: "An older issue has these films." }));
  // With no answer for a film, nobody knows that it is back.
  const isSure = films.every(({ state }) => state !== "unknown");
  if (gone.length === 0) return first && isSure ? [...steps, { do: "close", number: first.number, text: "Each film is there." }] : steps;
  const text = bodyOf(gone);
  if (!first) steps.push({ do: "create", text });
  else if (isSure && first.body.replaceAll("\r\n", "\n").trim() !== text) steps.push({ do: "edit", number: first.number, text });
  return steps;
}

export function writeIssue({ do: action, number, text }, { gh, print }) {
  print(`${action} the issue${number ? ` #${number}` : ""}`);
  if (action === "create") {
    gh(["label", "create", LABEL, "--color", "D93F0B", "--description", "A film is gone from YouTube", "--force"]);
    gh(["issue", "create", "--title", TITLE, "--label", LABEL, "--body-file", "-"], text);
  }
  if (action === "edit") gh(["issue", "edit", String(number), "--body-file", "-"], text);
  if (action === "close") gh(["issue", "close", String(number), "--comment", text]);
}
