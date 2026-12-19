---
name: spoiler
description: Hide part of a BB chat reply behind a "Show answer" button that the user clicks to open, with no second turn, and let the user mark each opened answer "Got it" or "Missed" and send all marks with one button. Use when a reply holds something the user should try to predict or recall before reading it, such as the answer to a quiz or practice question, a hint, or a solution. Requires the agent-harness BB plugin. Not for secrets, and not for folding away long output.
---

# Spoiler blocks

A spoiler block is a fenced block with the language `spoiler`. The Agent
Harness BB plugin draws it as a button. The content appears below the button
when the user clicks it, and the user needs no reply from the agent to see it.

## Syntax

Open and close the block with three tildes. The content is Markdown.

````text
**Q1.** A sync job times out on its third attempt. What happens to it?

~~~spoiler
The job is dropped, and the error goes to the error tracker. Nothing retries it.

`app/jobs/sync_job.rb:4-7`
```ruby
retry_on Net::ReadTimeout, wait: 30.seconds, attempts: 3 do |job, error|
  ErrorTracker.capture(error, extra: { account_id: job.arguments.first })
end
```
`attempts: 3` counts the first run, so the third timeout is the last one.
~~~
````

- Tildes on the outside let the content hold ordinary backtick code blocks,
  including `diff` blocks, with no fence counting.
- The button says **Show answer**. For another text, make the first line of the
  block `label: <text>`, at most 60 characters, for example
  `label: Show the hint`. That line is not shown as content.
- The content can hold paragraphs, lists, tables, inline code, links, and
  fenced code blocks. It can also hold figures; see the next section. It cannot
  hold another spoiler block or any other `::` directive: those show as plain
  text inside a spoiler.
- Put the question, or whatever the user must read first, outside the block.

## A figure inside the block

The content can hold a page line, on its own line with an empty line above and
below it. When the user opens the block, the plugin draws that page in place,
between the text around it, in BB's light or dark theme:

````text
~~~spoiler
The job runs three times, then the `retry_on` block reports the error.

::inline-vis{source="thread-storage" file="explain-inline/retry-flow.html"}

The third timeout is the last one.
~~~
````

- The page is an HTML file in the storage of the thread that writes the message
  (`$BB_THREAD_STORAGE`). The `explain-inline` skill renders such a page. Only
  `source="thread-storage"` works; a workspace file is refused.
- The path is relative to thread storage. Each part may use only letters,
  digits, `.`, `_` and `-`, and the file must end in `.html`. A page may be at
  most 1,000,000 bytes.
- A small page can also be written in place, as an `inline-vis` block fenced
  with backticks inside the tilde block.
- A closed block loads nothing: no frame exists and no file is read until the
  click. The file is read when the user opens the block, so do not delete or
  overwrite it after sending the message.
- Write the words that matter as text above the page line. When the file cannot
  be read, the user sees one red line that names the file and the cause, with a
  Retry button, in place of the figure.
- Before sending, check the pages with the command in the last section.

## Marks: "Got it", "Missed", and one Send

A message whose spoiler blocks are the answers to a set of questions can let
the user grade themselves with buttons. Add one marks line after the last
block, on its own line with an empty line above and below it:

````text
**1.** <question>

~~~spoiler
<answer>
~~~

**2.** <question>

~~~spoiler
<answer>
~~~

::spoiler-marks{round="2"}
````

- Under each answer that the user has opened, the plugin shows **Got it** and
  **Missed**. A closed answer has no mark buttons, so the user cannot mark an
  answer they have not seen. A mark can change until the user sends.
- The marks line becomes a box with a **Send** button and the exact text it
  will send. Send posts one ordinary user message in the thread, and that
  message starts the agent's next turn like a typed reply:

  ```text
  Round 2 marks: got it 1, 3; missed 2; not marked 4, 5.
  ```

  The numbers are the positions of the spoiler blocks in the message: the first
  block is 1. Write nothing per block. An answer the user did not mark is named
  under `not marked`; do not count it as right.
- `round` is optional and takes a number from 1 to 99. Without it the text
  starts with `Marks:`.
- Send works once. After it, the box shows what was sent and the marks cannot
  change, also after a reload of the window or of the plugin.
- When the user replies in chat before they press Send, the box says that the
  message was answered in chat, and nothing more can be sent from it. So the
  agent gets one result for a message, typed or sent.
- Use one marks line per message, and no spoiler block in that message that is
  not an answer: every block gets mark buttons and a number.
- A message without a marks line has plain spoiler blocks.
- The marks need the line `marks: yes` from the check below. Without it, leave
  the marks line out and ask the user to reply in chat.

## Before the first block in a session

Run `bb agent-harness spoiler check`. Exit code 0 means the plugin is running
and BB draws spoiler blocks. When the command fails or does not exist, the
plugin is not running, and BB shows a spoiler block as an ordinary code block
with its content in view. In that case do not write spoiler blocks: keep the
content for a later message.

The output also says whether figures and marks work:

```text
spoiler: running
pages: yes
marks: yes
```

Without the line `pages: yes`, a page line inside a spoiler shows as plain
text. Do not put figures in spoiler blocks then.

Without the exact line `marks: yes`, a marks line cannot send its reply from
this thread; the line then reads `marks: no (<reason>)`. Do not write a marks
line then.

Before sending a message whose blocks hold page lines, name the page files:

```bash
bb agent-harness spoiler check explain-inline/retry-flow.html explain-inline/states.html
```

The command reads each file from the calling thread's storage, the way an
opened block does, and prints `page ok: <file>` or
`page failed: <file>: <cause>` for each. It exits 0 only when every page can be
read. Send a page line only for a page that printed `page ok:`.
`--thread <thread-id>` reads another thread's storage.

## What the user gets

- A closed block puts none of its content on the page. The user cannot read it,
  select it, or find it with the browser's find.
- A click, or Enter or Space when the button has keyboard focus, opens the
  block. A second click closes it. Each block opens on its own.
- An open block stays open while the BB window stays loaded. A reload closes
  every block.
- A block that is still being written is already closed. Its figures are drawn
  once the block is complete.
- A figure has no border, BB's colors, and is as tall as its content up to
  2000px. Its controls work inside the block.

## Limits

- The content is part of the message text. `bb thread log`, the copy-message
  action, and other agents that read the thread see it. Do not use a spoiler to
  keep something from the user or from another agent.
- Only assistant messages draw spoiler blocks. In a user message, a file
  preview, or a plain terminal session, the block is a code block.
- Opening a block sends nothing to the thread. The agent does not learn whether
  the user opened a block. Add a marks line, or ask the user to say what they
  found.
- The marks are the user's own judgment of their prediction. Nothing checks
  them.
