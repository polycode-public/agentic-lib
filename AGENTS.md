# AGENTS.md: agentic-lib

Guidance for an agent that works on this repository. [`CLAUDE.md`](CLAUDE.md) has the full rules, and they apply to each agent.

agentic-lib is a versioned software factory for Claude Code. `bin/agentic-lib.js` lays the kit (`kit/`) and the parts (`parts/<name>/`) in another repository. The one-shot delivery engine is the part `engine` (`.github/workflows/transform.yml`, `components/`, `seeds/`, `missions/`).

- Node.js 24 or later, ES modules, no TypeScript. One runtime dependency: `smol-toml`.
- Test with `npm test` and `npm run test:kit`.
- The kit and the parts are text that other repositories get. Their master is here.
- No name, account number, address or path of one estate goes in `kit/` or `parts/`.
- Do not merge, push to `main`, delete a branch, rewrite history or move a tag without permission.
