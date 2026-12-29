---
name: accessibility
description: Build a page that people with disabilities can use, read an accessibility finding, list the checks that only a person can do, and write the accessibility statement, to WCAG 2.2 AA as GOV.UK asks. Invoke before you make or change a page, a form or a component, when an accessibility test fails, and before a site goes public.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# accessibility

## What it asks, and of whom

| | A public body in the UK | Each project with this part |
|---|---|---|
| WCAG 2.2 A and AA | A duty by law | The target, and the tests hold it on each pull request |
| Work with assistive technologies | Asked by the Service Standard | A list of checks for a person, which starts as "not done" |
| People with disabilities in research | Asked by the Service Standard | A check on the same list |
| An accessibility statement | A duty by law, with fixed words | A page that says what was checked and what was not |

The regulations are for public bodies, and for some charities and other organisations. Each provider of a service in
the UK must make reasonable adjustments under the Equality Act 2010. This file is not legal advice. The statement of
this part does not have the fixed words of the law. A public body adds them from the model statement (Sources).

## Commands

| What | Command |
|---|---|
| Check each page | `npm run test:behaviour -- accessibility` |
| What a person has not done, or did too long ago | `node scripts/accessibility.mjs open` |
| Write the statement | `node scripts/accessibility.mjs statement` |

A pull request runs the checks in the workflow `behaviour`, with the journeys. They cover each step of each journey in
`behaviour/steps/`, and each address in `pages` of `behaviour/accessibility/settings.js`. Put each page that no journey
visits in `pages`. Against a live address, a journey runs one time more. Put it in `leaveOut` when that does harm.

## Build it right from the start

1. **Use the element of HTML that does the work.** `<button>` acts, `<a href>` goes to a place, `<label>` names a
   field, `<fieldset>` with `<legend>` groups fields, `<details>` opens, `<dialog>` with `showModal()` asks. Each brings
   the keyboard, the focus and the name with it.
2. **Give the page its shape.** One `<h1>`, headings in order, `<main>`, `<nav>`, lists as lists, a table for data with
   `<th>`. Set `lang` and a title that names the page. Put a link to the main content first when a menu comes before it.
3. **Before you write ARIA**, look for the element again. No ARIA is better than wrong ARIA. When there is no element,
   take a pattern of https://www.w3.org/WAI/ARIA/apg/ whole: the role, the states and each key.
4. **Write the order of the page in the HTML.** Do not change it with `order`, `row-reverse` or `tabindex` above 0.
5. **Never take away the focus outline** without a better one. Give the outline a colour for light and for dark.
6. **Let boxes grow.** Use `min-height` and `rem`, and no fixed height around text. Let columns go below each other. Give
   a wide table its own box with `overflow-x: auto` and `tabindex="0"`.
7. **Say an error in words**, beside its field, tied to it with `aria-describedby`. Say what to do. Colour alone does not
   say it. Announce a result that comes without a new page with `role="status"`.
8. **Write an `alt` that says what the picture is for.** Give a picture with no meaning `alt=""`.
9. Make each target 24 by 24 CSS pixels or more. 44 is better for a thumb.

## Read a finding

A finding gives the rule, the WCAG criterion, the element, the views, what a person loses and what to do. Correct the
page. Then look at the screenshots in `target/behaviour/screenshots/accessibility-*/`: `dark`, `spacing` and `zoom`.

| Rule | Look for |
|---|---|
| `text-spacing` | A fixed height, `overflow: hidden` or `nowrap` around text |
| `reflow` | A fixed width, a table or a long word with no box of its own |
| `keyboard-reach` | A `<div>` or `<span>` with a click. An element with the hand pointer counts as a control |
| `keyboard-trap` | A script that stops the Tab key, or moves the focus back |
| `focus-order` | CSS that shows the elements in another order than the HTML |
| `focus-visible` | `outline: none`, or an outline in the colour of the page, often in dark only |
| `focus-covered` | A bar or a banner that stays in place |
| Another name | A rule of axe. The finding gives the address of its page |

- Content that needs two directions, such as a map, is correct in a box that scrolls. Mark it with
  `data-reflow="two-dimensional"`.
- When a fault must stay for a time, a person agrees to it. Then put it in `known` with words for the reader and a plan.
  The checks let it pass, and the statement shows it.
- Never put a finding in `known` to make a build green, and never hide an element from the checks.
- A question is a thing that axe cannot decide, such as text on a picture. `open` prints each one for a person.

## The checks by a person

A tool finds a part of the problems. [by-hand.md](by-hand.md) gives the steps of each other check, for a person who has
never used a screen reader. **Only the person who did a check writes its result** in
`behaviour/accessibility/by-hand.js`. An agent never marks one as done, also when it reads the page's code, drives a
browser or is told that all is well. It prints the open checks and stops there.

## The statement

1. Run the checks, then `node scripts/accessibility.mjs statement`. It reads the last run and `by-hand.js`.
2. A person gives the contact, the name of the site and the organisation in `settings.js`.
3. Serve the page, and put a link to it in the footer of each page.
4. Run the checks again: they open the statement too, and fail when it says another thing than `by-hand.js`.

It says "partially" while a check is open, and names it. "Partially" also says that most of the standard is met. When a
person thinks that this is not so, do not publish the statement: correct the pages first. Your own header, footer and
style stay, because the program writes only between its two marks. Write it again after a large change, and at least
one time in each year.

## The GOV.UK Design System

Use it as a source of patterns that people with disabilities have tested: the forms, the error summary, the question
pages. Its code, GOV.UK Frontend, has the MIT licence. Take it when a service is mostly forms and has no look of its own.

Its look is for services on GOV.UK. Another site must not use the crown or the GOV.UK logotype, the typeface GDS
Transport or the GOV.UK brand colours, and must not look like an official site. Use the generic header, and set
`$govuk-font-family`, the brand colour and your own icons. The page "Using GOV.UK Frontend without GOV.UK branding"
gives the steps.

A component that passes there can fail on your page. Run the checks on it as on your own code.

## Sources

All read on 2026-12-29.

- https://www.gov.uk/service-manual/helping-people-to-use-your-service/making-your-service-accessible-an-introduction
- https://www.gov.uk/service-manual/helping-people-to-use-your-service/testing-for-accessibility
- https://www.gov.uk/service-manual/helping-people-to-use-your-service/understanding-wcag
- https://www.gov.uk/service-manual/technology/testing-with-assistive-technologies
- https://www.gov.uk/guidance/accessibility-requirements-for-public-sector-websites-and-apps (who has the duty)
- https://www.gov.uk/guidance/make-your-website-or-app-accessible-and-publish-an-accessibility-statement
- https://www.gov.uk/guidance/model-accessibility-statement (the words that the law asks for)
- https://www.gov.uk/government/publications/sample-accessibility-statement (the form of the statement)
- https://design-system.service.gov.uk/styles/typeface/ (who must and must not use GDS Transport)
- https://www.gov.uk/service-manual/design/making-your-service-look-like-govuk (the crown, the logotype and the colours)
- https://frontend.design-system.service.gov.uk/using-govuk-frontend-without-govuk-branding/
- https://github.com/alphagov/govuk-frontend/blob/main/LICENSE.txt
- https://www.w3.org/TR/WCAG22/

Contains public sector information licensed under the Open Government Licence v3.0.
