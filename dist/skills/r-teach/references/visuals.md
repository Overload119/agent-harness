# Answers and figures in chat during the questions

This file covers what the user sees as the answer to a question: the deciding
lines, which every answer carries, and the figures that show an answer. The
overview message that opens the session has its own figures; see
[overview.md](overview.md). Do not redraw what the overview already shows: name
its heading or its figure, and draw only what the question adds.

## Where an answer appears

| Step | Where the answer is | Figure that shows the answer |
| --- | --- | --- |
| A round | Inside the spoiler block under its question | Inside the same spoiler block, under the answer sentences |
| A typed round | In the grading message, on the second miss of a subskill | At the end of the grading message |
| Held-out check, re-test | In the grading message, on every miss | At the end of the grading message |

A spoiler block draws text, code, diffs, lists, and tables. When `bb
agent-harness spoiler check` prints the line `pages: yes`, it also draws a page
line (`::inline-vis{source="thread-storage" file="…"}`) and an `inline-vis`
block as a figure, in place, once the user opens the block. A closed block
loads nothing: no frame exists and no file is read before the click. Without
`pages: yes`, a page line inside a spoiler shows as plain text, so every answer
uses the text form. The `spoiler` skill states which pages a block can draw and
how large they may be.

## What a page in chat can and cannot do

In BB, use the host's installed `inline-vis` guidance for its current preview
contract:

- The page runs in a sandboxed frame. The only messages it can send to BB are
  its height and a request to open a link. It **cannot** put text in the
  composer or send the user's answer to the thread. The user answers in chat.
  Do not build an answer form or a submit button that implies otherwise.
- Inside the page, scripts work. Steppers, toggles, sliders, and hover states
  are available, so the user can step through the figure.
- The reader can reveal a page's HTML source. A figure attached to a question
  must not hold the answer anywhere in its source.

## When to show one

- **Inside an answer of a round:** when the answer has shape: a flow, an order,
  a before and after, a state change, or a data shape. A single fact needs no
  figure. The figure goes inside the spoiler block, never in the open part of
  the round message, where it would show the answer. See [Figures inside an
  answer](#figures-inside-an-answer).
- **After a miss in a graded message** (a typed round, the held-out check, the
  re-test): one figure may end the grading message, for the miss whose answer
  has shape. When the user said what they predicted, mark where that prediction
  diverged from what happens.
- **After a reply to a round:** only for a missed question whose answer has
  shape and had no figure in its spoiler block. At most one.
- **With a question:** optional. Show the figure with the asked-for part blank
  or marked `?`, or a real code excerpt to reason about. It must not contain
  the answer to any question in the same round.
- In the open, one figure per message. When several misses have shape, draw the
  one from the weakest subskill. Inside the answers of a round, at most 3
  figures. The chat message carries the words; do not repeat the figure in
  prose.

Use real names from the source in every label: function names, file paths,
queue names, column names.

## Figures inside an answer

The figure form of an answer is: the answer in one to three plain sentences,
then the figure, then the deciding lines unless the figure shows them.

````text
**2 · retry and failure path**

A sync job hits `Net::ReadTimeout` three times in a row. Which parts handle the job from the first run to the last, and in what order?

~~~spoiler
The worker runs the job three times, 30 seconds apart. After the third timeout the `retry_on` block runs once, reports the error, and the job is gone.

::inline-vis{source="thread-storage" file="teach/sync-job/r1-q2.html"}

`app/jobs/sync_job.rb:4-7`
```ruby
retry_on Net::ReadTimeout, wait: 30.seconds, attempts: 3 do |job, error|
  # Give up quietly: the next hourly sync covers this account.
  ErrorTracker.capture(error, extra: { account_id: job.arguments.first })
end
```
~~~
````

Pick the component by the shape of the answer. Follow the `explain-inline`
skill for the catalog and the render recipe, and use one component per figure.

| The answer is | Component | Deciding lines block under it |
| --- | --- | --- |
| One thing passing through three or more parts, in order | Lifecycle | Yes |
| Calls and replies between two to five actors | Mermaid `sequenceDiagram` | Yes |
| A record moving between named states | Mermaid `stateDiagram-v2` | Yes |
| Which condition leads to which outcome | Mermaid `flowchart` | Yes |
| How records or types relate, or the shape of the data | Mermaid `erDiagram` | Yes |
| What a change did to the code: before and after | No figure: a `diff` block is the deciding lines | Yes, as a `diff` block |
| What the code does, in two or three places, line by line | CodeTour | No: each stop shows its lines and path |

Sizes that fit an answer: keep to "Fit the chat" in the `explain-inline` skill.
In short, a Lifecycle reads well with 4 to 6 parts and 3 to 6 steps, each
step's caption saying what happens and why in one or two sentences; a
`sequenceDiagram` with at most 4 participants and 8 messages, labels under 40
characters; a CodeTour with two or three stops of at most 12 lines each.

Rules:

- Write the JSON to `$BB_THREAD_STORAGE/teach/<slug>/r<round>-q<number>.json`
  and render the page beside it, so the page line reads
  `file="teach/<slug>/r<round>-q<number>.html"`. A page inside a spoiler block
  must be in thread storage.
- The figure shows the answer to its own question and nothing another question
  in the round asks. Read each label, caption, and code line against the other
  keys. A flow figure tends to show a rule on every arrow: drop the parts that
  belong to another question.
- Put the answer sentences first, as plain text. Do not move the answer into a
  caption: when the page cannot be read, the user sees an error where the
  figure would be, and the sentences are then the whole answer.
- Run `bb agent-harness spoiler check <page files>` before sending the round,
  as SKILL.md says, and use the text form for any answer whose page did not
  print `page ok:`.
- When the render recipe exits with code 4, the page is written but a code line
  is cut off or a diagram is too wide. This is not a failed render. Change the
  source as the `explain-inline` skill's "When a figure does not fit" says and
  render again; when the second try still exits with code 4, send the page that
  fits best.
- A small figure written by hand (Form 1 below) may also go inside a spoiler
  block, as an `inline-vis` block fenced with backticks.

## The deciding lines

The deciding lines are the exact lines of code that produce the answer. Show
them every time the user sees an answer: inside every spoiler block of a round,
and in a grading message for each miss that gets its answer (a typed round's
second miss, `just tell me`, the held-out check, and the re-test). A sentence
that describes the code, with line numbers beside it, makes the user trust the
description. The lines let them see what the code does.

- Copy the lines from the source at the commit inspected. Read them again for
  this message; do not write them from memory, and do not paraphrase or shorten
  a line. Keep the comments that the source has.
- Put `path:first-last` on its own line above each block, as a link when the
  harness can link it.
- Use a fenced block in the source's language. When the merge request under
  study changed these lines, use a `diff` block with the removed and added
  lines, so the user sees what the change did.
- Keep it short: at most two blocks and about 15 lines in total. Two blocks
  suit an answer made by a check in one place and the rule it calls in another.
  For more, use a CodeTour figure in the answer; it then takes the place of
  these blocks.
- Below the blocks, run the question's case through the lines with its real
  values, in at most 3 sentences. Quote the expression that decides, not only
  its line number.
- A text flow diagram or a figure may accompany the lines. Only a CodeTour
  figure replaces them, because it shows the same lines.
- When no code decides the answer (a product decision in a discussion, a line
  in a log), quote the deciding sentence or log line the same way.

A fenced code block is not a figure, so it does not count against "one figure
per message".

Example, one question of a round. The spoiler block opens and closes with three
tildes, so the code block inside keeps its ordinary backticks:

````text
**3 · retry and failure path**

A sync job hits `Net::ReadTimeout` on its third attempt. What happens to the job, and where can you see afterwards that it failed?

~~~spoiler
The job is dropped after the third attempt, and the error goes to the error tracker. Nothing retries it tomorrow.

`app/jobs/sync_job.rb:4-7`
```ruby
retry_on Net::ReadTimeout, wait: 30.seconds, attempts: 3 do |job, error|
  # Give up quietly: the next hourly sync covers this account.
  ErrorTracker.capture(error, extra: { account_id: job.arguments.first })
end
```
`attempts: 3` counts the first run, so the third timeout is the last one. The block runs instead of raising, so the job never reaches the dead queue: `ErrorTracker.capture` is its only trace.
~~~
````

The same answer in a grading message, after a typed miss:

````text
**3. Not yet.** The job is dropped after the third attempt, and the error goes to the error tracker. Nothing retries it tomorrow.

`app/jobs/sync_job.rb:4-7`
```ruby
retry_on Net::ReadTimeout, wait: 30.seconds, attempts: 3 do |job, error|
  # Give up quietly: the next hourly sync covers this account.
  ErrorTracker.capture(error, extra: { account_id: job.arguments.first })
end
```
`attempts: 3` counts the first run, so the third timeout is the last one. The block runs instead of raising, so the job never reaches the dead queue: `ErrorTracker.capture` is its only trace.
````

When the merge request changed the lines:

````text
`app/jobs/sync_job.rb:4`
```diff
-retry_on Net::ReadTimeout, wait: 30.seconds, attempts: 5
+retry_on Net::ReadTimeout, wait: 30.seconds, attempts: 3 do |job, error|
```
````

## Form 1: a small figure written in the reply

Use an `inline-vis` fenced block for a figure of up to about 12 labels: a
before/after pair, a marked code excerpt, a state table, or a short step
strip. Follow the `inline-vis` skill: theme variables instead of fixed
colours, no outer background or card, fluid width, fixed pixel heights for
charts. It follows the user's light or dark theme and needs no tool call.

A step strip that marks the user's prediction, tested in light and dark at
chat width:

````text
```inline-vis
<style>
  .row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
  .box{padding:8px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card);opacity:.45}
  .box.on{opacity:1;border-color:var(--brand)}
  .box.guess{opacity:1;border-color:var(--destructive);border-style:dashed}
  .arrow,.tag{color:var(--muted-foreground)}
  .cap{margin:12px 0;min-height:3em}
  button{font:inherit;padding:4px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--secondary);color:var(--secondary-foreground);cursor:pointer}
</style>
<div class="row" id="row"></div>
<p class="cap" id="cap"></p>
<button id="prev">←</button> <button id="next">→</button> <span class="tag" id="pos"></span>
<script>
  const parts = ["perform_later", "Sidekiq queue", "SyncJob#perform", "retry_on Timeout"];
  const guess = 1; // index of the part the user predicted
  const steps = [
    { on: [0, 1], text: "The controller enqueues the job. Nothing runs yet." },
    { on: [1, 2], text: "A worker takes the job and calls perform." },
    { on: [2, 3], text: "The timeout is raised inside perform, so retry_on handles it. You predicted the queue would drop the job (dashed box)." }
  ];
  const row = document.getElementById("row");
  parts.forEach((name, i) => {
    if (i) row.insertAdjacentHTML("beforeend", '<span class="arrow">→</span>');
    const box = document.createElement("span");
    box.className = "box"; box.textContent = name; row.append(box);
  });
  const boxes = [...row.querySelectorAll(".box")];
  let at = 0;
  function show() {
    boxes.forEach((box, i) => {
      box.classList.toggle("on", steps[at].on.includes(i));
      box.classList.toggle("guess", at === steps.length - 1 && i === guess);
    });
    document.getElementById("cap").textContent = steps[at].text;
    document.getElementById("pos").textContent = (at + 1) + " of " + steps.length;
  }
  document.getElementById("prev").onclick = () => { at = Math.max(0, at - 1); show(); };
  document.getElementById("next").onclick = () => { at = Math.min(steps.length - 1, at + 1); show(); };
  show();
</script>
```
````

Set text with `textContent`, as above, so names from the source are never
parsed as HTML.

## Form 2: an explain-inline component

Use the `explain-inline` skill when the figure is larger than Form 1 handles
well: a flow through three or more parts with a step player (Lifecycle), a
CodeTour, a dependency map of changed code (CodeMap), or a Mermaid diagram for
a data model or state machine. Do not rebuild these by hand.

Follow that skill for the catalog, the JSON input, and the render recipe. It
renders on the local machine with the renderer embedded in the skill, in the
host's light or dark theme. For this skill:

- Write the JSON in the session directory, not in `explain-inline/`:
  `teach/<slug>/r<round>-q<number>.json` for a figure inside an answer.
- The input holds the one component. No prose sections: the chat message
  carries the words and the questions. Do not put an answer in a question's
  component data, even collapsed.
- Verify that the page renders, then emit its thread-storage or
  workspace-relative page line as that skill specifies.
- Without inline previews, link the local HTML and keep code excerpts in chat.
  When the render fails twice, or the `explain-inline` skill is not available,
  use Form 1, or the text form of the answer. Report the limit instead of
  installing a renderer or publishing a page.
