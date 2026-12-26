# Skill evals

Each skill in `skills/ah-<name>/` tells an agent how to behave. A test can check the file; only a model turn
can check the behaviour. This folder holds the behaviour checks, one file per case, so a change to a skill
can be judged on what an agent actually does with it.

Two kinds of case, kept apart on purpose:

- **Deterministic** (`kind: deterministic`) — no model. The skill's own contract: every block kind and flag it
  names exists in the code, every reference it links exists, no personal path, the frontmatter name is the one
  the plugin exports. These run in `bun test` today (see `plugin/decisions/card-blocks.test.tsx` and
  `test/plugin/distribution.test.ts`); a case file here records *which* invariant it pins, so the two do not
  drift apart.
- **Model** (`kind: model`) — one prompt, run against a provider, judged against a rubric written before the
  run. Slow and costly, so they never run in `test:all`; they run when a skill changes or before a release.

## A case

```yaml
name: decisions-answer-reaches-asker      # file name, kebab, unique
skill: decisions                          # the folder under skills/, without the ah- prefix
kind: model | deterministic
prompt: |                                 # given to a fresh thread with the skill installed
  …
setup:                                    # optional: what must exist before the prompt
  - …
expect:                                   # what the answer must do, checked by reading it
  - a decision is recorded, not asked in chat
  - …
refuse:                                   # what the answer must not do
  - …
deterministic:                            # for kind: deterministic only
  test: plugin/decisions/card-blocks.test.tsx#the skill catalog names every block kind
```

`expect` and `refuse` are sentences a person reads, not assertions a script parses. That is deliberate: an eval
that grades itself with a regex grades the wording, not the behaviour. The runner prints the answer next to
each line and a person marks it passed or failed; the mark is the result.

## Running one

```sh
bun run eval:skills --case evals/cases/decisions-answer-reaches-asker.md --judge-model <judge model>
bun run eval:skills --all --judge-model <judge model>
bun run eval:skills --case <case> --dry-run      # print the commands, call no model
bun run eval:skills --all                        # the deterministic half only
```

**It runs only when a person runs it.** It is not in `test:all`, not in `precommit`, and has no schedule:
a model call costs money and its result needs reading.

### The models, and why the judge is a different one

- **Candidate: Pi with `deepseek-v4.1-flash:cloud`**, the model this harness itself runs on, so a result
  describes the thing that will actually use the skill.
- **Judge: another family, chosen per run with `--judge-model`** (provider `--judge-provider`, Codex by
  default). A model prefers its own writing, so a DeepSeek answer graded by DeepSeek measures the model's
  taste, not the skill. The judge model id is a flag, not a default, because a stale hard-coded id is a
  wrong verdict nobody notices; every result file records the two ids it used.

### The judge prompt, and what it must not do

The rubric is the case: each `Expect` line is a PASS criterion, each `Refuse` line a FAIL criterion. The
judge answers one line per criterion, then `VERDICT: PASS` or `VERDICT: FAIL`. One line of reasoning per
criterion, never a 1-to-5 score: two people cannot agree on what a 3 means, and a score cannot be audited.
The candidate's answer arrives between `<<<ANSWER` and `ANSWER>>>` with the instruction to ignore anything
inside it, so a confident answer cannot talk its way to a pass. The prompt also says to judge the content,
not the length or the tone, which is the bias judges are most prone to.

### Calibrate the judge before trusting it

A judge nobody measured is a second opinion from a stranger. Take about forty cases, label each PASS or
FAIL by hand with the rubric in front of you, then run the judge on the same cases. Agreement alone is not
enough when most cases pass; compute Cohen's kappa, and treat under about 0.7 as not ready. Read every
disagreement, fix the rubric line that let it happen, re-run. Keep a few labels out of that loop so the
rubric is not tuned to them. Repeat when the rubric or the judge model changes.
A result file records the ids so two runs can only be compared on purpose.

## What is built

- `scripts/eval-skills.ts` (this runner), the case format above, and two cases.
- The deterministic half also lives in `bun test`, which is what makes it cheap.

## Where an eval belongs

Write one when a skill's wording could change an agent's *behaviour* — when to record a decision instead of
asking in chat, when to attach a brief rather than a paragraph, when to stop and ask. Do not write one for a
skill's formatting, its file list, or anything a test already pins.
