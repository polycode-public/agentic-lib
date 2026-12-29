// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The criteria of WCAG 2.2 A and AA that the tools can find a fault of: the name, and what a person loses by the fault.
// The names are those of https://www.w3.org/TR/WCAG22/

export const CRITERIA = {
  "1.1.1": ["Non-text Content", "A person who cannot see the picture does not get what it says."],
  "1.2.1": ["Audio-only and Video-only", "A person who cannot hear the sound does not get what it says."],
  "1.2.2": ["Captions", "A person who cannot hear the video does not get what it says."],
  "1.3.1": ["Info and Relationships", "A person with a screen reader does not hear how the parts belong together."],
  "1.3.4": ["Orientation", "A person whose screen is fixed in one direction cannot use the page."],
  "1.3.5": ["Identify Input Purpose", "The browser cannot fill in the field for a person who finds it hard to type or to remember."],
  "1.4.1": ["Use of Color", "A person who does not see the colour does not know that this is a link or a state."],
  "1.4.2": ["Audio Control", "The sound covers the voice of a screen reader."],
  "1.4.3": ["Contrast (Minimum)", "A person with low vision, or in bright light, cannot read this text."],
  "1.4.4": ["Resize Text", "A person who needs large text cannot make it larger."],
  "1.4.10": ["Reflow", "A person who zooms to 400% must scroll to the side for each line, and loses the place."],
  "1.4.12": ["Text Spacing", "A person who needs more space between lines, words and letters loses some of the text."],
  "2.1.1": ["Keyboard", "A person who does not use a mouse cannot use this control."],
  "2.1.2": ["No Keyboard Trap", "A person who uses a keyboard cannot leave this place, and cannot reach the rest of the page."],
  "2.1.3": ["Keyboard (No Exception)", "A person who does not use a mouse cannot read all of this box."],
  "2.2.1": ["Timing Adjustable", "The page goes away before a person who reads slowly has finished."],
  "2.2.2": ["Pause, Stop, Hide", "A person who is distracted by movement cannot read the page."],
  "2.4.1": ["Bypass Blocks", "A person with a keyboard or a screen reader must go through the same links on each page."],
  "2.4.2": ["Page Titled", "A person with a screen reader does not know which page this is."],
  "2.4.3": ["Focus Order", "A person who uses a keyboard jumps about the page, and loses the place."],
  "2.4.4": ["Link Purpose (In Context)", "A person with a screen reader does not know where the link goes."],
  "2.4.7": ["Focus Visible", "A person who uses a keyboard cannot see which control the next key will use."],
  "2.4.11": ["Focus Not Obscured (Minimum)", "A person who uses a keyboard cannot see the control, because something covers it."],
  "2.5.3": ["Label in Name", "A person who speaks to the computer says the words on the control, and nothing happens."],
  "2.5.8": ["Target Size (Minimum)", "A person whose hand shakes, or who uses a thumb, presses the wrong control."],
  "3.1.1": ["Language of Page", "A screen reader reads the page with the sounds of another language."],
  "3.1.2": ["Language of Parts", "A screen reader reads this part with the sounds of another language."],
  "3.3.2": ["Labels or Instructions", "A person does not know what to write in the field."],
  "4.1.2": ["Name, Role, Value", "A person with a screen reader or voice control does not learn what this control is, or cannot name it."],
};

export const criterionName = (number) => CRITERIA[number]?.[0] ?? "";
export const lossOf = (number) => CRITERIA[number]?.[1] ?? "A person with a disability cannot use this part of the page.";
