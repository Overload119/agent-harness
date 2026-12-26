import { expect, test } from 'bun:test';
import { briefPageFiles } from './brief-pages';
import { pageFileError, pageSegments as briefSegments } from '../pages/segments';

test('a brief splits into Markdown and pages, in reading order', () => {
  const brief = [
    '**Recommendation: keep v2.** It is half the size.',
    '',
    '::inline-vis{source="thread-storage" file="explain-inline/flow.html"}',
    '',
    '## Options',
    '',
    '```sh',
    '::inline-vis{source="thread-storage" file="explain-inline/quoted.html"}',
    '```',
    '',
    '```inline-vis',
    '<div>before and after</div>',
    '```',
    '  ::inline-vis{file="x.html"}',
    '::inline-vis{source="workspace" file="demo.html"}',
    '::inline-vis{source="thread-storage" file="../secret.html"}',
    '::inline-vis{ file = "explain-inline/again.html"  source="thread-storage" height="300"}',
    'Closing line.',
  ].join('\n');
  expect(briefSegments(brief)).toEqual([
    { kind: 'markdown', text: '**Recommendation: keep v2.** It is half the size.' },
    { kind: 'page', file: 'explain-inline/flow.html' },
    // A page line inside a code fence is an example, not a page. An indented line is text too.
    {
      kind: 'markdown',
      text: '## Options\n\n```sh\n::inline-vis{source="thread-storage" file="explain-inline/quoted.html"}\n```',
    },
    { kind: 'html', html: '<div>before and after</div>' },
    { kind: 'markdown', text: '::inline-vis{file="x.html"}' },
    {
      kind: 'invalid',
      source: '::inline-vis{source="workspace" file="demo.html"}',
      reason: expect.stringContaining('source="thread-storage"'),
    },
    {
      kind: 'invalid',
      source: '::inline-vis{source="thread-storage" file="../secret.html"}',
      reason: expect.stringContaining('..'),
    },
    { kind: 'page', file: 'explain-inline/again.html' },
    { kind: 'markdown', text: 'Closing line.' },
  ]);
  const { files, errors } = briefPageFiles(brief);
  expect(files).toEqual(['explain-inline/flow.html', 'explain-inline/again.html']);
  expect(errors).toHaveLength(2);
  // A brief without pages is one Markdown segment; an unclosed inline-vis fence stays a code block.
  expect(briefSegments('Just text.')).toEqual([{ kind: 'markdown', text: 'Just text.' }]);
  expect(briefSegments('```inline-vis\n<p>cut off')).toEqual([{ kind: 'markdown', text: '```inline-vis\n<p>cut off' }]);
  expect(
    briefPageFiles(
      Array.from({ length: 7 }, (_, index) => `::inline-vis{source="thread-storage" file="p${index}.html"}`).join('\n'),
    ).errors[0],
  ).toContain('at most 6 pages');
  // The same page named twice is copied once.
  expect(
    briefPageFiles(
      '::inline-vis{source="thread-storage" file="a.html"}\n\n::inline-vis{source="thread-storage" file="a.html"}',
    ).files,
  ).toEqual(['a.html']);
});

test('page paths must stay inside thread storage and be HTML', () => {
  expect(pageFileError('explain-inline/flow.html')).toBeNull();
  expect(pageFileError('a.htm')).toBeNull();
  for (const bad of [
    '',
    '/abs/a.html',
    'C:\\a.html',
    'a/../b.html',
    './a.html',
    'a//b.html',
    'notes.md',
    'a b.html',
    'a\\b.html',
  ])
    expect(pageFileError(bad)).not.toBeNull();
});

test("a framed page gets BB's theme ahead of its own styles, whatever its markup", async () => {
  const { framedHtml, themeCss } = await import('../pages/page-frame');
  const css = themeCss(
    'dark',
    (name) =>
      ({ '--foreground': ' #eee ', '--card': '#111;}</style><script>', '--timeline-accent': 'orange' })[name] ?? '',
  );
  // Only set values are passed, a value cannot close the rule, and --brand comes from BB's accent.
  expect(
    css.startsWith(
      ':root{color-scheme:dark;--foreground:#eee;--card:#111/stylescript;--card-foreground:#eee;--brand:orange;--chart-1:orange;--chart-2:#2dd4bf;',
    ),
  ).toBe(true);
  expect(css).toContain('html{background:transparent;');
  const full = framedHtml(
    '<!doctype html><html><head><style>p{color:red}</style></head><body><p>x</p></body></html>',
    css,
  );
  expect(full.indexOf('<style id="bb-theme">')).toBeLessThan(full.indexOf('p{color:red}'));
  expect(full.indexOf('<style id="bb-theme">')).toBeGreaterThan(full.indexOf('<head>'));
  expect(framedHtml('<p>fragment</p>', css)).toMatch(
    /^<!doctype html><head><meta charset="utf-8"><meta name="viewport"[^>]*><style id="bb-theme">.*<\/script><\/head><p>fragment<\/p>$/s,
  );
  expect(framedHtml('<html><body>x</body></html>', css)).toMatch(/^<html><head>.*<\/head><body>x<\/body><\/html>$/s);
});
