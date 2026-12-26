# Taste learn

The set improves only when the run ends with a better set. Better means fewer
contradictions, fewer rules that nothing enforces, and more rules the repo can
check.

## 1. Gather

Collect before you write:

- The user's words: a correction, a decision, "I like this", "not this".
- Screens and references the user sent.
- The last audit's findings and what the user said about them.
- What the repo changed under: a new component library, new tokens, a migration
  that landed.

## 2. Detect

Look for these and name them plainly:

- **Contradiction.** Two rules disagree, or a rule disagrees with `DESIGN.md`,
  `AGENTS.md`, or a check.
- **Stale.** A rule describes a screen, component, or framework that is gone.
- **Unenforced.** A rule with a measurable threshold and no check.
- **Duplicated.** The same rule in a check and in prose. They will drift.
- **Orphaned.** An asset no rule references, or a rule that points at a missing
  asset.
- **Missing.** A decision the user made twice that no rule records.

## 3. Interview

Ask only what changes the write.

- At most five questions in one round. One decision per question.
- Give two or three concrete options with the consequence of each. "A or B, and
  here is what changes on screen" beats "what do you prefer".
- Show the screen or the earlier decision the question comes from.
- Ask what the rule is for when the answer would otherwise be a taste choice.
- Stop when the answer would not change a line in the set.

## 4. Decide where the change goes

| The rule is | It goes |
|---|---|
| Measurable, stable, cheap to run | A check in the repo, next to the code it guards |
| True for this product only | `TASTE.md`, or `.agents/taste/{category}.md` |
| True for every product the user owns | `references/{category}.md` in this skill |
| One screen, one moment | Not a rule. Fix it and stop |

Prefer the check. A rule that only prose holds is forgotten by the next agent.

## 5. Write it

- One rule, one line, one measurement. "Keep a paragraph under 3 sentences and
  60 words" is a rule. "Be concise" is a wish.
- State the reason when the reason is not clear from the rule.
- Name the check when one exists: `Enforced by test/taste/density.test.ts`.
- Mark an inferred rule as inferred, and date it.
- Do not renumber or reword rules you did not change. A stable set is easier to
  follow and easier to diff.

## 6. Keep it small

- `SKILL.md` is the entry point: modes, priorities, order of sources. Rules live
  in `references/{category}.md`.
- Move a category out when `SKILL.md` passes about 120 lines, or the category
  passes about 40 lines inside it. Leave a one-sentence summary and a link.
- Name the file for the category a person would say out loud: `product.md`,
  `code.md`, `copy.md`, `motion.md`.
- Delete a rule by deleting it, not by commenting it out.

## 7. Assets

Screenshots and references teach better than prose. Keep only what carries a
decision.

```
assets/inspiration/{slug}.png   the crop that shows the decision
assets/inspiration/{slug}.txt   the annotation
```

- Crop or truncate to the element that matters. A full page teaches nothing.
- Name the slug for the decision: `dense-settings-panel`, not `screenshot-3`.
- The annotation holds: what the user said, in their words; what part of the
  image shows it; the source; the date; and the rule it supports.
- Reference the asset from the rule it supports. An asset no rule references is
  weight without value; attach it or delete it.
- Never keep an image that shows a person, a message, or a customer record.

## 8. Finish

- Report the change to the set in plain words: rules added, rewritten, moved,
  deleted, checks added.
- Say which question you could not answer and what it blocks. Do not guess a
  rule in its place.
