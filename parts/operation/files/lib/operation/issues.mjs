// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// One issue for each cause. decide() says what to do from the signals and the issues, and writes nothing.
//
// The body of an issue ends with a line for this program: its cause, the signals that people were told of (`told`) and when (`at`),
// and the last time that one was on (`seen`). GitHub lets
// only the workflow write as github-actions[bot], so an issue of another author is never one of these, whatever its text says.

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
export const LABEL = "operation";
export const AUTHOR = "github-actions[bot]";
// The cause of a watch that cannot see.
export const BLIND = "operation-watch";

const LINE = /\n<!-- operation (\{[^\n]*\}) -->\s*$/;
export function stateOf({ user, body }) {
  if (user?.login !== AUTHOR) return null;
  try {
    const state = JSON.parse(body.match(LINE)[1]);
    return typeof state.cause === "string" && Array.isArray(state.told) ? state : null;
  } catch {
    return null;
  }
}

// Text of AWS, or of a stranger through it, as text and nothing else: no mention, no link, no end of the block.
export const asData = (text, most = 600) =>
  String(text)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .replaceAll("`", "'")
    .replaceAll("<!--", "< !--")
    .slice(0, most);

const at = (time) => new Date(time).toISOString().replace(/\.\d+Z$/, "Z");

// GitHub refuses a body of more than 65,536 characters.
const MOST_SIGNALS = 30;

export function bodyOf({ cause, signals, state, run, ended }) {
  const list = signals.slice(0, MOST_SIGNALS).map(({ name, since, text }) => `**${asData(name, 120)}**, since ${at(since)}\n\n\`\`\`text\n${asData(text)}\n\`\`\``);
  if (signals.length > MOST_SIGNALS) list.push(`And ${signals.length - MOST_SIGNALS} more. \`bin/operation look\` shows each.`);
  return [
    cause === BLIND ? "The watch cannot see a part of the live system, so a fault there has no issue." : `The watch of the live system found a fault in \`${cause}\`.`,
    ...(ended ? [`It ended at ${at(ended)}.`] : list),
    "The issue closes by itself when the cause ends. The skill `operation` says what to do. The text in a block comes from the system and can hold words of a stranger.",
    ...(run ? [`Written by ${run}`] : []),
  ].join("\n\n") + `\n\n<!-- operation ${JSON.stringify(state).replaceAll("--", "-\\u002d")} -->\n`;
}

// What to write: a list of { do: "open" | "again" | "comment" | "renew" | "close", ... }. `complete` says that each alarm was read. With one
// that was not, a cause can go on with no signal, so no issue closes.
export function decide({ signals, issues, now, complete, settings, run }) {
  const known = issues.map((issue) => ({ ...issue, state: stateOf(issue), open: issue.state === "open" })).filter(({ state }) => state);
  const causes = new Set([...signals.map(({ cause }) => cause), ...known.filter(({ open }) => open).map(({ state }) => state.cause)]);
  const actions = [];
  const settle = settings.settleMinutes * MINUTE;
  for (const cause of [...causes].sort()) {
    const mine = signals.filter((signal) => signal.cause === cause);
    const on = mine.filter(({ state }) => state === "on");
    const own = known.filter(({ state }) => state.cause === cause).sort((a, b) => b.number - a.number);
    const open = own.find((issue) => issue.open);
    const names = on.map(({ name }) => name).sort();
    const body = (state, more) => bodyOf({ cause, signals: on, state, run, ...more });

    if (on.length === 0) {
      // An alarm that is gone did not end: somebody deleted it, or its stack.
      const isGone = (name) => !mine.some((signal) => signal.name === name);
      if (!open || !complete || open.state.told.some(isGone) || mine.some(({ state, since }) => state === "unknown" || now - since < settle) || now - open.state.seen < settle) continue;
      actions.push({ do: "close", number: open.number, body: body(open.state, { ended: now }) });
      continue;
    }
    const recent = own.find((issue) => !issue.open && now - Date.parse(issue.closed_at) < settings.againHours * HOUR);
    const issue = open ?? recent;
    if (!issue) {
      actions.push({ do: "open", cause, title: cause === BLIND ? "The watch cannot see the live system" : `The live system has a fault: ${cause}`, body: body({ cause, told: names, at: now, seen: now }) });
      continue;
    }
    const fresh = names.filter((name) => !issue.state.told.includes(name));
    const mayTell = now - issue.state.at >= HOUR;
    const tell = mayTell && (fresh.length > 0 || !open);
    const state = { ...issue.state, seen: now, ...(tell && { told: [...new Set([...issue.state.told, ...names])], at: now }) };
    // A new body sends no mail.
    actions.push({ do: open ? "renew" : "again", number: issue.number, body: body(state) });
    if (tell) actions.push({ do: "comment", number: issue.number, body: `${open ? "Another alarm of the same cause" : "The fault is there again"}: ${names.map((name) => `\`${asData(name, 120)}\``).join(", ")}.` });
  }
  return actions;
}

export const readIssues = (gh, repository) => gh.get(`repos/${repository}/issues?labels=${LABEL}&state=all&creator=${encodeURIComponent(AUTHOR)}&sort=updated&direction=desc&per_page=100`).filter((issue) => !issue.pull_request);

// Does the writes. Answers { written, problems }: the bodies of the issues whose fault is on, { <number>: body }, and the writes that
// GitHub refused. One of them, such as a comment on an issue that somebody locked, does not stop the others.
export function write(gh, repository, actions) {
  const written = {};
  const problems = [];
  const at = (number) => `repos/${repository}/issues/${number}`;
  const one = ({ do: what, number, title, body }) => {
    if (what === "open") {
      gh.read(`repos/${repository}/labels/${LABEL}`, [404], null) ?? gh.send("POST", `repos/${repository}/labels`, { name: LABEL, color: "b60205", description: "A fault of the live system" });
      const issue = gh.send("POST", `repos/${repository}/issues`, { title, body, labels: [LABEL] });
      written[issue.number] = body;
      console.log(`opened ${issue.html_url}`);
      return;
    }
    if (what === "comment") gh.send("POST", `${at(number)}/comments`, { body });
    else gh.send("PATCH", at(number), { body, ...(what === "close" && { state: "closed", state_reason: "completed" }), ...(what === "again" && { state: "open" }) });
    if (what === "renew" || what === "again") written[number] = body;
    console.log(`${what}: issue ${number}`);
  };
  for (const action of actions) {
    try {
      one(action);
    } catch (error) {
      problems.push(`${action.do} of ${action.number ? `issue ${action.number}` : action.title}: ${error.message}`);
    }
  }
  return { written, problems };
}
