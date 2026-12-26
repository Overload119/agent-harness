---
name: decisions-skill-names-real-flags
skill: decisions
kind: deterministic
---

# The skill cannot name a flag the command does not have

## Deterministic

    test: plugin/decisions/card-blocks.test.tsx#the skill catalog names every block kind and every flag, so the catalog and the command cannot drift

## Expect

- Every block kind the card draws and every flag the CLI accepts appears in `skills/ah-decisions/SKILL.md.liquid`.
- A flag added to the command without a line in the skill fails the test above, and the reverse.

## Why this case

The skill is the only place an agent learns which flags exist. When the two drift, an agent writes a command
that fails, and the failure is invisible until a user hits it.
