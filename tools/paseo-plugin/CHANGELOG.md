# Project Garden Paseo plugin changes

## 0.1.0

First public release. Earlier versions were developed in a private repository and are not published.

- The Projects page in the Paseo sidebar shows each registered project's requirements, steps, ideas, inbox and check results, with a timeline across the Promote, Develop and Deploy stages, a step dependency graph, and a data tab charting code volume, test duration, merges, deployments and code health. Requirement and step details, question cards and plan attachments open beside the board.
- From the board you can register projects, capture ideas, answer question cards, and dispatch planning, step and deploy sessions with the provider, model and effort suggested by the model table. Auto-advance can keep a project moving through promotion, development and deployment, resuming on session callbacks.
- The sidebar Projects row shows running stages and sessions waiting for your reply, and follows the session you are viewing. Workspace badges and session header buttons jump to the matching project or step.
- Settings add the model table, a “How it works” page and General options: the parallel step limit, the per-project commit message policy (warn, block or off), toolchain setup and pre-uninstall cleanup.
- The `paseo-projectgarden` npm package bundles the `pg` command, the three core skills, the license, overview pages and assets. The optional toolchain installs the managed `pg` launcher and skills after you approve it, and the setup flow guides you when Python 3.9 or later or Git is missing.
- Works on Windows, Linux and macOS with Paseo 0.18.2 or later, on desktop, narrow windows and phones, in light and dark themes, in English and Simplified Chinese.
