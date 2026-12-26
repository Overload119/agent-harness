#!/usr/bin/env bun

/**
 * Pictures of what this repository ships, so a change can be seen instead of read.
 *
 * `bun run visual:report` renders each state below from the real component code, writes one PNG per
 * state into `.agent-harness/visual/<stamp>/`, and, when `ffmpeg` is installed, one short clip that
 * steps through them. The folder also gets an `index.html` that shows them all, and a `manifest.json`
 * that names every file, so the harness and other tools can point at the pictures without guessing.
 *
 * The panel states are not a copy of the markup: each one mounts the real Decisions panel from the
 * plugin's own app into a headless DOM, with a fake sidebar of two projects, and keeps its markup.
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

import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import { DecisionBriefing } from '../plugin/decisions/card-blocks';
import type { ListedDecision } from '../plugin/decisions/contract';
import { DecisionPoints, PointsBoard } from '../plugin/decisions/points-view';
import { addDays, pointsGrid, type PointsDay } from '../plugin/decisions/points';
import { ProofLine } from '../plugin/decisions/review-view';

const root = path.resolve(import.meta.dir, '..');
const outDir = path.join(root, '.agent-harness', 'visual');
const width = 760;
/** One height for every state, so the PNGs can be cut together into one clip. Tall enough for a scoped list. */
const height = 620;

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

type State = {
  id: string;
  title: string;
  note: string;
  html: string;
  /** The html is a whole panel, as the real component draws it, not a card to be wrapped. */
  panel?: boolean;
};

/** One project, its PM family, and a second project beside it, as the sidebar reports them. */
const PROJECTS = [
  {
    id: 'proj_harness',
    name: 'Agent Harness',
    isPersonal: false,
    href: '/projects/proj_harness',
    settingsHref: '/projects/proj_harness/settings',
  },
  {
    id: 'proj_feed',
    name: 'Feed App',
    isPersonal: false,
    href: '/projects/proj_feed',
    settingsHref: '/projects/proj_feed/settings',
  },
];
function panelThread(id: string, displayTitle: string, parentThreadId: string | null, projectId: string) {
  return {
    id,
    projectId,
    displayTitle,
    title: displayTitle,
    titleFallback: displayTitle,
    parentThreadId,
    status: 'idle',
    runtimeStatus: 'idle',
    isHidden: false,
    isArchived: false,
    hasPendingInteraction: false,
    queuedWork: 'none',
    isUnread: false,
    latestAttentionAt: 1,
    updatedAt: 1,
    pinnedAt: null,
    archivedAt: null,
    sectionId: null,
    providerId: 'codex',
    host: { id: 'host_local', name: 'This Mac' },
    environment: null,
    href: `/projects/${projectId}/threads/${id}`,
    indicator: 'none',
    indicatorLabel: null,
    activity: { workflows: 0, backgroundAgents: 0, backgroundCommands: 0, planMode: 0, goals: 0 },
  } as unknown as PluginSidebarThread;
}
const PANEL_THREADS = [
  panelThread('thr_chief', 'Chief of Staff: Harny', null, 'proj_harness'),
  panelThread('thr_pm', 'PM: Plugin', 'thr_chief', 'proj_harness'),
  panelThread('thr_coder', 'Coder: project scope', 'thr_pm', 'proj_harness'),
  panelThread('thr_feedpm', 'PM: Feed', 'thr_chief', 'proj_feed'),
  panelThread('thr_feed', 'Coder: feed ranking', 'thr_feedpm', 'proj_feed'),
];
const MINUTE = 60_000;
function panelDecision(
  id: string,
  threadId: string,
  projectId: string,
  question: string,
  extra: Partial<ListedDecision> = {},
): ListedDecision {
  const pmThreadIds = threadId === 'thr_feed' ? ['thr_feedpm'] : threadId === 'thr_chief' ? [] : ['thr_pm'];
  const thread = PANEL_THREADS.find((candidate) => candidate.id === threadId);
  return {
    id,
    threadId,
    projectId,
    question,
    context: null,
    options: [],
    recommendation: null,
    blocks: [],
    blocking: false,
    status: 'open',
    answer: null,
    decidedBy: null,
    delivered: null,
    createdAt: Date.now() - 50 * MINUTE,
    decidedAt: null,
    brief: null,
    briefAt: null,
    briefPages: [],
    contextRequestedAt: null,
    discussionThreadId: null,
    review: null,
    goalOverride: null,
    mocks: [],
    earlier: [],
    earlierDecisions: [],
    goal: null,
    hostId: null,
    hostName: null,
    threadArchived: false,
    threadTitle: thread?.displayTitle ?? null,
    pmThreadIds,
    pmTitle: pmThreadIds[0] === 'thr_feedpm' ? 'PM: Feed' : pmThreadIds.length ? 'PM: Plugin' : null,
    ...extra,
  };
}
/** Three items in the open thread's project (two of them in its PM tree) and one in the next project. */
const PANEL_DECISIONS = [
  panelDecision('dec_3f71c2a8', 'thr_coder', 'proj_harness', 'Scope the Decisions panel to this project?', {
    blocking: true,
    createdAt: Date.now() - 24 * MINUTE,
    blocks: [
      {
        kind: 'summary',
        text: 'The panel opens on the project of the thread you are on, and the tab is named after it.',
      },
    ],
    options: [
      { label: 'Yes, scope it', detail: "The open thread's project comes first" },
      { label: 'Keep every project', detail: 'The list stays as it is today' },
    ],
    recommendation: 'Yes, scope it',
  }),
  panelDecision('dec_8c40b1de', 'thr_pm', 'proj_harness', 'Name the tab after the project?', {
    createdAt: Date.now() - 3 * 60 * MINUTE,
    blocks: [
      {
        kind: 'summary',
        text: 'The tab reads "Agent Harness". Where the sidebar has no name for the project, it reads "This project".',
      },
    ],
  }),
  panelDecision('dec_52aa90c3', 'thr_chief', 'proj_harness', 'Remember one scope for each thread?', {
    createdAt: Date.now() - 5 * 60 * MINUTE,
  }),
  panelDecision('dec_1b8e4f07', 'thr_feed', 'proj_feed', 'Ship the new feed ranking?', {
    createdAt: Date.now() - 2 * 60 * MINUTE,
    options: [
      { label: 'Ship it', detail: null },
      { label: 'Wait for the A/B test', detail: null },
    ],
  }),
];
/** A stored selection, as the panel reads it when it opens. */
const selection = (view: 'decisions' | 'org', scope: 'project' | 'family' | 'all') => ({
  view,
  threadScopes: { thr_coder: scope },
  legacyFamilies: false,
});

/**
 * The panel states: the real Decisions panel, mounted from the plugin's own app into a headless DOM with
 * the fake sidebar above, then read back as markup. Nothing is installed into BB and no user data is read.
 */
async function panelStates(): Promise<State[]> {
  // Mounting the panel leaves two kinds of long timer behind: the SDK's query cache schedules its own 5-minute
  // garbage collection as soon as a query is created or dropped, and the panel's clock ticks every 30 s. Nothing
  // needs either once the last panel is unmounted, and Bun keeps the process alive for a live timer, which once
  // made this step take 300 s. They are recorded as they are made, and cleared before this function returns.
  const timers: ReturnType<typeof setTimeout>[] = [];
  const intervals: ReturnType<typeof setInterval>[] = [];
  const nativeSetTimeout = globalThis.setTimeout;
  const nativeSetInterval = globalThis.setInterval;
  const LONG_TIMER_MS = 30_000;
  globalThis.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) => {
    const timer = nativeSetTimeout(handler as never, ms, ...rest);
    if ((ms ?? 0) >= LONG_TIMER_MS) timers.push(timer);
    return timer;
  }) as unknown as typeof setTimeout;
  globalThis.setInterval = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) => {
    const timer = nativeSetInterval(handler as never, ms, ...rest);
    if ((ms ?? 0) >= LONG_TIMER_MS) intervals.push(timer);
    return timer;
  }) as unknown as typeof setInterval;
  const stopLongTimers = () => {
    for (const timer of timers.splice(0)) clearTimeout(timer);
    for (const timer of intervals.splice(0)) clearInterval(timer);
    globalThis.setTimeout = nativeSetTimeout;
    globalThis.setInterval = nativeSetInterval;
  };
  const { Window } = await import('happy-dom');
  const window = new Window();
  const globals: Record<string, unknown> = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    Event: window.Event,
    MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    CustomEvent: window.CustomEvent,
    NodeFilter: window.NodeFilter,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const before = Object.fromEntries(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const previousCleanup = process.env.RTL_SKIP_AUTO_CLEANUP;
  process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
  try {
    const { act } = await import('react');
    const { loadPluginApp, renderSlot } = await import('@get-bb/plugin-sdk/testing/app');
    const { decisionsContract } = await import('../plugin/decisions/contract');
    const app = await loadPluginApp(() => import('../app'));
    const tab = app.tabs.find((candidate) => candidate.id === 'decisions')!;
    const draw = async (threadId: string, stored: unknown) => {
      if (stored === null) window.sessionStorage.removeItem('agent-harness:decisions-selection');
      else window.sessionStorage.setItem('agent-harness:decisions-selection', JSON.stringify(stored));
      const slot = renderSlot(tab, { threadId, environment: null }, {
        experimental_rpcContract: decisionsContract,
        rpc: { decisions: () => PANEL_DECISIONS },
        sidebarThreads: { status: 'ready', threads: PANEL_THREADS, projects: PROJECTS },
      } as never);
      await act(async () => {});
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      const html = window.document.querySelector('.decisions-panel')?.outerHTML ?? '';
      slot.lifecycle.unmount();
      return html;
    };
    const states: State[] = [
      {
        id: 'scope-project',
        title: "The open thread's project comes first",
        note: 'Two of the three tabs count what the other one leaves out: Agent Harness 3, PM: Plugin 2, All 4.',
        html: await draw('thr_coder', selection('decisions', 'project')),
        panel: true,
      },
      {
        id: 'scope-pm-tree',
        title: 'The PM tree is one click away, and is what it was',
        note: "The same items, read in PM: Plugin's own family: the chief's question leaves the list.",
        html: await draw('thr_coder', selection('decisions', 'family')),
        panel: true,
      },
      {
        id: 'hierarchy-project',
        title: 'The hierarchy draws the project the panel is scoped to',
        note: 'The same three tabs as the lists, counting the threads each scope draws: the other project and its PM are not in the chart.',
        html: await draw('thr_coder', selection('org', 'project')),
        panel: true,
      },
      {
        id: 'hierarchy-everywhere',
        title: 'A reader the scope leaves out gets the whole chart',
        note: 'No list holds this thread, so no project can be read for it: the chart draws all five threads, and one line says why it is not filtered.',
        html: await draw('thr_archived', selection('org', 'project')),
        panel: true,
      },
    ];
    return states.filter((state) => state.html.length > 0);
  } finally {
    if (previousCleanup === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
    else process.env.RTL_SKIP_AUTO_CLEANUP = previousCleanup;
    await window.happyDOM.close();
    stopLongTimers();
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

/**
 * The states below are the real output of the decision card. The first one is an item recorded before
 * the card had blocks: it is what `decisions-view.tsx` still draws for such an item (the briefing's
 * question, then the context as one paragraph), so the pair shows what a reader sees before and after.
 */
const cardStates: State[] = [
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

/**
 * The plugin's own stylesheets, so a state cannot drift from what it draws: the decisions styles, and the
 * hierarchy chart's, which a panel state can also show.
 */
async function panelCss(): Promise<string> {
  const files = await Promise.all(
    ['decisions', 'hierarchy'].map((name) => Bun.file(path.join(root, 'plugin', name, `${name}.css`)).text()),
  );
  return files.join('\n');
}

function page(state: State, css: string): string {
  const panel = state.panel
    ? state.html
    : `<div class="decisions-panel"><div class="decisions-scroll">${state.html}</div></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${state.title}</title>
<style>${tokens}
${css}
</style></head><body><div class="artboard">
<p class="caption">${state.title} <span>${state.note}</span></p>
${panel}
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

/** When the run began, so the step can report and police its own duration. */
const started = Date.now();
/**
 * How long this may take. It takes about 5 s on the machine that wrote it; five minutes once made this step one
 * people skip, and a step that is skipped is no gate. Over the budget the step fails, with what to look for.
 */
const BUDGET_MS = 20_000;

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
// The panel states come last, so the card states stay where a reader expects them.
const states: State[] = [...cardStates, ...(await panelStates())];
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
<meta name="description" content="Pictures of the decision card and the project-scoped panel, rendered from the plugin's own component code.">
<title>Visual report — decision card</title>
<style>:root{color-scheme:dark}body{margin:0 auto;max-width:${width}px;padding:24px 16px 48px;background:#0b0d0f;color:#e6e8eb;
font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:28px 0 8px;color:#9aa3ad;
text-transform:uppercase;letter-spacing:.05em}p{margin:0 0 10px;color:#9aa3ad}img,video{display:block;width:100%;height:auto;border:1px solid #2a2f35;border-radius:8px}
a{color:#7db4f5}</style></head><body>
<h1>Decisions: the states this build draws</h1>
<p>Rendered by <code>bun run visual:report</code> from <code>plugin/decisions/card-blocks.tsx</code>, <code>plugin/decisions/points-view.tsx</code>, <code>plugin/decisions/review-view.tsx</code>, <code>plugin/decisions/decisions-view.tsx</code> mounted with a fake sidebar of two projects, and the plugin's own stylesheets. ${new Date().toLocaleString()}</p>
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

const elapsed = Date.now() - started;
console.log(
  `visual: ${states.length} states in ${(elapsed / 1000).toFixed(1)} s → ${path.join(dir, 'index.html')}${clip ? `, ${path.basename(clip)}` : ' (no ffmpeg: no clip)'}`,
);
for (const file of files) console.log(`  ${file}`);
// The pictures are written either way; the step still fails, because a gate that waits is a gate people skip.
if (elapsed > BUDGET_MS) {
  console.error(
    `visual: FAILED: this run took ${(elapsed / 1000).toFixed(1)} s, over its ${BUDGET_MS / 1000} s budget. ` +
      'The pictures above are written, but something in this script waited instead of working: look for a timer left ' +
      'live by a mounted panel (the query cache schedules one that lasts minutes), a promise the fake host never ' +
      'answers, or a browser process that does not exit. Fix the wait, do not raise the budget.',
  );
  process.exit(4);
}
