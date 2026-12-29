---
name: wake
description: Come out of cool-down and resume normal work. Invoke only when the operator lifts cool-down in their own words, such as "wake", "carry on" or "resume".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# wake

Read `.claude/skills/cool-down/SKILL.md` and follow its "Waking up" section. Each rule there has its own Waking note.

- **Only the operator wakes a session.** "Carry on", "resume" or `/do-next` is enough. Silence, an idle hour and a green branch are not consent.
- **The eight steps run in order.** When one cannot complete, say which and why, and stay cool. Steps 1, 3, 4 and 5 cover every repository of `repositories.toml` with work in flight, one at a time.
- **Waking ends with a board render** and the four-line report: agents, branches, board, next. After 60 minutes, render anyway and carry on.

When cool-down is not on, say so and do nothing.
