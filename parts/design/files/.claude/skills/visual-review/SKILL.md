---
name: visual-review
description: Judge the screenshots of each changed page as a person sees them, at a phone's and a laptop's width, light and dark, and give a list of faults by page. Invoke after a change to anything that a person sees (a page, a shared stylesheet, a component), before a site goes public, or when the operator asks for a visual, look or screenshot review.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# visual-review

A test proves what the page holds. This review proves what a person sees: open each picture with the Read tool and judge it.
Run it when the tests pass. A change of a few words in one component does not need it. When you are not sure, run it on the pages
that the change reaches.

## The steps

1. **Take the pictures** of the page as it is now:

   ```bash
   npm run test:behaviour -- accessibility
   ```

   A finding of this run is a fault too. Go on with the review, because the pictures are there. From a run in CI, get the artifact
   `behaviour-screenshots` with `gh run download <run-id> -n behaviour-screenshots -D target/behaviour/screenshots`.
2. **List them** by page and step: `node scripts/visual-review.mjs`, or with a word of the page's name. Each step has five
   views: laptop and phone, each light and dark, and 320 px. The first line of each step has the time of its oldest picture. When
   that is before the change, go back to step 1.
3. **Read the width** in the list. A picture that is wider than its screen (375 px for the phone, 320 px for the last view)
   shows a page that scrolls to the side.
4. **Open each picture** of each step that the change reaches, one at a time, and judge it by the criteria. Never judge a view from
   another one: dark has faults that light does not show. A view under "not taken" has the same state in another step.
   Find it there, or say that nobody saw it.
5. **Give the result**, below. Correct each fault that the change caused, and start again at step 1 for that page.

When you wrote the page, give the review to a new agent with this file, the list and `DESIGN.md`, and not your own opinion of
the page.

## The criteria

| # | Criterion | It fails when |
|---|---|---|
| 1 | Real data | There is `test`, `foo`, lorem ipsum, `0` everywhere, a name that nobody has, or figures that do not add up |
| 2 | No bug | A person would report it: `undefined`, `null`, `NaN`, `[object Object]`, raw markup, an error where success is expected, a wait that does not end |
| 3 | Clean edges | Text or a control is cut at a box or at the edge, a table is wider than its card, the page scrolls to the side |
| 4 | Space that works | Most of the picture is empty or is a banner, and the content is a small strip |
| 5 | Readable | Text is too small or too pale for its background, lines are longer than about 80 characters, elements lie on each other |
| 6 | Nothing in the way | A banner, a message or a tooltip covers the point of the step |
| 7 | Safe | It shows a real person's name or address, a token or a password |
| 8 | One set | The same component differs between two pages, or a width or a colour scheme loses something that the other has |
| 9 | The direction | The page does not follow `DESIGN.md`, or would fit any other product as well |
| 10 | The next step | A person cannot say in five seconds what the page is for and what to do |

Criterion 9 needs `DESIGN.md` (the skill `design`). Without it, write "no direction" one time, and do not fail each page for it.

## The result

One table for each page, and a page with no fault has one line that says so:

| Page and step | View | Criterion | What a person sees |
|---|---|---|---|
| contact, 01 open the form | phone, light | 5 | The line under the heading is pale grey on white |

- Say how many pictures you opened, and each view that nobody saw.
- Describe what is in the picture. Do not guess the cause in the code before you look there.
- A fault that the change did not cause goes on the board as a row of its own, with the page, the view and what a person sees.
  Pictures in `target/` go away, so do not name them there.
- **Accessibility is not proved here.** A picture does not show the keyboard, a name or the order. `/accessibility` comes last, and
  it wins.
