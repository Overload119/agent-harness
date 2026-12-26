import { pageSegments } from '../pages/segments';

/** A brief carries at most this many explain-inline pages. */
export const BRIEF_PAGES_MAX = 6;

/** The thread-storage pages a brief names, each once, in order, and every reason the brief cannot be attached. */
export function briefPageFiles(brief: string) {
  const files: string[] = [];
  const errors: string[] = [];
  for (const segment of pageSegments(brief)) {
    if (segment.kind === 'page' && !files.includes(segment.file)) files.push(segment.file);
    if (segment.kind === 'invalid') errors.push(`${segment.source}: ${segment.reason}`);
  }
  if (files.length > BRIEF_PAGES_MAX)
    errors.push(`a brief can carry at most ${BRIEF_PAGES_MAX} pages; this one names ${files.length}`);
  return { files, errors };
}
