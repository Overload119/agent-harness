# Rules as checks

The goal of this skill is to make itself smaller. Every rule the repo can check
is one the skill no longer has to remember.

## The ladder

Try in order and take the first that fits:

1. **A test that fails** with the evidence: a fixture that reproduces the
   problem. Best, because it already runs in the pipeline.
2. **A script a person or an agent runs**: `bun scripts/taste-audit.ts`, with a
   non-zero exit and a readable report.
3. **A rule in the app's own inspector or linter**, when the rule is about the
   rendered result: computed styles, spacing, contrast, label length, count of
   elements. It can see what a person sees.
4. **A lint rule or a type**, when the rule is about source structure.
5. **Prose in the taste set**, when nothing above can hold it: judgment, tone,
   what the product should feel like.

## A check that earns its place

- Names the rule it enforces, in the failure message.
- Fails with the evidence: the selector, the measured value, the expected value,
  and the file or component that owns it.
- Runs fast, offline, and without a browser when it can.
- Fails only for the rule. A check that also means "the app is broken" gets
  ignored.
- Lives next to the code it guards, and is named so a person can find it.

## Then write one line in the taste set

```
- Text above the fold stays under 120 words. Enforced by test/taste/density.test.ts.
```

That line and the check are the whole rule. Do not restate the thresholds.

## When they disagree

A check and a taste line will eventually disagree. The check wins until the user
says otherwise, because the check is what runs. Report the disagreement in one
line, and put the fix in the next `learn` run.
