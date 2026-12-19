import { expect, test } from "bun:test";
import { DEFAULT_LABEL, hideLabel, parseSpoiler } from "./spoiler";

test("a body with no label line is all hidden content", () => {
  expect(parseSpoiler("The job is dropped.\n\n`a.rb:4`\n")).toEqual({
    label: DEFAULT_LABEL,
    body: "The job is dropped.\n\n`a.rb:4`",
  });
});

test("a first line `label:` names the closed block and is not hidden content", () => {
  expect(parseSpoiler("label: Show the hint\nLook at the retry count.")).toEqual({
    label: "Show the hint",
    body: "Look at the retry count.",
  });
});

test("an empty or over-long label falls back to the default and is still removed", () => {
  expect(parseSpoiler("label:\nBody")).toEqual({ label: DEFAULT_LABEL, body: "Body" });
  expect(parseSpoiler(`label: ${"x".repeat(61)}\nBody`)).toEqual({
    label: DEFAULT_LABEL,
    body: "Body",
  });
});

test("`label:` on a later line stays in the hidden content", () => {
  expect(parseSpoiler("First line\nlabel: not a label").body).toBe(
    "First line\nlabel: not a label",
  );
});

test("a fenced code block inside the hidden content is kept exactly", () => {
  const body = "Answer.\n\n```ts\nconst a = 1;\n```";
  expect(parseSpoiler(`${body}\n`).body).toBe(body);
});

test("the open block's button says what a second click does", () => {
  expect(hideLabel("Show answer")).toBe("Hide answer");
  expect(hideLabel("Reveal the hint")).toBe("Hide the hint");
  expect(hideLabel("Answer")).toBe("Hide");
});
