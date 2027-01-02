---
name: film
description: Make a film of a journey through the pages, with a pointer, headlines, captions, chapters, a transcript and stills, from the steps of the behaviour tests. Invoke to make, change or check a film or a demo of the product, and after a change of a page that a film shows. Also to record a person in a real browser on a Mac, and to cut that recording with masks, captions and a clock.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# film

A film comes from two files. `behaviour/steps/<journey>.js` has the steps, and the behaviour test runs the same ones.
`films/<name>.js` has the words. To change a film, change one of them and make the film again. Never cut the mp4.

## Make

The first time on a machine: `npx playwright install chromium`, then `brew install ffmpeg` on a Mac or
`sudo apt-get install ffmpeg` on Debian and Ubuntu. `bin/film tools` says whether ffmpeg can do the work.

| What | Command |
|---|---|
| A film of the local server | `bin/film make contact` |
| A film of a live address | `bin/film make contact --base-url https://example.org/ --commit <sha> --out target/film` |
| The same with a voice | `bin/film make contact --voice` |
| The checks alone | `bin/film check target/film/contact` |
| In CI | Start the workflow `film` by hand. The film is its artifact `film-<name>` |

`--commit` is written in the record of the film: give the commit that the address serves.
A film of a live address changes live data. Use a test user, and data that does no harm.

With `--served-at <time>`, the commit and that time stand small in a corner of the picture, and in the record.

**A deploy can make the film by itself,** as the proof of what is live. Give the film a line in `shows` of `films/settings.js`, with the files that
make its pages. The skill `deploy` of the part deploy says how to switch it on, and what to look at before.

## The files of a film, in `target/film/<name>/`

| File | What it is |
|---|---|
| `<name>.mp4` | H.264, with a fixed frame rate |
| `<name>.vtt` | The captions. The picture does not hold them, so publish this file with the film |
| `<name>.transcript.md` | The words, for a person who cannot see or hear the film |
| `<name>.film.json` | The record: the address, the commit, the time at which it was served, the chapters and the time of each step |
| `stills/` | The page after each step, with no pointer and no headline |

## Write the words

1. Use the steps of a journey that has a test and passes. A new journey starts in the skill `behaviour-tests`.
2. Give the words under the name of each step. A step with no words has its name as the caption.
3. The caption says why the person does this. It has at most two lines of 42 characters. Read it aloud.
4. The headline is three to six words that stand on the page. `keyWord` is one word of it, in another colour.
5. `chapter` starts a chapter at that step. The first step starts the first one.

The film waits until a person has read each caption. So a film that is too long has too many words.

## Look before you publish

The checks read the times and the file. They do not see the picture. Open each still, then play the film:

- Does the headline stand clear of what the step is about?
- Does each caption agree with what the page shows at that moment?
- Is there a name, an address or a number of a real person? The film hides passwords, and not personal data.

## Secrets

A field for a password or a one-time code shows dots, also when the page has a button that shows the password. So does each
field that gets the value of a variable in `secrets` of `films/settings.js`. Add `data-secret` to another field that must
show dots. When the page itself shows a secret in its text, there is no film, and the message names the step.
A secret of fewer than 4 characters shows dots, and the page's text is not searched for it.

## The voice

`voice` in `films/settings.js` is a command that writes an mp3 of `{text}` in `{file}`. The default is Amazon Polly with the
AWS CLI, which costs money for each letter. Another program can take its place. The words go to that service.

## A recording of a real browser

When a person must do it in their own browser, as with a sign-in or a page of another company, a Mac records the window and
an edit list says what the film shows. Read `recording.md` beside this file.

## Limits

- The film shows one page. A step that opens a second tab works, and the film stays on the first one.
- A slow page is as slow in the film. Warm it before you start.
