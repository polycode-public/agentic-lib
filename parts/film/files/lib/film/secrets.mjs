// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The values that no film shows: those of the environment variables in films/settings.js and in FILM_SECRETS, and each value that a step types
// in a field for a password or a code. A field with such a value shows dots. This reads what the page and the texts show.

// A shorter value is in too many plain words. Its field still shows dots.
const SHORTEST = 4;

export class Secrets {
  #values = new Set();

  constructor(names = [], env = process.env) {
    for (const name of names) if (env[name]) this.add(env[name]);
  }

  add(value) {
    if (value) this.#values.add(value);
  }

  has(value) {
    return [...this.#values].some((secret) => (secret.length < SHORTEST ? value === secret : value.includes(secret)));
  }

  /** Throws when the text holds a secret. The message gives the place, and never the value. */
  refuse(place, text) {
    // The style of a page can write a mail address in capitals.
    const flat = (value) => value.replace(/\s+/g, " ").toLowerCase();
    const shown = flat(text);
    const found = [...this.#values].some((secret) => secret.length >= SHORTEST && shown.includes(flat(secret)));
    if (found) throw new SecretShown(`${place} shows a secret. There is no film.`);
  }

  /** The text of an error of Playwright can hold what a step typed, and the addresses that the page went to: a sign-in puts codes and tokens there. */
  hide(text) {
    let hidden = text.replace(/(\bhttps?:\/\/[^\s"'`<>?#]+)[?#][^\s"'`<>]*/g, "$1?...");
    for (const secret of [...this.#values].sort((a, b) => b.length - a.length)) hidden = hidden.replaceAll(secret, "***");
    return hidden;
  }
}

export class SecretShown extends Error {}

// A field that the browser or the recorder draws as dots shows nothing. Each other field shows its value.
function shownText() {
  const texts = [document.body?.innerText ?? ""];
  const read = (root) => {
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) {
        for (const child of element.shadowRoot.children) texts.push(child.innerText ?? "");
        read(element.shadowRoot);
      }
      if (!element.matches("input, textarea, select")) continue;
      const dots = element.type === "password" || getComputedStyle(element).webkitTextSecurity !== "none";
      if (!dots && element.type !== "hidden") texts.push(element.value, element.placeholder ?? "");
    }
  };
  read(document);
  return texts.join("\n");
}

const OFTEN = 150;

/**
 * Looks at the page again and again while the film takes its pictures, because a page can change at any time: after the last look of a
 * step, and for a moment alone. `end` looks one last time, and throws when the page showed a secret at any look.
 */
export function watchPage(page, secrets) {
  let isOver = false;
  let found;
  const look = () => refuseOnPage(page, secrets, "The page").catch((error) => (found ??= error));
  const watching = (async () => {
    while (!isOver && !found) {
      await look();
      await new Promise((done) => setTimeout(done, OFTEN));
    }
  })();
  return {
    async end() {
      isOver = true;
      await watching;
      await look();
      if (found) throw found;
    },
    stop: () => (isOver = true),
  };
}

/** Throws when the page shows a secret now. */
export async function refuseOnPage(page, secrets, place) {
  for (const frame of page.frames()) {
    // A frame that goes away while this reads it shows nothing more.
    const text = await frame.evaluate(shownText).catch(() => "");
    secrets.refuse(place, text);
  }
}
