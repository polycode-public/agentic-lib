// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the accessibility checks need to know about this project. The file is yours: the part laid it once.

export default {
  // The pages to check, as addresses relative to the base address. The pages of each journey in behaviour/steps/ are
  // checked too, after each step. So a page that a journey visits does not need a line here. When the tests start the server of
  // the part site, each HTML file of the site is checked too.
  pages: ["./"],

  // The journeys that the accessibility checks do not repeat, by their name, such as "contact: send a message".
  // Use it for a journey that must not run two times on a live address. The statement names each one.
  leaveOut: [],

  // The problems that stay for now. The checks let them pass, and the statement tells people about them.
  // `rule` and `element` are the words of the finding. `problem` and `plan` are for the reader of the statement.
  //   { rule: "color-contrast", element: ".hint", problem: "The hints are too pale.", plan: "We fix this in March 2027." }
  known: [],

  // The page that `node scripts/accessibility.mjs statement` writes. An empty text stays out of the page.
  statement: {
    file: "site/accessibility.html",
    website: "this website",
    organisation: "",
    // How a person reports a problem. A person of the project fills this: at least one of the three.
    contact: { email: "", phone: "", page: "" },
    // In how many days you answer. Leave 0 when you cannot promise it.
    answerDays: 0,
  },
};
