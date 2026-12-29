// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The three task messages of the loop, in the form that `new-cloud-session.sh post` takes.

export const QUESTIONS = 10;

export const slugOf = (document) =>
  document
    .replace(/\.md$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const pathsOf = (document) => {
  const slug = slugOf(document);
  return { slug, text: `docs-out/${document}`, questions: `docs-out/${slug}-questions.md`, compare: `docs-out/${slug}-compare.md`, answers: `docs-out/${slug}-answers.md` };
};

// The front matter and the comments that a document starts with, such as its licence header.
export const headerOf = (text) => text.match(/^(?:---\n[\s\S]*?\n---\n)?(?:\s*<!--[\s\S]*?-->[ \t]*\n)*/)[0].trim();

export const titleOf = (text) => text.match(/^# +(.+)$/m)?.[1].trim() ?? "";

// Indented, so that a line `---` of a text does not end the task in a queue.
const quoted = (text) =>
  text
    .replace(/\n+$/, "")
    .split("\n")
    .map((line) => (line ? `  ${line}` : ""))
    .join("\n");

const block = (name, text) => `<<< ${name}\n${quoted(text)}\n>>> ${name}`;

// The question headings of a questions file. The answers that stand under them never leave this function.
export function questionsOf(text) {
  const questions = [...text.matchAll(/^## (\d+)\. +(.+?)[ \t]*$/gm)].map(([, number, question]) => ({ number: Number(number), question }));
  const wrong = questions.length !== QUESTIONS || questions.some(({ number, question }, index) => number !== index + 1 || !question.endsWith("?"));
  if (wrong) throw new Error(`the questions file needs ${QUESTIONS} headings "## <number>. <question>?", numbered from 1; it has ${questions.length}`);
  return questions;
}

const FIRST = "First fetch main and collab from origin, and read .collab/worker/WORKER.md from origin/collab when it changed.";
const RULES =
  "Find each place by its name, because line numbers move. Change only the files that you own. A fault elsewhere goes in the report. No code, comment or test name refers to a plan, a task label, a commit or a date. File nothing and call no live service.";
const FORMAT = `Each question is one heading line "## <number>. <question>?", numbered 1 to ${QUESTIONS}, with nothing else on the line. Under it, a line "Answer: ..." and a line "Where: <file>:<line>".`;
const REPORT = "report: the last commit body by .collab/worker/WORKER.md, under 60 lines, with Collab-Status: done|wip|not-done";
const SPLIT = 'A text between "<<< NAME" and ">>> NAME" has two spaces before each line. They are not part of the text.';

const task = (slug, step, brief, gates, texts = []) => [`task: ${slug}-${step}`, "base: main", `brief: ${brief}`, `gates: ${gates}`, REPORT, ...texts].join("\n") + "\n";

export function writeBrief({ document, title, header, files }) {
  const { slug, text, questions } = pathsOf(document);
  const about = title ? `"${title}"` : `what the name \`${document}\` says`;
  const start = files.length ? ` Start from these files, and read further: ${files.map((file) => `\`${file}\``).join(", ")}.` : "";
  const keep = header ? ` The new document starts with the lines of HEADER, unchanged.` : "";
  const brief = `${FIRST} Then write one document again from the code alone. The document is ${document}: ${about}, for a developer who has never seen it. Never open the old ${document}, and never read its text through git, a search or another document that copies it (search with \`':!${document}'\`). To know its subject, list the headings alone with \`grep '^#' ${document}\`. Read the code that the subject covers: the sources, the data that they store, the pages, the scripts, the workflows and the tests.${start} Every claim names its file and its function in backticks, and you have read the lines that prove it. Leave out history, plans, dates and what the code does not do. Use the repository's writing rules (Simplified Technical English), and tables where values repeat. Then write ${questions}: ${QUESTIONS} questions that a developer would ask about the subject, each with its answer and the file and line that settles it; make them test the parts that are easy to get wrong. ${FORMAT} Put the new document at ${text}.${keep} Change no other file. ${RULES}`;
  return task(slug, "write", brief, "a script of yours that checks that each file and symbol in backticks exists; its output in the report", header ? [SPLIT, block("HEADER", header)] : []);
}

export function compareBrief({ document, oldText, newText, questionsText, wrong = [] }) {
  const { slug, text, questions, compare } = pathsOf(document);
  const again = wrong.length ? ` A reader of NEW answered question ${wrong.join(", ")} wrongly from the text alone. Find what the text lacks or says unclearly there, and correct it.` : "";
  const brief = `${FIRST} Then compare two texts of ${document} with the code. OLD is the document on main. NEW was written from the code alone. QUESTIONS holds ${QUESTIONS} questions on the subject with their answers. ${SPLIT} For each claim that differs between OLD and NEW, give the file and line of code that settles it, and the text that is right. Check each answer and each "Where" of QUESTIONS against the code too.${again} Write ${compare}: one row for each difference, with the claim of OLD, the claim of NEW, the file and line, and which is right. Write ${text}: NEW with each claim that the code settles made right, and each claim of OLD that is true and that NEW lacks added. It starts with the header lines of OLD: its front matter and comments. Write ${questions}: QUESTIONS with each answer made right. ${FORMAT} The first line of the report body says "Differs: yes" when a claim of OLD is wrong, is absent from NEW or names something gone, and "Differs: no" when OLD holds. Change no other file. ${RULES}`;
  return task(slug, "compare", brief, "a script of yours that checks that each file and symbol in backticks exists; its output in the report", [block("OLD", oldText), block("NEW", newText), block("QUESTIONS", questionsText)]);
}

export function answerBrief({ document, newText, questionsText }) {
  const { slug, answers } = pathsOf(document);
  const questions = questionsOf(questionsText)
    .map(({ number, question }) => `${number}. ${question}`)
    .join("\n");
  const brief = `${FIRST} Then answer ${QUESTIONS} questions from one text alone. TEXT is a document for a developer. ${SPLIT} Answer each question of QUESTIONS from TEXT. Open no other file of the repository and no git history: your knowledge of the code is not an answer. Where TEXT does not give an answer, write "not in the text". Write ${answers}: for each question one heading line "## <number>." and under it the answer and the sentence of TEXT that gives it. Change no other file.`;
  return task(slug, "answer", brief, "none", [block("TEXT", newText), block("QUESTIONS", questions)]);
}
