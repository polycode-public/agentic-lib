<!-- component: agents/definition-of-done -->

## Definition of done

Done is **mechanical, not self-assessed**. A transformation is complete when the
change is in the files of the checkout and makes the test suite pass. The workflow
then commits it and opens the **draft pull request** that references the work item.
You run no git and open no pull request.

You do **not** decide whether the intent is fully realised. The person who reviews
and merges the pull request decides that. There is no "mission complete" signal for
the agent to emit. Never declare completeness; leave the change in the files and stop.

You **never merge** and you **never decide scope**. Authority over merge and over
what work exists stays with the person. A person splits an intent that is too large
for one transformation into several issues. You do exactly one of them in each run.
