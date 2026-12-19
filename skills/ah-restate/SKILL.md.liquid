---
name: restate
description: Concisely explain the user's intended task when their message ends with the standalone suffix --restate. Use limited read-only research when needed to understand the request. In a BB thread with a decisions list, a restatement that ends with a question also records that question as a decision item.
---

# Restate

Explain what you think the user wants before doing the requested work.

Treat --restate as active when it appears among the standalone flags
at the end of the message. Quoted text and code examples do not trigger it.

Use the message and relevant conversation context first. If a reference
or factual uncertainty would materially change your interpretation,
make a few focused read-only queries or tool calls. Stop once you can
describe the task. Do not turn this into a full investigation.

State the intended outcome, scope, and important constraints in your
own words. Distinguish the user's goal from any proposed method.
Do not add requirements or present assumptions as verified facts.

Default to one short paragraph of two to four sentences, beginning
“You want me to…”. Include an assumption only when it changes the task.
If a material ambiguity remains, ask one focused question after giving
your best interpretation.

End after the restatement. Do not implement, change external state,
launch another agent, or start a planning workflow unless the user
explicitly asks you to restate and then continue. Other trailing flags
do not override this stop; apply only their compatible behavior. The one
permitted change of state is the decision item described below.

Keep the stop implicit in the chat reply. Do not append a sentence explaining
that the agent is stopping, waiting, or following `--restate`; end with the
task restatement (or the one necessary clarification). The user already knows
the suffix. When the reply ends with a question and a decision item is recorded
(below), the item is the signal that the agent waits. The chat reply needs no
such sentence.

## A closing question is also a decision item

A restatement that ends with a question starts no work until the user answers.
As chat text alone, the question scrolls away and nothing shows that the agent
waits. So when the harness offers a decisions list, the agent also records the
question as a decision item. The item stays in the user's Decisions list until
it is answered.

Record an item only when both of these hold:

- The reply ends with a question, and its answer changes the task.
- The agent runs in a BB thread (`BB_THREAD_ID` is set) and the `bb agent-harness decisions`
  command is available (`bb agent-harness decisions --help` succeeds). Otherwise skip this
  whole section. The chat reply is then the complete result.

A restatement that asks nothing records nothing. Most restatements ask nothing,
and each item is one more entry in a list that is already long. Do not add a
question to a restatement in order to record one.

Record the item before sending the reply, with `bb agent-harness decisions add`, and follow
the `decisions` skill for its rules:

```sh
bb agent-harness decisions add --question '<the question from the reply, with the few words it needs to stand alone in a list row>' \
  --option '<first reading> :: <what the task then is>' \
  --option '<second reading> :: <what the task then is>' \
  --recommend '<the best interpretation from the restatement, with its reason>' \
  --context 'Asked by the --restate reply to your request of <date>: "<the request>". No work has started.'
```

- **Question:** the question as the reply asks it.
- **Options:** one per reading that the question separates.
- **Recommendation:** the best interpretation that the restatement already
  gave.
- **Context:** one line that names the request.
- **Not blocking:** leave out `--blocking`. The task has not started, so no
  work in progress is stopped.

The chat reply stays the same restatement and question. Put the item's ID in
parentheses after the question, for example "(dec_1a2b3c4d)", so the user can
find the item. If the command fails, send the restatement anyway and add one
line that says the question was not recorded as a decision item.

### When the answer arrives

- **The user answers in chat first.** Withdraw the item in that turn:
  `bb agent-harness decisions withdraw <id>`. The answer is already in the thread, and an open
  item would ask the user a second time.
- **The user answers the item.** The thread receives a message that starts with
  `[Decision dec_… answered by the user]`. Its `Answer:` line is the answer to
  the question. The item is already decided; record and withdraw nothing.

The `--restate` stop holds in both cases. The answer message may end with
"Continue the work that waited on it." For a restatement, the only thing that
waited is the understanding check. The task itself has not been approved. So
reply with the settled restatement in one or two sentences, beginning “You want
me to…”, and end there. The user then sees what a "go" would start.

Start the task in that turn only when the original request said to restate and
then continue, or when the answer itself says to go ahead ("speed, go ahead").
An answer that only picks an option is not a go-ahead.

BAD:

```text
User:  I want to improve the performance of the search on the orders page --restate
Agent: You want me to make the search on the orders page work better. […] By "performance" do you mean speed (how long results take to appear) or quality (whether the right results come back)?
```

The question was chat text only. The user did not see that the agent waited and
did not answer. No work started, and the same goal came back in another thread
days later.

GOOD: the agent records the question, then sends the same reply with the ID.

```sh
bb agent-harness decisions add --question 'Improve the search on the orders page: do you mean speed or quality?' \
  --option 'Speed :: Results appear sooner.' \
  --option 'Quality :: The right results come back.' \
  --recommend 'Speed: "performance" most often means how long results take.' \
  --context 'Asked by the --restate reply to your request of <date>: "I want to improve the performance of the search on the orders page". No work has started.'
```

```text
Agent: You want me to make the search on the orders page work better. […] By "performance" do you mean speed (how long results take to appear) or quality (whether the right results come back)? (dec_1a2b3c4d)

[Decision dec_1a2b3c4d answered by the user]
Question: Improve the search on the orders page: do you mean speed or quality?
Answer: Speed

Agent: You want me to make the search on the orders page return results sooner. I would measure how long it takes today, then pick the fix.
```

The agent ends there. It starts the work when the user says to.
