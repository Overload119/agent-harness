# The lay-of-the-land overview

The session starts with one chat message that explains the whole subject. Its
prose is ordinary chat text. Its figures are drawn in place, between the prose,
with the `explain-inline` skill. Nothing opens outside the chat, and nothing is
published.

Make every figure with the `explain-inline` skill, and follow that skill for
the catalog, the JSON input, and the render recipe. Do not call an external
generation service, and do not build a separate page.

## What the overview is for

After reading it, the user knows what the parts are, how they connect, and how
one real case moves through them. That is enough to attempt the understanding
task. It is a map, not a reference. Size it to the subject: a 50-line script
needs the model, one map, and one case; a large merge request needs all five
parts below. Keep the read under 10 minutes and leave edge cases to the
questions.

The user waits for this message, so keep it fast. Reading the source and
writing round 1's keys take most of the time; the figures take seconds each.

## The message

The overview is an exact format. Summary rules for ordinary replies do not
apply to it: add no tl;dr, because the mental model is the summary.

````text
**<subject>: lay of the land**

<the mental model, in two to four sentences>

After this session you can: <the understanding task>.

**The parts**

- **<part>**: <what it does, in one line>
- **<part>**: <what it does, in one line>

::inline-vis{source="thread-storage" file="teach/<slug>/overview-map.html"}

**One case, start to end**

<one or two sentences that set up the case, with its real names and values>

::inline-vis{source="thread-storage" file="teach/<slug>/overview-case.html"}

**<What is specific to this subject>**

<a merge request: what changed and why. An error: where it fails and what triggers it. A codebase area: a table of path and responsibility.>

**Terms**

| Term | Meaning |
| --- | --- |
| <word the user may not know> | <one line> |

Read it, then reply `ready`. Ask about anything here first; the questions start after.
````

Rules for the message:

- **It is the last message of its turn.** When a BB turn ends, BB folds every
  earlier message of that turn under "Worked for …". An overview sent before
  the turn's last message disappears from view. Send nothing after it, and send
  it only when no background task of the session is still running: a task that
  reports when it finishes adds a message after the overview.
- **Each page line stands alone**, with an empty line above and below it,
  outside any code fence. When the session directory is in the workspace rather
  than thread storage, use `source="workspace"` with the workspace-relative
  path, as the `explain-inline` skill describes.
- **Name every part before the map shows it.** The list under "The parts" has
  one line for each box in the map, with the same name. A reader who meets a
  box they have not read about cannot place it.
- **Prose stays short**: about 300 words outside the tables. Put detail in the
  figures' captions and in the questions.
- **Organize it around the subskills** in `plan.md`, so each subskill has a
  heading or a figure that a later answer or the map can name.
- **Cite `path:line`** beside claims about the code. Keep excerpts exact.
- **Keep the question cases out.** The walk-through case is different from
  every case that round 1's questions and the understanding task use. Round 1
  is written into `plan.md` before the overview, so check the case against it.
  Teach the model; do not hide a fact to make a question harder.
- **No quiz.** No question, hidden answer, or answer form in a figure. The
  questions happen in the rounds.
- Drop a heading the subject does not need.

## The figures

Use 2 figures for a small subject and 3 for most subjects. Never use more than
4; the fourth is only for a map that had to be split in two. More figures make
a slower and longer message without teaching more. Each figure shows something
the others do not.

| Subject | Figure 1: the map | Figure 2: the case | Figure 3, when it helps |
| --- | --- | --- | --- |
| Codebase area | Lifecycle of the parts; its steps follow the case | CodeTour of the two or three places that decide the case | Mermaid for a state machine or a data model, when the subject has one |
| Merge request | CodeMap with `before` and `after` | Lifecycle of the new behavior on one real input | none; show the lines that matter in a `diff` fenced block in the message |
| Error | Lifecycle of the failing path, with the failing step marked `failure: true` | CodeTour from the trigger to the failing line | none |

When the map is a Lifecycle whose steps already follow the case, do not draw a
second Lifecycle of the same path. Put the figure under "One case, start to
end" and show the code of that case under it.

Write each figure's JSON to the session directory and render it there with the
`explain-inline` recipe. Name the inputs `overview-map.json`,
`overview-case.json`, and `overview-change.json`, and the pages the same with
`.html`. One component per page. Exit code 0 means the page is written and the
static check found nothing. Exit code 4 means the page is written, but a code
line is cut off or a diagram is too wide; see "When a figure cannot be made"
below.

## Sizes that fit the chat column

A figure in chat is about 710 pixels wide. Keep each figure to the sizes in
"Fit the chat" in the `explain-inline` skill. More rules for the map:

- Place connected parts as neighbors. An arrow between parts that are far apart
  crosses other boxes and labels.
- A CodeMap shows an arrow's meaning best after the reader selects a part, so
  say the main path in the prose above it.
- In a CodeTour, `consequence` is plain text. Backticks in it show as
  backticks, so write names there without them. When a line of the excerpt is
  too long, choose the excerpt so that the part that decides fits, or replace a
  part that does not matter with `...`.
- In a Mermaid chart, declare every node with its label before the first arrow.
  A node that an arrow names before its label is declared can show its id in
  place of the label.
- **A subject too large for one figure gets two figures, not smaller labels.**
  Split the map by behavior, such as "how an item is recorded and listed" and
  "how an answer is sent". Give each figure its own title, and show the part
  they share in both. Do not shorten a real name to make it fit.

## When a figure cannot be made

- **The recipe exits with code 1:** read the error, fix the JSON, and render
  again. After a second failure, use the fallback below for that figure.
- **The recipe exits with code 4:** the page is written, and the recipe names
  what does not fit, such as a code line that is too long. This is not a failed
  render. Change the source as the `explain-inline` skill's "When a figure does
  not fit" says (split the figure, shorten a label, or choose the code excerpt)
  and render again. When the second try still exits with code 4, send the page
  that fits best; do not drop the figure.
- **The `explain-inline` skill is not available, or the host has no inline
  previews:** write the figure as a plain `inline-vis` block (Form 1 in
  [visuals.md](visuals.md)) when the host draws those, and say in one line what
  was missing.
- **No page can be drawn at all:** show the map as a short text diagram in a
  fenced `text` block, and the case as a numbered list.

In every case the overview stays in the chat message. Do not fall back to an
external service or to a page outside the chat.

## After the overview is sent

The files stay in the session directory, so a figure can be shown again by
sending its page line again. When a question in the reading phase shows that a
figure is wrong, correct its source, render it under a new file name such as
`overview-map-2.html`, and send the corrected figure in the reply with one line
that says what changed. The new file name makes sure that the host does not
show a remembered copy of the old page.
