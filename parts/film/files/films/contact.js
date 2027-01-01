// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The film of the journey "send a message". Its steps are those of the behaviour test, so one change of a step changes both.
// The words belong to a step by its name. A step with no words has its name as the caption. Replace this film with your own.

import { sendAMessage } from "../behaviour/steps/contact.js";

export default {
  title: "How to send us a message",
  description: "A person opens the contact form, writes a message and sends it.",
  steps: sendAMessage,
  words: {
    "Open the contact form": {
      chapter: "The form",
      caption: "The contact form asks for two things: your name and your message.",
      headline: "Two fields, one form",
    },
    "Write the message": {
      chapter: "Your message",
      caption: "Write your name, then say what you need in your own words.",
      headline: "Say what you need",
      keyWord: "need",
    },
    "Send the message": {
      chapter: "The answer",
      caption: "Send it. The page thanks you by name, so you know that we have it.",
      headline: "See that it arrived",
      keyWord: "arrived",
    },
  },
};
