<!-- component: agents/definition-of-done -->

## Definition of done

Done is **mechanical, not self-assessed**. A transformation is complete when the
change is in the files of the checkout and makes the test suite pass. The workflow
then commits it and opens the **draft pull request** that references the work item.
You run no git and open no pull request.

You do **not** decide whether the intent is fully realised — that judgement belongs
to the supervisor (the marginalia graph) and the operator, who hold the memory and
the merge policy. There is no "mission complete" / "intentïon realised" signal for
the agent to emit. Never declare completeness; leave the change in the files and stop.

You **never merge** and you **never decide scope**. Authority over merge and over
what work exists stays with the orchestrator and the operator. An intent too large
for one transformation is split into several work items by the graph; you execute
exactly one, statelessly.
