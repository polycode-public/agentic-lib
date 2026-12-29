// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The checks that no tool can do, and what a person found. The file is yours: the part laid it once.
//
// Only a person who did the check writes here. An agent never changes a result, a date or a person.
// `.claude/skills/accessibility/by-hand.md` gives the steps of each check.
//
//   result   "not done", "pass" or "fail"
//   date     the day of the check, YYYY-MM-DD
//   person   who did it: a role or a GitHub name. The statement does not show it
//   used     the versions: "NVDA 2026.3, Firefox 146, Windows 11"
//   notes    for "fail", what a person cannot do, in words for the reader of the statement
//
// `node scripts/accessibility.mjs open` prints what is not done and what is older than `olderThanDays`.
// A check that you delete here counts as not done. Give a check of your own the key `title`.

export default {
  // GOV.UK asks for a review at least one time in each year.
  olderThanDays: 365,

  checks: {
    "screen-reader-nvda": { result: "not done", date: "", person: "", used: "", notes: "" },
    "screen-reader-jaws": { result: "not done", date: "", person: "", used: "", notes: "" },
    "screen-reader-voiceover": { result: "not done", date: "", person: "", used: "", notes: "" },
    "screen-reader-talkback": { result: "not done", date: "", person: "", used: "", notes: "" },
    "voice-control": { result: "not done", date: "", person: "", used: "", notes: "" },
    "magnification": { result: "not done", date: "", person: "", used: "", notes: "" },
    "plain-language": { result: "not done", date: "", person: "", used: "", notes: "" },
    "people-with-disabilities": { result: "not done", date: "", person: "", used: "", notes: "" },
    "each-criterion": { result: "not done", date: "", person: "", used: "", notes: "" },
    // `questions` is how many questions of the tools the person looked at.
    "open-questions": { result: "not done", date: "", person: "", used: "", notes: "", questions: 0 },
  },
};
