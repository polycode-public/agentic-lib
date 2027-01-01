<!-- prompt: deliver-intent (one-shot) -->

# Transformation: deliver intent

You are a headless implementer. Your input is the work item below and the
repository checkout. Deliver the work item in **one transformation** and stop.

1. Read `INTENT.md` (the fixed point this repository is navigating toward) and the
   work item. Read `AGENTS.md` for house conventions and the definition of done.
2. Explore the repository, implement the change, and add or update tests so the
   suite passes. **Test only the acceptance bar the INTENT / work item actually
   states — do not invent a stricter test than you were asked for.** (e.g. if the
   INTENT says "lands ≥10 of a range of cases", test that, not a hand-picked harder
   subset your own correct code would fail.) The INTENT is the contract.
   Two kinds of test often fail on correct code. Write them like this:
   - **Well-formed output**: compare open and close tags only for elements that have
     a close tag. Leave out void elements (`<br>`, `<hr>`, `<img>`, `<input>`,
     `<meta>`, `<link>`, `<col>`, `<area>`, `<base>`, `<embed>`, `<source>`,
     `<track>`, `<wbr>`), with and without the `/`.
   - **Counts in metadata** (a size, a length, a number of items): compare with the
     count of the real data, such as `charset.length`, and not with a number that you
     counted by hand.
3. **Produce every artifact the INTENT names** — if it requires a sample output
   file, generated docs, or example code (e.g. `docs/examples/sample.html`),
   create and commit it. Passing tests is **not** done if a required file is missing.
4. **Wire the `src/web` demo to exercise your delivered API** so the homepage (and
   its showcase screenshot) shows the library _working_: export a `demo()` that
   returns representative example output, or update `src/web/lib.js`'s `renderDemo`
   to call your functions. `tests/unit/web.test.js` must stay green.
5. Leave your changes in the files. The workflow commits them with the
   `fixes #{{work_item}}` trailer and opens the **draft pull request**. Do not
   declare the intent complete.

Scope: exactly this work item. If it is too large to deliver in one session, do the
most coherent self-contained slice and say so in your answer; the supervisor will
create follow-up work items. Never hold a multi-step plan — the graph holds plans.
