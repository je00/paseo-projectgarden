# Keep Requirement Session Links Local

Paseo session IDs resolve against the local daemon, so keep requirement associations in the managed plan's local state. Record them at the shared commit boundary after the plan is saved locally, which covers both structured writes and pushes of edited pages while preserving the link if remote sync fails. A push without paths assigns the changed requirement pages and step files of open requirements to the pushing session because the commit can include drafts from several sessions together. Links survive confirmation and are dropped when the requirement closes, because the board uses them to recognize the planning session that is still detailing it (see [0014](0014-detailing-from-live-turns.md)).

[0016](0016-clarification-follows-group-mode.md) qualifies how the board uses creation links for clarification.
