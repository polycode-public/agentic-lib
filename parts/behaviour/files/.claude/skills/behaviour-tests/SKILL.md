---
name: behaviour-tests
description: Write, run and read the tests that follow a person through the pages in a browser, on this machine, against a live address and in CI. Invoke before you add or change a page or a journey, after a deploy, and when a behaviour test fails, is slow or fails only sometimes.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# behaviour-tests

## Run

The first time on a machine: `npx playwright install chromium`.

| Where | Command |
|---|---|
| This machine, with the local server | `npm run test:behaviour` |
| A live address | `BASE_URL=https://example.org/ npm run test:behaviour` |
| One journey | `npm run test:behaviour -- contact` |
| CI | A pull request runs `.github/workflows/behaviour.yml`. Start it by hand with `base_url` to test a live address. |

`behaviour/settings.js` holds the command and the port of the local server. The run stops when another program
has the port. Then stop that program, or give its address in `BASE_URL`.

## Write a journey

1. Write the steps in `behaviour/steps/<journey>.js`: a list of `{ name, run(page) }`. The name says what the
   person does.
2. Find an element by what the person reads: `getByRole`, `getByLabel`, `getByText`.
3. End each step with an `expect` for what the person sees next. Never wait for a fixed time.
4. Open a page with a relative address: `page.goto("./")`.
5. Call the list from `behaviour/<journey>.behaviour.js` with `runSteps`, as `contact.behaviour.js` does.

`runSteps` takes a screenshot of each step at two widths, then checks the reader view. The check fails on raw
markup, a stack trace, `undefined`, `NaN`, `[object Object]`, a placeholder, text that does not fit its box and
a page that scrolls sideways on a phone. When a text is correct, give it in `allow`, or mark its element with
`data-reader-view="ignore"`. Never switch the check off to make a test pass.

`contact` and the page in `site/` are examples. `agentic-lib remove-examples` takes them away. Do it when you have a journey and a server of your own, and then name your server in `command` of `behaviour/settings.js`.

A journey against a live address changes live data. Use a test user, and data that does no harm.

## Passwords

Set `usesPassword: true` in `behaviour/settings.js` before a test types a password, a code or a key. Read the
value from an environment variable (`TEST_USER_PASSWORD` in CI). Never write it in a file of the repository.

## Read the evidence

A passed test does not say what a person sees. Open the screenshots in `target/behaviour/screenshots/`, each
step at both widths, and look at them before you say that a page is right.

| Evidence | Where |
|---|---|
| Screenshots of the steps | `target/behaviour/screenshots/` |
| Report, with video and trace of a failure | `npx playwright show-report target/behaviour/report` |
| In CI | The artifacts `behaviour-screenshots` and `behaviour-report` of the run |

## A test that fails, is slow or fails only sometimes

1. Read the first error, then the screenshot of the last step and the video.
2. A "flaky" result in CI passed on its retry. Treat it as a fault. Run it again with
   `npm run test:behaviour -- <journey> --repeat-each=10`.
3. The usual causes: a step with no `expect` at its end, two tests that share data, and an element that moves.
4. Do not add a fixed wait, more retries or a longer timeout before you know the cause.
5. For a slow run, read the time of each step in the report. Check the load of the machine before you trust a
   time.

## Split a long suite

1. Run the suite once, then `node scripts/behaviour-shard.mjs --times target/behaviour/results.json`.
2. Commit `behaviour/times.json`.
3. Run part 1 of 3: `npm run test:behaviour -- $(node scripts/behaviour-shard.mjs 1/3)`.
