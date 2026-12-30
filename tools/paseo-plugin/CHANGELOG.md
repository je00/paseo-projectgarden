# Project Garden Paseo plugin changes

## 0.4.0

- Question card images: clicking an image now opens the plugin's own dark full-screen viewer on every platform, with previous and next within the same attachment group; on the web it also supports wheel and pinch zoom, dragging, and double-click to reset.
- Question card text: links and bare URLs keep their address, open from the card, and have a copy button; fenced code blocks have a copy button that copies the full text even when the card shortens it; card text can be selected. On phones, previous and next question moved from the footer to a bar pinned above the scrolling content.
- Phone dependency graph: with more than three lanes, the graph collapses into a fixed-width column of status dots so step names keep their space; tapping a dot highlights the steps it waits on and the steps waiting on it.
- Dependency graph status: steps spin whenever their session is actually running, including steps awaiting review, with a failed merge, or waiting on you; steps that stopped without merging show an orange dot and count as waiting on you; sessions working on steps that have not started are now visible.
- Deleting requirements and steps: the red header button is now a quiet text link at the end of the description.
- Narrow screens and collapsed sidebar: the quick idea dialog, the session dispatch confirmation, and the question dialog opened from "Reply" or "Details" now open, and the question dialog's main button wraps to its own line instead of cutting off its label.
- Board refresh: a timeout is now reported as a timeout instead of a generic `pg` error, and the limit is raised from 60 to 120 seconds.
- Bundles `pg` 28.3.0 (unchanged) and the `projectgarden` 6.12.0 built-in skills.

## 0.3.1

- Fixed compatibility with Paseo 0.22+ caller-scoped RPC contexts: asynchronous RPC jobs now use the long-lived plugin-level `server.paseo` client (falling back to `context.paseo` on older Paseo hosts), preventing `Daemon client closed` failures when reading provider models, dispatching sessions, listing project icons, or handling question cards and planner callbacks.
- Kept startup CLI model-list synchronization separate from the Model Table's in-memory SDK snapshot and deduplicated concurrent initial Model Table loads, so providers still warming up at daemon start cannot leave the Model Table stuck with stale unavailable entries.
- Continues to bundle `pg` 28.3.0 and the `projectgarden` 6.11.0 built-in skills.

## 0.3.0

- Two-stage Deploy and Release delivery: the project timeline now adapts to 4, 5, or 6 stages based on each project's Deploy and Release configuration, with a 5-petal blossom Release stage icon, three-step green progress (awaiting deploy, awaiting release, released), and version pills on landed requirements.
- Release workflow on the board: added the Release stage entry card, awaiting-release step list, one-click Release session dispatch, "Set up releases" session dispatch, Deploy and Release history records on Project data, and sidebar release indicators. Updated UI labels and "How it works" help to Deploy and Release terminology.
- Built-in skills and toolchain: bundled all six built-in skills (`projectgarden-rules`, `dev-workflow`, `commit-style`, `write-docs`, `pg-grill`, and `pg-domain-modeling`) into the plugin package and toolchain setup, defaulting requirement confirmation to `pg-grill` with explicit fallback rules.
- Crisp image previews and native lightbox: image cards in descriptions and question cards now render at readable fitted widths (two-up on wide screens for narrow or portrait images, with expand and collapse for tall images). Clicking an image in a question card opens Paseo's native zoomable image viewer directly over the dialog (with a full-screen fallback on mobile and unsupported browsers), fixing quick/held Esc handling and close-button clickability on the fallback overlay.
- Board deletion and layout fixes: added Delete for unstarted steps and requirements in detail headers with a shared preview/confirmation dialog showing affected steps, inbox items, and attachment changes plus running-session guards; moved the desktop delete button to the eyebrow row so long titles stay readable in narrow columns, and fixed initial horizontal scrolling when opening the board directly to a step column.
- Session tracking and auto-advance: auto-advance now links spawned step sessions to its planning session and detaches unarchived steps on finish; fixed running session badges turning amber due to stale sessions or markers.
- Bundles `pg` 28.3.0 (including parallel Paseo session/approval reads, `pg release` inventory and verification, quota holder read fix, and missing Codex sessions directory handling) and the `projectgarden` 6.11.0 skills.

## 0.2.0

- Upgraded the sidebar seed icon and Command Center entry into a full Ideas management panel: capture ideas, list promoting requirements below ideas, switch projects from a single-row project picker with in-panel search, edit ideas inline, multi-select to group or promote, cap panel height in short windows, and fix Esc handling for inline edits.
- Added built-in questioning and domain-modeling fallback for planning: bundles the updated `dev-workflow` skill and adds alternative questioning `--skill` guidance to manual dispatch confirmation prompts.
- First-time toolchain setup checks Python and Git together and reports both missing prerequisites in a single prompt.
- The dispatch confirmation dialog clears the stale reason notice once you select a model, and sessions paused on a question card waiting for your reply continue holding their slot until closed.
- Fixed hyphenated project arguments passed to `pg` commands and kept stable project IDs and keys when sorting and managing Git hooks.
- Bundles `pg` 28.2.2 and the `projectgarden` 6.10.0 core skills.

## 0.1.1

- New plugin icon, and refreshed marketplace screenshots that add the step dependency graph and the data tab.
- The Simplified Chinese name is now Project Garden, the same as in English, and the sidebar help calls the per-stage icons stage icons.
- In a narrow window, the top bar search opened from its icon shrinks to the space left instead of pushing Add project out of the bar.
- Desktop popovers for running sessions and question cards are capped at 408 px, so only their content scrolls.
- In the narrowest English project column, the Manual deploy button of an Auto-deploy queued card moves below the title instead of squeezing it onto four lines.
- General settings no longer show an empty Per project group when there are no projects.
- Inbox items added on the same day are listed in the order they were added.
- Bundles `pg` 28.2.1.

## 0.1.0

First public release. Earlier versions were developed in a private repository and are not published.

- The Projects page in the Paseo sidebar shows each registered project's requirements, steps, ideas, inbox and check results, with a timeline across the Promote, Develop and Deploy stages, a step dependency graph, and a data tab charting code volume, test duration, merges, deployments and code health. Requirement and step details, question cards and plan attachments open beside the board.
- From the board you can register projects, capture ideas, answer question cards, and dispatch planning, step and deploy sessions with the provider, model and effort suggested by the model table. Auto-advance can keep a project moving through promotion, development and deployment, resuming on session callbacks.
- The sidebar Projects row shows running stages and sessions waiting for your reply, and follows the session you are viewing. Workspace badges and session header buttons jump to the matching project or step.
- Settings add the model table, a “How it works” page and General options: the parallel step limit, the per-project commit message policy (warn, block or off), toolchain setup and pre-uninstall cleanup.
- The `paseo-projectgarden` npm package bundles the `pg` command, the three core skills, the license, overview pages and assets. The optional toolchain installs the managed `pg` launcher and skills after you approve it, and the setup flow guides you when Python 3.9 or later or Git is missing.
- Works on Windows, Linux and macOS with Paseo 0.18.2 or later, on desktop, narrow windows and phones, in light and dark themes, in English and Simplified Chinese.
