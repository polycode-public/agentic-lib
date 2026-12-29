// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The reader view: what a person sees on the page, and what is wrong with it. A journey can pass while the page
// shows "undefined". `assertReaderView(page)` fails on raw markup, a stack trace, undefined, NaN,
// [object Object], a template placeholder, text that does not fit its box, and a page that scrolls sideways on a
// phone. Give `allow` a list of texts that are correct, or mark an element with data-reader-view="ignore".

export const PHONE = { width: 375, height: 812 };

// Each fault of a text. `code` is true for text that a <code> or <pre> element shows as an example on purpose.
// A stack trace is a fault there too, because an error page shows it in a <pre>.
const TEXT_FAULTS = [
  { kind: "stack trace", inCode: true, pattern: /^[ \t]*at [^\n]*:\d+:\d+\)?[ \t]*$/m },
  { kind: "stack trace", inCode: true, pattern: /Traceback \(most recent call last\)|^[ \t]*at [\w$.]+\(\w+\.java:\d+\)/m },
  { kind: "raw markup", pattern: /<\/?[a-z][a-z0-9-]*(\s[^<>]*)?\/?>/i },
  { kind: "raw markup", pattern: /&(amp|lt|gt|quot|nbsp|#\d+|#x[0-9a-f]+);/i },
  { kind: "raw markup", pattern: /\*\*[^*\s][^*\n]*\*\*|\[[^\]\n]+\]\((https?:|\/)[^)\s]*\)|^#{2,6} /m },
  { kind: "undefined", pattern: /\bundefined\b/ },
  { kind: "NaN", pattern: /\bNaN\b/ },
  { kind: "[object Object]", pattern: /\[object \w+\]/ },
  { kind: "template placeholder", pattern: /\{\{[^{}]*\}\}|\$\{[^{}]*\}|<%[^%]*%>/ },
];

const short = (text) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 77)}...` : line;
};

// The faults of a list of { text, where, code }.
export function textFindings(texts, allow = []) {
  const findings = [];
  for (const { text, where, code = false } of texts) {
    const rest = allow.reduce((left, allowed) => left.split(allowed).join(" "), text);
    const kinds = new Set();
    for (const { kind, inCode, pattern } of TEXT_FAULTS) {
      if ((code && !inCode) || kinds.has(kind) || !pattern.test(rest)) continue;
      kinds.add(kind);
      findings.push({ kind, text: short(text), where });
    }
  }
  return findings;
}

// Runs in the page, so it uses nothing from outside its own body.
function readPage() {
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
    return parts.slice(-4).join(" > ") || element.tagName.toLowerCase();
  };
  const isShown = (element) => {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    // Text for screen readers only, and a skip link that waits off the screen.
    const hidden = (box.width <= 1 && box.height <= 1) || style.clip === "rect(0px, 0px, 0px, 0px)";
    return !hidden && box.right + scrollX > 0 && box.bottom + scrollY > 0;
  };
  // Why a line of text does not fit: it sticks out of its box, or a box cuts it off. A box that scrolls is correct.
  const misfit = (element, line) => {
    let inBlock = false;
    let spills = null;
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      // A box above that scrolls brings all of the line into view.
      if (/auto|scroll/.test(`${style.overflowX} ${style.overflowY}`) && node !== document.body) return null;
      if (style.textOverflow === "ellipsis") return null;
      if (style.display === "inline" || style.display === "contents") continue;
      const box = node.getBoundingClientRect();
      const wide = line.right > box.right + 1 || line.left < box.left - 1;
      if (/hidden|clip/.test(style.overflowX) && wide) return "cut off by";
      const slack = line.height / 4;
      const tall = line.bottom > box.bottom + slack || line.top < box.top - slack;
      if (/hidden|clip/.test(style.overflowY) && tall) return "cut off by";
      if (!inBlock && wide) spills = "sticks out of";
      inBlock = true;
    }
    return spills;
  };

  const texts = [{ text: document.title, where: "title", code: false }];
  const overflows = [];
  const skipped = "script, style, noscript, template, [data-reader-view='ignore']";
  for (const element of document.body.querySelectorAll("*")) {
    if (element.closest(skipped) || !isShown(element)) continue;
    const code = Boolean(element.closest("code, pre, kbd, samp"));
    const values = [element.getAttribute("alt"), element.getAttribute("placeholder")];
    if (element.matches("input:not([type=password]):not([type=hidden]), textarea")) values.push(element.value);
    for (const value of values) if (value) texts.push({ text: value, where: where(element), code });

    const nodes = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
    if (nodes.length === 0 || element.matches("textarea, option")) {
      if (element.matches("option")) texts.push({ text: element.text, where: where(element), code });
      continue;
    }
    const text = nodes.map((node) => node.data).join(" ");
    texts.push({ text, where: where(element), code });
    for (const node of nodes) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const reason = [...range.getClientRects()].map((line) => misfit(element, line)).find(Boolean);
      if (reason) {
        overflows.push({ text, where: where(element), reason });
        break;
      }
    }
  }

  const width = document.documentElement.clientWidth;
  const wider = [...document.body.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > width + 1);
  // The innermost of the elements that pass the right edge is the cause.
  const cause = wider.find((el) => !wider.some((other) => other !== el && el.contains(other))) ?? document.body;
  return {
    texts,
    overflows,
    width,
    scrollWidth: document.documentElement.scrollWidth,
    widest: { text: cause.textContent || cause.tagName.toLowerCase(), where: where(cause) },
  };
}

// The findings of one reading of a page. `phone` says that the reading has the width of a phone.
export function findingsOf(reading, { phone = false, allow = [] } = {}) {
  const findings = textFindings(reading.texts, allow);
  for (const { text, where, reason } of reading.overflows) {
    findings.push({ kind: "overflow", text: short(text), where: `${where} (text ${reason} its box)` });
  }
  if (phone && reading.scrollWidth > reading.width + 1) {
    const { text, where } = reading.widest;
    const size = `${reading.scrollWidth} px of content on a ${reading.width} px screen`;
    findings.push({ kind: "sideways scroll", text: short(text), where: `${where} (${size})` });
  }
  return findings;
}

// Reads the page at its own width and at the width of a phone, and gives each finding once.
export async function readerViewFindings(page, { phone = true, allow = [] } = {}) {
  const findings = findingsOf(await page.evaluate(readPage), { allow });
  if (phone) {
    const size = page.viewportSize();
    await page.setViewportSize(PHONE);
    findings.push(...findingsOf(await page.evaluate(readPage), { phone: true, allow }));
    await page.setViewportSize(size);
  }
  const key = ({ kind, text, where }) => `${kind}|${text}|${where.replace(/ \(.*\)$/, "")}`;
  return [...new Map(findings.map((finding) => [key(finding), finding])).values()];
}

export const report = (address, findings) =>
  [
    `The page ${address} has ${findings.length} fault(s) that a person can see:`,
    ...findings.map(({ kind, text, where }) => `  ${kind}: "${text}" at ${where}`),
  ].join("\n");

export async function assertReaderView(page, options) {
  const findings = await readerViewFindings(page, options);
  if (findings.length > 0) throw new Error(report(page.url(), findings));
}
