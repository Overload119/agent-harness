// Pure rules for the spoiler block: how the fence body is read, and which
// blocks the user has opened in this window.

export const DEFAULT_LABEL = "Show answer";
const MAX_LABEL_LENGTH = 60;
const LABEL_LINE = /^label:[ \t]*(.*)$/i;

export type ParsedSpoiler = {
  /** Text on the closed block. */
  label: string;
  /** Markdown shown after the click. Empty when the block holds nothing. */
  body: string;
};

/**
 * Split a spoiler fence body into its optional label and its hidden Markdown.
 * A first line `label: <text>` names the closed block; every other line is
 * hidden content. An empty or over-long label line is still removed, so a
 * malformed label never shows as part of the hidden text.
 */
export function parseSpoiler(code: string): ParsedSpoiler {
  const text = code.replace(/\r\n/g, "\n");
  const firstBreak = text.indexOf("\n");
  const firstLine = firstBreak === -1 ? text : text.slice(0, firstBreak);
  const match = LABEL_LINE.exec(firstLine.trim());
  if (match === null) return { label: DEFAULT_LABEL, body: text.trim() };
  const wanted = (match[1] ?? "").trim();
  const label =
    wanted !== "" && wanted.length <= MAX_LABEL_LENGTH ? wanted : DEFAULT_LABEL;
  const rest = firstBreak === -1 ? "" : text.slice(firstBreak + 1);
  return { label, body: rest.trim() };
}

/** The text on an open block's button: "Show answer" becomes "Hide answer". */
export function hideLabel(label: string): string {
  const match = /^(?:show|reveal)\s+(.+)$/i.exec(label);
  return match === null ? "Hide" : `Hide ${match[1]}`;
}

// Opened blocks, by message and position. BB unmounts a message that scrolls
// far out of view; this keeps a block open when the user scrolls back. It is
// per window and is gone after a reload, so a reload hides every block again.
const opened = new Set<string>();

export function spoilerKey(messageId: string, index: number): string {
  return `${messageId}#${index}`;
}

export function isOpened(key: string): boolean {
  return opened.has(key);
}

export function setOpened(key: string, open: boolean): void {
  if (open) opened.add(key);
  else opened.delete(key);
}

export function resetOpenedForTest(): void {
  opened.clear();
}
