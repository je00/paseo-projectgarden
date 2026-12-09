# The Owner reopens auto-advance from the board

The Owner authorizes another round of dispatch by clicking **Continue advance** on the Projects board. The plugin clears the run's finish marker and appends the UTC time in one metadata write. It queues a fixed prompt and the board opens the original session. If the prompt fails, the authorization stands and the board tells the Owner to speak in the session.

A local process can make a CLI message look like a message typed by the Owner. A genuine Owner message might also be a status question. The button gives the Owner an explicit action. Processes running as the same local user have SDK access to the RPC and the session metadata, so the authorization relies on the workflow rule in [Auto-advance](../../plugins/projectgarden/skills/dev-workflow/references/planning.md#auto-advance).

Reopening shares the reservation used to open a planning session and reads the target session again just before the metadata write. An archive can still race that final write in Paseo. Turn notifications follow [the existing dispatch decision](0015-auto-advance-dispatches-through-board-tools.md) and skip finished runs, so resuming starts with a fresh status read. Two runs can still be woken in parallel by their respective callbacks. The record contains timestamps. Any steps the Owner named come from the original conversation.
