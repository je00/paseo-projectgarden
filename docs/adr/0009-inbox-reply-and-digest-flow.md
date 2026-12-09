# Store Inbox Requests and Responses in the Managed Plan

The Owner needs to answer questions and report completed actions across devices. A single `OWNER.md` table gave concurrent edits a shared file, and `owner-done.json` kept completions on the machine where they were recorded. The managed plan now stores one item per file in `inbox/`. Resolving an item moves it to `inbox/resolved/` in the same commit. `pg inbox` writes both kinds of outcome and preserves the original request.

## Decisions

- Planning sessions pull resolved items when they start or check status. Step sessions receive the original request and full outcome for their step or requirement at startup. This lets work start as soon as the Owner responds and lets the Owner clear several items without triggering messages or new sessions. Once planning records the outcome, it deletes the resolved file. Git holds the history.
- Callers choose short names. Names remain readable in links and avoid two machines allocating the same next number. The pending and resolved directories share a single namespace.
- Resolved files are written through `pg inbox`. Git can merge a pending request edit with a concurrent move to the resolved directory. A fingerprint of the request detects an outcome attached to changed text even when Git reports a clean merge. A revision of the entire file lets a board action or a planning deletion reject an item that changed since it was read.
- The response runs to the end of the file, so its headings, fences, and blank lines can be stored verbatim. The board uses `inbox-respond` and `inbox-done` to distinguish the two actions in either language. Git records the plan write, and the command does not validate who authored the response.
