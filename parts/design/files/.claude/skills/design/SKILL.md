---
name: design
description: Give a page a design of its own, in a fixed order — the direction, the components, the review of the screenshots, and accessibility last. Invoke before you make a page, a site or a component that a person sees, when the look of one changes, or when a page looks like every other one.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# design

Do the steps in this order. Each one works on what the one before it decided.

| Step | Skill | What it decides |
|---|---|---|
| 1. Direction | `/frontend-design` | Who the page is for, its one job, and what makes it look like itself: colour, type and layout |
| 2. Components | This file, with the search of `/ui-ux-pro-max` | The parts of the page, made of the direction |
| 3. Review | `/visual-review` | What a person sees in the screenshots, and the faults of each page |
| 4. Accessibility | `/accessibility` | Whether each person can use it |

**Accessibility wins.** When the direction or a component asks for something that an accessibility check refuses, change the
design: a darker colour, a larger target, a visible focus, less motion. Never put a finding in `known` to keep a look.

## 1. The direction

Load the skill `frontend-design` and follow it, before any HTML. Write what it decides in `DESIGN.md` at the root, in less than
one page: the person and the job of the page, four to six colours with their hex values for light and for dark, the typefaces with
their roles, the layout, and the one thing that a person remembers. When `DESIGN.md` is there, read it and keep to it. A new
direction is the operator's choice.

## 2. The components

1. Put each value of `DESIGN.md` in one place, as custom properties of CSS on `:root`, with the dark values beside them. A
   component names a property and holds no colour or size of its own.
2. Look for the component in this repository first. Two buttons that do the same work look the same.
3. Search for what is known of the component and of its states. It needs Python 3 and no package, and it uses no network:

   ```bash
   python3 .claude/skills/ui-ux-pro-max/scripts/search.py "error summary validation" --domain ux
   python3 .claude/skills/ui-ux-pro-max/scripts/search.py "input focus states" --stack html-tailwind
   python3 .claude/skills/ui-ux-pro-max/scripts/search.py "decorative icon aria hidden" --domain icons
   ```

   One query has two to five words on one subject. `--stack` takes the stack of this repository. An answer is advice: `DESIGN.md`
   and `/accessibility` win over it. With no Python 3, go on without the search, and say so.
4. Use the element of HTML that does the work ("Build it right from the start" in `/accessibility`).
5. Make each state: empty, one item, many items, a long name, an error, a wait, the focus and disabled.
6. Put each state that a person can reach in a journey of `behaviour/steps/`, so that step 3 has a picture of it.

## 3. The review

Run `/visual-review`. Correct what it finds, and run it again on the pages that changed.

## 4. Accessibility

Run `npm run test:behaviour -- accessibility` after the last change of the look, and follow `/accessibility` for each finding. A
correction that changes the look goes back to step 3 for that page.
