// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The size of a wave set: from the machine, the cloud workers, the files and the time to the number of lanes at once, the
// tasks in a wave and the waves in a set. A lane is one chain of tasks that one sub-agent does in order.

// What was seen, and what is chosen from it. A repository replaces the times and the cost with its own measures.
//   lanes 5         the most lanes that one machine has run here. With a whole test suite in each, 16 cores had a load
//                   of 130 and tests failed on time limits that were no faults. So whole suites take turns.
//   lane            chosen: two cores and 3 GB hold an agent, its git and one test file
//   keep            chosen: a person who uses the computer keeps two cores and 4 GB
//   MINUTES.agents  one measured set: 4 small tasks by sub-agents, 16 minutes from dispatch to merge
//   MINUTES.workers two measured sets of cloud workers: 10 tasks, and 7 tasks, each 1 h 45 min from dispatch to push
//                   In both, only the whole time was measured. The parts are chosen so that the sum is that time, with two
//                   lanes for the sub-agents and five workers: `task` is one task, `gate` the merge of the lanes and one
//                   whole test suite at the end of each wave, and `end` the push, the checks on GitHub and the merge, once
//                   for each set. No cloud set was measured after its push, so its `end` is that of the sub-agents.
//   cost 3 to 12    USD for a change that is merged, in the published measures of the skill session-report
const LANES = 5;
const LANE = { cores: 2, memory: 3 };
const KEEP = { laptop: { cores: 2, memory: 4 }, cloud: { cores: 0, memory: 2 } };
const CHAIN = 2;
const CHAINS = Array.from({ length: CHAIN }, (_, index) => index + 1);
export const MINUTES = {
  agents: { task: 5, gate: 2, end: 4, source: "a measured set of 4 small tasks by sub-agents, 16 minutes from dispatch to merge. A deploy comes on top" },
  workers: { task: 45, gate: 15, end: 4, source: "measured sets of 10 and of 7 tasks by cloud workers, 1 h 45 min each from dispatch to push. A deploy comes on top" },
};
export const COST = { low: 3, high: 12 };

const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;
export const timeText = (minutes) => {
  const [hours, rest] = [Math.floor(minutes / 60), Math.round(minutes % 60)];
  return [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(" ") || "0 min";
};

// How many lanes the machine takes, with the reason. The load that is there now is of other work, so it counts as cores
// that are in use. The cores that a person keeps hold the first part of it.
export function lanesOf({ place, cores, memory, load }) {
  const keep = KEEP[place];
  const busy = Math.max(0, Math.floor(load) - keep.cores);
  const limits = [
    { lanes: Math.floor((cores - keep.cores - busy) / LANE.cores), why: `${plural(cores, "core")}${keep.cores ? `, less ${keep.cores} for you` : ""}${busy ? `, less ${busy} that other work uses now` : ""}, at ${LANE.cores} for each lane` },
    { lanes: Math.floor((memory - keep.memory) / LANE.memory), why: `${Math.round(memory)} GB of memory, less ${keep.memory}, at ${LANE.memory} for each lane` },
    { lanes: LANES, why: `${LANES} lanes are the most that one machine has run in a measured set` },
  ];
  const { lanes, why } = limits.toSorted((a, b) => a.lanes - b.lanes)[0];
  return { lanes: Math.max(1, lanes), why, full: load >= cores };
}

const minutesOf = (tasks, lanes, chain, minutes) => {
  let total = minutes.end;
  for (let left = tasks; left > 0; left -= lanes * chain) total += Math.ceil(Math.min(left, lanes * chain) / lanes) * minutes.task + minutes.gate;
  return total;
};

// The set that does the most tasks in the hours, and of those the one that ends first. A lane has at most two tasks in a
// wave, so that a fault shows within the hour. When not even one task fits, the set has one task and takes longer.
function setFor(hours, { lanes, tasks, most, minutes }) {
  const sets = CHAINS.map((chain) => {
    let inSet = Math.min(tasks, most);
    while (inSet > 1 && minutesOf(inSet, lanes, chain, minutes) > hours * 60) inSet--;
    return { hours, tasks: inSet, tasksInWave: Math.min(inSet, lanes * chain), waves: Math.ceil(inSet / (lanes * chain)), lanes: Math.min(lanes, inSet), sets: Math.ceil(tasks / inSet), minutes: minutesOf(inSet, lanes, chain, minutes) };
  });
  return sets.toSorted((a, b) => b.tasks - a.tasks || a.minutes - b.minutes)[0];
}

const medianOf = (numbers) => {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// The times of MINUTES, made longer or shorter by the sets that this repository measured: the rows of
// measures/wave-sets.jsonl, which `bin/measure set` writes. A set gives how much longer it took than MINUTES says for its
// tasks and workers, and the median of the sets counts. A way of work with no measured set keeps the time of MINUTES.
export function measuredMinutes(rows) {
  const sets = rows.flatMap(({ measures = {} }) => {
    const [tasks, toProd, toMain, workers] = ["tasks", "hoursToProd", "hoursToMain", "workers"].map((name) => measures[name]?.value);
    const hours = toProd ?? toMain;
    if (!(tasks > 0 && hours > 0 && workers >= 0)) return [];
    const way = workers > 0 ? "workers" : "agents";
    const lanes = Math.min(tasks, workers || CHAIN);
    const expected = Math.min(...CHAINS.map((chain) => minutesOf(tasks, lanes, chain, MINUTES[way])));
    return [{ way, factor: (hours * 60) / expected }];
  });
  return Object.fromEntries(
    Object.entries(MINUTES).map(([way, times]) => {
      const own = sets.filter((set) => set.way === way).map(({ factor }) => factor);
      if (own.length === 0) return [way, times];
      const factor = medianOf(own);
      const [task, gate, end] = [times.task, times.gate, times.end].map((minutes) => Math.max(1, Math.round(minutes * factor)));
      return [way, { task, gate, end, source: `${plural(own.length, "set")} that this repository measured, from dispatch to live, or to main where nothing deploys (measures/wave-sets.jsonl)` }];
    }),
  );
}

// The choices, the smallest first, with the one to recommend, and the reasons. `given` are the times that the person gives:
// each one wins over `measured`.
export function proposeSize({ place, cores, memory, load = 0, workers = 0, tasks, groups = tasks, hours, billed = false, budget, measured = MINUTES, given = {}, cost = COST }) {
  const own = lanesOf({ place, cores, memory, load });
  const inCloud = workers > 0 && workers >= own.lanes;
  const minutes = { ...measured[inCloud ? "workers" : "agents"], ...given };
  const room = inCloud ? workers : own.lanes;
  const lanes = Math.max(1, Math.min(room, groups, tasks));
  const most = budget === undefined ? Infinity : Math.max(1, Math.floor(budget / cost.high));
  const all = (hours ? [hours] : [1, 2, 4, 8]).map((time) => setFor(time, { lanes, tasks, most, minutes }));
  const choices = all.filter((choice, index) => all.findIndex((other) => other.tasks === choice.tasks) === index);
  const recommended = choices.find((choice) => choice.tasks === tasks) ?? choices.findLast((choice) => choice.hours <= 4) ?? choices[0];
  const reasons = [
    inCloud ? `${plural(workers, "cloud worker")}, and each is a machine of its own. This computer only leads the work.` : `This machine takes ${plural(own.lanes, "lane")}: ${own.why}.`,
    own.full && !inCloud && "It is full now. Wait until its other work ends, or the tests will be slow and can fail on time limits.",
    workers > 0 && !inCloud && `It takes more lanes than the ${plural(workers, "cloud worker")}, so the work stays here.`,
    lanes < room && (groups < tasks ? `${plural(groups, "group")} of files ${groups === 1 ? "is" : "are"} separate, so more than ${plural(lanes, "lane")} would wait for a file.` : `There ${tasks === 1 ? "is" : "are"} only ${plural(tasks, "task")}.`),
    !inCloud && lanes > 1 && "The lanes run one test file each. A whole test suite runs alone, one at a time.",
    budget !== undefined && `${budget} USD pays for ${plural(most, "task")} at ${cost.high} USD each${budget < cost.high ? ", and can be too little for that one" : ""}.`,
    `The times are estimates: ${plural(minutes.task, "minute")} for a task, ${minutes.gate} for the end of a wave, ${minutes.end} for the push and the merge.`,
    Object.keys(given).length < 3 && `${Object.keys(given).length ? "Those that you did not give" : "They"} come from ${minutes.source}.`,
  ].filter(Boolean);
  const priced = billed || budget !== undefined;
  return { lanes, inCloud, choices: choices.map((choice) => ({ ...choice, cost: priced ? { low: choice.tasks * cost.low, high: choice.tasks * cost.high } : null, recommended: choice === recommended })), reasons };
}
