# What the engine and its benchmark need from marginalia

marginalia is a graph that can hold the intent of a repository and its work items. The engine works without it. This file has the open questions to its repository.

The benchmark splits an `INTENT.md` into issues, and the engine builds them. Who splits the intent can read the graph of the repository through the MCP server `marginalia-seon`.

## 1. The MCP server is not on npm

npm answers 404 for `@polycode-projects/marginalia-seon` (1 January 2027), so `add engine` lays no `.mcp.json`. `transform.yml` attaches the servers of a `.mcp.json` when the repository has one and the secret `MARGINALIA_API_KEY`. `MODELS.md` says how.

**Wanted:** the package on npm, or another `.mcp.json` that a runner of GitHub can start.

## 2. Access for the one who splits the intent

The id of a graph is the secret `MARGINALIA_GRAPH_ID` of each repository, and nobody can read a secret back.

**Wanted:** a key for the server, and the id of the graph of each benchmark repository. They go by a private channel, and never in this file.

## 3. Which repository has a graph

**Wanted:** a yes for each benchmark repository and for `repository0`. `sandbox` gets another intent at each run, so it may have no graph on purpose.

## 4. Who starts a run in the benchmark

One of three starts each run: a person, the session that runs the benchmark, or marginalia by a dispatch. The schedule is off in the benchmark repositories.

**Wanted:** a yes to this.

## When the graph is not there

The session splits the intent from `INTENT.md` and the code, and writes "graph not consulted" in the report. The run is valid.
