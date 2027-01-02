// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Makes the actions of a step visible. A step of the behaviour tests calls Playwright, and knows nothing of a film. So this
// puts itself in front of Playwright's own actions while the film is made: the pointer goes to the element first, a text comes
// letter by letter, and a secret shows as dots. The action itself stays Playwright's.

import { AsyncLocalStorage } from "node:async_hooks";
import { BETWEEN_ACTIONS, typing, wait } from "./pace.mjs";

const PRESSES = ["click", "dblclick", "tap", "check", "uncheck", "setChecked", "selectOption"];
const TYPES = ["fill", "type", "pressSequentially"];
const ACTIONS = [...PRESSES, ...TYPES, "hover", "clear", "press"];

// What a field is for, and whether its value must be dots. Dots stay when the page later shows the value of a password field.
function readField(element, { known, mask }) {
  const field = element.matches?.("label") ? (element.control ?? element) : element;
  const forSecret = field.type === "password" || /password|one-time-code|cc-/.test(field.getAttribute?.("autocomplete") ?? "") || field.hasAttribute?.("data-secret");
  if (mask && (known || forSecret)) field.style?.setProperty("-webkit-text-security", "disc", "important");
  const letters = field.matches?.("textarea, [contenteditable], input:not([type]), input:is([type=text], [type=search], [type=email], [type=url], [type=tel])");
  return { secret: known || forSecret, letters: Boolean(letters) };
}

function bringIntoView(element) {
  const { top, bottom, left, right } = element.getBoundingClientRect();
  if (top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth) return;
  element.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
}

/**
 * @param page The page that the film shows.
 * @param {{overlay: object, secrets: object, opened: Function, looked: Function}} film What the recorder does: `opened` after
 *   a page has loaded, `looked` after each action.
 * @returns {Function} Takes the actions back to Playwright's own.
 */
export function showActions(page, { overlay, secrets, opened, looked }) {
  const Locator = Object.getPrototypeOf(page.locator("html"));
  const own = Object.fromEntries(ACTIONS.map((name) => [name, Locator[name]]));
  // One action of Playwright can call another one. Only the outer one is an action of the step.
  const inside = new AsyncLocalStorage();

  const insert = page.keyboard.insertText.bind(page.keyboard);

  async function goTo(locator, timeout) {
    // An element that cannot be pointed at is no fault here: Playwright's own action says what is wrong with it.
    try {
      await locator.waitFor({ state: "visible", timeout });
      await locator.evaluate(bringIntoView);
      let box = await locator.boundingBox();
      for (let tries = 0; tries < 40; tries += 1) {
        await wait(50);
        const next = await locator.boundingBox();
        const still = next?.x === box?.x && next?.y === box?.y;
        box = next;
        if (still) break;
      }
      const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await overlay.point(spot);
      return spot;
    } catch {
      return undefined;
    }
  }

  async function type(name, locator, text, options) {
    const known = secrets.has(text);
    const { secret, letters } = await locator.evaluate(readField, { known, mask: true }, { timeout: options?.timeout });
    if (secret) secrets.add(text);
    if (name !== "fill") return own[name].call(locator, text, { delay: secret ? 0 : 55, ...options });
    if (!secret && letters) {
      // Playwright's fill() selects the old text first. So it runs once, and the pieces come after it with no selection.
      const { pieces, pause } = typing(text);
      await own.fill.call(locator, pieces[0], options);
      for (const piece of pieces.slice(1)) {
        await wait(pause);
        await insert(piece);
      }
      // A page that changes what a person types gets the text in one piece, as the test gives it.
      const value = await locator.evaluate((element) => element.value ?? element.textContent);
      if (value === text) return undefined;
    }
    return own.fill.call(locator, text, options);
  }

  for (const name of ACTIONS) {
    Locator[name] = function (...given) {
      if (inside.getStore() || this.page() !== page) return own[name].apply(this, given);
      return inside.run(true, async () => {
        const options = given.at(-1);
        const spot = await goTo(this, typeof options === "object" ? options?.timeout : undefined);
        if (spot && name !== "hover" && name !== "press") await overlay.press(spot);
        const result = TYPES.includes(name) ? await type(name, this, ...given) : await own[name].apply(this, given);
        await looked();
        await wait(BETWEEN_ACTIONS);
        return result;
      });
    };
  }

  // The older way, page.click("#id"), goes the same way.
  for (const name of ACTIONS.filter((action) => typeof page[action] === "function")) page[name] = (selector, ...rest) => page.locator(selector)[name](...rest);

  for (const name of ["type", "insertText"]) {
    const write = page.keyboard[name].bind(page.keyboard);
    page.keyboard[name] = async (text, options) => {
      const known = secrets.has(text);
      const active = await page.evaluateHandle(() => document.activeElement ?? document.body);
      const { secret } = await active.evaluate(readField, { known, mask: true });
      if (secret) secrets.add(text);
      await write(text, name === "type" ? { delay: secret ? 0 : 55, ...options } : options);
      await looked();
    };
  }

  const open = page.goto.bind(page);
  page.goto = async (...given) => {
    const answer = await open(...given);
    await opened();
    return answer;
  };

  return () => Object.assign(Locator, own);
}
