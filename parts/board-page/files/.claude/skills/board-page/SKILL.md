---
name: board-page
description: Turn on the private Pages site of the board, publish the board page to it, and turn it off again. Invoke for "/board-page", "put the board on a page", "read the board on my phone", or when bin/publish-board says that there is no private Pages site.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# board-page

`bin/board` makes the board page on this computer. `bin/publish-board` puts a copy of it on the private Pages site of
`{{github}}`. The page holds session links and local paths, so it is published only when the repository and the site are
private. `bin/publish-board` and the workflow `board-page.yml` each read that again before they publish.

A site can be private only in an organisation of GitHub Enterprise Cloud. In another organisation, use `bin/board` on this
computer.

## Turn it on, once

Each of the steps 2 to 5 writes to GitHub. Show the operator the commands, and wait for a yes.

1. Read that the repository is private. The answer is `true`:

   ```bash
   gh api repos/{{github}} --jq .private
   ```

2. Make the site, with GitHub Actions as its source:

   ```bash
   gh api -X POST repos/{{github}}/pages -f build_type=workflow
   ```

3. Make the site private, then read it back. The answer is `false`:

   ```bash
   gh api -X PUT repos/{{github}}/pages -F public=false
   gh api repos/{{github}}/pages --jq .public
   ```

   On any other answer, stop here and say what GitHub answered.
4. Let the workflow run:

   ```bash
   gh variable set BOARD_PAGE --body on -R {{github}}
   ```

5. Publish. The last line is the address of the site:

   ```bash
   bin/publish-board
   ```

6. Ask the operator to open the address in a browser that is signed out. GitHub asks for a sign-in. When it shows the board,
   turn the site off at once.

## Publish

Run `bin/publish-board` after work that changed more than the documents of this repository, because it reads each repository. It
commits the page to the branch `board-page`, which holds nothing else, and starts the workflow. A push to `main` that changes the
board, a plan, a wave set, a command or a measure renews those parts of the page with no command.

When it fails, say so in one line and go on. The page never holds up other work.

## Turn it off

```bash
gh variable set BOARD_PAGE --body off -R {{github}}
gh api -X DELETE repos/{{github}}/pages
```

Do this before the repository becomes public. The branch `board-page` keeps each copy that was published, so its removal is
the operator's step before that change too.
