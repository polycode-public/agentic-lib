// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The accessibility checks of a page in a browser, to WCAG 2.2 A and AA. One visit serves each check: the page stays
// open, and its size, its colours and its spacing change. The state of the page is then as the journey left it.
//
//   axe                 light and dark, each at the desktop width and at the phone width, with the target size (2.5.8)
//   text-spacing        the spacing of 1.4.12, at both widths: no text is lost
//   reflow              320 px wide, which is 400% zoom (1.4.10): no scroll to the side, and no text is lost
//   keyboard-reach      Tab reaches each control (2.1.1)
//   keyboard-trap       Tab leaves each control (2.1.2)
//   focus-order         Tab goes in the order of the page (2.4.3)
//   focus-visible       the control with the focus looks different, in light and in dark (2.4.7)
//   focus-covered       nothing covers the control with the focus (2.4.11)

import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { finishAnimations, install, stateOfPage } from "./accessibility-page.js";
import { criterionName, lossOf } from "./accessibility-criteria.js";
import { PHONE } from "./reader-view.js";
import { ready, runSteps, SCREENSHOTS, slug, stepFile } from "./steps.js";

export const ATTACHMENT = "accessibility";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
// 1280 by 1024 at 400%.
const ZOOMED = { width: 320, height: 256 };
const SCHEMES = ["light", "dark"];
// Fewer points than this are not a change that a person sees.
const POINTS = 20;

const OWN = {
  "text-spacing": ["1.4.12", "Let the box grow with its text: take away the fixed height, or use min-height."],
  "reflow": ["1.4.10", "Let the parts go below each other, and give a table a box of its own that scrolls."],
  "keyboard-reach": ["2.1.1", "Use <button> or <a href>. Take away a negative tabindex."],
  "keyboard-trap": ["2.1.2", "Let Tab and Shift+Tab go on. Only a modal window keeps the focus, until it closes."],
  "focus-order": ["2.4.3", "Put the elements in the HTML in the order in which they show, and take away a positive tabindex."],
  "focus-visible": ["2.4.7", "Give :focus-visible an outline in a colour that is clear on the page, in light and in dark."],
  "focus-covered": ["2.4.11", "Give the page a scroll-padding as high as the bar that stays in place."],
};

async function settle(page) {
  await ready(page);
  await page.evaluate(finishAnimations);
}

const originOf = (address) => (/^https?:/.test(address) ? new URL(address).origin : "");
// True when axe must go into each frame on its own, which needs one page more and about double the time.
const hasForeignFrame = (page) => page.frames().some((frame) => originOf(frame.url()) && originOf(frame.url()) !== originOf(page.url()));

async function axe(page) {
  await page.evaluate(() => window.__accessibility.showCanvas(true));
  const isWhole = !hasForeignFrame(page);
  const hasAxe = isWhole && (await Promise.all(page.frames().map((frame) => frame.evaluate(() => "axe" in window)))).every(Boolean);
  // The builder sends 500 KB of axe to the page two times for each run. A page that has it from the run before gets a comment.
  const result = await new AxeBuilder({ page, axeSource: hasAxe ? "/* axe is there */" : undefined })
    .setLegacyMode(isWhole)
    // axe leaves out target-size when nobody asks for it.
    .options({ runOnly: { type: "tag", values: TAGS }, rules: { "target-size": { enabled: true } } })
    .analyze();
  await page.evaluate(() => window.__accessibility.showCanvas(false));
  const read = (rules) =>
    rules.flatMap(({ id, tags, help, helpUrl, nodes }) =>
      nodes.map(({ target, any, all, none }) => ({
        rule: id,
        criterion: tags.map((tag) => /^wcag(\d)(\d)(\d+)$/.exec(tag)?.slice(1).join(".")).find(Boolean) ?? "",
        element: target.flat().join(" >> "),
        problem: [...any, ...all, ...none][0]?.message || help,
        fix: helpUrl.split("?")[0],
      })),
    );
  return { version: result.testEngine.version, findings: read(result.violations), undecided: read(result.incomplete) };
}

// One control goes before another when it is above it in the same column, or on its left in the same row.
export function goesBack(from, to) {
  const beside = Math.min(from.box.bottom, to.box.bottom) - Math.max(from.box.top, to.box.top);
  const inColumn = Math.min(from.box.right, to.box.right) - Math.max(from.box.left, to.box.left) > 2;
  if (beside <= 0) return inColumn && to.box.bottom <= from.box.top + 2;
  const lowest = Math.min(from.box.bottom - from.box.top, to.box.bottom - to.box.top);
  if (beside < lowest / 2) return false;
  return from.rightToLeft ? to.box.left >= from.box.right - 2 : to.box.right <= from.box.left + 2;
}

// Goes through the page with Tab, and gives each stop and the trap, if there is one.
async function walk(page) {
  const count = await page.evaluate(() => window.__accessibility.startAtTop());
  const most = 3 * count + 100;
  const stops = [];
  while (stops.length < most) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => window.__accessibility.stop());
    const last = stops.at(-1);
    if (stop.end || (stop.again && stop.inModal)) return { stops };
    // The control that sends the focus back, or keeps it, is the trap.
    if (stop.again && !(last.hasParts && last.id === stop.id)) return { stops, trap: last };
    stops.push(stop);
  }
  return { stops, trap: stops.at(-1) };
}

async function keyboard(page, view, add, looks) {
  const { stops, trap } = await walk(page);
  if (trap) add("keyboard-trap", view, { ...trap, problem: "Tab does not go on from here" });
  else {
    for (const control of await page.evaluate(() => window.__accessibility.notReached())) {
      add("keyboard-reach", view, { ...control, problem: "it looks or acts as a control, and Tab never reaches it" });
    }
  }
  for (const control of await page.evaluate(() => window.__accessibility.jumping())) {
    add("focus-order", view, { ...control, problem: "its positive tabindex puts it before the rest of the page" });
  }
  const placed = stops.filter(({ pinned, pictured }) => pictured && !pinned);
  placed.slice(1).forEach((stop, index) => {
    const from = placed[index];
    if (goesBack(from, stop)) add("focus-order", view, { ...stop, problem: `Tab comes to it after ${from.element}, which stands after it on the page` });
  });
  for (const stop of stops) {
    if (stop.cover) add("focus-covered", view, { ...stop, problem: `${stop.cover} covers it when it has the focus` });
    else if (!looks.has(stop.look)) {
      looks.add(stop.look);
      for (const scheme of SCHEMES) await seeFocus(page, stop, `${view}, ${scheme}`, scheme, add);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
}

// Two pictures of one control, with the focus and with no focus.
async function seeFocus(page, stop, view, colorScheme, add) {
  await page.emulateMedia({ colorScheme });
  const { clip, hasCaret } = await page.evaluate((id) => window.__accessibility.focusOn(id), stop.id);
  if (hasCaret) return;
  const picture = async () => (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
  let changed = 0;
  if (clip) {
    const pictures = [await picture()];
    await page.evaluate(() => window.__accessibility.leave());
    pictures.push(await picture());
    changed = await page.evaluate((both) => window.__accessibility.changedPoints(both), pictures);
  }
  if (changed < POINTS) add("focus-visible", view, { ...stop, problem: "it looks the same with the focus and without it" });
}

// Each check on the page as it is now. `file` is the start of the names of the screenshots.
export async function checkPage(page, { file } = {}) {
  const findings = new Map();
  const undecided = new Map();
  const put = (list, view, finding) => {
    const key = `${finding.rule}|${finding.element}`;
    if (!list.has(key)) list.set(key, { ...finding, views: [] });
    const { views } = list.get(key);
    if (!views.includes(view)) views.push(view);
  };
  const add = (rule, view, { element, text, problem }) => {
    const [criterion, fix] = OWN[rule];
    put(findings, view, { rule, criterion, element, text, problem, fix });
  };
  const keep = (name) => file && page.screenshot({ path: `${file}-${name}.png`, fullPage: true });
  const lost = async (rule, view) => {
    for (const text of await page.evaluate(() => window.__accessibility.lostText())) add(rule, view, { ...text, problem: `the text is lost: ${text.how}` });
  };

  const wasDark = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const desktop = page.viewportSize();
  let version;
  await page.evaluate(install);
  try {
    for (const [name, size] of [["desktop", desktop], ["phone", PHONE]]) {
      await page.setViewportSize(size);
      for (const colorScheme of SCHEMES.toReversed()) {
        await page.emulateMedia({ colorScheme });
        await settle(page);
        if (colorScheme === "dark") await keep(`dark-${name}`);
        const result = await axe(page);
        version = result.version;
        for (const finding of result.findings) put(findings, `${name}, ${colorScheme}`, finding);
        for (const question of result.undecided) put(undecided, `${name}, ${colorScheme}`, question);
      }
      await page.evaluate(() => window.__accessibility.rememberText());
      await page.evaluate(() => window.__accessibility.space(true));
      await settle(page);
      await lost("text-spacing", name);
      if (name === "phone") await keep("spacing");
      await page.evaluate(() => window.__accessibility.space(false));
    }

    await page.setViewportSize(ZOOMED);
    await settle(page);
    for (const box of await page.evaluate(() => window.__accessibility.sideways())) add("reflow", "400% zoom", { ...box, problem: box.how });
    await lost("reflow", "400% zoom");
    await keep("zoom");

    const looks = new Set();
    for (const [name, size] of [["phone", PHONE], ["desktop", desktop]]) {
      await page.setViewportSize(size);
      await settle(page);
      await keyboard(page, name, add, looks);
    }
  } finally {
    await page.setViewportSize(desktop);
    await page.emulateMedia({ colorScheme: wasDark ? "dark" : "light" });
    await page.evaluate(() => window.__accessibility?.restore());
  }
  // axe can be sure of a fault in one view, and not in another.
  const questions = [...undecided].filter(([key]) => !findings.has(key)).map(([, question]) => question);
  return { version, findings: [...findings.values()], undecided: questions };
}

// The findings that settings.js does not name as known, and those that it names.
export function splitKnown(findings, known = []) {
  const isKnown = (finding) => known.some(({ rule, element }) => rule === finding.rule && (!element || element === finding.element));
  return { open: findings.filter((finding) => !isKnown(finding)), known: findings.filter(isKnown) };
}

export function report(states) {
  const faulty = states.filter(({ findings }) => findings.length > 0);
  return faulty
    .flatMap(({ address, step, findings }) => [
      `The page ${address}, after the step "${step}", has ${findings.length} accessibility fault(s):`,
      ...findings.flatMap(({ rule, criterion, element, text, problem, fix, views }) => [
        `  ${rule} (WCAG ${criterion} ${criterionName(criterion)}) at ${element}${text ? ` "${text}"` : ""}`,
        `    What is wrong: ${problem} [${views.join("; ")}]`,
        `    What a person loses: ${lossOf(criterion)}`,
        `    What to do: ${fix}`,
      ]),
    ])
    .join("\n");
}

// Runs named steps as runSteps does, and checks the page after each one. A state that `seen` has is not checked again.
export async function checkSteps(page, testInfo, steps, { seen = new Set(), known = [], readerView = true } = {}) {
  const attempt = testInfo.retry ? `-retry${testInfo.retry}` : "";
  const folder = join(SCREENSHOTS, `${slug(testInfo.titlePath.slice(1).join(" "))}${attempt}`);
  const record = { complete: false, base: testInfo.project.use.baseURL, states: [] };
  const checked = steps.map(({ name, run }, index) => ({
    name,
    run: async () => {
      await run(page);
      await ready(page);
      const address = page.url().split("#")[0];
      const state = { address, title: await page.title(), step: name, findings: [], known: [], undecided: [] };
      const mark = createHash("sha256").update(await page.evaluate(stateOfPage)).digest("hex");
      if (!seen.has(mark)) {
        const result = await checkPage(page, { file: join(folder, stepFile(index + 1, name)) });
        const { open, known: named } = splitKnown(result.findings, known);
        record.version = result.version;
        Object.assign(state, { findings: open, known: named, undecided: result.undecided });
        seen.add(mark);
      }
      record.states.push(state);
    },
  }));
  let stopped;
  try {
    await runSteps(page, testInfo, checked, { readerView });
    record.complete = true;
  } catch (error) {
    stopped = error;
  }
  await testInfo.attach(ATTACHMENT, { body: JSON.stringify(record), contentType: "application/json" });
  const faults = report(record.states);
  if (stopped && faults) stopped.message = `${stopped.message}\n\n${faults}`;
  if (stopped) throw stopped;
  if (faults) throw new Error(faults);
}

const isJourney = (value) => Array.isArray(value) && value.length > 0 && value.every((step) => step?.name && typeof step.run === "function");
const words = (name) => name.replace(/([a-z0-9])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$& ").toLowerCase();

// The addresses of the HTML files that the part site serves, when the tests start its server. A build writes a folder that is not there
// before it. The statement has a test of its own.
async function pagesOfSite({ statement }, folder) {
  const root = new URL("../../", folder);
  const files = [new URL("behaviour/settings.js", root), new URL("site/settings.mjs", root)];
  if (!files.every((file) => existsSync(file))) return [];
  const [{ default: tests }, { default: site }] = await Promise.all(files.map((file) => import(file.href)));
  const served = new URL(`${site.files}/`, root);
  if (!/\bsite serve\b/.test(tests.command) || !existsSync(served)) return [];
  return readdirSync(served, { recursive: true })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".html") && `${site.files}/${file}` !== statement.file)
    .map((file) => file.replace(/(^|\/)index\.html$/, "$1") || "./")
    .sort();
}

// Each journey of behaviour/steps/, then each page of settings.js and of the site, as { name, steps }.
export async function casesOf(settings, folder = new URL("../steps/", import.meta.url)) {
  let files = [];
  try {
    files = readdirSync(folder, { recursive: true }).filter((file) => file.endsWith(".js"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const journeys = [];
  for (const file of files.map((name) => name.replaceAll("\\", "/")).sort()) {
    const steps = Object.entries(await import(new URL(file, folder).href)).filter(([, value]) => isJourney(value));
    for (const [name, value] of steps) journeys.push({ name: `${file.replace(/\.js$/, "")}: ${words(name)}`, steps: value });
  }
  const unknown = settings.leaveOut.filter((name) => !journeys.some((journey) => journey.name === name));
  if (unknown.length > 0) {
    throw new Error(`behaviour/accessibility/settings.js leaves out ${unknown.join(", ")}. The journeys are: ${journeys.map(({ name }) => name).join(", ")}`);
  }
  const addresses = new Set([...settings.pages, ...(await pagesOfSite(settings, folder))]);
  const pages = [...addresses].map((address) => ({ name: `page ${address}`, steps: [{ name: "Open the page", run: (page) => page.goto(address) }] }));
  return [...journeys.filter(({ name }) => !settings.leaveOut.includes(name)), ...pages];
}
