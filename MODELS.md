# The provider and the model of the engine

`transform.yml` runs `claude -p`. Environment variables choose the provider and the model, and the workflow passes them on. There are two lanes, and each run is paid by its tokens. The workflow passes no sign-in of a Claude plan.

|           | Anthropic lane                                                                      | Bedrock lane                                  |
| --------- | ----------------------------------------------------------------------------------- | --------------------------------------------- |
| Switch    | The secret `ANTHROPIC_API_KEY`                                                      | The variable `CLAUDE_CODE_USE_BEDROCK` is `1` |
| Sign-in   | The key                                                                             | GitHub OIDC and the role of `AWS_OIDC_ROLE`   |
| Region    | None                                                                                | `AWS_REGION`, or `eu-west-2` without it       |
| Model     | The input `model` of the workflow. When it is blank, the variable `ANTHROPIC_MODEL` | The variable `ANTHROPIC_MODEL` alone          |
| Who bills | Anthropic                                                                           | AWS, in the account of the role               |

The workflows of `seeds/` give `model: haiku`. So on the Anthropic lane, change that line to change the model. On the Bedrock lane the line does nothing.

## The name of a model

- **Anthropic lane:** a short name (`opus`, `sonnet`, `haiku`, `fable`) or the id of a model. A short name takes the version that Claude Code has for it.
- **Bedrock lane:** the id of an inference profile, such as `eu.anthropic.claude-haiku-5-5`. This lists those of a region:

  ```sh
  aws bedrock list-inference-profiles --region eu-west-2 --query 'inferenceProfileSummaries[].inferenceProfileId'
  ```

| Model             | Id                  | Profile for a run from `eu-west-2`   | USD for a million tokens, in and out                             |
| ----------------- | ------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| Claude Haiku 5.5  | `claude-haiku-5-5`  | `eu.anthropic.claude-haiku-5-5`      | 0.10 and 0.50. With a prompt above 100,000 tokens, 0.50 and 2.50 |
| Claude Sonnet 5.6 | `claude-sonnet-5-6` | `global.anthropic.claude-sonnet-5-6` | 2 and 10                                                         |
| Claude Opus 5.6   | `claude-opus-5-6`   | `global.anthropic.claude-opus-5-6`   | 4 and 20                                                         |
| Claude Fable 5.2  | `claude-fable-5-2`  | `eu.anthropic.claude-fable-5-2`      | 8 and 40                                                         |

Read on 2 January 2027. The prices are those of the [Anthropic API](https://platform.claude.com/docs/en/about-claude/pricing), and AWS has its own. The ids are in the [overview of the models](https://platform.claude.com/docs/en/about-claude/models/overview), and the profiles in the card of each model, such as that of [Haiku 5.5](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html). A `global.` profile can run in any region: Sonnet 5.6 and Opus 5.6 have none that starts with `eu.`.

The benchmark measures Claude Haiku 4.5. Its [reports](https://github.com/polycode-public/agentic-lib/tree/main/benchmarks/reports) give the cost of each run. Another model has another price and another result.

## Example

The Bedrock lane, as variables and one secret of the repository or the organisation:

```
CLAUDE_CODE_USE_BEDROCK = 1
AWS_REGION              = eu-west-2
ANTHROPIC_MODEL         = eu.anthropic.claude-haiku-5-5
AWS_OIDC_ROLE           = arn:aws:iam::111122223333:role/<the role for GitHub OIDC>   (secret)
```

The Anthropic lane, as one secret:

```
ANTHROPIC_API_KEY = sk-ant-...
```

## A graph server of your own

`add engine` lays no MCP server. A run attaches the servers of `.mcp.json` when the repository has that file and the secret
`MARGINALIA_API_KEY`, and it lets claude use three read tools of one server: `seon_describe`, `seon_impact` and `seon_search` of
`marginalia-seon`.

**Your server must have the name `marginalia-seon`**, because `transform.yml` allows the three tools under that name alone. Under
another name the server starts, and claude may not use it.

To give a run a graph of your repository:

1. Have a program that is an MCP server with those three tools, and that a runner of GitHub can start.
2. In the repository, run `claude mcp add --scope project marginalia-seon -- <the command that starts it>`. It writes `.mcp.json`.
3. Under `env` of the server in `.mcp.json`, give it what it needs: `"${MARGINALIA_API_KEY}"`, `"${MARGINALIA_GRAPH_ID}"` and
   `"${MARGINALIA_BASE_URL}"`. Then commit the file.
4. Set the secret `MARGINALIA_API_KEY`, with the key of your server or any word when it needs none. The secret `MARGINALIA_GRAPH_ID` and
   the variable `MARGINALIA_BASE_URL` are options.

When the server does not start, the run goes on without it.
