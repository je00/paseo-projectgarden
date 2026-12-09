# Let the Group & Promote Mode Determine Clarification

The shared-session mode treats creation as the start of clarification so the Owner can continue in the group session. The per-requirement mode keeps each created requirement available for its own clarification session, while a later write by the group session lets the Owner continue clarification there. A dedicated clarification session takes precedence over a linked group session.

This amends the sentence in [0013](0013-local-requirement-session-links.md) that records associations at the shared commit boundary. That boundary now records whether the association came only from creating the requirement. The client and dispatch guard combine that evidence with the session's mode label and treat an open holder as occupying clarification through idle turns.

The plan store retains creation evidence after a session edits the requirement. This lets Group & Promote hand off its own requirement midway through clarification. The tool uses the board's dispatch lock and ignores only the initiating session when checking for a holder. It opens the clarification in its own workspace so the group session can be archived independently.
