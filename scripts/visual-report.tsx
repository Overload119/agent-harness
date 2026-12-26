#!/usr/bin/env bun

/**
 * Pictures of what this repository ships, so a change can be seen instead of read.
 *
 * `bun run visual:report` renders each state below from the real component code, writes one PNG per
 * state into `.agent-harness/visual/<stamp>/`, and, when `ffmpeg` is installed, one short clip that
 * steps through them. The folder also gets an `index.html` that shows them all, and a `manifest.json`
 * that names every file, so the harness and other tools can point at the pictures without guessing.
 *
 * It needs a browser to take the pictures: Chrome, Chromium or a Playwright Chromium. Without one it
 * says so and exits 3, which the harness reports as SKIPPED, never as a pass.
 *
 * Isolation: it writes only inside `.agent-harness/visual/` of this checkout, and its pages load no
 * remote file. It does not install the plugin, start BB, or read any user data.
 */

import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';

import { DecisionBriefing } from '../plugin/decisions/card-blocks';
import { DecisionPoints, PointsBoard } from '../plugin/decisions/points-view';
import { addDays, pointsGrid, type PointsDay } from '../plugin/decisions/points';
import { ProofLine } from '../plugin/decisions/review-view';

const root = path.resolve(import.meta.dir, '..');
const outDir = path.join(root, '.agent-harness', 'visual');
const width = 760;
/** One height for every state, so the PNGs can be cut together into one clip. */
const height = 520;

/** The decision Amir approved, from `dec_32936c4d`, with the facts the fold keeps. */
const BRIEFING = {
  question: 'Merge the finished Editor work into your local RapPad?',
  blocks: [
    {
      kind: 'summary' as const,
      text: 'One local merge of the exact build that passed every check. It moves the modernize-rappad checkout forward and leaves the source branch alone.',
    },
    {
      kind: 'list' as const,
      items: [
        'Editor agent streaming indicator',
        'Product feedback panel',
        'Three Editor regression test files',
        'The migration, renumbered to keep the landed Beat BPM migration',
      ],
    },
    { kind: 'checks' as const, verified: true, items: [{ label: 'Dashboard reference matched', ok: true }] },
    {
      kind: 'rows' as const,
      where: 'This Mac only. No push, no deploy.',
      ifNothing: 'Nothing moves. The build and its reports stay on the branch.',
    },
  ],
  context:
    'build 2fb6a993 → parent 26cc73be\ngate run-20261223-54954-boft6w · ship run-UAmY76Ii\n/Users/example/.worktrees/rappad/modernize-rappad\nThe migration was renumbered to preserve the already-landed Beat BPM migration.',
};

const manyChecks = {
  ...BRIEFING,
  blocks: BRIEFING.blocks.map((block) =>
    block.kind !== 'checks'
      ? block
      : {
          kind: 'checks' as const,
          verified: true,
          items: [
            { label: 'Staged checks', ok: true },
            { label: 'Ruby 885', ok: true },
            { label: 'Browser 146 · 25 flows', ok: false },
          ],
        },
  ),
};

/**
 * A year of days for the Points states. Generated from a fixed pattern, so every run draws the same picture: it is
 * sample data, never the ledger of the machine that runs the report.
 */
const SAMPLE_TODAY = '2026-12-25';
function sampleDays(): PointsDay[] {
  const { from, to } = pointsGrid(SAMPLE_TODAY);
  const days: PointsDay[] = [];
  let index = 0;
  for (let day = from; day <= to; day = addDays(day, 1), index += 1) {
    // A cheap, repeatable scatter: about four days in ten have nothing on them.
    const noise = (index * 1_103_515_245 + 12_345) % 2_147_483_648;
    if (noise % 10 < 4) continue;
    const points = 40 + (noise % 260);
    days.push({
      day,
      points,
      projects: ['project'],
      decisions: [
        {
          id: `dec_${index.toString(16).padStart(8, '0')}`,
          points,
          kind: index % 6 === 0 ? 'review' : 'decision',
          projectId: 'project',
          decidedAt: 0,
        },
      ],
    });
  }
  return days;
}
const samplePoints = () => {
  const days = sampleDays();
  return {
    days,
    totals: { points: days.reduce((sum, day) => sum + day.points, 0), decisions: days.length },
    oldestDay: days[0]?.day ?? null,
  };
};

const card = (html: string) => `<div class="decision-card">${html}</div>`;
/**
 * One review's proof, as the card draws it: who checked it and when, whether its pictures were replaced in
 * place, and the buttons the user opens it with.
 */
const PROOF = {
  checkedAt: Date.now() - 9 * 60_000,
  checkedBy: { threadId: 'thr_coder', title: 'Coder: Related accounts (sources card)' },
  note: 'Walked the step as the test admin',
  screenshots: [
    { id: 'shot-panel', name: 'related-panel.png', mimeType: 'image/png', sizeBytes: 184_320 },
    { id: 'shot-empty', name: 'related-panel-empty.png', mimeType: 'image/png', sizeBytes: 140_288 },
  ],
  replacements: [{ at: Date.now() - 4 * 60_000, threadId: 'thr_coder', screenshots: 2 }],
  videos: [],
  links: [{ label: 'Walkthrough', url: 'https://example.test/walkthrough' }],
};
const open = (html: string) => html.replace('<details class="decision-build"', '<details class="decision-build" open');

type State = { id: string; title: string; note: string; html: string };

/**
 * The states below are the real output of the decision card. The first one is an item recorded before
 * the card had blocks: it is what `decisions-view.tsx` still draws for such an item (the briefing's
 * question, then the context as one paragraph), so the pair shows what a reader sees before and after.
 */
const states: State[] = [
  {
    id: 'before',
    title: 'Before: an item recorded without blocks',
    note: 'The question, then the context as one paragraph. This is still how an older record draws.',
    html: card(
      `${renderToStaticMarkup(<DecisionBriefing decision={{ ...BRIEFING, blocks: [] }} />)}<p class="decision-context">${BRIEFING.context}</p>`,
    ),
  },
  {
    id: 'after-closed',
    title: 'After: the same decision recorded with blocks',
    note: 'Summary, what changes, one badge for the suite, and two bordered rows. No expandable section anywhere.',
    html: card(renderToStaticMarkup(<DecisionBriefing decision={BRIEFING} />)),
  },
  {
    id: 'after-checks',
    title: 'After, in the chips shape',
    note: 'Every check is its own chip with its own mark, so a failed one is visible instead of hidden behind a badge.',
    html: card(renderToStaticMarkup(<DecisionBriefing shape="checks" decision={manyChecks} />)),
  },
  {
    id: 'card-points',
    title: 'After: the card says what it is worth',
    note: 'The points pill in the meta row, from DecisionPoints (a generated value), above the same decision: the user sees what their attention buys before they spend it.',
    html: card(
      `<header class="decision-meta"><span class="decision-blocking">Blocking</span><span class="decision-goal">Release 0.7.2</span><span>Coder →</span><span>3h 00m</span>${renderToStaticMarkup(
        <DecisionPoints points={120} />,
      )}</header>${renderToStaticMarkup(<DecisionBriefing decision={BRIEFING} />)}`,
    ),
  },
  {
    id: 'points-view',
    title: 'Points: the year at a glance',
    note: 'Generated sample days, not your ledger. Today, this week, the day streak and the all-time total, over 53 weeks of days; hovering one names its date, decisions and points.',
    html: renderToStaticMarkup(<PointsBoard projectId="project" today={SAMPLE_TODAY} data={samplePoints()} />),
  },
  {
    id: 'points-narrow',
    title: 'Points in a narrow panel',
    note: 'The same generated year at 360px: the cells share the width, so every week of the year stays visible instead of a sideways scroll.',
    html: `<div style="width:360px">${renderToStaticMarkup(
      <PointsBoard projectId={null} today={SAMPLE_TODAY} data={samplePoints()} />,
    )}</div>`,
  },
  {
    id: 'proof-updated',
    title: 'A review whose pictures were replaced',
    note: 'The card says the evidence moved and when; the thread that replaced it is in the tooltip.',
    html: card(
      // The handlers are dropped from static markup; they are here so the whole line draws, buttons included.
      `<div class="review-proof-block">${renderToStaticMarkup(
        <ProofLine proof={PROOF} now={Date.now()} onPlay={() => {}} onOpen={() => {}} />,
      )}</div>`,
    ),
  },
];

const tokens = `:root{color-scheme:dark;
--background:#0f1113;--foreground:#e6e8eb;--muted-foreground:#9aa3ad;--border:#2a2f35;--card:#15181b;
--accent:#1f242a;--secondary:#1a1e22;--primary:#7db4f5;--primary-foreground:#0b0d0f;--destructive:#ef4444;
--success:#16a34a;--warning:#f59e0b;--ring:#7db4f5}
body{margin:0;background:#0b0d0f;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}
.decisions-panel,.decision-card{font-family:inherit}
.artboard{box-sizing:border-box;width:${width}px;height:${height}px;padding:22px 24px;overflow:hidden}
.caption{display:flex;gap:8px;align-items:baseline;margin:0 0 14px;font:600 13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#e6e8eb}
.caption span{font-weight:400;color:#9aa3ad}
.artboard .decisions-panel{height:auto}
.artboard .decisions-scroll{overflow:visible;padding:0}`;

/** The panel's own stylesheet, so a state cannot drift from what the plugin draws. */
async function panelCss(): Promise<string> {
  return Bun.file(path.join(root, 'plugin', 'decisions', 'decisions.css')).text();
}

function page(state: State, css: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${state.title}</title>
<style>${tokens}
${css}
</style></head><body><div class="artboard">
<p class="caption">${state.title} <span>${state.note}</span></p>
<div class="decisions-panel"><div class="decisions-scroll">${state.html}</div></div>
</div></body></html>`;
}

/** A browser that can take the picture, if this machine has one: the first candidate that answers `--version`. */
async function browser(): Promise<string | null> {
  const candidates = [
    Bun.which('chromium'),
    Bun.which('chromium-browser'),
    Bun.which('google-chrome'),
    Bun.which('chrome'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean) as string[];
  const cache = path.join(process.env.HOME ?? '', 'Library/Caches/ms-playwright');
  try {
    for (const entry of (require('node:fs').readdirSync(cache) as string[]).filter((name) =>
      name.startsWith('chromium-'),
    )) {
      for (const relative of ['chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-linux/chrome']) {
        const candidate = path.join(cache, entry, relative);
        if (Bun.file(candidate).size > 0) candidates.push(candidate);
      }
    }
  } catch {
    // No Playwright cache here, which only means fewer browsers to try.
  }
  for (const candidate of candidates) {
    const child = Bun.spawn([candidate, '--version'], { stdout: 'pipe', stderr: 'ignore' });
    const version = (await new Response(child.stdout).text()).trim();
    if ((await child.exited) === 0 && /chrom|chrome/i.test(version)) return candidate;
  }
  return null;
}

async function shoot(exe: string, url: string, out: string): Promise<void> {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--allow-file-access-from-files',
    '--force-device-scale-factor=2',
    `--window-size=${width},${height}`,
    `--screenshot=${out}`,
    url,
  ];
  const child = Bun.spawn([exe, ...args], { stdout: 'ignore', stderr: 'pipe' });
  const code = await child.exited;
  if (code !== 0 || !(await Bun.file(out).exists())) {
    const message = await new Response(child.stderr).text();
    throw new Error(`the browser could not take a picture (exit ${code}): ${message.slice(0, 400)}`);
  }
}

/** A short clip that steps through the states, when ffmpeg is installed. */
async function video(dir: string, files: string[]): Promise<string | null> {
  const ffmpeg = Bun.which('ffmpeg');
  if (!ffmpeg) return null;
  const list = path.join(dir, 'states.txt');
  await Bun.write(
    list,
    files.map((file) => `file '${file.replaceAll("'", "'\\''")}'\nduration 2.4`).join('\n') +
      `\nfile '${files.at(-1)!.replaceAll("'", "'\\''")}'\n`,
  );
  const out = path.join(dir, 'states.mp4');
  const child = Bun.spawn(
    [
      ffmpeg,
      '-y',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      list,
      '-vf',
      'format=yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      out,
    ],
    { stdout: 'ignore', stderr: 'pipe' },
  );
  if ((await child.exited) !== 0) {
    console.error(
      `visual: ffmpeg could not write the clip: ${(await new Response(child.stderr).text()).slice(0, 300)}`,
    );
    return null;
  }
  await rm(list, { force: true });
  return out;
}

const argv = process.argv.slice(2);
const keep = argv.includes('--keep');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dir = path.join(outDir, stamp);

const exe = await browser();
if (!exe) {
  console.error('visual: no Chrome, Chromium or Playwright Chromium on this machine, so there are no pictures.');
  process.exit(3);
}

await mkdir(dir, { recursive: true });
const css = await panelCss();
const files: string[] = [];
for (const state of states) {
  const html = path.join(dir, `${state.id}.html`);
  await Bun.write(html, page(state, css));
  const png = path.join(dir, `${state.id}.png`);
  await shoot(exe, `file://${html}`, png);
  files.push(png);
}
const clip = await video(dir, files);

await Bun.write(
  path.join(dir, 'index.html'),
  `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="description" content="Pictures of the decision card, rendered from the plugin's own component code.">
<title>Visual report — decision card</title>
<style>:root{color-scheme:dark}body{margin:0 auto;max-width:${width}px;padding:24px 16px 48px;background:#0b0d0f;color:#e6e8eb;
font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:28px 0 8px;color:#9aa3ad;
text-transform:uppercase;letter-spacing:.05em}p{margin:0 0 10px;color:#9aa3ad}img,video{display:block;width:100%;height:auto;border:1px solid #2a2f35;border-radius:8px}
a{color:#7db4f5}</style></head><body>
<h1>Decision card: the states this build draws</h1>
<p>Rendered by <code>bun run visual:report</code> from <code>plugin/decisions/card-blocks.tsx</code>, <code>plugin/decisions/points-view.tsx</code>, <code>plugin/decisions/review-view.tsx</code> and <code>plugin/decisions/decisions.css</code>. ${new Date().toLocaleString()}</p>
${clip ? `<h2>One clip</h2><video src="${path.basename(clip)}" controls loop muted playsinline></video>` : ''}
${states.map((state, index) => `<h2>${index + 1}. ${state.title}</h2><p>${state.note}</p><img src="${state.id}.png" alt="${state.title}">`).join('\n')}
</body></html>`,
);

const manifest = {
  dir,
  width: width * 2,
  height: height * 2,
  video: clip,
  states: states.map((s, i) => ({ id: s.id, title: s.title, note: s.note, png: files[i] })),
};
await Bun.write(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
if (!keep)
  for (const old of (await readdir(outDir)).filter((name) => name !== stamp))
    await rm(path.join(outDir, old), { recursive: true, force: true });

console.log(
  `visual: ${states.length} states → ${path.join(dir, 'index.html')}${clip ? `, ${path.basename(clip)}` : ' (no ffmpeg: no clip)'}`,
);
for (const file of files) console.log(`  ${file}`);
