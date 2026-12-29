<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# The checks by a person

`node scripts/accessibility.mjs open` prints which are open. Do them on the site as people get it, or on the local
server. The person who does a check writes the result.

## Before you start

1. Choose the pages: the first page, one page of each kind, each form from start to end, and the page after an error.
2. For each page, write down in one line what a person comes to do.
3. Give a screen reader an hour of practice on another site first. It is normal that it is hard at the start.
4. Do each check with the assistive technology alone. Do not help yourself with the mouse.

## After each check

1. Open `behaviour/accessibility/by-hand.js`.
2. Set `result` to `pass` when you did all of what you came to do, and `fail` when you did not. Set `date` to today,
   `person` to your role or GitHub name, and `used` to the versions.
3. For `fail`, write in `notes` what a person cannot do, for the reader of the statement. Open an issue with the page,
   the steps, what you heard or saw, who it stops, and the versions.
4. Run `node scripts/accessibility.mjs statement`.

You have one pair of devices and not the others? Do those that you have, and leave the others as "not done". The
statement names them.

## Screen readers

Do the same seven steps with each one. The keys are in the table below.

1. Open the page, start the screen reader, and close your eyes or turn the screen off.
2. **Listen to the whole page.** Does it say all that the page shows, in an order that makes sense?
3. **Go from heading to heading.** Do the headings alone tell you what is on the page?
4. **Go from landmark to landmark**, such as the navigation, the main part and the footer. Does each part of the page
   have one?
5. **Go from link to link.** Does each link say where it goes, without the text around it?
6. **Fill in the form and send it.** Does each field say its name, what to write and if it is necessary?
7. **Send the form with a mistake.** Do you hear that there is an error, which field it is, and how to correct it? Then
   correct it. Do you hear that it is sent?

| | `screen-reader-nvda` | `screen-reader-jaws` | `screen-reader-voiceover` | `screen-reader-talkback` |
|---|---|---|---|---|
| Where | Windows, with Chrome, Firefox or Edge | Windows, with Chrome or Edge | iPhone or iPad, with Safari | Android, with Chrome |
| Start | `Ctrl+Alt+N` | Open JAWS, then the browser | Settings, Accessibility, VoiceOver | Settings, Accessibility, TalkBack |
| Stop | `NVDA+Q` | From its window | The same setting | The same setting |
| Read all | `NVDA+Down` | `JAWS+Down` | Swipe up with two fingers | Tap three times with two fingers |
| Be quiet | `Ctrl` | `Ctrl` | Tap with two fingers | Tap with two fingers |
| Next item | `Down` | `Down` | Swipe right | Swipe right |
| Next heading | `H` | `H` | Rotor on Headings, then swipe down | Reading control on Headings, then swipe down |
| Next landmark | `D` | `R` | Rotor on Landmarks, then swipe down | Reading control on Landmarks, then swipe down |
| Next link or field | `Tab` | `Tab` | Rotor on Links or Form Controls | Reading control on Links or Controls |
| Press it | `Enter` or `Space` | `Enter` or `Space` | Tap two times | Tap two times |

- `NVDA` and `JAWS` in the table are the key `Insert`. A setting changes it to `Caps Lock`.
- The rotor: put two fingers on the screen and turn them, as you turn a dial.
- The reading control: swipe up and then down in one movement, until you hear the one that you want.
- NVDA is free, from https://www.nvaccess.org/. JAWS needs a licence: the terms of its trial version do not allow a test
  of web pages, so leave the check as "not done" when you have no licence.
- With only a Mac, VoiceOver with Safari is a good first look (`Command+F5`). It does not stand in for the check on a
  phone. Give it a line of its own in `by-hand.js`, with a `title`.
- More help: https://webaim.org/articles/nvda/, https://webaim.org/articles/jaws/, https://webaim.org/articles/voiceover/,
  https://support.apple.com/guide/iphone/iph3e2e2281/ios and
  https://support.google.com/accessibility/android/answer/6151827

## `voice-control`

The pair that GOV.UK names is Dragon 15 or later with Chrome, on Windows. Voice Control on a Mac or an iPhone costs
nothing and is a good first look. Give that a line of its own.

1. Use a headset, and speak as you do with a person.
2. Say the words on each link, button and field, such as "click Send message". Does each one do what it says?
3. On a Mac, say "show names" when nothing happens. A name that differs from the words on the screen is a fault.
4. Fill in the form by voice, and correct one word.
5. Send the form with a mistake, and correct it by voice.

## `magnification`

Use Windows Magnifier (`Windows` and `+`), or Zoom on a Mac: in System Settings, Accessibility, Zoom, turn on "Use
keyboard shortcuts to zoom", then press `Option+Command` and `+`. Set it to 4 times or more.

1. Do what the page is for, from start to end.
2. Can you see which label belongs to which field? A large space between them is a fault.
3. Is each menu, search box and button in the same place on each page?
4. Send the form with a mistake. Does something in your view tell you, or is the message out of your view?

## `plain-language`

Ask a person who did not write the page and does not know the subject.

1. The person reads the page one time, then says in their own words what it is for and what to do. Do not help.
2. Ask which words they did not know. Change each one, or say what it means.
3. Read each error message and each help text alone. Does it say what is wrong and what to do?
4. Read each link and each heading alone. Does it still make sense?
5. Look for sentences of more than 25 words and for two instructions in one sentence. Make them shorter.

## `people-with-disabilities`

A check by you with a screen reader does not show what a person who uses one each day meets.

1. Find people who use assistive technology in their daily life. Pay them, and pay what it costs them to take part.
   https://www.gov.uk/service-manual/user-research/running-research-sessions-with-people-with-disabilities says how.
2. Let them use their own device with their own settings.
3. Ask them to do what the page is for. Watch, and do not help.
4. Write what stopped them. Put no name and nothing about their health in the repository.

## `each-criterion`

The tools test a part of WCAG 2.2. The rest needs judgement: the captions of a video, the sense of an `alt`, help in the
same place on each page, a login with no puzzle, an error that a person can take back.

1. Open https://www.w3.org/WAI/WCAG22/quickref/ and choose the levels A and AA.
2. Go through each criterion on each page that you chose. Write "passes", "fails" or "there is none here".
3. This takes days for a large site. A person who does this work each day is better: see
   https://www.gov.uk/service-manual/helping-people-to-use-your-service/getting-an-accessibility-audit
4. With less time, do the basic check of GOV.UK and leave this one as "not done":
   https://www.gov.uk/government/publications/doing-a-basic-accessibility-check-if-you-cant-do-a-detailed-one

## `open-questions`

`node scripts/accessibility.mjs open` prints each question, with its element.

1. Open the page, and find the element.
2. For contrast on a picture or a gradient, measure the text at the place where it is hardest to read. The text needs 4.5
   to 1, or 3 to 1 when it is large.
3. Write in `questions` how many you looked at. When a later run has more, the check is open again.
