// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The page itself, in the browser. Branch names and commit messages come from outside, so each text of the state
// goes in as a text node, and nothing here parses HTML.

import { openDialog } from "./dialog.mjs";
import { byId, h } from "./dom.mjs";
import { agoText, alarms, board, documents, freshness, live, measures, pieces, plans, questions, repositories, unknowns, waveSets, workers } from "./screens.mjs";
import { WAIT, commands, makeOffers } from "./send.mjs";

const POLL_SECONDS = 15;
const COPY_POLL_SECONDS = 300;
const AGES_SECONDS = 5;

const wideScreen = matchMedia("(min-width: 1081px)");
const mine = { state: JSON.parse(byId("copy").textContent), answers: true, opened: new Set(["section-In-flight", ...(wideScreen.matches ? ["days"] : [])]), worker: undefined, show: null };

const ago = (at) => (at ? h("time", { datetime: at, title: at }, agoText(at, new Date())) : "never");
const link = (href, ...children) => (href ? h("a", { href, rel: "noreferrer" }, ...children) : children);
const shown = (list) => list.map(({ text, kind = "text", link: href }) => link(href, kind === "text" ? text : h(kind, {}, text)));
const upper = ([first, ...others]) => (first && !first.link ? [{ ...first, text: first.text[0].toUpperCase() + first.text.slice(1) }, ...others] : [first, ...others].filter(Boolean));
const said = (text, github) => shown(pieces(text, mine.state, github));
const sentence = (text, github) => shown(upper(pieces(text, mine.state, github)));
// The words of a link hold no other link.
const titled = (text) => shown(upper(pieces(text)));
const listed = (list, of) => list.map((one, index) => [index > 0 && ", ", of(one)]);
// A link that stands alone, so on a phone it has the height of a button.
const door = (href, text, about = null) => href && h("a", { href, rel: "noreferrer", class: "door", "aria-label": about }, text);
const mono = (href, text) => link(href, h("span", { class: "mono" }, text));
const workerDoors = ({ name, session, work }) => (session || work?.link) && h("span", { class: "doors" }, door(session, "Session", `Session of ${name}`), door(work?.link, work?.text));
const chip = ({ word, tone }) => h("span", { class: `chip ${tone}` }, word);
const panel = (id, title, ...children) => h("section", { class: "panel", "aria-labelledby": id }, h("div", { class: "head" }, h("h2", { id }, title)), ...children);

// A reading that failed never reads as "none": its cause, and the age of what stays on the page.
const notKnown = (what, unknown) => unknown && h("p", { class: "unknown" }, `Unknown now: ${what} (`, said(unknown.cause), "). ", unknown.at ? ["What you see was read ", ago(unknown.at), "."] : "There is no earlier value.");

// A button that copies `text`. When the browser refuses, `shown` is selected, so that the copy keys take it.
function copyButton(text, shown, attributes) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      byId("said").textContent = `Copied: ${text}`;
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = "Copy"), 2000);
    } catch {
      getSelection().selectAllChildren(shown);
      byId("said").textContent = "Selected. Press the copy keys.";
    }
  };
  const button = h("button", { type: "button", ...attributes, click: copy }, "Copy");
  return button;
}

function command(text, does) {
  const code = h("code", { tabindex: "0" }, text);
  return h("div", { class: "command" }, h("span", {}, does), code, copyButton(text, code, { "aria-label": `Copy ${text}` }));
}

// The button of an offer. An offer that cannot be made has no button.
const sendButton = (offer) => offer && h("button", { type: "button", id: offer.id, class: "act", "aria-label": offer.about, "aria-haspopup": "dialog", click: () => openDialog({ ...offer, text: offer.text && sentence(offer.text, offer.github) }, () => mine.offers) }, offer.button);
const sendButtons = (...offers) => offers.some(Boolean) && h("div", { class: "acts" }, offers.map(sendButton));

const fold = (id, summary, ...children) =>
  h("details", { id, open: mine.opened.has(id) }, h("summary", { id: `${id}-summary` }, summary), ...children);

// A panel that opens and shuts, for a list that is long.
const foldPanel = (id, title, ...children) =>
  h("details", { id, class: "panel", open: mine.opened.has(id) }, h("summary", { id: `${id}-summary` }, h("h2", {}, title)), ...children);

// ---- What waits for the operator

const questionRow = ({ name, to, title, need, report, waiting, at, link: href, github, session, work }) =>
  h("li", { class: "row" }, h("b", {}, door(href, name) ?? name), h("span", {}, sentence(title, github)), h("span", { class: "small" }, said(need, github), report && link(report.link, report.text), at && [", ", ago(at)], waiting && [". ", sentence(waiting, github)]), workerDoors({ name, session, work }), sendButtons(mine.offers.answer(to, title, github)));

function questionPanel({ title, holds, open, later, unknown, workersUnread }) {
  return h(
    "section",
    { class: "panel ask stack", "aria-labelledby": "ask" },
    h("div", {}, h("h2", { id: "ask" }, title), holds && h("p", {}, said(holds))),
    notKnown("the board was not read", unknown),
    workersUnread.length > 0 && h("p", { class: "unknown" }, `A question can be missing: ${workersUnread.join(", ")} ${workersUnread.length === 1 ? "was" : "were"} not read.`),
    open.length > 0 && h("ul", { class: "rows columns" }, open.map(questionRow)),
    open.length > 0 && command("/unblock", "To answer in the supervisor session:"),
    later.length > 0 && fold("later", `${later.length} more ${later.length === 1 ? "has" : "have"} a later date`, h("ul", { class: "rows" }, later.map(questionRow))),
  );
}

// ---- The commands of this page

const commandRow = ({ id, chip: state, text, note, says, sentAt, at, link: href, answer }) =>
  h(
    "li",
    { class: "sent" },
    chip(state),
    h("div", {}, h("p", {}, text), note && h("p", { class: "small note-text" }, "Note: ", note), says && h("p", { class: "small" }, said(says)), h("p", { class: "soft small" }, "Made ", ago(sentAt), at && [", and the tick wrote this ", ago(at)], ". ", href && h("a", { href, rel: "noreferrer", "aria-label": `The file of the command ${id}` }, "The file")), sendButtons(answer)),
  );

function commandsPanel(state) {
  const { title, unknown, open, ended, strange } = commands(state, mine.offers);
  const { skill, kept, unknown: off } = mine.offers;
  return panel(
    "commands",
    title,
    h(
      "div",
      { class: "stack" },
      notKnown("the commands were not read", unknown),
      off && h("p", { class: "unknown" }, "This page has no button that sends, because the lists for them were not read (", said(off.cause), ")."),
      h("p", { class: "soft small" }, "A button of this page writes a command. ", WAIT),
      open.length > 0 && h("ul", { class: "rows" }, open.map(commandRow)),
      strange > 0 && h("p", { class: "unknown" }, `${strange} ${strange === 1 ? "file" : "files"} under commands/ with a name that is no command's.`),
      sendButtons(skill()),
      ended.length > 0 && fold("ended", `The last ${ended.length} that ended`, h("ul", { class: "rows" }, ended.map(commandRow))),
      kept.length > 0 && fold("kept", `${kept.length} skills need your own yes, in the supervisor session`, h("ul", { class: "rows" }, kept.map(({ skill: name, reason }) => h("li", {}, h("span", { class: "mono" }, `/${name}`), `: ${reason}`)))),
    ),
  );
}

// ---- The roads to prod

const step = ({ name, chip: { word, tone }, note, link: href }) => h("li", { class: `step ${tone}` }, h("b", {}, name), h("span", {}, word), note && h("span", { class: "small" }, link(href, note)));

function setPanel(set) {
  const { name, title, left, roads } = set;
  return h(
    "section",
    { class: "panel", "aria-labelledby": `road-${name}` },
    h("div", { class: "head" }, h("h2", { id: `road-${name}` }, `${name}: ${title}`), h("div", { class: "acts" }, sendButton(mine.offers.set(set)), h("a", { href: "#set" }, "The waves and their tasks"))),
    roads.map(({ repository, link: href, waves, end }) => [h("h3", {}, link(href, repository)), h("ul", { class: "road" }, waves.map(step), end.map(step))]),
    left.length > 0 && h("p", { style: "margin-top: 12px" }, "Still on the board from this set: ", listed(left, ({ label, link: href }) => link(href, label))),
  );
}

function repositoriesPanel({ title, moving, quiet }) {
  const list = (part, none, what) => [
    notKnown(what, part.unknown),
    part.list.length ? h("ul", {}, part.list.map(({ text, note, link: href }) => h("li", {}, link(href, text), h("span", { class: "soft" }, ` ${note}`)))) : (!part.unknown || part.unknown.at) && h("span", { class: "soft" }, part.unknown ? `${none} at that time` : none),
  ];
  return panel(
    "repositories",
    `Repositories: ${title}`,
    moving.length > 0 &&
      h(
        "table",
        { class: "stackable" },
        h("thead", {}, h("tr", {}, ["Repository", "Not on main yet", "Pull requests", "Runs", "main"].map((name) => h("th", { scope: "col" }, name)))),
        h(
          "tbody",
          {},
          moving.map(({ name, github, link: home, branches, pulls, runs, main }) =>
            h(
              "tr",
              {},
              h("th", { scope: "row" }, link(home, name)),
              h("td", { "data-column": "Not on main yet" }, list(branches, "nothing", "its branches were not read")),
              h("td", { "data-column": "Pull requests" }, list(pulls, "none open", "its pull requests were not read")),
              h("td", { "data-column": "Runs" }, list(runs, "none going", "its runs were not read")),
              h("td", { "data-column": "main" }, notKnown("its main was not read", main.unknown), main.sha && [mono(main.link, main.sha), " ", said(main.subject, github), h("span", { class: "soft" }, ", ", ago(main.at))]),
            ),
          ),
        ),
      ),
    quiet.length > 0 && h("p", { class: "soft", style: "margin-top: 12px" }, "Nothing on the way to main in ", listed(quiet, ({ name, link: home, sha, commit }) => [link(home, name), " (", mono(commit, sha), ")"]), "."),
  );
}

// ---- The workers

function workerDetail(worker) {
  const { name, chip: state, why, branch, link: href, tip, base, at, postedAt, queue, questions: asked, setup, changed, unknown, product, github, session, sessionNote, work } = worker;
  const fact = (name, ...value) => [h("dt", {}, name), h("dd", {}, ...value)];
  return [
    notKnown("this worker was not read", unknown),
    why && h("p", {}, chip(state), " ", sentence(why), "."),
    product &&
      h(
        "dl",
        {},
        fact("Session", door(session, "Open its cloud session") ?? `No link: ${sessionNote}`),
        fact("Works in", door(work.link, work.text) ?? work.text),
        fact("For", door(product.link, product.text) ?? product.text),
        branch && [
          fact("Branch", mono(href, branch), !tip.text && h("span", { class: "soft" }, " (not there yet)")),
          fact("Built on", base.text ? mono(base.link, base.text) : "not stated"),
          fact("Sent", ago(postedAt)),
          fact("Last push", tip.text ? [ago(at), ", ", mono(tip.link, tip.text)] : "none on this task"),
          fact("Queue", queue.length ? queue.join(", ") : "Empty after this"),
          fact("Asks", asked.length ? asked.map((text) => h("p", {}, said(text, github))) : "Nothing"),
        ],
        fact("Setup", setup, changed.length > 0 && [", because these changed: ", listed(changed, ({ link: file, text }) => mono(file, text))]),
      ),
    sendButtons(...mine.offers.worker(name)),
    product && command(`bin/state workers --repo ${product.text}`, "To read it again:"),
  ];
}

function workersPanel(found) {
  const { list, busy, look, title, setups } = found;
  const groups = { busy, look, all: list };
  mine.show ??= busy.length ? "busy" : look.length ? "look" : "all";
  const shown = groups[mine.show];
  if (mine.worker === undefined && wideScreen.matches) mine.worker = shown[0]?.name ?? null;
  const selected = shown.find(({ name }) => name === mine.worker);
  const choose = (show) => () => {
    mine.show = show;
    mine.worker = undefined;
    render();
  };
  const filter = (show, text) => h("button", { type: "button", id: `show-${show}`, "aria-pressed": String(mine.show === show), click: choose(show) }, text);
  const row = (worker) => {
    const { name, task, github, chip: state, at, branch, unknown } = worker;
    const on = selected === worker;
    const pick = () => {
      mine.worker = on && !wideScreen.matches ? null : name;
      render();
    };
    const pressed = wideScreen.matches ? { "aria-current": on ? "true" : null, "aria-controls": "worker" } : { "aria-expanded": String(on) };
    return h(
      "li",
      {},
      h("button", { type: "button", id: `worker-${name}`, click: pick, ...pressed }, name),
      h("div", { class: "task" }, said(task, github), workerDoors(worker)),
      h("span", { class: "group" }, chip(state), unknown && state.word !== "Unknown" && chip({ word: "Not read now", tone: "bad" })),
      h("span", { class: "push soft" }, h("span", { class: "narrow" }, "Last push: ", at ? ago(at) : "none"), h("span", { class: "wide" }, at ? ago(at) : branch ? "none" : "")),
      on && !wideScreen.matches && h("div", { class: "detail stack" }, workerDetail(worker)),
    );
  };
  const body = h(
    "section",
    { class: "panel", "aria-labelledby": "workers" },
    h("div", { class: "head" }, h("h2", { id: "workers" }, title), h("div", { class: "group", role: "group", "aria-label": "Show" }, filter("busy", `Busy, ${busy.length}`), filter("look", `Needs a look, ${look.length}`), filter("all", `All, ${list.length}`))),
    setups && h("p", { class: "soft", style: "margin-bottom: 8px" }, setups),
    shown.length ? h("ul", { class: "workers" }, h("li", { "aria-hidden": "true" }, ["Worker", "Task", "State", "Last push"].map((name) => h("span", {}, name))), shown.map(row)) : h("p", {}, list.length === 0 ? "The state file holds no worker." : mine.show === "busy" ? "No worker builds now." : "No worker needs a look."),
  );
  const aside = wideScreen.matches && selected && h("section", { class: "panel stack", id: "worker", "aria-labelledby": "one" }, h("div", {}, h("h2", { id: "one" }, selected.name), h("p", { class: "soft" }, said(selected.task, selected.github))), workerDetail(selected));
  return { body, aside };
}

// ---- What is live

function livePanel(sites, { title, list, unknown }) {
  return panel(
    "live",
    "Live",
    h(
      "div",
      { class: "stack" },
      sites.length === 0 && h("p", { class: "soft" }, "No site was read."),
      sites.map(({ repository, site, commit, since, failed, unknown: cause }) => [
        notKnown(`${repository.text} was not read`, cause),
        commit && h("p", {}, h("b", {}, repository.text), site && [" (", link(site.link, site.text), ")"], " serves ", mono(commit.link, commit.text), " since ", ago(since)),
        failed && h("p", { class: "unknown" }, "A later deploy failed: ", mono(failed.commit.link, failed.commit.text), ", ", link(failed.run, "its run"), ", ", ago(failed.at), "."),
      ]),
      h("p", { class: "soft small" }, "Each commit is that of the newest deploy workflow on main that succeeded."),
      h("h3", {}, title),
      notKnown("the alarms were not read", unknown),
      list.length > 0 && h("ul", { class: "rows" }, list.map(({ number, name, link: href, at, boarded }) => h("li", {}, link(href, `#${number}`), ` ${name}`, h("span", { class: "soft" }, ", opened ", ago(at)), h("br"), boarded.length ? ["On the board: ", listed(boarded, ({ label, link: row }) => link(row, label))] : h("span", { class: "chip ask" }, "Not on the board")))),
    ),
  );
}

function unknownPanel(list) {
  return (
    list.length > 0 &&
    panel(
      "unknowns",
      `${list.length} ${list.length === 1 ? "reading is" : "readings are"} unknown`,
      h("ul", { class: "rows" }, list.map(({ what, at, cause }) => h("li", {}, h("b", {}, what), ": ", said(cause), ". ", h("span", { class: "soft" }, at ? ["The last good value was read ", ago(at), "."] : "It was never read.")))),
    )
  );
}

// ---- The screens

function nowScreen(state, now) {
  const asked = questions(state, now);
  const sets = waveSets(state);
  const { body, aside } = workersPanel(workers(state, now));
  return [
    h("h2", { class: "hidden" }, "Now"),
    h("div", { class: "wide" }, questionPanel(asked)),
    h("a", { class: "narrow goto", href: "#questions" }, h("span", {}, asked.title, asked.unknown?.at && [", by a board read ", ago(asked.unknown.at)]), h("span", {}, "Open")),
    notKnown("the wave sets were not read", sets.unknown),
    sets.sets.map(setPanel),
    commandsPanel(state),
    repositoriesPanel(repositories(state)),
    h("div", { class: "pair" }, h("div", { class: "stack", style: "gap: inherit" }, body, livePanel(live(state), alarms(state))), aside),
    unknownPanel(unknowns(state)),
  ];
}

const laneCard = ({ worker, session, work, tasks, text }) =>
  h(
    "li",
    { class: "lane" },
    h("h4", { style: "margin: 0; font-size: 15px; font-weight: 600" }, worker),
    workerDoors({ name: worker, session, work }),
    tasks.length ? h("ol", {}, tasks.map(({ label, link: href, note, title, sha, commit }) => h("li", { class: sha ? "ok" : "" }, h("b", {}, link(href, label)), note && ` ${note}`, title && [" ", said(title)], h("span", {}, sha ? [", landed as ", mono(commit, sha.slice(0, 9))] : ", its line does not say that it landed")))) : h("p", {}, said(text)),
  );

const taskRow = ({ label, title, link: href }, github, ...more) => h("li", { class: "row" }, h("b", {}, door(href, label) ?? label), h("span", {}, said(title, github)), more);

function wavePanel(set, { repository, github }, { wave, name, chip: state, note, noteLink, lanes, line, open }) {
  const id = `${set.name}-${repository}-${wave}`;
  const changes = open.map((task) => [task, mine.offers.task(set, { wave, repository }, task)]).filter(([, offers]) => offers.length > 0);
  return h(
    "section",
    { "aria-label": `${name} of ${repository}`, class: "panel" },
    h("div", { class: "head" }, h("h4", { style: "margin: 0; font-size: 16px; font-weight: 600" }, name, " ", h("span", { class: "soft", style: "font-weight: 400" }, link(noteLink, note))), chip(state)),
    lanes.length ? h("ul", { class: "lanes" }, lanes.map(laneCard)) : h("p", { style: "margin-top: 8px" }, line ? "Its state line names no lane." : "It has no state line."),
    line && fold(`line-${id}`, "Read its state line", h("p", {}, sentence(line, github))),
    changes.length > 0 && fold(`change-${id}`, `Change its tasks: ${changes.length} not landed`, h("ul", { class: "rows" }, changes.map(([task, offers]) => taskRow(task, github, sendButtons(...offers))))),
  );
}

// The first wave has the wide column, because it holds the most lanes.
function wavesOf(set, road) {
  const { waves } = road;
  const [first, ...others] = waves.map((wave) => wavePanel(set, road, wave));
  return h("div", { class: "waves" }, first, others.length > 0 && h("div", { class: "others" }, others));
}

const planTasks = ({ file, title, tasks }) => fold(`tasks-${file}`, `${title ? titled(title) : file}: ${tasks.length} open`, h("ul", { class: "rows" }, tasks.map((task) => {
  const set = mine.offers.setOf(task.label);
  return taskRow(task, null, set && h("span", { class: "soft small" }, `In the wave set ${set}`), sendButtons(mine.offers.add(task)));
})));

function setScreen(state) {
  const { sets, unknown } = waveSets(state);
  const rows = board(state);
  const open = plans(state);
  return [
    notKnown("the wave sets were not read", unknown),
    sets.length === 0 && !unknown && h("p", {}, "No wave set is defined."),
    sets.map((set) => [
      h("div", { class: "stack" }, h("h2", { class: "lead" }, `${set.name}: ${set.title}`), h("p", { class: "soft" }, "Each card is a lane: a chain of tasks for one worker. ", "The lanes come from the state lines of ", mono(set.link, set.file), "."), set.status && h("p", { style: "max-width: 100ch" }, sentence(set.status)), sendButtons(mine.offers.set(set)), set.command && command(set.command, "To run it, in the supervisor session:")),
      set.roads.map((road) =>
        h(
          "section",
          { "aria-label": `${set.name}, ${road.repository}` },
          h("h3", { style: "font-size: 18px; margin-bottom: 10px" }, link(road.link, road.repository)),
          wavesOf(set, road),
        ),
      ),
    ]),
    h("h2", { class: "lead" }, rows.title),
    notKnown("the board was not read", rows.unknown),
    rows.coolDown && h("p", { class: "unknown" }, said(rows.coolDown)),
    rows.sections.map(({ name, meaning, rows: own }) =>
      foldPanel(
        `section-${name.replace(" ", "-")}`,
        [`${name}: ${own.length} `, h("span", { class: "soft", style: "font-weight: 400" }, meaning)],
        own.length ? h("ul", { class: "rows" }, own.map(({ label, title, link: href, github, says, facts, repositories: places }) => h("li", { class: "row" }, h("b", {}, door(href, label) ?? label), h("span", {}, said(title, github)), says && h("span", { class: "small" }, said(says, github)), h("span", { class: "soft small" }, facts, facts && places.length > 0 && ", ", shown(places)), sendButtons(mine.offers.answer(label, title, github))))) : h("p", { class: "soft" }, rows.unknown ? "Unknown" : "None"),
      ),
    ),
    foldPanel(
      "plans",
      `Plans: ${open.title}`,
      notKnown("the plans were not read", open.unknown),
      h(
        "table",
        { class: "stackable" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Plan"), h("th", { scope: "col", class: "number" }, "Open tasks"), h("th", { scope: "col", class: "number" }, "On the board"), h("th", { scope: "col" }, "State"))),
        h("tbody", {}, open.list.map(({ file, title, link: href, held, open: count, onBoard }) => h("tr", {}, h("th", { scope: "row" }, link(href, title ? titled(title) : file)), h("td", { class: "number", "data-column": "Open tasks" }, String(count)), h("td", { class: "number", "data-column": "On the board" }, String(onBoard)), h("td", { "data-column": "State" }, chip({ word: held ? "Held" : "Open", tone: "idle" }))))),
      ),
      open.list.filter(({ tasks }) => tasks.length > 0).map(planTasks),
    ),
  ];
}

const measuresMissing = (unknown) => h("div", { class: "panel stack" }, h("p", {}, h("b", {}, "There is no figure to show. "), sentence(unknown?.cause ?? "the file has no row"), "."), command("bin/measure daily", "To write the row of yesterday:"));
const barRow = ({ name, link: href, of, note, text, share, amount }) => h("li", {}, h("span", { class: of ? "mono" : "" }, link(href, name)), h("span", { class: "track", "aria-hidden": "true" }, amount !== null && h("span", { style: `width: ${Math.round(share * 100)}%` })), h("span", { class: "number" }, text), (of || note) && h("span", { class: "note soft small" }, of ? link(of.link, of.text) : said(note)));
const sourceOf = ({ link: href, text }) => ["The rows are in ", mono(href, text), "."];

const findingCard = ({ id, name, title, limit, subjects, task }) => {
  const draft = h("pre", { tabindex: "0", "aria-label": `Drafted task: ${title}` }, task);
  return h(
    "li",
    { class: "finding stack" },
    h("div", {}, h("h3", {}, name), h("p", { class: "soft small" }, limit)),
    h("ul", { class: "rows" }, subjects.map(({ repository, values, skipped }) => h("li", {}, repository && [h("b", {}, link(repository.link, repository.text)), ": "], values.map((value, index) => [index > 0 && ", then ", h("span", { class: "nowrap" }, value)]), skipped && h("span", { class: "soft small" }, `. ${skipped}`)))),
    h("div", { class: "draft" }, h("p", { class: "small" }, "Drafted task"), draft, copyButton(task, draft, { id: `copy-${id}`, "aria-label": `Copy the drafted task: ${title}` })),
  );
};

function findingsPanel({ title, unknown, list, dropped, unjudged }) {
  return panel(
    "findings",
    title,
    notKnown("the findings were not read", unknown),
    unjudged.length > 0 && h("p", { class: "unknown" }, `Not judged, because its rows were not read: ${unjudged.join(", ")}.`),
    list.length > 0 && h("p", { style: "margin-bottom: 12px" }, "Put each drafted task in a plan, or drop it in ", h("span", { class: "mono" }, "measures/limits.toml"), ". Nothing goes on the board by itself."),
    list.length > 0 && h("ul", { class: "findings" }, list.map(findingCard)),
    dropped.map(({ name, until, reason }) => h("p", { class: "soft small", style: "margin-top: 12px" }, `Dropped until ${until}: ${name}. `, said(reason))),
  );
}

function measuresScreen(state) {
  const { findings, daily, tiles, hot, days, sets, unmeasured } = measures(state);
  const setName = waveSets(state).sets[0]?.name;
  return [
    h("div", {}, h("h2", { class: "lead" }, daily.count ? "What the figures say" : "The daily measures are not there"), daily.count > 0 && h("p", { class: "soft" }, daily.count === 1 ? `One day, ${daily.to}. ` : `${daily.count} days, ${daily.from} to ${daily.to}. `, "Every product repository together, unless a figure names one. ", sourceOf(daily.source))),
    daily.count === 0 ? measuresMissing(daily.unknown) : notKnown("the daily measures were not read", daily.unknown),
    findingsPanel(findings),
    tiles.length > 0 && h("ul", { class: "tiles" }, tiles.map(({ label, figure, note, missing }) => h("li", { class: "panel" }, h("p", { class: "figure" }, figure ?? "Unknown"), h("p", {}, label), h("p", { class: "soft small" }, note), missing && h("p", { class: "small" }, missing)))),
    h(
      "div",
      { class: "two" },
      daily.count > 0 && panel("hot", ["Files that change most ", h("span", { class: "soft", style: "font-weight: 400" }, `commits in the 30 days to ${daily.to}`)], hot.length ? h("ul", { class: "bars" }, hot.map(barRow)) : h("p", {}, "Unknown: the newest row does not hold them.")),
      panel(
        "sets",
        ["Each wave set against the last ", h("span", { class: "soft", style: "font-weight: 400" }, "hours from its start to prod")],
        sets.bars.length ? h("ul", { class: "bars" }, sets.bars.map(barRow)) : h("div", { class: "stack" }, h("p", {}, h("b", {}, "There is no figure to show. "), sentence(sets.unknown?.cause ?? "the file has no row"), "."), setName && command(`bin/measure set ${setName}`, "To write the row of a set:")),
        sets.bars.length > 0 && h("p", { class: "soft small" }, sourceOf(sets.source)),
        sets.bars.length > 0 && notKnown("the wave sets were not read again", sets.unknown),
      ),
    ),
    days.rows.length > 0 &&
      foldPanel(
        "days",
        "Each day",
        h(
          "table",
          { class: "stackable" },
          h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Day"), days.columns.map((name) => h("th", { scope: "col", class: "number" }, name)))),
          h("tbody", {}, days.rows.map(({ date, cells }) => h("tr", {}, h("th", { scope: "row" }, date), cells.map((cell, index) => h("td", { class: "number", "data-column": days.columns[index] }, cell))))),
        ),
      ),
    unmeasured.length > 0 && panel("unmeasured", ["Not known ", h("span", { class: "soft", style: "font-weight: 400" }, `in the row of ${daily.to}`)], h("ul", { class: "rows" }, unmeasured.map(({ cause, names }) => h("li", {}, h("b", {}, names.join(", ")), ": ", said(cause), ".")))),
  ];
}

function documentsScreen(state) {
  const { unknown, date, source, title, totals, repositories: read, furthest, unread } = documents(state);
  if (!date) return [h("h2", { class: "lead" }, title), measuresMissing(unknown)];
  const numbers = ["Documents", "Files they name", "Gone", "Documents behind"];
  return [
    h("div", {}, h("h2", { class: "lead" }, title), h("p", { class: "soft" }, totals && `${totals}, on ${date}. `, "A document falls behind when the code that it names changes after it. ", sourceOf(source))),
    notKnown("the daily measures were not read", unknown),
    panel(
      "furthest",
      "Furthest behind the code",
      furthest.length
        ? h("table", { class: "stackable" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Document"), h("th", { scope: "col" }, "Repository"), h("th", { scope: "col", class: "number" }, "Files changed since"))), h("tbody", {}, furthest.map(({ document: file, link: href, repository, changed }) => h("tr", {}, h("th", { scope: "row", class: "mono" }, link(href, file)), h("td", { "data-column": "Repository" }, link(repository.link, repository.text)), h("td", { class: "number", "data-column": "Files changed since" }, String(changed))))))
        : h("p", {}, "No document that was read is behind the code."),
    ),
    panel(
      "by-repository",
      "By repository",
      h("table", { class: "stackable" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Repository"), numbers.map((name) => h("th", { scope: "col", class: "number" }, name)))), h("tbody", {}, read.map(({ repository, documents: count, named, gone, behind }) => h("tr", {}, h("th", { scope: "row" }, link(repository.link, repository.text)), [count, named, gone, behind].map((number, index) => h("td", { class: "number", "data-column": numbers[index] }, String(number))))))),
      unread.map(({ repository, cause }) => h("p", { class: "unknown" }, "Unknown: ", link(repository.link, repository.text), " (", said(cause), ").")),
    ),
  ];
}

const questionsScreen = (state, now) => [h("h2", { class: "hidden" }, "For you"), questionPanel(questions(state, now)), commandsPanel(state)];

const SCREENS = {
  now: { name: "Now", show: nowScreen },
  questions: { name: "For you", show: questionsScreen, only: "narrow" },
  set: { name: "Wave set", show: setScreen },
  measures: { name: "Measures", show: measuresScreen },
  documents: { name: "Documents", short: "Docs", show: documentsScreen },
};
const current = () => (Object.hasOwn(SCREENS, location.hash.slice(1)) ? location.hash.slice(1) : "now");

// ---- The frame

const minuteOf = (at) => `${at.slice(0, 16).replace("T", " ")}Z`;

function renderFrame(state, now) {
  const { at, boardAt, commit, commitLink, changed, everySeconds, old, reasons } = freshness(state, now, mine);
  const sha = commit?.slice(0, 7);
  // The ages tick on their own, so the line is made again only when the rest of it changes, and its link keeps the focus.
  const line = JSON.stringify([at, boardAt, sha, commitLink, changed, everySeconds]);
  if (byId("read").dataset.line !== line) {
    byId("read").dataset.line = line;
    byId("read").replaceChildren(
      ...(at ? [h("span", {}, ...(boardAt ? ["Workers, repositories and deployments read ", ago(at), ". Board and plans read ", ago(boardAt)] : ["State read ", ago(at)]), sha ? [" from commit ", mono(commitLink, sha)] : ", from a commit that is unknown", changed.length > 0 && `, with ${changed.length === 1 ? `${changed[0]} not committed` : `${changed.length} files not committed`}`, everySeconds ? `. Read again every ${Math.round(everySeconds / 60)} minutes` : ". A copy")] : ["No state was read"]),
    );
  }
  // The alert is a live region, so it changes only when its words do, and it holds no age that ticks.
  const words = old ? [...(boardAt ? ["Part of this page is old.", `The workers, the repositories and the deployments were read at ${minuteOf(at)}, and the board and the plans at ${minuteOf(boardAt)}.`] : ["This page is old.", at && `The state was read at ${minuteOf(at)}.`]), ...reasons].filter(Boolean).join(" ") : "";
  if (byId("alert").dataset.words === words) return;
  byId("alert").dataset.words = words;
  byId("alert").replaceChildren(...said(words));
}

function render() {
  const now = new Date();
  const screen = current();
  const { id: focus, href: address } = document.activeElement ?? {};
  byId("nav").replaceChildren(
    ...Object.entries(SCREENS).map(([id, { name, short, only }]) => h("a", { href: `#${id}`, id: `to-${id}`, class: only, "aria-current": id === screen ? "page" : null, "aria-label": short ? name : null }, short ? [h("span", { class: "wide" }, name), h("span", { class: "narrow" }, short)] : name)),
  );
  document.title = `${SCREENS[screen].name}, Factory board`;
  renderFrame(mine.state, now);
  mine.offers = makeOffers(mine.state);
  const content = mine.state?.read ? SCREENS[screen].show(mine.state, now) : [h("div", { class: "panel stack" }, h("p", {}, "There is no state file yet."), command("bin/state", "To write one:"))];
  byId("main").replaceChildren(...[content].flat(Infinity).filter(Boolean));
  // The elements are new, so a link that had the focus is found by its address.
  if (focus && document.activeElement?.id !== focus) byId(focus)?.focus({ preventScroll: true });
  else if (!focus && address) [...byId("main").querySelectorAll("a")].find((one) => one.href === address)?.focus({ preventScroll: true });
}

async function poll() {
  try {
    const answer = await fetch("state.json", { cache: "no-store" });
    if (!answer.ok) throw new Error(`the server answered ${answer.status}`);
    const state = await answer.json();
    const news = JSON.stringify(state) !== JSON.stringify(mine.state) || !mine.answers;
    mine.answers = true;
    if (news) {
      mine.state = state;
      render();
    }
  } catch {
    mine.answers = !mine.state?.page?.everySeconds;
    renderFrame(mine.state, new Date());
  }
}

const dark = () => (document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
const nameTheme = () => (byId("theme").textContent = dark() ? "Light" : "Dark");
const store = (act) => {
  try {
    return act(localStorage);
  } catch {
    return null;
  }
};
const kept = store((storage) => storage.getItem("factory-board-theme"));
if (kept === "light" || kept === "dark") document.documentElement.dataset.theme = kept;
byId("theme").addEventListener("click", () => {
  document.documentElement.dataset.theme = dark() ? "light" : "dark";
  store((storage) => storage.setItem("factory-board-theme", document.documentElement.dataset.theme));
  nameTheme();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", nameTheme);
nameTheme();

// The address holds the name of the screen, so the skip link moves the focus and leaves the address.
document.querySelector(".skip").addEventListener("click", (event) => {
  event.preventDefault();
  byId("main").focus();
});

// "toggle" does not bubble, so the listener takes it on the way down.
byId("main").addEventListener("toggle", ({ target }) => target.id && mine.opened[target.open ? "add" : "delete"](target.id), true);
wideScreen.addEventListener("change", render);
addEventListener("hashchange", () => {
  render();
  scrollTo(0, 0);
  byId("main").focus({ preventScroll: true });
});

render();
setInterval(() => {
  const now = new Date();
  for (const time of document.querySelectorAll("time")) time.textContent = agoText(time.dateTime, now);
  renderFrame(mine.state, now);
}, AGES_SECONDS * 1000);
if (location.protocol !== "file:") {
  poll();
  setInterval(poll, (mine.state?.page?.everySeconds ? POLL_SECONDS : COPY_POLL_SECONDS) * 1000);
}
