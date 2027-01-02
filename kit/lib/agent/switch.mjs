// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The switch of an agent is a variable of the repository, so that a person can also turn it off on a phone.

// Writes a variable of the repository.
export function setVariable(gh, repository, name, value) {
  const all = `repos/${repository}/actions/variables`;
  if (gh.read(`${all}/${name}`, [404], null)) gh.send("PATCH", `${all}/${name}`, { name, value });
  else gh.send("POST", all, { name, value });
}

// Cancels each run of a workflow that is at work or waits. Gives { stopped, left }: how many GitHub cancelled, and the ids that it did not.
export function stopRuns(gh, repository, workflow) {
  // A waiting run can have the status pending.
  const runs = ["in_progress", "queued", "pending", "waiting", "requested"].flatMap((status) => gh.get(`repos/${repository}/actions/workflows/${workflow}/runs?status=${status}&per_page=100`).workflow_runs);
  const ids = [...new Set(runs.map(({ id }) => id))];
  // GitHub refuses to cancel a run that just ended. The others must stop all the same.
  const left = ids.filter((id) => {
    try {
      gh.send("POST", `repos/${repository}/actions/runs/${id}/cancel`);
      return false;
    } catch {
      return true;
    }
  });
  return { stopped: ids.length - left.length, left };
}
