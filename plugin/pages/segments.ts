/**
 * Markdown that can carry pages. A page is written the way an agent already
 * writes it in chat:
 *
 *   ::inline-vis{source="thread-storage" file="explain-inline/flow.html"}
 *
 * or as a fenced `inline-vis` block that holds the HTML itself. This module
 * splits the Markdown into the text between pages and the pages, so a view can
 * draw each page in place. An opened spoiler block uses it.
 */
export type PageSegment =
  | { kind: 'markdown'; text: string }
  /** An HTML file in thread storage, by its storage-relative path. */
  | { kind: 'page'; file: string }
  /** HTML written directly in the Markdown, in a fenced `inline-vis` block. */
  | { kind: 'html'; html: string }
  /** A page line that cannot be shown; `source` is the line as written. */
  | { kind: 'invalid'; source: string; reason: string };

const DIRECTIVE = /^::inline-vis\{([^}]*)\}\s*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;

/** Why a page path is refused, or null when it is a storage-relative `.html` path with no traversal. */
export function pageFileError(file: string): string | null {
  if (!file) return 'the page line needs file="…"';
  if (file.startsWith('/') || /^[A-Za-z]:[\\/]/.test(file) || file.includes('\\'))
    return 'the file must be a path relative to thread storage, not an absolute path';
  const parts = file.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..'))
    return 'the file path must not contain empty, . or .. parts';
  if (!parts.every((part) => /^[A-Za-z0-9._-]+$/.test(part)))
    return 'each part of the file path may use only letters, digits, . _ and -';
  if (!/\.html?$/i.test(file)) return 'the file must be an .html page';
  return null;
}

function directive(line: string): PageSegment {
  const attributes: Record<string, string> = {};
  for (const match of DIRECTIVE.exec(line)![1]!.matchAll(/([A-Za-z-]+)\s*=\s*"([^"]*)"/g))
    attributes[match[1]!] = match[2]!.trim();
  if (attributes.source !== 'thread-storage') {
    return {
      kind: 'invalid',
      source: line.trim(),
      reason:
        'a page here must use source="thread-storage"; a workspace file can change or disappear after the message is sent',
    };
  }
  const file = attributes.file ?? '';
  const error = pageFileError(file);
  return error ? { kind: 'invalid', source: line.trim(), reason: error } : { kind: 'page', file };
}

/** The Markdown in reading order: text, then each page where its line stands. A page line inside a code fence stays text. */
export function pageSegments(markdown: string): PageSegment[] {
  const segments: PageSegment[] = [];
  let text: string[] = [];
  const flush = () => {
    const joined = text.join('\n').trim();
    if (joined) segments.push({ kind: 'markdown', text: joined });
    text = [];
  };
  const lines = markdown.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const fence = FENCE.exec(line);
    if (fence) {
      // Find the closing fence: the same character, at least as long.
      const [, marker, language] = fence;
      let end = index + 1;
      while (
        end < lines.length &&
        !new RegExp(`^ {0,3}${marker![0] === '`' ? '`' : '~'}{${marker!.length},}\\s*$`).test(lines[end]!)
      )
        end++;
      const body = lines.slice(index + 1, end);
      if (language === 'inline-vis' && end < lines.length && body.join('').trim()) {
        flush();
        segments.push({ kind: 'html', html: body.join('\n') });
      } else text.push(...lines.slice(index, Math.min(end + 1, lines.length)));
      index = end;
      continue;
    }
    if (DIRECTIVE.test(line)) {
      flush();
      segments.push(directive(line));
      continue;
    }
    text.push(line);
  }
  flush();
  return segments;
}
