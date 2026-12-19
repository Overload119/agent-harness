---
name: r-teach
description: Teach the user one subject fast, for one pull request, one error, or one area of a codebase. First send a visual overview of the whole subject in chat, with figures drawn in place, then ask rounds of about five questions, each with its answer behind a "Show answer" button where the host supports it, and finish with a typed check. Use for "teach me", "quiz me on", "help me understand X by asking me questions", `/r-teach <subject>`, `/r-teach check <subject>`, and `/r-teach retest`. For an explanation without questions use explain-inline, and answer a one-off "what is X" question directly.
---

# Teach

Bring the user to the point where they can do a real task with the subject on
their own, in the fewest turns. A session has three phases. First the user
reads the **lay of the land**: one chat message that explains the whole
subject, with its figures drawn in place. Then come the **rounds**: each round
is one message with about five questions. The user predicts each answer, opens
it, and replies once for the whole round. Last is the **held-out check**: typed
answers that the agent grades.

Teaching is read-only. It does not authorize changes to the subject's code,
comments on a pull request, or production commands. Run only read-only
commands or isolated tests that do not mutate live services. Creating session
artifacts is allowed. Publishing, scheduling, or changing settings requires an
explicit request; loading this skill does not authorize it.

## The last message of a turn is the one the user reads

When a BB turn ends, BB folds every message of that turn except the last one
under "Worked for …". The user then sees only the last message. So each message
the user must act on is the last message of its turn: the overview, every
round, the held-out check, and every grading message.

- Send progress notes before such a message, never after it.
- A background task that reports to the thread when it finishes gives the agent
  one more message in the same turn, and that message pushes the earlier one
  out of view. Do not send a message the user must act on while such a task is
  still running. Wait for it first.

## Guard

A one-off question ("explain X", "what does this do") gets a normal answer, not
a session. When the intent is unclear, ask one short question: "Quick answer,
or should I teach it with questions?"

## Modes

- `<subject>`: the full session below.
- `check <subject>`: only the held-out check, for a subject the user studied
  another way. Read [references/check.md](references/check.md).
- `retest`: the next-day re-test. Read
  [references/check.md](references/check.md).

## Prepare

Do all of this before the first message. Keep it fast: the user is waiting. The
overview is the first thing the user gets. Round 1 is planned before it, so
that the overview can stay clear of the cases the questions use.

1. Record the start with `date +%s`. Create the session directory
   `$BB_THREAD_STORAGE/teach/<slug>/` when the host supplies thread storage;
   otherwise use `.agent-harness/teach/<slug>/` in the active checkout. Record
   its absolute path, subject, and inspected commit for later resumption.
2. Read the subject itself, not a summary of it. If the user supplied only
   prose or pseudocode, name that as the source. Do not invent original code,
   commits, or source lines. Label any executable model as illustrative and
   exclude questions whose answers depend on missing implementation details.

   | Subject | Read | Example understanding task |
   | --- | --- | --- |
   | Pull request | Description, diff, and discussions (use the repository's code-hosting tools, such as `gh`); the changed files at base and head; callers of changed symbols; tests | "Say what breaks if this hunk is reverted, and name one case the change does not cover." |
   | Error | The exact error and stack; the code at each frame the user owns; recent changes to those lines; a reproduction when it is cheap and safe | "Name the cause and the condition that triggers it, and predict what the fix changes." |
   | Codebase area | Entry points, callers, data model, tests, and `git log` for the files | "Take <a realistic case> and say what the code does with it, which rule decides that, and what else that rule affects." |

3. Start `plan.md` in the session directory with:
   - The **understanding task**: one concrete thing the user must be able to do
     when the session ends. It is a task, not "understands X".
   - 3 to 6 **subskills** the task needs. Fewer for a narrow subject.

   The task and the subskills are about the logic, as defined in [Test the
   logic](#test-the-logic). Do not make "knows which pull request or file owns
   a rule" a subskill.
4. Prepare independent held-out questions when authorized delegation is
   available, following [references/check.md](references/check.md). Start the
   author now, so that it works while steps 5 to 8 run. Do not read its output
   until the rounds end.
5. Write round 1 into `plan.md`, following [Rounds](#rounds): each question
   with its **answer key** and **evidence**, which is `path:line` at the commit
   inspected, or a discussion link. When code can settle the answer (a test, a
   short script, a console call) and the run takes a few seconds, run it and
   store the command and its output in the key.
6. Write and render the figures of the overview, following
   [references/overview.md](references/overview.md).
7. Run `bb agent-harness spoiler check` and record the results in `plan.md`:
   - Exit code 0 means the answers can go behind "Show answer" buttons. Any
     other result, including a missing `bb` command or a host without the Agent
     Harness plugin, means every round is a typed round; see [Typed
     rounds](#typed-rounds).
   - The output line `pages: yes` means an answer can also hold a figure; see
     [Figures inside answers](#figures-inside-answers). Without that exact
     line, no answer gets a figure: every answer uses the text form.
   - The output line `marks: yes` means a round can end with the marks line, so
     the user answers with buttons; see [Rounds](#rounds). Without that exact
     line, every round ends with the typed-reply line.
8. Write, render, and check round 1's figures, following [Figures inside
   answers](#figures-inside-answers). The held-out author is usually still
   running during this, so it costs the user little, and round 1 can then go
   out soon after `ready`.
9. Make sure the held-out author has finished. When it is still running, wait
   for it, at most 2 minutes. When it is still running after that, stop it and
   record `check-author=same-agent` in `plan.md`; the check questions are then
   written at wrap-up. A harness that cannot stop the task waits for it.
10. Send the overview message in the format of
    [references/overview.md](references/overview.md), and stop. It is the last
    message of this turn; see [The last message of a turn is the one the user
    reads](#the-last-message-of-a-turn-is-the-one-the-user-reads).

## Reading phase

Until the user says `ready`, this is explanation, not quizzing. Answer
questions about the overview directly and briefly, with evidence. When an
answer shows that the overview is wrong or unclear, say what the correction is;
when a figure is wrong, send the corrected figure in the same reply, as "After
the overview is sent" in [references/overview.md](references/overview.md)
describes. End each reply of this phase with: "Reply `ready` when you want the
questions."

Record the time of `ready`: the reading minutes go in the result line. Then
send round 1. Its keys and figures are ready from Prepare; read the deciding
lines from the source again for the message.

## Test the logic

Every question, in the rounds, the held-out check, and the re-test, tests the
logic of the subject: what happens in a concrete case, which rule decides it,
why the rule is that way, and what it costs or breaks. The user answers in
terms of behavior and reasons.

Do not ask where the code lives. "Which pull request owns this?", "Which file
would you open first?", and "Which method decides this?" test navigation, and
the user can look those up in seconds. Names and paths belong in the answer
key, the evidence, and the answer, not in what the user must produce.

- BAD: "You need to change when the daily release runs. Which PR's code owns
  it, and which file would you open first?"
- GOOD: "A job writes the order, then its email request times out. The job
  retries. Does it create another order or send another email, and why?"

The one exception is a session where the user asked to learn where things live
("teach me where X is handled").

Prefer questions that make the user predict the outcome of a concrete input or
change, explain why a rule exists, find the flaw in a plausible but wrong
claim, apply the idea to a new case, or connect two parts. Avoid recall trivia
(names, counts, file paths) and yes/no questions. Ask about cases the overview
does not walk through: a question the user can answer by finding a sentence in
the overview tests reading, not understanding.

## Rounds

A round is ONE message that holds several questions. Each question is plain
chat text, and its answer sits directly under it in a spoiler block, which BB
draws as a "Show answer" button (see the `spoiler` skill). The user predicts,
clicks, and compares, with no turn from the agent. Then the user answers once
for the whole round: they mark each opened answer **Got it** or **Missed** and
press **Send**, with no typing, or they type a reply.

The round message is an exact format. Summary rules for ordinary replies do not
apply to it: add no tl;dr, no hints, no example answers, and no offers. Do not
use a multiple-choice tool: choosing an option is easier than producing the
answer, and it hides the reasoning.

````text
<the map, from round 2 on>

**Round 2 of at most 3**

**1 · <subskill>**

<the question>

~~~spoiler
<the answer, in one to three plain sentences>

`<path:first-last>`
```<language, or diff>
<the deciding lines, copied from the source>
```
<at most 3 sentences: the question's case run through those lines>
~~~

**2 · <subskill>**

<a question whose answer has shape>

~~~spoiler
<the answer, in one to three plain sentences>

::inline-vis{source="thread-storage" file="teach/<slug>/r2-q2.html"}

<the deciding lines, as in question 1, unless the figure itself shows them>
~~~

::spoiler-marks{round="2"}

Predict each answer before you open it. Then mark each one **Got it** or **Missed** and press **Send**. Or reply in chat: the numbers you missed or were unsure of, or `all right`, and where your reasoning differed if you want it checked.
````

Rules for a round:

- **Layout.** Leave an empty line between the numbered label and the question,
  and around every spoiler block. Without the empty line the label and the
  question run together as one line.
- **Size.** About 5 questions. Use fewer when fewer subskills remain or the
  subject is narrow; never more than 6. Number the questions from 1 in every
  round, so "missed 2 and 4" has one meaning.
- **The spoiler block.** Open and close it with three tildes (`~~~spoiler`,
  `~~~`), so the code block inside keeps its ordinary backticks. It holds one
  of two forms. The **text form**, for a single fact, is the answer, the
  deciding lines, and the case run through them; see "The deciding lines" in
  [references/visuals.md](references/visuals.md). The **figure form**, for an
  answer that has shape, is the answer and then one figure; see [Figures inside
  answers](#figures-inside-answers). The `spoiler` skill has the full syntax
  and limits.
- **The marks line.** `::spoiler-marks{round="<number>"}` stands alone after
  the last spoiler block, with an empty line above and below it. BB then shows
  **Got it** and **Missed** under each opened answer and one **Send** button;
  Send posts the marks as one user message. Write the line once and nothing per
  question: BB numbers the spoiler blocks in order, so each question has
  exactly one spoiler block and the message has no other spoiler block. Use the
  line only when the spoiler check printed `marks: yes` (Prepare, step 7).
  Without it, leave the line out and end the round with: "Predict each answer
  before you open it. Then reply once: the numbers you missed or were unsure
  of, or `all right`. Say where your reasoning differed if you want it
  checked."
- **Never print an answer in the open.** Outside a spoiler block, a round
  message holds only questions. No answer, key, or hint may appear in the
  question text, the subskill label, a figure outside a spoiler block, or the
  closing line.
- **Questions stand alone.** No question may give away another question's
  answer, in its wording or in the case it sets up. No question may need an
  earlier answer to be understood. The same holds for every answer and its
  figure: the user opens the answers one at a time, so a figure under question
  2 that also shows the rule question 4 asks about gives question 4 away.
  Before sending, check each question's text, each answer, and each figure's
  labels, captions, and code against the other keys. Cut the part that leaks,
  or draw a narrower figure.
- **Keys first.** Every question in the round has its answer key and evidence
  in `plan.md` before the round is sent; see [Grade from
  evidence](#grade-from-evidence).

### Figures inside answers

An answer that has shape is easier to take in as a picture than as a paragraph.
Shape means a flow through several parts, an order of events, a before and
after, a state change, or a data shape. Such an answer uses the figure form. A
single fact (a value, a yes or no with its reason, one rule) keeps the text
form.

The figure form, inside the spoiler block, in this order:

1. The answer in one to three plain sentences. It is ordinary Markdown above
   the figure, so the user has the answer even when the figure fails to load.
2. One figure: the page line for a page rendered with the `explain-inline`
   skill, on its own line with an empty line above and below it. The figure
   shows the answer with the real names from the source.
3. The deciding lines, as in the text form. Leave them out when the figure is a
   CodeTour: it already shows the lines, with their path.

Rules:

- **Use only when it works.** Figures need the line `pages: yes` from the
  spoiler check (Prepare, step 7). Without it, use the text form for every
  answer. A page line in a host that cannot draw it shows as plain text.
- **Make it with the `explain-inline` skill.** Write the JSON to
  `$BB_THREAD_STORAGE/teach/<slug>/r<round>-q<number>.json` and render the page
  beside it. Use one component per figure. "Figures inside an answer" in
  [references/visuals.md](references/visuals.md) says which component fits
  which shape, and how large it may be.
- **At most 3 figures in a round.** Round 1's figures are made in Prepare. In
  later rounds the user waits for them. When more than 3 answers have shape,
  give the figures to the weakest subskills and use the text form for the rest.
- **Check every figure before sending the round.** Run one command with the
  round's page files:

  ```bash
  bb agent-harness spoiler check teach/<slug>/r1-q2.html teach/<slug>/r1-q4.html
  ```

  It reads each page the way an opened answer does and prints `page ok:` or
  `page failed:` for each. Send a page line only for a page that printed `page
  ok:`. For a failed page, fix the cause and render once more; when it fails
  again, or the render itself fails twice, use the text form for that answer.
  When the command prints no `page` line at all, use the text form for every
  answer.
- **Keep each figure to its own question.** See "Questions stand alone" above.

### Round 1: placement

Round 1 finds what the overview already taught, so later rounds spend time only
on what did not stick. Ask about 5 questions that run from easy to hard and
cover different subskills. Say in one line above the round that this round
places the user and that later rounds cover only what is not solid yet.

### Reading the user's reply

The user grades themselves against the opened answers. The reply comes from the
Send button or is typed.

**A reply from the Send button** has this form:

```text
Round 2 marks: got it 1, 3; missed 2; not marked 4, 5.
```

- A number under `got it` is a right answer. Its subskill becomes **solid**
  under the same conditions as a question that a typed reply does not mention.
- A number under `missed` makes its subskill **shaky**.
- A number under `not marked` is **not tested**: the user did not open that
  answer or did not judge it. Never count it as right. Its subskill keeps the
  state it had before the round, and the next round asks about it again like a
  subskill not tested yet. Do not ask the user why it has no mark.
- `none` after a word means that no question has that mark.

**A typed reply** is read as follows. Only here does a question that the reply
leaves out count as right:

- A question the user names as missed, wrong, or unsure makes its subskill
  **shaky**.
- A question the reply does not mention counts as right, and its subskill
  becomes **solid** when this was its first question, or when it was a new
  question on a subskill that was shaky.
- `all right` or an equal phrase makes every subskill in the round solid.
- When the user describes their reasoning, compare it with the key. Re-read the
  evidence first: the user may be right and the key wrong. When the key was
  wrong, say so, correct `plan.md`, and credit the answer. When the reasoning
  has a gap the user did not see, say what the gap is in at most 3 sentences
  and mark the subskill shaky.
- A reply that is unclear about which questions were missed gets one short
  question, not a guess.

Do not flatter. "2 and 4 are shaky; both turn on when the retry counter resets"
is better than "Great work!".

### The message after a reply

One message holds, in this order:

1. A response to anything the user asked or described, when there is any. Do
   not repeat an answer that the spoiler already showed.
2. At most one figure in the open, for a missed question whose answer has shape
   and whose spoiler block held no figure; see [Visuals](#visuals). A miss
   whose answer already showed a figure gets no second one.
3. The map:

   ```text
   <subject, in a few words>
   ✓ how the job is enqueued      solid
   ~ retry and failure path       shaky   ← next
   · what the migration changes   not tested
   ```

   Keep every line of the map under 70 characters. A longer line is cut off in
   chat. Put anything else, such as a part of the overview to re-read, in a
   list under the map.

4. The next round, or the wrap-up when the rounds are over.

Parts 1 and 2 are about the questions the user just saw. They must not state
the answer to a question in the round that follows in the same message. A
missed subskill gets a new question right below, so write that question first,
and then check that the response and the figure do not answer it.

### Rounds 2 and 3

Build each later round from the subskills that are not solid: one question per
shaky subskill, from a different angle than the question that was missed, and
one per subskill not tested yet. A subskill that was shaky becomes solid only
through a right answer on a later question about it. When the user got four or
more of the last round right, make the questions harder: two-step cases, edge
cases, or a plausible wrong claim to refute.

**Cap:** at most 3 rounds and 15 questions before the held-out check. Stop
earlier when every subskill is solid; that can be after round 1. When the cap
arrives with shaky subskills left, list under the map the heading or the figure
of the overview that covers each one, and go to the wrap-up.

## Typed rounds

A typed round has the same questions with no spoiler blocks. The user answers
all of them in one reply, and the agent grades them. It is slower and stricter:
the agent catches a vague answer that the user would have passed.

A typed round has no marks line, and neither have the held-out check and the
re-test: the agent grades those, so there is nothing for the user to mark.

Use typed rounds when the spoiler check failed or could not run (outside BB, or
a BB without the Agent Harness plugin, where a spoiler block would show its
answer in view), and when the user says `typed`. The word `spoilers` returns to
self-checked rounds when the check passes. Never fall back to printing the
answers in the open.

- End a typed round with: "Answer each one in a sentence or two, numbered, in
  one reply."
- Grade every answer in one message, in the format of "Grading typed answers"
  in [references/check.md](references/check.md). A vague or partly correct
  answer is not correct, and an insight the user did not express earns no
  credit.
- On the first miss of a subskill, do not give the answer. Say in one line what
  contradicts the user's answer, and put a narrower question on that subskill
  in the next round. On the second miss, give the answer with the deciding
  lines.
- Then show the map and the next round, as after any reply.

## Grade from evidence

Write each question's answer key and its evidence into `plan.md` before the
round is sent, including for questions invented during the session. Write the
spoiler from the key, and read the deciding lines from the source again for
that message. Between rounds, write to `plan.md` only for questions that are
new; keep the running log in the conversation and append it once at wrap-up, so
each turn stays fast.

Never grade from memory. When an answer or a described reasoning is surprising,
re-read the evidence before judging.

## Visuals

The answer is the "observe" step, so it shows the real thing: real names, real
paths, the actual order of events. Read
[references/visuals.md](references/visuals.md) before the first round. In
short:

- Every answer the user sees comes with the **deciding lines**: the exact lines
  of code that produce the answer, as a diff when the pull request changed
  them. In a round they are inside the spoiler block. In the held-out check and
  the re-test they follow each miss; in a typed round they follow the second
  miss of a subskill. A `path:line` citation alone is not enough, because the
  user cannot read the lines from a number.
- In a round, a figure that shows an answer goes inside that answer's spoiler
  block, under the answer sentences; see [Figures inside
  answers](#figures-inside-answers). A CodeTour figure takes the place of the
  deciding lines block.
- In a graded message (a typed round, the held-out check, the re-test) there is
  no spoiler block. One figure may end the message, for the miss whose answer
  has shape.
- A question may carry a figure with the asked-for part blank. That figure must
  not contain the answer to any question in the round, including in its HTML
  source.
- At most one figure in the open per message, and at most 3 inside the answers
  of a round. A page in chat cannot send the user's answer to the thread; the
  user answers in chat.

## Wrap up

1. Run the held-out check in [references/check.md](references/check.md).
2. Record the end time and append the session log to `plan.md`: each round, its
   questions and subskills, and the result of each question.
3. Show the final map and the one to three weakest points, each with its
   evidence link.
4. Offer a next-day re-test. Schedule it only if the user explicitly requests a
   reminder and the host supports it; otherwise explain `/r-teach retest`.
5. Print the result line from [references/check.md](references/check.md).

## What the user can say at any time

- `typed` / `spoilers`: switch between typed rounds and self-checked rounds,
  from the next round on.
- `just tell me`: in a typed round, give the answers to the questions not
  answered yet, with their deciding lines, and mark those subskills shaky.
- `skip <number>`: leave that question's subskill; the held-out check still
  covers it.
- `overview`: show the map figure of the overview again, by sending its page
  line, and say that the whole overview is the first message of the session.
- `map`: show the map.
- `harder` / `easier`: change the difficulty of the next round.
- `wrap up`: go to the held-out check now.
- `no retest`: do not schedule the next-day re-test.
