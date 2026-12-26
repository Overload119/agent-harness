---
name: decisions
description: Record, list, read, and answer decisions and product reviews that wait on the user in BB, and attach the brief the user reads before deciding or the mock that shows a choice about a screen. Use when a choice that only the user can make comes up during work, when UI work is finished and the user should try it from a link, when the user asks what decisions or reviews are pending or which block them, when a message contains a decision ID such as dec_7c1e5a92 anywhere in it, or when a message that starts with "[Decision dec_…" or "[Product review dec_…" arrives, including "needs more context". Requires the agent-harness BB plugin; a skill import alone does not install the Decisions tab or the command.
---

# Decisions

A decision is one choice that only the user can make. Record it as an item instead of leaving the question in chat, where it scrolls away. The user sees every open decision in the **Decisions** tab of a thread's right panel and answers it there. The answer comes back to the thread that asked, as a message.

This needs the BB `agent-harness` plugin. Check with `bb agent-harness decisions --help`. If the command is missing, ask the question in chat, say that the Decisions tab is not installed, and point to the plugin's installation instructions. Do not install software without being asked.

Decisions live on the BB server, not on a machine. A thread on a remote machine adds to the same list as its PM on the local one. A decision belongs to the thread that asked it. Its PM family is read from the thread tree: the nearest thread above it titled `PM: …`, `PM Lead: …` or `Chief of Staff: …`. A PM above other PMs sees their decisions too.

## When the user names a decision by its ID

The user can copy a decision's ID from its card and paste it into a prompt in any thread, for example "what should I do about dec_7c1e5a92?". When a message contains a decision ID (`dec_` and eight characters), read that decision first:

```sh
bb agent-harness decisions show dec_7c1e5a92
```

It prints the question or review, the options, the recommendation, the asking thread and its PM, the brief, and the answer when it is already decided. It works from any thread on any machine, for open and decided items. Then answer what the user asked about it. Reading a decision does not change it; decide, withdraw, or attach a brief only when the user asks for that.

## When you mention a decision to the user

Write its ID as plain text, for example dec_7c1e5a92. BB turns every decision ID in a chat message into a link: the user clicks it and the Decisions tab opens on that item. There is no special syntax. The ID works in running text, in a table cell, and in inline code. So whenever you tell the user about a decision or a review that waits on them, include its ID; a question described only in words gives them nothing to click.

## A decision is archived with its thread

When the thread that asked a decision or review is archived or deleted, the item is archived with it. It no longer waits on the user: it leaves the open lists and every count, and `bb agent-harness decisions list` (also with `--kind review` or `--pm`) leaves it out. Nothing is deleted. `bb agent-harness decisions show <id>` still prints it and says it is archived with its thread, and `bb agent-harness decisions list --status all --json` returns it with `"threadArchived": true`. Restoring the thread makes it open again. So before you archive a thread or shut down its machine, answer, move, or withdraw the decisions it still has open; if one still matters, record it again from a thread that stays.

## When to record one

Record a decision when all of these hold:

- The choice is the user's to make: scope, product behavior, a tradeoff with real cost, or an action that is hard to undo.
- The request, the code, and sensible defaults do not settle it.
- Work can continue on other parts while it waits, or the work is stopped (then mark it blocking).

Do not record routine choices that have a conventional default; pick the default and say so. Do not record the same question twice. A question that needs an answer right now in the current turn can still be asked in chat.

After recording, continue with the work that does not depend on the answer, and mention the decision ID in your reply.

### First check what the user already decided

Before you record, read the decided items of your PM family: `bb agent-harness decisions list --status decided --pm <PM thread id>`. Also read what the work's own record says it decided (a plan, a change description). The user gets confused, and loses time, when a card asks again for something they already approved.

- **The earlier answer covers this action.** Do not ask again. Act on it and say in your report which decision you acted on.
- **It covers part of it, or the scope changed since.** Record the item with `--earlier <decision id>` (repeat it for up to 4). The card then shows the earlier answer as a chip above the question, and one click opens it. Say in the context what is different now, and ask only about that.

BAD: the user answered "Build it" to a decision whose option said "re-import the six test accounts". Five days later the PM records "Run the re-import on 6 accounts now?" with no link. The user cannot tell whether they already said yes.

GOOD:

```sh
bb agent-harness decisions add --question 'Run the account re-import now that the billing account is added and the demo account is left out?' \
  --earlier dec_4e7a1c90 \
  --context 'You approved the re-import in dec_4e7a1c90 for six accounts. Two things differ: the billing account is new, and the demo account is left out because its full import is already running. As of <date>, no account has finished a full import.' \
  --option 'Yes, run it' --option 'Not yet'
```

To link an item that is already recorded, yours or another thread's: `bb agent-harness decisions link <id> --earlier <earlier decision id>`.

### Date the facts in the context

A card can wait for days. Write "As of <date>, no account has finished a full import", never "A check today shows…". When the context rests on a fact that can change (production data, a flag, a queue) and the card is a day old, check it again. If the check shows that the question is settled, withdraw the item. If the facts changed but the question still stands, withdraw it and record a new item with the new facts, linked with `--earlier`.

## What the card shows

The card is a skeleton. The question is the choice. Then come the blocks the user needs to decide, and nothing else: anything that fits no block goes in the brief. A card the user has to read like a log is a card the user answers late or not at all.

A decision stores an ordered list of blocks, at most six. The card draws them in its own fixed order, `summary`, `list`, `checks`, `rows`, whatever order you passed them in. Each flag below writes one block; record only the blocks the decision has.

| Block | Flags | What it shows | Its contract | Use it when |
|---|---|---|---|---|
| `summary` | `--summary` | what the choice does | one or two sentences, at most 45 words, plain words | always, on a choice that needs deciding |
| `list` | `--merges` | what merges, one line each | 1 to 6 lines, at most 12 words and 100 characters a line | the work brings several changes the user will feel |
| `checks` | `--verified`, `--check` | the repository's own suite as one badge, then one chip per check beyond it | `--verified` is a claim; at most 8 chips of 40 characters | you ran the repository's own checks on this exact build |
| `rows` | `--affects`, `--if-nothing` | the blast radius, and what stands while nothing is decided | at most 160 characters a row | something outside the thread changes, or waiting is a real choice |

The work itself:

```sh
bb agent-harness decisions add --question 'Merge the finished Editor work into your local RapPad?' \
  --summary 'One local merge of the exact build that passed every check.' \
  --merges 'Editor streams tokens as they arrive' --merges 'Feedback shows on the card' \
  --verified --check 'Browser 146 · 25 flows' \
  --affects 'This Mac only. No push, no deploy.' \
  --if-nothing 'Nothing moves. The build and its reports stay on the branch.' \
  --context 'build 2fb6a993 → parent 26cc73be
gate run-20261223-54954-boft6w · ship run-UAmY76Ii
~/worktrees/example/preview' \
  --option 'Merge it locally :: Moves only your RapPad folder. Nothing published.' \
  --option 'Leave it on the branch :: Nothing moves. Build and reports stay.' \
  --recommend 'Merge it locally. Every check passed on this exact build.'
```

That is a real decision, `dec_32936c4d`, written the way the card wants it. The same facts first arrived as one 490-character paragraph: a 40-character hash, a parent hash, two run IDs, an absolute path and five test counts, under a question the user could not act on.

BAD: `--question 'Approve the verified local Editor squash into modernize-rappad?' --context 'Candidate 2fb6a993f8226ed3… has exactly one parent: modernize-rappad at 26cc73be…. Passing attempt: run-20261223-54954-boft6w (ship run-UAmY76Ii). Staged checks, the exact Dashboard reference, 885 Ruby examples (0 failures, 10 pending), 228 frontend tests, and 146 browser checks across 25 flows passed…'`

GOOD: the five blocks above. The first line is the choice, and each block names one thing. The card has no fold: the hashes and the migration note that the paragraph also carried go in the brief, which the user opens when they want more.

### The rules that keep it a card

- **`--verified` is a claim you make, not a check BB makes.** Pass it only when you ran the repository's own verification checks on this exact build, and say which build in `--context`. The badge's tooltip says what every field says: this is what the asking thread recorded for this exact build, and it is not rechecked by BB. Never pass it because the checks passed on some earlier build.
- **A chip is a name and a count, never a sentence.** `Ruby 885`, not `All 885 Ruby examples pass with no failures`. Add ` :: failed` for a check that did not pass, as in `--check 'Browser 146 :: failed'`; the block then says **What ran** instead of **What passed**. Counts of counts stay in `decisions show`.
- **`list` is what a person would say, not a changelog.** Take the commit subjects in the range or the ship report: `Editor streams tokens as they arrive`. Never a file count, a SHA, or the list of touched files.
- **Never put a run ID, an absolute path or a commit hash in `--question`, `--summary`, `--merges`, `--check`, `--affects` or `--if-nothing`.** The command refuses it and names the flag at fault, because every one of those lines stays open on the card and the user cannot act on a token. They go in `--context`, which the card does not draw: `decisions show` prints the whole context in full, and the brief is where the user reads it.
- **`--context` is the record, not the card.** One hash, run ID or path per line. It never appears on the card; `decisions show` prints it, and anything the user must read belongs in the brief or an option's detail.
- **Start `--recommend` with the label of the option you recommend.** The card then puts **Recommended** on that option and drops the paragraph above the answers. A recommendation that names no option keeps its paragraph.
- Limits: question 14 words (a longer one is noted on stderr, not refused, because a product's own name can be long), `summary` 2 sentences and 45 words, `--merges` 6 lines of 12 words, `--check` 8 chips of 40 characters, `--affects` and `--if-nothing` 160 characters each. A value over its limit is refused whole.
- A new decision with no `--summary` is noted on stderr: its card falls back to the question and the context as one paragraph.

### Fill the blocks in on an item that is already open

An item recorded before blocks existed draws as it did. Do not withdraw it and ask again: fill in the blocks in place with `decisions card`, and it stays open.

```sh
bb agent-harness decisions card dec_1a2b3c4d --summary 'One local merge of the exact build that passed every check.' \
  --merges 'Editor streams tokens as they arrive' --verified --affects 'This Mac only. No push, no deploy.' \
  --if-nothing 'Nothing moves. The build and its reports stay on the branch.'
```

A block passed here replaces the block of its kind and leaves the others as they were, so a later call can add the changes to a card that already has its summary. It takes the same guard and limits as `add`, refuses a decided item, and sends nothing to anybody.

## Points: how big a call this is

Every item carries a points value from 0 to 1000: how much of the user's attention it asks for. The card shows it in its meta row, so the user sees what the answer will cost before reading. When the user answers, that many points go onto the day they answered it, and the **Points** view in the panel draws the days.

You do not have to set it. Left out, the server suggests one from what the record already holds, so two identical items always get the same number: a plain decision starts at 50 and a product review at 250; a brief adds 50, mock tabs add 50, three or more options add 25, linked earlier decisions add 25, and blocking adds 100. Pass `--points` when you know the call better than that.

The scale, for how much attention the user spends:

| Points | The call |
|---|---|
| 5–25 | acknowledgment: a yes to something already agreed |
| 40–100 | normal judgement: one fact the user already has |
| 120–250 | needs context: the user reads a paragraph or a short brief |
| 300–600 | product call: a tradeoff, a screen to try, or work that changes what people see |
| 700–1000 | high stakes: money, other people's data, or work that is hard to undo |

The value is the user's attention, not the size of the work: a one-line change to who gets paid is a big call, and a large refactor nobody can see is a small one.

## Attach a brief to a harder decision


A brief is the analysis attached to the decision. The user opens it from the decision card and reads it before answering. Write one when you record the decision, without being asked, if any of these hold:

- The user would have to read code, data, or this thread to judge the options.
- An option is hard to undo, is large (thousands of lines or several pull requests), costs money, or changes what users see.
- There are more than two options, or the options interact.
- Your recommendation rests on evidence the option details cannot hold.

A simple choice with a clear default needs no brief; the question, options, and recommendation are enough.

### What goes in a brief

A good brief lets a reader who has not seen this thread decide in a few minutes. Build it in this order:

1. **Text first, in Markdown.** Open with the recommendation and its main reason. Then say what each option does, what it costs (size code work as lines changed, pull requests, and review steps for the user, never as a duration), the evidence (numbers, code references, examples), what is hard to undo, and what you would do next under each option. A Markdown table is the right form for an exact comparison of a few items.
2. **Then a picture for what a picture explains better.** Use the `explain-inline` skill for a flow across several parts, a before and after, a state change, or a comparison the reader should step through. One to three pages is normal. Most briefs for a harder decision have at least one.
3. **Keep the text complete without the pages.** Agents read briefs from the command line (`bb agent-harness decisions show`) and cannot see pages. State in prose the conclusion that each page supports; the page shows why.

The limit is 20,000 characters of text and six pages.

### Add an explain-inline page

Follow the `explain-inline` skill for the research, the choice of component, and the rendering. It renders on this machine and never publishes. The steps:

1. Render the page into thread storage, under `$BB_THREAD_STORAGE/explain-inline/`, as that skill describes.
2. Put its page line in the brief, on its own line, where the page belongs. It is the same line you would put in a chat reply, for example `::inline-vis{source="thread-storage" file="explain-inline/<slug>/page.html"}`.
3. Attach the brief. BB copies each named page into the decision at that moment, so the page still shows when this thread's machine is offline. If a page is missing, is not in thread storage, or is larger than 1,000,000 bytes, the command fails and says why; fix it and run the command again.

```sh
bb agent-harness decisions add --question '…' --option '…' --recommend '…' --brief "$(cat brief.md)"
bb agent-harness decisions brief dec_1a2b3c4d --markdown "$(cat brief.md)"   # attach or replace later
bb agent-harness decisions show dec_1a2b3c4d                                  # print one decision with its brief
```

The pages are read from the storage of the thread that runs the command. When another thread made them, add `--pages-thread <thread id>`. After you change a page, attach the brief again to copy the new version.

A small page can also be written directly in the brief as a fenced `inline-vis` block that holds the HTML. Use only `source="thread-storage"` page lines; a workspace page line is refused.

## Show a mock when the choice is about something on a screen

When a decision or a product review asks the user to choose or approve something they would see on a screen (the wording on a card, a label, a layout, a control, an empty state), record it with a mock. Do this when you record it, without being asked. The user does not remember what every screen looks like, and must not have to look the screen up or press **More context** to see what you mean.

The card shows the mock as tabs, above the answers. BB draws the tabs; each tab holds one small HTML page of yours, at the card's full width, one tab visible at a time.

- **One tab per state.** Put `Before` first: the screen as it is today. Then one tab per option, labelled with the option's exact label. BB then ties the tab to the answer: the tab carries the answer's mark, and picking the answer opens its tab. Opening a tab never picks an answer. `Before` and `After` alone are fine when there is one proposal, and so are extra tabs (a narrow window, an empty state). At most 6 tabs.
- **Show it in context.** Draw the card, the page region, or the panel that holds the change, with its real text, and say in one line at the top where that screen is. Mark the part that changes. The changed string alone, in a box, is not a mock: the user has to see where it sits.
- **Low fidelity.** Boxes, real text, gray bars for content that does not matter. No images, no scripts, no pixel matching.
- **From the real screen, never from memory.** Read the component or template that draws the screen, or a real screenshot of it, and copy its text and its order. A mock of a screen you did not look at misleads the user.
- **Small, and the same in every tab.** About 200 to 400 pixels tall. Use one layout for all tabs and change only the part in question, so the user sees the difference when switching. The mock area is as tall as its tallest tab.
- **In BB's colors.** Use the theme variables the frame provides (`--foreground`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--font-sans`), so the mock follows light and dark mode.
- **Keep the text complete.** Agents read decisions from the command line and cannot see a mock. The question and the option details must still say what changes.

Write each page under `$BB_THREAD_STORAGE/mocks/`, then name it with `--mock '<tab label> :: <file>'`, once per tab. BB copies the pages when the command runs, so they still show when this thread's machine is offline.

BAD: text only. The user had forgotten what the Pre-filter card is and where it sits, and had to ask.

```sh
bb agent-harness decisions add --question 'Should the finished Pre-filter card on the search page say "30 kept" instead of "12,000 of 12,000 screened"?' \
  --option 'Yes, "kept" :: Matches the wording of the saved searches page.' --option 'Keep "screened" :: No change.'
```

Also BAD: a mock whose page holds only the words `30 kept` in a box.

GOOD: the same decision with the card in its row, on its page, in each state.

```sh
bb agent-harness decisions add --question 'Should the finished Pre-filter card on the search page say "30 kept" instead of "12,000 of 12,000 screened"?' \
  --option 'Yes, "kept" :: Matches the wording of the saved searches page.' --option 'Keep "screened" :: No change.' \
  --mock 'Before :: mocks/prefilter-before.html' \
  --mock 'Yes, "kept" :: mocks/prefilter-kept.html'
```

`mocks/prefilter-kept.html` (the `Before` page differs only in the marked line):

```html
<!doctype html>
<meta charset="utf-8">
<style>
  body { font: 13px/1.45 var(--font-sans, system-ui); color: var(--foreground); }
  .where, .muted { color: var(--muted-foreground); }
  .where { margin: 0 0 6px; font-size: 11px; }
  .box { border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; }
  .row { display: flex; gap: 8px; margin-top: 8px; }
  .row > .box { flex: 1; }
  .bar { display: block; height: 8px; margin-top: 8px; border-radius: 4px; background: var(--border); }
  .changed { outline: 2px dashed #f59e0b; outline-offset: 2px; }
</style>
<p class="where">Search → Deep search → the four stage cards, when the search has finished</p>
<div class="box muted">vendors in logistics</div>
<div class="row">
  <div class="box"><b>Sources</b><span class="bar"></span></div>
  <div class="box changed"><b>Pre-filter</b><br>30 kept</div>
  <div class="box"><b>Ranking</b><span class="bar"></span></div>
  <div class="box"><b>Final call</b><span class="bar"></span></div>
</div>
```

To add or replace the tabs of a decision that is already recorded:

```sh
bb agent-harness decisions mock dec_1a2b3c4d --mock 'Before :: mocks/prefilter-before.html' --mock 'Yes, "kept" :: mocks/prefilter-kept.html'
```

It replaces every tab the decision had. The pages come from the storage of the thread that runs the command, or `--pages-thread <thread id>`. A brief is still the place for longer analysis; a mock does not replace it.

A product review takes `--mock` too. Use it when the review asks the user to judge a change against how the screen looked before: the link shows only the new state.

## Product review: finished UI work for the user to try

A product review is a decision item that asks the user to try something, not to choose something. It shows in the **Product Review** list, apart from the decisions. The card says what changed, why, and what you need from the user; then it gives the link, where that link lives, the steps to try, and your proof. By default the user answers **Looks good** or **Needs changes** with feedback, or dismisses it. Only a verified local merge review can also offer **Looks good, merge**.

Record one when UI work is finished and the user should try it in a browser. Do not use it for a merge choice, a design question, or work the user cannot open; those are plain decisions or a normal report.

### Say what changed, why, and what you need

The user has not read your plan or this thread. A review that names only the screen leaves the user to work out what the change is and what an answer will do. So every new review carries three short texts, and the command refuses a review without them. Each is 40 to 400 characters, one or two full sentences. The card shows them at the top, above the link.

| Option | The card label | What belongs in it |
| --- | --- | --- |
| `--review-change` | What changed | What the user will see that is different from before. Name the screen and the visible difference, in words a person who has not read the plan understands. |
| `--review-why` | Why | The problem this solves or the goal it serves, and where it sits in the larger work: what it is part of, and how much of that is left. |
| `--review-ask` | I need from you | What the user should judge, and what each answer leads to next. |

BAD: a title with a number from the plan, and no reason. The user cannot tell what "gap 3" is or why the line matters.

```sh
bb agent-harness decisions add --question 'New invoices page: payment status under the total (gap 3)' \
  --review-url … --review-where … --review-step … --proof-screenshot …
```

GOOD: the same work, with the three texts.

```sh
bb agent-harness decisions add --question 'New invoices page: payment status under the total' \
  --review-change 'The new invoices page now shows, under the total, whether the payment arrived. The old page shows this; the new one did not.' \
  --review-why 'Users cannot move to the new page until it shows everything the old page shows. This is the third of seven differences; four are still to come.' \
  --review-ask 'Judge whether a user reads the three states correctly: paid, pending, failed. Looks good lets me start the fourth difference; the other differences have their own cards.' \
  --review-url … --review-where … --review-step … --proof-screenshot …
```

Rules for the three texts:

- **No bare numbers from your plan.** "gap 3", "item 2" and "step 4 of the plan" mean nothing to a reader who has not seen the plan. Say what the thing is: "the third of seven differences between the old and the new invoices page". This applies to the title too. The command prints a note when the title or `--review-why` contains such a number; it does not refuse, because a product can have "Phase 2" in its own name. Fix the text when the note is right.
- **"I need from you" names the judgment and the outcome of each answer.** State what to look at ("whether a user reads the three states correctly"), not "please review", and say what **Looks good** lets you do next.
- **A longer explanation goes in a brief.** Attach one with `bb agent-harness decisions brief <id>`; the review card then shows "Read the brief →" under the three texts.

A review recorded without the three texts shows "No reason given" on its card. The thread that owns it adds them without recording a new item:

```sh
bb agent-harness decisions review dec_1a2b3c4d --review-change '…' --review-why '…' --review-ask '…'
```

`bb agent-harness decisions review` changes only the options you pass. It also takes `--proof-video`, `--proof-step-at` and `--proof-link`, and it works only on an open review.

It also replaces the screenshots when a picture went stale, for example after a CSS fix:

```sh
bb agent-harness decisions review dec_1a2b3c4d --proof-screenshot /tmp/related-panel-fixed.png
```

`--proof-screenshot` replaces the whole list, under the same rules as on `add`: an absolute path on the machine where you run the command, PNG, JPEG or WebP, at most 4 MB each, at most 4 of them, and taken in the last 2 hours. So walk the steps again and take the picture again: a file from the earlier run is refused, and so is one that is not an image. A refusal saves nothing, so the card keeps the pictures it had. On a review whose picture was replaced, the card says **Pictures replaced 4m ago**, and the thread that did it is in the tooltip: the user must be able to see that the evidence moved. On a verified merge review the replacement also changes the merge revision, so an approval that quoted the old evidence is refused; the user clicks the current button again. An answered review, or one that already holds a merge approval, takes no change: record a new review instead.

### Check it yourself first, and keep the proof

Right before you record a review, walk it the way the user will:

1. Open the exact URL in a real browser, signed in as the account the item names. Use the browser tool your harness has.
2. Do every step, in order, and confirm each expected result on the page.
3. Take a screenshot of the expected end state from that browser run, or record the walk (see "Record the walk when the change is in how the screen behaves").

A step that fails means the work is not finished. Fix it and check again; do not record a review, and do not record one that says a step is broken. A URL that only answered 200, or that redirected to a login page, is not checked: a request from outside the browser session tells you nothing about what a signed-in user sees.

**Trap: an impersonation or flag link that works only on the first load.** When the link carries impersonation or turns on a flag, the page can load correctly while the requests it makes afterwards run as someone else, or without the flag, and fail. So the walk must confirm that the data requests after the first load succeed too. Watch the browser's network panel or console while you do each step, and treat any failed request (4xx or 5xx) as a failed step, even when the page looks right.

The command refuses a review without proof: at least one screenshot or one recording. Pass a screenshot with `--proof-screenshot <absolute path>` (PNG, JPEG or WebP, at most 4 MB, at most 4 of them) and a recording with `--proof-video '<label> :: <absolute path>'` (MP4 or WebM, at most 10 MB, at most 2 of them). Each file must be on the machine where you run the command and must have been made in the last 2 hours, so old proof does not pass. BB copies it, records which thread checked and when, and shows the user one line: "Checked 12:01 PM by <your thread>". Add `--proof-note` to say in one line what you checked and as which account.

`--proof-link '<label> :: <url>'` adds a link to a page that helps, such as a walkthrough you published where the user can open it. It is optional and never replaces a screenshot or a recording.

### Record the walk when the change is in how the screen behaves

A screenshot proves an end state. A recording shows the steps, so use one when the user would otherwise have to imagine the movement: a flow, a state that changes, or a new screen measured against an old one.

- **A pair, old beside new, is required when the work replaces or copies a screen that still exists and the user can open.** Record the same task on both, with the same data, and pass both: `--proof-video 'Old page :: /tmp/walk/old.mp4' --proof-video 'New page :: /tmp/walk/new.mp4'`. The card plays them side by side.
- **Otherwise one clip of the new behavior.** When nothing moves (a label, a color, a layout), screenshots are enough.
- **Give the second at which each step starts.** `--proof-step-at 'New page :: 1.5,6.9,12.2'` has one number per `--review-step`, in order, rising. Give it for every clip or for none. Each step then is a marker in the player: a click moves both clips to that step, and the clip that finishes a step first waits for the other, so the two stay comparable even when one screen is slower.

How to record, with any browser tool that can record its own page:

1. Set the page to 1024×640. A larger page makes the text too small to read when two clips sit side by side.
2. Show a pointer dot. A headless browser draws no cursor, so add a small colored dot to the page that follows the mouse position, or the viewer cannot see where you clicked.
3. Do the steps in the review's order. Pause 2 to 3 seconds after each result appears, so the viewer can read it.
4. Note the second at which you start each step, counted from the start of the final clip (after the cut in step 5).
5. Cut the page load from the start, and encode as H.264 MP4 without sound: `ffmpeg -ss <seconds to cut> -i <recording> -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p -movflags +faststart -an proof.mp4`. A 20-second walk is then about 200 KB.

**Watch the recording before you attach it, and confirm that it shows the thing the review is about.** A recording can run to the end without an error and still miss the point, for example when the test data expired before the recording started and the new line is absent in every frame. Open the clip, go to each step's second, and check that the result the step names is on the screen. If it is not, fix the data or the steps and record again.

Rules:

- **The link works.** Use a URL you opened yourself and saw the change on. A link you did not open is not ready.
- **Say where the link lives and what it needs.** Name the environment (a development machine, staging, or production behind a named flag), and the account or flag needed to see the change. A reader on another account must know why they see nothing.
- **Steps are required, and concrete.** Each step says where to click or what to type, and what the user should see. "Check the page" is not a step. Write them in the order the user does them; the card numbers them. At most 8.
- **One item per thing to try, not one per change set.** Two screens that are tried separately are two items. One flow across three pull requests is one item.
- **Keep the link alive.** The machine or deploy behind the link must stay up until the user answers. Do not shut down a machine that serves an open review.
- **Do not push to or restart the app while the review is open.** A push can reload the code in the user's open tab in the middle of a step, and a restart makes the next load slow or fail. Both look like a broken review. If you must push or restart, withdraw the item first (`bb agent-harness decisions withdraw`), then walk the steps again and record a new item with new proof.
- **Expect a slow first load on a development server.** The first load can take a while as the server builds its files. Do not count a slow first load as a failure in your own walk; wait for it.

```sh
bb agent-harness decisions add --question 'Related accounts panel on the customer profile' \
  --review-url 'https://<host>/customers/123' \
  --review-where 'staging, signed in as the test admin; flag related_accounts on' \
  --review-step 'Open the profile and click Related accounts; the panel lists three accounts.' \
  --review-step 'Click Hide on the first account; the row disappears and the count shows 2.' \
  --review-change 'A customer profile now has a Related accounts panel that lists three similar accounts.' \
  --review-why 'Support asked for related accounts on the profile itself, so they do not open a second page to find them.' \
  --review-ask 'Judge whether the three accounts make sense for this customer. Looks good lets me remove the old page link; the ranking change is a separate review.' \
  --proof-screenshot /tmp/related-panel-after-hide.png \
  --proof-note 'Walked both steps as the test admin'
```

The question is the name of what was built, not a question. `--review-url`, `--review-where`, at least one `--review-step`, the three texts (`--review-change`, `--review-why`, `--review-ask`) and at least one `--proof-screenshot` or `--proof-video` go together; the command refuses one without the others and names each missing option. It also refuses a step shorter than 20 characters, a text shorter than 40 characters, a link that is not http(s), and `--option` (the answers are built in).

The result comes back to the asking thread:

```text
[Product review dec_1a2b3c4d answered by the user]
Reviewed: …
Link: …
Result: Needs changes

Feedback: …

(1 image attached)
```

The user often answers with a screenshot. It arrives with the message as an attached image, the same way an image attached in chat does; open it before you act on the feedback.

`Result: Looks good` accepts the work. It does not authorize a merge, a deploy, or any other step the user has not asked for. The item is closed either way. After **Needs changes**, make the changes, open the link again, and record a new review item. `bb agent-harness decisions list --kind review` lists open reviews; with `--json` each one carries its link, where, steps, asking thread, and the machine that thread runs on.

### Optional approval for one local merge

Only when the workflow calls for it, verify the exact local merge candidate against the current target first. On a **new** product review, add all four flags to the normal `decisions add` command, with the usual reasons, steps and fresh proof:

```sh
--merge-candidate "$candidate_sha" --merge-target-branch "$target_branch" \
--merge-target-sha "$target_sha" --merge-attempt "$passing_attempt_id"
```

Use full lowercase commit SHAs, a short local branch name and a unique passing verification attempt ID. Explain all three outcomes in `--review-ask`. Link the reviewed artifact with `--proof-link 'Review artifact :: https://…'` or in the brief. Links do not replace proof. Without these flags the card has the usual two answers.

**Looks good, merge** is a separate user action. Never click it for the user or simulate it through a command or request. Only this result can authorize one local merge. Check the message and `bb agent-harness decisions show <id> --json` together:

- Require the expected review ID and asking thread, `status: "decided"`, `decidedBy: "user"`, `delivered: true`, and the exact result line `Result: Looks good, merge`. The next line, `Local merge approval: <JSON>`, must match both `mergeApproval` and `review.merge` (including `revision`). Never infer permission from answer text, a screenshot, feedback, or **Looks good**.
- Check `pins.candidateSha`, `pins.targetBranch`, `pins.targetSha` and `pins.attemptId` against the passing attempt and live local Git state immediately before merging. Guard the target update against concurrent changes. Never reuse or automatically retry an approval. No push or deploy is authorized.
- If anything changed, stop. Withdraw the old item if open, rebuild and verify, refresh the same artifact, then ask on a new review with fresh proof and a new passing attempt. If delivery is uncertain, do not merge.

## Priority by the user's goals

Open items are sorted blocking first, then main goal, then lower-priority goal, then no goal, then oldest first. Goals come from the Goals page (`bb agent-harness goals get`). Each goal has an ID such as `g12` and an owner: a PM thread, or Unowned. A decision with a goal shows it as a small pill: one goal in a few words, or "N goals" when there are several. Hovering the pill lists each goal in full.

You normally do nothing. A decision takes the open (not done) goals of the nearest PM above the thread that asked. Set a goal on one decision only when it serves a different goal than its PM's, or when its PM owns several goals and the decision serves one of them:

```sh
bb agent-harness decisions add --question '…' --goal g12          # this decision's own goal, by ID
bb agent-harness decisions add --question '…' --no-goal           # it serves none of the user's goals
bb agent-harness decisions goal dec_1a2b3c4d --goal g7            # change it later; --none, or --inherit for the PM's goals
```

Find goal IDs with `bb agent-harness goals get` (or `--owner <pm thread>` for one PM's goals). Whether a goal is lower priority comes from the goal itself; there is no flag for it. Do not tag a decision to raise it in the list; use `--blocking` only when work is stopped, and a goal only when the decision serves it. A tag whose goal the user removed falls back to the PM's goals.

Which PM owns which goal is set on the Goals page, not with `bb agent-harness decisions`. Only the user changes goal text or owners. A wrong pill is worse than no pill.

## When the user asks for more context

The user can press **More context** on a decision. The asking thread then receives:

```text
[Decision dec_1a2b3c4d needs more context]
Question: …
```

Write the brief described above, with an explain-inline page for what a picture explains better, and attach it with `bb agent-harness decisions brief`. If the choice is about something on a screen and the decision has no mock, add one too with `bb agent-harness decisions mock`. Do this before other work: the user is waiting on it, and the decision shows "Preparing context" until the brief arrives. Attaching the brief returns the decision to the user. Do not decide the decision yourself, and do not answer with a chat reply alone; the user reads the brief on the decision.

The user can also open a side chat on a decision. That chat is a fork of the asking thread and is for discussion only. If you are that fork, answer the user's questions, change no files, and leave the decision as it is.

## Commands

Run these from any BB thread, on any machine. Each accepts `--json`.

```sh
# Add. The asking thread defaults to the current thread. The five blocks are the card's reading order.
bb agent-harness decisions add --question 'Ship the new ranking to everyone, or A/B test it first?' \
  --summary 'Either the new ranker goes out today, or one day of A/B data decides.' \
  --verified --check 'Offline eval +4%' \
  --affects 'Production ranking for every user. Reverting needs a deploy.' \
  --if-nothing 'The old ranker keeps serving. Nothing is scheduled.' \
  --option 'Ship now :: no more code; skips the A/B test' \
  --option 'A/B test first :: about 100 lines in 1 PR, then a wait of one day for data' \
  --recommend 'A/B test first: the offline gain is small' \
  --context 'Offline eval shows +4% on the ranking metric.' \
  --points 150 \
  --blocking

# List open decisions across every PM family: blocking first, then by goal, then oldest.
bb agent-harness decisions list
bb agent-harness decisions list --pm thr_abc123        # one PM's subtree, including PMs below it
bb agent-harness decisions list --thread thr_abc123    # only what one thread asked
bb agent-harness decisions list --status decided       # the newest 50 answers
bb agent-harness decisions list --kind review          # only product reviews (or --kind decision)

# Mark decided with the user's answer. The answer is sent to the asking thread.
bb agent-harness decisions decide dec_1a2b3c4d --answer 'A/B test first'
bb agent-harness decisions decide dec_1a2b3c4d --answer 'A/B test first' --no-notify   # the asking thread already has the answer

# Add what changed, why, and what you need to an open product review that shows "No reason given", or add a recording.
bb agent-harness decisions review dec_1a2b3c4d --review-change '…' --review-why '…' --review-ask '…'

# Remove an open decision that no longer needs an answer. Nothing is sent.
bb agent-harness decisions withdraw dec_1a2b3c4d

# Show an earlier answer on the card of an open item.
bb agent-harness decisions link dec_1a2b3c4d --earlier dec_7c1e5a92
```

Limits: question 500 characters (14 words on a plain decision, a longer one is noted, not refused), context 2000, summary 2 sentences and 45 words, `--merges` 6 lines of 100 characters, `--affects` and `--if-nothing` 160 characters each, recommendation 500, brief 20,000 with at most 6 pages, at most 6 options, at most 8 checks of 40 characters, at most 6 mock tabs, points 0 to 1000. An answer has no length limit of its own; the decision with its answer must fit BB's 256 KiB record, and a longer answer is refused whole, never cut. `bb agent-harness decisions list` prints the first 1,000 characters of a longer answer and its length; `bb agent-harness decisions show <id>` prints all of it. An option is `label :: detail`; the label is at most 80 characters and the detail, which is optional, at most 300. Quote the values with single quotes so the shell does not expand them.

Write the question so it stands alone: the user reads it in a list row without the thread's context. Name a pull request or a change by its number or link, not as "the limit-change PR". Put the tradeoff in each option's detail, and give a recommendation with its reason. When an option means code work, its detail gives the size: lines changed (tens, hundreds, thousands), pull requests, and review steps for the user. Do not write how long an agent would take. Use `--blocking` only when work is stopped until the user decides.

## Answers

When the user answers in BB, the asking thread receives:

```text
[Decision dec_1a2b3c4d answered by the user]
Question: …
Answer: …
```

Act on that answer. The decision is already marked decided; do not record it again.

When the user answers in chat instead, record it with `bb agent-harness decisions decide`. Use the user's own words. Add `--no-notify` when the thread you are in is the thread that asked. Without it, the asking thread gets the same message with "decided; recorded by an agent" in the first line.

Never decide a decision with your own choice. `decide` records what the user said. If the question no longer matters, use `withdraw`.

## Reporting to the user

A PM that reports pending decisions should run `bb agent-harness decisions list`, put blocking decisions first, and give for each one its ID, the question, the recommendation, and what is waiting on it. The same data is available without the CLI as discoverable RPCs: `decisions`, `addDecision`, `decideDecision` and `withdrawDecision`, through `bb plugin rpc call agent-harness <method> --input-file <json-file> --json`.
