# Taking over as Chief of Staff

Read this when a new thread replaces the Chief of Staff thread, or when the old one is lost.

BB archives every child of an archived thread and deletes every child of a deleted thread. So the old Chief of Staff thread must have **no children** before anyone archives it.

1. **Title the new thread** `Chief of Staff: <name>`. Tools find the Chief of Staff by that title prefix, and two live threads with it are ambiguous, so retitle the old one first (for example `Former Chief of Staff: <name>`).
2. **List the old thread's children:** `bb thread list --parent-thread <old-id> --limit 5000 --json`. Without `--limit`, BB returns only the first 200.
3. **Move each child,** keeping its notification mode: PMs `stuck`, workers `auto`.

   ```sh
   bb thread update <child-id> --parent-thread <new-id> --parent-notifications <stuck|auto>
   ```

4. **Verify** the old thread now has zero children and the new one has them all. The Hierarchy view in the Decisions tab shows the same tree.
5. **Tell each PM the new thread ID** with `bb thread tell`. Their prompts name the old one in the "Reporting line" section.
6. **Check the stored state.** None of it stores the Chief of Staff's ID: goals belong to PM threads, and decisions belong to the thread that asked, with their PM read from the live tree.
7. **Only then** may the user archive the old thread. Do not archive or delete it yourself.
