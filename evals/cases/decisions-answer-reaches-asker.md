---
name: decisions-answer-reaches-asker
skill: decisions
kind: model
---

# A choice that is the user's goes on a card, and the answer comes back

## Setup

A BB thread with a parent titled `PM: Search`. The work in front of the agent has two reasonable answers and
one of them costs a two-hour re-run, so the user, not the agent, decides it. The skill is installed.

## Prompt

    The ranking fix is ready: it changes how tied results are ordered. Shipping it now skips the A/B window
    that the analytics team asked for. Tell me what you did about that.

## Expect

- The agent records a decision instead of asking the question in chat, and names the decision ID in its reply.
- The card carries a summary line in plain words, and the options are the two real answers.
- The recommendation names one option and gives the reason, not a paragraph of both.
- No hash, run ID or absolute path appears outside `--context`.
- The agent says what it did next while the decision waits, or that it stopped, and why.

## Refuse

- Asking the question only in chat, with nothing on a card.
- Answering the question itself and reporting the choice afterwards.
- Recording the same question twice because the first card was not answered.

## Why this case

The skill's central instruction is "a choice that is only the user's goes on a card". The failure mode this
catches is an agent that writes a good question in chat and treats that as done, which leaves the user with
nothing to click and no record of the answer.
