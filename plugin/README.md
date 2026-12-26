# Side chats, spoiler blocks and child thread context

The root `bb-plugin-agent-harness` package supplies these features. Install from
the repository root; there is no separately installed Side chats or Spoiler package.

## Files and behavior

- `../app.tsx` registers one fixed **Side chats** panel per thread.
- `questions-view.tsx` keeps the question list, unsent drafts, selection, refreshes,
  archive/undo, each chat's thread actions menu, and native `ThreadChat` UI. It queues
  a selected assistant answer to the exact source through BB's native queue API.
- `question-draft.ts` records a draft's fork point and creates the hidden fork with
  the first message when the user sends it.
- `questions.ts` defines and implements the four source-scoped RPC methods.
- `section-heading.tsx` draws the collapsible **Side chats** heading row.
  `browser-store.ts` reads and writes drafts and the open/closed choice without
  ever throwing, so a full, disabled, or missing browser storage leaves the panel
  working from React state.
- `side-chat-focus.ts` lets another view open one chat: it dispatches the
  cancelable `agent-harness:open-side-chat` window event with
  `{ sourceThreadId, threadId }`, then navigates to the source thread. The app
  overlay `SideChatRequests` takes the request, and `SideChatOpener` in that
  thread's composer opens the Side chats tab with a fixed-tab target. A request
  waits five seconds for the thread to mount. An event with no detail only asks
  whether the plugin is listening.
- `../server.ts` registers those methods and the optional standing-instruction
  contribution. `../instructions/AGENTS.md` is the instruction source.

**New chat** opens an **Unsent question** draft at the source's latest completed
turn. Nothing is created until **Send**: one request then creates the hidden fork
with the question, attachments and the native composer's execution settings. A
rejected send keeps the draft for retry. BB's composer stores the draft text; the
panel keeps each draft's fork point across reloads in the same window. The `newQuestion`
RPC still creates an idle fork for agents and other callers; with `firstMessage`,
that text travels with the fork as its first turn. Labels use the first local user question, not
inherited history, an agent-only seed, a generated title, or a later follow-up.
The list refreshes every five seconds while mounted and on window focus. It pages
through **Show more**, retains current state on failures, and discards responses
from a previous source. Send and archive operations guard repeated clicks.

The caret on the **Side chats** heading closes the list only. The open chat or
draft composer stays and takes the freed height. The choice is stored once for
every thread. The heading shows the number of chats only when every page is
loaded, plus the number of unsent drafts.

Each row shows BB's own status glyph (a spinner while working, a dot when finished
but unread) and a **More actions** menu with BB's native thread actions. Opening a
chat while the panel is visible marks it read.

**Send to main thread** queues only the selected assistant answer's text. It does
not forward all answers automatically. Archival preserves history; the toast offers
**Undo** for ten seconds. The source lifecycle owns new chats: archiving/deleting
the source archives/deletes them. Restore the source before restoring a dependent.

## Agent and CLI access

Inspect current contracts with:

```sh
bb plugin rpc inspect agent-harness
bb plugin rpc call agent-harness <method> --input-file <json-file> --json
```

| Method            | Input                                     | Output                                                                   |
| ----------------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| `questions`       | `sourceThreadId`, optional `offset`       | `items`, `nextOffset`                                                    |
| `newQuestion`     | `sourceThreadId`, optional `firstMessage` | Fork metadata, including `threadId`; idle unless `firstMessage` is given |
| `archiveQuestion` | `sourceThreadId`, `threadId`              | `{ "changed": true }`                                                    |
| `restoreQuestion` | `sourceThreadId`, `threadId`              | `{ "changed": true }`                                                    |

Follow `nextOffset` until null. Archive/restore reject unrelated threads. All
mutations require a request from the user; merely reading the bundled skill does
not authorize creating chats or sending messages. The CLI equivalent for an
explicitly selected answer is `bb thread tell <source-id> --mode queue
--message-file <file>`. The native panel action also records the sender thread.

The skill template is `../skills/ah-side-chats/SKILL.md.liquid`. Run
`bun run export:skills` from the repo root after editing it.

## Existing history and recovery

The panel recognizes its own `agent-harness` forks, built-in `side-chat` forks,
and persisted forks from the former `side-chats` or Brain Shortcut registrations.
This preserves access to thread history without depending on those plugins.
Only chats whose source, origin kind, visibility, and ownership match are eligible.

Do not enable two custom question-list panels unless you intend to see both.
This package does not remove Brain Shortcut's registration or migrate/delete BB
thread data. Unloading Agent Harness removes its UI and instruction contribution;
thread history remains in BB's storage. No plugin-owned database or host service
is required.

## Thread search

`thread-search/` is the **Search Threads…** dialog (default Cmd+Shift+K; the message
navigator is Cmd+Shift+U, so they do not clash) and `bb agent-harness search`.

- `ranking.ts` is pure: the tokenizer, a BM25F index over two fields (title weight 2,
  first prompt weight 1; k1 1.2, b 0.75), the fuzzy layer, and `rank`. Each query word
  expands to the index words it matches: the same word ×1.0, a prefix ×0.8 (from 3
  letters, or 2 for the word still being typed), one typo ×0.6 (words of 4+ letters),
  two typos ×0.4 (8+ letters), a typo in the start of a longer word ×0.5. Per query word
  the best weight × BM25F counts; the sum is multiplied by the share of query words that
  matched, then by `1 + 0.15 × 0.5^(days idle / 5)`. Numbers never match with a typo.
- `activity.ts` reads each thread's turn requests once per change: the newest one is the
  last-active time, the newest with `initiator: "user"` (the message navigator's rule) is
  the time the user last messaged it.
- `service.ts` keeps the index. It lists every thread (side chats included, workers and
  `automations` runs left out) at start, every 2 minutes, and when a turn request or a
  new title arrives. A thread is read again only when its `updatedAt` changed; its first
  prompt is read once. One KV row per thread (`thread-search:thread:<id>`) holds the
  first prompt and activity times, so after a reload only threads that changed are read. The index itself is
  in memory and rebuilt after a sync that changed something. SQLite FTS5 was not used:
  the fuzzy layer needs every word in memory anyway, the corpus is small, and the plugin
  database (better-sqlite3) cannot be loaded by Bun's test runner.
- `rerank.ts` defines the three settings (`searchRerank` off, `searchOllamaUrl`
  `http://localhost:11434`, `searchRerankModel` `d3:4b`) and posts the top 10 to
  Ollama's `/v1/systemone` decision endpoint as one labelled choice. A failure or a
  3-second timeout returns the BM25 order with the reason; it never throws. The dialog
  warms the model when it opens (30-second limit), because loading takes longer than a rerank.
- `contract.ts` holds the RPC methods: `threadSearch`, `threadSearchRerank`,
  `threadSearchWarm`, `threadSearchUserMessageTimes`.
- `search-view.tsx` is the dialog. The list before typing comes from BB's live sidebar
  list ordered by `threadSearchUserMessageTimes`. Results search 120 ms after typing;
  the rerank runs 300 ms after that. Enter on a side chat calls `requestSideChat` from
  `side-chat-focus.ts` and opens the parent; an archived side chat, Cmd+Enter, or the
  Side chats setting turned off opens the chat itself.

```sh
bb agent-harness search <words> [--archived] [--no-rerank] [--json]
bb agent-harness search status [--json]
bb agent-harness search reindex [--json]
```

## Spoiler blocks

- `spoiler/spoiler.ts` reads the optional `label:` line and remembers opened
  blocks per window. `spoiler/spoiler-view.tsx` is the `spoiler` code-fence
  renderer: it puts the content in the page only after the click, and draws page
  lines and `inline-vis` blocks with `pages/page-frame.tsx`.
- `spoiler/marks.ts` and `spoiler/marks-view.tsx` hold the marks: **Got it** and
  **Missed** under an opened answer, and the `::spoiler-marks` box with **Send**.
- `spoiler/reply.ts` serves `threadReplyState` and `sendThreadReply`. A reply is
  sent at most once per message: the text and delivery are stored in plugin
  storage before dispatch, and a reply is refused when the person already typed
  a message in chat after it. The check reads the thread timeline and counts only
  rows with `initiator: "user"`, the message navigator's rule: a child thread's
  report or an automation prompt is a user-role row too, and does not count. It also defines `threadStoragePage`, which reads one
  page through `pages/storage.ts` on the machine that holds the thread's storage
  (relative `.html` path, at most 1,000,000 bytes).
- `spoiler/check.ts` is `bb agent-harness spoiler check [<pages...>] [--thread <id>]`.
  BB allows one CLI command per plugin, so it is a subcommand of
  `bb agent-harness`; `goals/cli.ts` registers the command and takes extra
  subcommands from `server.ts`.

Without the plugin, or with it disabled, BB draws a spoiler block as an ordinary
code block with the content in view. `experimental_codeFenceRenderer` is an
experimental SDK surface. The skill is `../skills/ah-spoiler/SKILL.md.liquid`; it
is exported to the plugin only, not to the skills-only selection.

## Child thread context

`parent-context.ts` registers `bb.agents.configure`. For a thread with a parent
that is not a fork, it adds instructions naming the parent and up to two more
ancestors by quoted, shortened title, and how to read a bare first message.
Side chats (forks) get nothing. Titles are loaded once with `threads.list` and
kept current from thread events, because `configure` must be synchronous; an
unknown parent is named by ID and read for the next resolution.

`configure` also selects which of the plugin's skills a thread receives, so it
returns every name in `src/plugin/skills.ts`, which `bun run export:skills`
generates from `skills/`. A name missing there would drop that skill from every
thread. The standing instructions stay on `contributeInstructions` and keep their
setting; the parent context is a fact about the thread and is always on.

## Verification

From the repository root, use `bun run test:plugin`, `bb plugin types --check .`,
and `bun run build:plugin`. Tests exercise the public BB fake host and component
harness. They cover source boundaries, labels, pagination, archive/undo, stale and
failed refreshes, repeated clicks, instruction toggling, selected-answer queuing,
thread search ranking, rerank fallbacks and the search dialog,
the collapsible list, storage that throws, opening a chat by request, spoiler
blocks and marks, page reads, the check command, and parent context. Production entrypoints are typechecked; Bun executes test files.

The test harness does not prove live CSS/layout, native session persistence, or
multi-plugin tab arbitration. A clean production-dependency build checks the Git
installation's bundling path without installing into a user's running BB.
