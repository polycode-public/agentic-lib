// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the accessibility checks read inside the page. `page.evaluate(install)` puts the functions on
// `window.__accessibility`, where they stay until the page goes to another address.

// Runs in the page, so it uses nothing from outside its own body.
export function install() {
  const NATIVE =
    "a[href], area[href], button, input:not([type=hidden]), select, textarea, summary, audio[controls], video[controls], " +
    "[contenteditable='']:not(body), [contenteditable=true]:not(body)";
  const ROLES = ["button", "link", "checkbox", "switch", "textbox", "searchbox", "spinbutton", "slider", "combobox"];
  const WITH_ROLE = ROLES.map((role) => `[role=${role}]`).join(", ");
  // Inside one of these, the arrow keys move between the items, and Tab reaches one of them.
  const GROUPS = ["menu", "menubar", "toolbar", "tablist", "listbox", "grid", "tree", "treegrid", "radiogroup"];
  const IN_GROUP = GROUPS.map((role) => `[role=${role}]`).join(", ");
  // What needs two directions to have its meaning (WCAG 1.4.10).
  const TWO_WAYS = "table, pre, svg, math, canvas, img, video, textarea, [role=grid], [role=table], [data-reflow='two-dimensional']";
  const TYPED = /^(text|search|url|tel|email|password|number)$/;
  const CLEAR = /, 0\)$|transparent/;

  const ids = new Map();
  const elements = [];
  const idOf = (element) => {
    if (!ids.has(element)) ids.set(element, elements.push(element) - 1);
    return ids.get(element);
  };

  const roots = (root = document) => [
    root,
    ...[...root.querySelectorAll("*")].flatMap((element) => (element.shadowRoot ? roots(element.shadowRoot) : [])),
  ];
  const all = (selector) => roots().flatMap((root) => [...root.querySelectorAll(selector)]);
  const parentOf = (element) => element.parentElement ?? element.getRootNode().host ?? null;
  const contains = (outer, inner) => {
    for (let node = inner; node; node = parentOf(node)) if (node === outer) return true;
    return false;
  };
  const active = () => {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  };

  const where = (element) => {
    const parts = [];
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      if (node.id) {
        parts.unshift(`#${node.id}`);
        break;
      }
      const same = [...(node.parentElement?.children ?? [])].filter((other) => other.tagName === node.tagName);
      const name = node.tagName.toLowerCase();
      parts.unshift(same.length > 1 ? `${name}:nth-of-type(${same.indexOf(node) + 1})` : name);
    }
    const { host } = element.getRootNode();
    return `${host ? `${where(host)} >> ` : ""}${parts.slice(-4).join(" > ")}`;
  };
  const nameOf = (element) => {
    const text = element.getAttribute("aria-label") || element.labels?.[0]?.textContent || element.textContent;
    const line = (text || element.getAttribute("title") || element.getAttribute("name") || "").replace(/\s+/g, " ").trim();
    return line.length > 60 ? `${line.slice(0, 57)}...` : line;
  };
  const tell = (element) => ({ element: where(element), text: nameOf(element) });

  const isShown = (element) => element.checkVisibility({ visibilityProperty: true }) && element.getClientRects().length > 0;
  const isPinned = (element) => {
    for (let node = element; node; node = parentOf(node)) if (/fixed|sticky/.test(getComputedStyle(node).position)) return true;
    return false;
  };
  const scrolls = (value) => /auto|scroll/.test(value);
  const hides = (value) => /hidden|clip/.test(value);

  // --- Text: which text a box cuts off, and which lies over another text ---

  function readText() {
    const cut = new Set();
    const lines = [];
    const styles = new Map();
    const styleOf = (element) => {
      if (!styles.has(element)) styles.set(element, getComputedStyle(element));
      return styles.get(element);
    };
    const isCut = (element, line) => {
      let [seeX, seeY] = [false, false];
      for (let node = element; node; node = parentOf(node)) {
        const { overflowX, overflowY, display, position } = styleOf(node);
        if (display === "inline" || display === "contents") continue;
        // The overflow of the page itself has the width of the screen as its box.
        const isPage = node === document.body || node === document.documentElement;
        const box = isPage ? { left: -scrollX, right: innerWidth - scrollX } : node.getBoundingClientRect();
        if (!seeX && hides(overflowX) && (line.right > box.right + 3 || line.left < box.left - 3)) return true;
        const slack = line.height / 4;
        if (!isPage && !seeY && hides(overflowY) && (line.bottom > box.bottom + slack || line.top < box.top - slack)) return true;
        // A box that scrolls brings the text into view.
        seeX ||= scrolls(overflowX);
        seeY ||= scrolls(overflowY);
        if (position === "fixed") return false;
      }
      return false;
    };
    for (const element of all("body *")) {
      if (element.matches("script, style, noscript, template, option, textarea, title")) continue;
      if (element.matches("input[type=submit], input[type=button], input[type=reset]")) {
        if (isShown(element) && element.scrollWidth > element.clientWidth + 3) cut.add(idOf(element));
        continue;
      }
      const nodes = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
      if (nodes.length === 0 || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const own = element.getBoundingClientRect();
      // Text for screen readers only, and a skip link that waits off the screen.
      if ((own.width <= 1 && own.height <= 1) || own.right + scrollX <= 0 || own.bottom + scrollY <= 0) continue;
      const pinned = isPinned(element);
      for (const node of nodes) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) {
          if (isCut(element, line)) cut.add(idOf(element));
          else if (!pinned && line.width > 0) lines.push({ element, line });
        }
      }
    }
    const over = new Map();
    lines.sort((a, b) => a.line.top - b.line.top);
    lines.forEach((a, index) => {
      for (let next = index + 1; next < lines.length && lines[next].line.top < a.line.bottom; next += 1) {
        const b = lines[next];
        if (a.element === b.element) continue;
        const wide = Math.min(a.line.right, b.line.right) - Math.max(a.line.left, b.line.left);
        const tall = Math.min(a.line.bottom, b.line.bottom) - b.line.top;
        if (wide <= 3 || tall <= Math.min(a.line.height, b.line.height) / 4) continue;
        over.set([idOf(a.element), idOf(b.element)].sort().join("|"), [a.element, b.element]);
      }
    });
    return { cut, over };
  }

  let base;
  // What readText() finds now and did not find at the last rememberText().
  function lostText() {
    const now = readText();
    const lost = [...now.cut].filter((id) => !base.cut.has(id)).map((id) => ({ ...tell(elements[id]), how: "a box cuts it off" }));
    for (const [key, [first, second]] of now.over) {
      if (!base.over.has(key)) lost.push({ ...tell(second), how: `it lies over the text of ${where(first)}` });
    }
    return lost;
  }

  // A sheet of this kind also works where a policy of the site refuses a <style>.
  const sheetOf = (text) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    return sheet;
  };
  const put = (sheet, on) => {
    for (const root of roots()) {
      const others = root.adoptedStyleSheets.filter((other) => other !== sheet);
      root.adoptedStyleSheets = on ? [...others, sheet] : others;
    }
  };
  // The spacing of WCAG 1.4.12.
  const spacing = sheetOf(`* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
p { margin-block-end: 2em !important; }`);
  const space = (on) => put(spacing, on);

  // axe takes a page with no background as white, also when the browser paints it dark. So it gets the real colour.
  const canvas = sheetOf("html { background-color: Canvas; }");
  function showCanvas(on) {
    put(canvas, false);
    const isClear = [document.documentElement, document.body].every((element) => {
      const { backgroundColor, backgroundImage } = getComputedStyle(element);
      return CLEAR.test(backgroundColor) && backgroundImage === "none";
    });
    if (on && isClear) put(canvas, true);
  }

  // --- Reflow: what needs a scroll to the side ---

  function sideways() {
    const found = [];
    const page = document.documentElement;
    const width = page.clientWidth;
    const inBox = (element) => {
      for (let node = parentOf(element); node && node !== document.body; node = parentOf(node)) {
        const { overflowX } = getComputedStyle(node);
        if (scrolls(overflowX) || hides(overflowX)) return true;
      }
      return false;
    };
    const pageHides = [page, document.body].some((element) => hides(getComputedStyle(element).overflowX));
    if (!pageHides && page.scrollWidth > width + 1) {
      const wider = all("body *").filter((element) => element.getBoundingClientRect().right + scrollX > width + 1 && !inBox(element));
      // The outermost of the elements that pass the right edge comes first, and makes those in it wide.
      found.push({ ...tell(wider[0] ?? document.body), how: `the page is ${page.scrollWidth} px wide on a screen of ${width} px` });
    }
    for (const box of all("body *")) {
      if (box.scrollWidth <= box.clientWidth + 1 || !scrolls(getComputedStyle(box).overflowX) || !isShown(box)) continue;
      if (box.closest(TWO_WAYS) || box.querySelector(TWO_WAYS)) continue;
      const range = document.createRange();
      range.selectNodeContents(box);
      // Cards beside each other are correct, because each one fits the screen. A line of text that does not fit is not.
      if ([...range.getClientRects()].some((line) => line.width > box.clientWidth + 1 && line.height > 0)) {
        found.push({ ...tell(box), how: "its lines are wider than the screen" });
      }
    }
    return found;
  }

  // --- The keyboard ---

  // With a modal window open, the page behind it is not in use.
  const modal = () =>
    all("dialog, [aria-modal=true]")
      .filter((element) => (element.matches(":modal") || element.ariaModal === "true") && isShown(element))
      .at(-1);

  function controls() {
    const scope = modal();
    const native = all(NATIVE);
    const touches = (list, element) => list.some((other) => contains(other, element) || contains(element, other));
    const isFree = (element) => !touches(native, element) && !element.closest("label") && element !== document.body;
    const extra = all(`${WITH_ROLE}, [onclick]`).filter(isFree);
    // An element with a hand as its pointer takes a click, also when a script adds the click later.
    const hands = all("body *").filter(
      (element) =>
        getComputedStyle(element).cursor === "pointer" &&
        getComputedStyle(parentOf(element)).cursor !== "pointer" &&
        element.textContent.trim() &&
        isFree(element) &&
        !touches(extra, element),
    );
    return [...native, ...extra, ...hands]
      .filter((element) => isShown(element) && !element.matches(":disabled, [aria-disabled=true]"))
      .filter((element) => !element.closest("[inert], [aria-hidden=true]") && (!scope || contains(scope, element)));
  }

  let visited;
  // The next Tab goes to the first control of the page, or of the modal window.
  function startAtTop() {
    visited = new Set();
    const mark = document.createElement("span");
    mark.tabIndex = -1;
    (modal() ?? document.body).prepend(mark);
    mark.focus({ preventScroll: true });
    mark.remove();
    scrollTo(0, 0);
    return controls().length;
  }

  const TINY = 4;
  // False for a real field that hides behind a picture of it.
  const isPictured = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > TINY && box.height > TINY && getComputedStyle(element).opacity !== "0";
  };

  const topmost = (x, y) => {
    let hit = document.elementFromPoint(x, y);
    for (let inner = hit?.shadowRoot?.elementFromPoint(x, y); inner && inner !== hit; inner = hit.shadowRoot?.elementFromPoint(x, y)) hit = inner;
    return hit;
  };
  // What covers the element with the focus, when no part of it shows.
  function coverOf(element) {
    const box = element.getBoundingClientRect();
    const [left, right] = [Math.max(box.left, 0), Math.min(box.right, innerWidth)];
    const [top, bottom] = [Math.max(box.top, 0), Math.min(box.bottom, innerHeight)];
    if (!isPictured(element) || right <= left || bottom <= top) return undefined;
    let cover;
    for (const x of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      for (const y of [0.1, 0.5, 0.9]) {
        const hit = topmost(left + (right - left) * x, top + (bottom - top) * y);
        const isOwn = !hit || contains(hit, element) || contains(element, hit);
        if (isOwn || [...(element.labels ?? [])].some((label) => contains(label, hit))) return undefined;
        cover ??= hit;
      }
    }
    return where(cover);
  }

  // Two controls with one look need one picture of their focus.
  function lookOf(element) {
    const style = getComputedStyle(element);
    let behind = element;
    while (parentOf(behind) && CLEAR.test(getComputedStyle(behind).backgroundColor)) behind = parentOf(behind);
    const painted = ["outline", "outlineOffset", "boxShadow", "border", "backgroundColor", "color", "textDecoration"];
    return JSON.stringify([
      element.tagName,
      String(element.className),
      element.type,
      isPictured(element),
      ...painted.map((key) => style[key]),
      getComputedStyle(behind).backgroundColor,
    ]);
  }

  // The element that has the focus after a Tab. `end` is true after the last one.
  function stop() {
    const element = active();
    if (!element || element === document.body || element === document.documentElement) return { end: true };
    const id = idOf(element);
    const box = element.getBoundingClientRect();
    const again = visited.has(id);
    visited.add(id);
    return {
      id,
      ...tell(element),
      again,
      inModal: Boolean(modal()),
      // Tab goes through the parts of these before it leaves them.
      hasParts: element.matches(
        "iframe, audio, video, input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=week]",
      ),
      box: { left: box.left + scrollX, right: box.right + scrollX, top: box.top + scrollY, bottom: box.bottom + scrollY },
      pinned: isPinned(element),
      pictured: isPictured(element),
      rightToLeft: getComputedStyle(parentOf(element) ?? element).direction === "rtl",
      cover: coverOf(element),
      look: lookOf(element),
    };
  }

  function notReached() {
    const reached = (element) => {
      if (visited.has(idOf(element)) || element.tabIndex > 0) return true;
      // Tab reaches one radio button of a group, and one item of a group with arrow keys.
      if (element.type === "radio" && element.name) {
        const isTwin = (other) => other.name === element.name && other.form === element.form;
        return all("input[type=radio]").some((other) => isTwin(other) && visited.has(idOf(other)));
      }
      const group = element.closest(IN_GROUP);
      return Boolean(group) && [...visited].some((id) => contains(group, elements[id]));
    };
    return controls()
      .filter((element) => !reached(element))
      .map(tell);
  }

  const jumping = () => controls().filter((element) => element.tabIndex > 0).map(tell);

  // Puts the focus on an element, and gives the part of the screen where the focus must show. A field that people type
  // in shows its caret, and WCAG 2.4.7 takes that as a visible focus.
  function focusOn(id) {
    const element = elements[id];
    element.focus({ focusVisible: true });
    const isTyped = element.matches("textarea, [contenteditable]") || (element.tagName === "INPUT" && TYPED.test(element.type));
    if (isTyped && !element.readOnly && !CLEAR.test(getComputedStyle(element).caretColor)) return { hasCaret: true };
    const shown = isPictured(element) ? [element] : [element, ...(element.labels ?? []), parentOf(element)];
    const boxes = shown.map((item) => item.getBoundingClientRect());
    const x = Math.max(0, Math.min(...boxes.map((box) => box.left)) - 8);
    const y = Math.max(0, Math.min(...boxes.map((box) => box.top)) - 8);
    const width = Math.min(innerWidth, Math.max(...boxes.map((box) => box.right)) + 8) - x;
    const height = Math.min(innerHeight, Math.max(...boxes.map((box) => box.bottom)) + 8) - y;
    return { clip: width >= 1 && height >= 1 ? { x, y, width, height } : null };
  }
  const leave = () => active()?.blur();

  // How many points of two pictures differ so much that a person can see it.
  async function changedPoints(pictures) {
    const [first, second] = await Promise.all(
      pictures.map(async (text) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(text), (mark) => mark.charCodeAt(0))]));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
        canvas.drawImage(bitmap, 0, 0);
        return canvas.getImageData(0, 0, bitmap.width, bitmap.height).data;
      }),
    );
    let count = 0;
    for (let at = 0; at < first.length; at += 4) {
      if ([0, 1, 2].some((part) => Math.abs(first[at + part] - second[at + part]) > 40)) count += 1;
    }
    return count;
  }

  // --- The page as the next step of a journey expects it ---

  const before = { element: active(), x: scrollX, y: scrollY };
  function restore() {
    leave();
    if (before.element?.isConnected && before.element !== document.body) before.element.focus({ preventScroll: true });
    scrollTo(before.x, before.y);
    delete window.__accessibility;
  }

  Object.defineProperty(window, "__accessibility", {
    configurable: true,
    enumerable: false,
    value: {
      rememberText: () => {
        base = readText();
      },
      lostText,
      space,
      showCanvas,
      sideways,
      startAtTop,
      stop,
      notReached,
      jumping,
      focusOn,
      leave,
      changedPoints,
      restore,
    },
  });
}

// The page as text, to know a state that is checked already. The value of a field is not a part of it. A check can leave
// an empty style attribute, or the same style with other spaces.
export function stateOfPage() {
  const read = (root) =>
    `${root.innerHTML}${[...root.querySelectorAll("*")].map((element) => (element.shadowRoot ? read(element.shadowRoot) : "")).join("")}`;
  return `${location.href.split("#")[0]}\n${document.documentElement.className}\n${read(document.documentElement)}`.replace(/ style="([^"]*)"/g, (_, style) =>
    style.replace(/[\s;]/g, ""),
  );
}

// Goes to the end of each animation that has one, so that no colour is read half-way.
export function finishAnimations() {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  }
}
