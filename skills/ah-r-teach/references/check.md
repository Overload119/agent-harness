# Held-out check, check mode, and re-test

The check shows whether the session worked without relying on the tutor's or
the user's opinion. Its questions come from an author that never saw the
session, and its answers are settled by the source. In the rounds the user
grades themselves, which is fast but easy to pass. The check, check mode, and
the re-test are therefore always typed and graded by the agent, with no spoiler
blocks, whatever mode the rounds used.

## Held-out questions

**Author.** When the harness supports subagents and the current task permits
delegation, start a fresh one in the background during Prepare. Do not assume a
BB child thread and a provider subagent are interchangeable. Give it only:

- the subject and where its source is (the merge request reference, the paths
  and commit, or the error text);
- the understanding task from `plan.md`;
- this brief.

Do not give it the subskills, the overview, the session's questions, or the
conversation.

**Brief for the author.** Read the source itself. Write 8 questions to
`<session directory>/heldout.md`, each on a different case. Each question tests
the understanding task on a concrete case: predict a result, explain why a rule
decides it, or name what breaks. Ask about behavior and reasons, not about
where the code lives: no "which file", "which method", or "which merge request"
questions. State each case in at most four lines, so reading it is quick. Each
can be answered in one to three sentences. No recall trivia and no yes/no
questions. For each question give the answer key and its evidence as
`path:line` at the commit inspected when source is available. For supplied
prose or pseudocode, quote that evidence and state that original lines and
commit are unavailable. Exclude questions whose answers depend on omitted
implementation details; never present an illustrative model as original code.
When code can settle the answer, run it and include the command and its output.
Do not change subject code or live services; write only the assigned heldout.md
and any explicitly assigned isolated evidence artifacts. The session waits for
this file before it shows the user anything, so finish within about 3 minutes:
run code for a key only when the run takes a few seconds, and write no test
files.

The tutor does not open `heldout.md` until the rounds end, so it cannot teach
to the test. Without subagents, write the 5 questions at wrap-up from the
source, on cases the rounds did not use, and record `check-author=same-agent`.

**Choose 5.** The author cannot see the rounds, so on a narrow subject some of
its cases repeat a round's question, and a repeated case tests memory of the
answer the user just opened. A case repeats when it has the same inputs and the
same deciding rule as a round's question. Go through the author's 8 in order
and take the first 5 that do not repeat. When fewer than 5 are left, fill up
with repeated ones, in the author's order. Do not choose by difficulty. Record
in the result line how many of the 5 asked questions repeat a round's case.

**Verify before asking.** Re-read the evidence of each chosen key and re-run
its command. Replace a question whose key fails with the author's next
question, or with a new one when none is left, and count the replacements in
the result line.

**Ask.** Send all 5 questions in ONE message, numbered, as plain text. Use no
spoiler blocks, no hints, and no figure. The message is an exact format:

```text
**Held-out check: 5 questions**
These come from a separate author, and I grade them.

**1.** <the question>

**2.** <the question>

…

Answer each one in a sentence or two, numbered, in one reply.
```

The user answers all of them in one reply. When the reply leaves a question
out, ask once for it; a question still unanswered after that is a miss. Then
grade all 5 in one message, as below. There is no narrower follow-up.

**Pass** is at least 4 of 5. On a fail, name the subskills missed and offer
once to run one more round on them. Do not continue without a yes.

## Grading typed answers

This format grades the held-out check, the re-test, check mode, and a typed
round. One message holds a verdict for every question, in order:

````text
**1. Right.** <one line: the answer, with its evidence link>

**2. Not yet.** <one line: the correct answer>

`<path:first-last>`
```<language, or diff>
<the deciding lines>
```
<at most 3 sentences: the question's case run through those lines>

**3. Partly.** <one line: what was right and what was missing>
<the deciding lines and the case, as for a miss>

**Result: <k> of <n>.**
````

- The verdicts are **Right**, **Partly**, and **Not yet**. Only Right counts
  toward the result.
- Grade strictly. A vague or partly correct answer is not Right. Do not credit
  an insight the user did not express.
- Every Partly and Not yet shows the deciding lines, following "The deciding
  lines" in [visuals.md](visuals.md). One figure may end the message, for the
  miss whose answer has the most shape.
- Grade from the answer keys and their evidence, never from memory. When an
  answer is surprising, re-read the evidence first: the user may be right and
  the key wrong. When the key was wrong, say so, correct it, and credit the
  answer.
- In a typed round only, the first miss of a subskill gets no answer and no
  deciding lines: give one line on what contradicts the user's answer. The
  check and the re-test always give the answer.

## Result line

End the session with this line, on its own line and outside a code block, so
results can be found across threads:

```text
teach-result subject="<short name>" arm=socratic minutes=<n> read=<n> rounds=<n> questions=<n> graded=<self|agent|mixed> check=<k>/5 check-author=<subagent|same-agent> overlap=<n> replaced=<n>
```

- `minutes`: whole minutes from the start timestamp to the end of the last
  round, before the check. Agent preparation time and the reading phase count,
  because the user spends that time too.
- `read`: whole minutes from the first message to the user's `ready`.
- `rounds` and `questions`: the rounds sent and the questions in them, counting
  round 1.
- `graded`: who graded the rounds. `self` when every round used spoiler blocks,
  `agent` when every round was typed, `mixed` otherwise. The check is always
  graded by the agent.
- `overlap`: how many of the 5 asked check questions repeat a case from the
  rounds. 0 is the aim; a higher number means the check result is easier than
  it looks.
- After a re-test, print the line again with `retest=<k>/<n>` appended.

## Check mode

`/r-teach check <subject>` measures a subject the user studied another way,
such as an explainer page alone. It gives the comparison arm for judging
whether the questions add anything to reading a page.

1. Ask what the user studied with and for how many minutes, including any wait
   for the material, when the request does not say.
2. Read the source and produce 5 held-out questions as above. There are no
   rounds, so nothing can repeat: write 5 and use `overlap=0`.
3. Ask them in one message and grade them in one message, as above. Print the
   result line with `arm=<their method>`, for example `arm=static-explainer`,
   `rounds=0`, `questions=0`, and `graded=agent`.

Do not run rounds and do not schedule a re-test in this mode.

## Next-day re-test

Scheduling is optional and requires the user's explicit request for a reminder.
A teaching request alone does not authorize an automation. Use the host's
scheduling skill and current CLI help; select the originating thread, project,
and environment from actual session context. Preserve its execution settings
where supported. Review the requested time and timezone. After an uncertain
creation result, inspect existing automations before retrying. Never report a
reminder as scheduled without a confirmed ID and due time. Provide cancellation
instructions from that same host. No host scheduler: give a manual `/r-teach
retest` reminder instead of inventing a service.

**Retest mode.** Read `plan.md` in the session directory; with no slug, find
the matching session under the recorded thread-storage or project
`.agent-harness/teach/` directory. If several subjects match, ask which one; do
not silently choose an unrelated session. Write one question for each of up to
five subskills, each from a new angle, starting with the subskills that were
shaky. Record any remaining subskill as untested instead of implying full
coverage. Verify each key against the source at the recorded commit first. Send
all of them in ONE message, typed, in the format of the held-out check with the
heading `**Re-test: <n> questions**`. Use no spoiler blocks, no hints, and no
figure: this measures recall without a prompt. The user answers in one reply,
and one message grades them, as in "Grading typed answers". Lower a subskill
that fails. Print the result line with `retest=<k>/<n>`. The user may be away
when the run fires; the questions wait in the thread.
