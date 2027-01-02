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
- **Bedrock lane:** the id of an inference profile, such as `eu.anthropic.claude-haiku-4-5-20251001-v1:0`. This lists those of a region:

  ```sh
  aws bedrock list-inference-profiles --region eu-west-2 --query 'inferenceProfileSummaries[].inferenceProfileId'
  ```

The benchmark measures Claude Haiku 4.5. Its reports in `benchmarks/reports/` give the cost of each run. Another model has another price and another result.

## Example

The Bedrock lane, as variables and one secret of the repository or the organisation:

```
CLAUDE_CODE_USE_BEDROCK = 1
AWS_REGION              = eu-west-2
ANTHROPIC_MODEL         = eu.anthropic.claude-haiku-4-5-20251001-v1:0
AWS_OIDC_ROLE           = arn:aws:iam::111122223333:role/<the role for GitHub OIDC>   (secret)
```

The Anthropic lane, as one secret:

```
ANTHROPIC_API_KEY = sk-ant-...
```
