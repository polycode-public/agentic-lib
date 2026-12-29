// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Each finding that the scan lets pass has a reason: a comment above its line in .gitleaksignore, or the `description`
// of its allowlist in .gitleaks.toml. gitleaks asks for neither.

const isReason = (line) => /^#\s*\S/.test(line);

export function ignoreFaults(text) {
  let reason = false;
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      reason = line !== "" && (reason || isReason(line));
      return [];
    }
    return reason ? [] : [`.gitleaksignore:${index + 1}: no reason. Write it as a comment on the line above`];
  });
}

export function configFaults(text) {
  const faults = [];
  let open;
  const close = () => open && faults.push(`.gitleaks.toml:${open}: an allowlist with no reason. Write it as its description`);
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    const table = line.match(/^\[\[?\s*([A-Za-z_.]+)\s*\]\]?/);
    if (table) {
      close();
      open = /(^|\.)allowlists?$/.test(table[1]) ? index + 1 : undefined;
    } else if (/^description\s*=\s*(["'])\s*[^\s"'].*\1/.test(line)) open = undefined;
  });
  close();
  return faults;
}
