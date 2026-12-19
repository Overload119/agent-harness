---
name: be-ambitious
description: >
  Turn a task or prompt into a deeper version of itself, not a bigger one.
  First research the task and the user, then say what a top professional in
  the field would do that the user isn't asking for, the rawest source
  material they would start from, the specific methods and tools they would
  use, and what (other than the user or the model) would show the result is
  right. Then question the user in rounds until nothing is assumed, and only
  then rewrite the prompt to ask for exactly that. USE WHEN: /be-ambitious,
  "be ambitious", "make this prompt deeper", "what would an expert do here",
  "raise the bar on this task", "rewrite my prompt like a pro would ask it".
  NOT FOR: expanding scope, adding features, or general prompt polishing for
  tone or length.
---

# Be ambitious

Hold every run of this skill to two standards: the result should be the best
this user has seen for this kind of task, and the agent asks as many questions
as it needs until it is 99.9% sure it has the context to reach that bar.

The questioning method below is adapted from Matt Pocock's `grilling` skill.

## Input

The task is whatever follows `/be-ambitious`. If nothing follows, use the
user's most recent request in this conversation. If there is none, ask for the
task in one line and stop.

## Deeper, not bigger

Keep the user's goal and scope. Depth means a higher standard for the same
outcome: better sources, sharper methods, real verification. Do not add
deliverables, features, or side quests. If a suggestion would make the job
larger rather than better, drop it. The same rule applies to questions: ask
about the standard for this outcome, not about more outcomes.

## What the two standards mean here

- **The bar is specific to this user and this task.** "The best result this
  user has seen" is not a property a prompt can ask for by name. Find out what
  it means here: which result would surprise this user, what they have seen
  before that fell short, and what they would show to someone else. Write that
  into the rewritten prompt as a named standard. Do not paste superlatives into
  the rewritten prompt; they do not change what gets made.
- **Efficiency means the user's time.** Look up every fact yourself. Ask only
  what only the user can answer, and only when the answer would change the
  rewritten prompt.
- **99.9% sure means nothing is assumed.** Before the rewrite, every choice the
  prompt relies on is either something the user said or something you looked
  up. If you would have to guess, you are not done asking.

## Steps

### 1. Research before asking

Do this first, read-only, and keep it short: minutes, not an investigation. Use
what the harness offers; skip a source that is not there.

- **The task.** Read the real thing it is about: the code and its callers, the
  merge or pull request, the document, the data, the earlier attempt. Find the
  earlier work on the same subject and what happened to it.
- **The user.** Learn what they are working toward and how they like work done,
  from sources such as: this conversation, the project's instruction files,
  saved memory or notes, the user's stated goals, their past requests on this
  subject, and their own writing or decisions that show their taste. Look for
  the standard they hold, the audience they serve, and the mistakes they have
  already corrected.

Finding facts is your job, never the user's. Do not ask the user anything you
could look up. When a fact takes real searching and the harness has sub-agents,
send one to find it and keep going; only the questions that depend on that fact
wait for it.

### 2. Draft the four answers

Name the field first (e.g. "investigative journalism", "SRE incident response",
"clinical pharmacology"), then answer the four questions for that field, using
what the research found. Be concrete: name the actual thing, not the category.

1. **What a top professional would do that wasn't asked for.** The two or three
   moves that separate expert work from competent work here, such as stating
   the decision the work serves, checking base rates, reproducing before
   fixing, or writing the counter-argument.
2. **The rawest material.** The primary sources they would start from instead
   of summaries: the dataset, not the chart; the filing, not the article; the
   logs and the code, not the bug report; the paper's methods section, not the
   abstract. Say where it lives if you know.
3. **Specific methods and tools.** Named techniques, instruments, libraries,
   commands, or frameworks, and why each fits this task.
4. **What, other than the user or the model, would show it is right.** An
   external check: a test suite or benchmark, a reproduction, ground-truth
   data, a known answer to compare against, a measurement, a domain expert or
   reviewer, a real user's behavior. Say what result would count as a pass and
   what would count as a failure.

   Never propose that someone outside the work tries an unfinished change.
   Customers and outside users will not test on a development machine, a
   preview link, or a staging site, so a check that depends on it never runs.
   "A real user's behavior" means evidence from real use: production data and
   logs before the change, and the same measures after release. A check by a
   person is the user's own review, or a reviewer who already reviews this kind
   of work.

If you don't know something in the field well enough to answer, say so rather
than inventing a source or tool.

### 3. Question the user in rounds

Show the four draft answers in a few lines each, then ask. Do not write the
rewritten prompt yet.

Treat the open choices as a tree: each decision leads to the decisions that
depend on it. The questions you can ask now are the ones whose answers do not
depend on another question that is still open. Ask all of those in one round,
then wait for the answers. A question that depends on an answer you have not
heard belongs to a later round.

The first round usually covers the roots:

- the decision or outcome this work serves, and who will use the result;
- what would make the result impressive to this user (the bar above);
- which of the four draft answers the user accepts, and which they would
  change;
- constraints that only the user knows: deadline, budget, what must not change,
  what they have already ruled out.

Format every round the same way:

```text
**Q1. <short title>.** <the question, with the choices when there are any>
Recommended: <your answer, and the one fact from your research behind it>

**Q2. <short title>.** <the question>
Recommended: <your answer>
```

- Number the questions so the user can answer "1 yes, 2 no, because …".
- Give a recommended answer for every question, and word the question so that
  "yes" accepts it. A question with no recommendation means the research is not
  done.
- After each round, the answers settle some decisions and open the ones that
  depended on them. Work out the new set and ask the next round.
- Do not cap the number of rounds or questions. Stop when there is nothing left
  to ask: every branch has been visited and nothing is silently assumed. A
  simple task may need one round of two questions. Do not pad a round to look
  thorough.

### 4. Confirm, then rewrite

When no question is left, state the shared understanding in a short list: each
decision, and whether the user said it or you looked it up. Ask the user to
confirm it. Do not write the rewritten prompt until they do.

Then write the rewritten prompt in a single fenced block the user can copy. It
should ask for exactly what was agreed: start from the raw material, use the
named methods, meet the named bar, and end with the external check and its pass
criterion. Put in the context about the user that the research and the answers
produced, so the prompt works for an agent that has seen none of this
conversation. Keep it about as long as it needs to be, and in the user's voice.

Stop after the rewrite. Offer in one line to run it now; don't start the task
unless the user says so.
