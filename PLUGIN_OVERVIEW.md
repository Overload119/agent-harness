## Bring your agent workflow to another project

Agent Harness bundles reusable skills, request shortcuts, a child-thread composer, a Side chats panel, a message navigator, thread search, spoiler blocks,
goals, and a Decisions tab in one BB plugin. Install it once to make those capabilities available across
projects. No organization-specific services or external accounts are required by the plugin itself.

Use one executable plan, explain changes through concrete user scenarios, preserve
context for a new session, and check a request's direction before acting. Standing
instructions activate concise communication, summaries, working-artifact rules,
and the `--restate`, `--unsure`, `--child`, `--sibling`, and `--notify` conventions.
You can turn that instruction contribution off while keeping the skills and panel.

Side chats keeps context-preserving questions in one thread panel. Reopen chats by
their original question, continue with BB's native chat controls, send a selected
answer back, or archive a chat with a ten-second undo. A new chat stays an unsent
draft until you send it, and unsent drafts survive a reload. Collapse the list to
give the open chat more room. New chats follow the source thread's lifecycle. Existing side-chat history stays in BB's thread storage.

Start a child from a thread's actions menu or the composer shortcut. BB's native
composer supplies mentions, attachments, voice and execution controls. Choose
parent notifications and whether to stay on the current page. Children start
fresh in the parent's workspace; they do not copy the parent's conversation, but
their instructions name the parent and the threads above it, so a short request
is read in the parent's area.

An agent can hide an answer behind a **Show answer** button with a `spoiler`
block. You open it with a click, mark your prediction **Got it** or **Missed**,
and send all marks as one reply. `r-teach` uses this for its question rounds.

Press Cmd+Shift+U to list the messages you sent in a thread, filter them, and jump
the transcript back to one.

Press Cmd+Shift+L to highlight the current thread in the open sidebar without
moving the caret. The sidebar scrolls only if the row is out of view. The
shortcut does not expand groups or change filters.

Press Cmd+Shift+K to search every thread by title, first prompt or side chat question.
Ranking runs locally and tolerates typos; an optional local Ollama model can rerank
the top results.

The repository also exports portable skill files for other agents through the
skills CLI. That import supplies guidance; BB provides the panel and thread APIs.

## Agent settings

Right-click a PM, PM Lead or Chief of Staff thread to edit its instructions and
review lessons it saves automatically. Settings and notes follow the thread
across worktrees in the same BB project. Workers receive guidance and notes
without write access to agent memory. Working arms of the Chief of Staff
share its memory. A PM with goals also has a **Goals** tab in this dialog.

## Goals and decisions

Keep your goals on the Goals page, each owned by a `PM:` or `PM Lead:` thread or
Unowned, with stable IDs and a status the PM reports. There are no weeks and no
schedule; ask any thread for a goals brief when you want one. Threads under a PM
see its goals in their instructions.

Agents put the choices only you can make, and the finished UI work you should
try, in the Decisions tab instead of chat. Each card can carry a brief with
pictures, mock tabs of the screen in question, and proof of a walked review.
Your answer goes back to the asking thread. Items sort by blocking and by goal,
decision IDs in chat open their card, and a Hierarchy view shows who reports to
whom and who messaged whom over the last 7 days. Both lists and that view open on
the project of the thread you are on, with its PM tree and All one click away. Code-host and Slack evidence for
briefs require existing agent access; no personal data or credentials ship.
