// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the films need to know about this project. behaviour/settings.js gives the local server.

export default {
  // The page is laid out at this size, and drawn `scale` times as sharp: 1280x720 and 1.5 give a film of 1920x1080.
  viewport: { width: 1280, height: 720 },
  scale: 1.5,
  fps: 30,

  // The environment variables whose values no film shows. A field for a password is always safe.
  secrets: ["TEST_USER_PASSWORD"],

  // The films that prove a deploy: the files that make the pages of each film. When a deploy changes one of them, the
  // workflow deploy-film makes the film again on the live address. A film with no line here is never made by a deploy.
  // The patterns are those of path.matchesGlob in Node.js: "site/**" is each file below site/. For the example film it is
  //   shows: { contact: ["site/**"] },
  shows: {},

  // The command that makes the voice, when you ask for it with --voice. It writes an mp3 of {text} in {file}.
  // This one is Amazon Polly, with the AWS CLI and an AWS profile that may call polly:SynthesizeSpeech.
  voice: ["aws", "polly", "synthesize-speech", "--engine", "neural", "--voice-id", "Amy", "--output-format", "mp3", "--text", "{text}", "{file}"],
};
