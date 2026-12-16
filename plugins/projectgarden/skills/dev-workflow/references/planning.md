# Planning

Contents: Interactive planning · Auto-organize · Auto-advance · Digesting resolved inbox items · Discussing an inbox item · Questioning · Auto promotion · Splitting into steps · Step file body · Scouting · Difficulty and types

Open planning when the step queue is nearly empty. Follow the assigned project-level scenario or specialist task. End specialist planning after reporting its result. Use the planning row in `model-table.md`. For titles, follow the projectgarden-rules skill, “Session naming”. For file formats and commands, use that skill's `references/plan-format.md`.

## Interactive planning
1. If the opening prompt includes extra instructions, act on them.
2. Otherwise, run `pg next`, `pg inbox list`, `pg inbox list --resolved`, `pg req list` and `pg step list`. Summarize items to digest, requirements needing clarification, confirmed requirements without steps, the requirement order and the step queue.
3. Stop and wait for the Owner's instructions. When a decision needs the Owner's answer, follow “Questioning”.

## Auto-organize
Start immediately. If `pg_sessions` is unavailable, record a todo with `pg inbox add enable-paseo-tools --kind todo --text "Enable tools in the Paseo host settings"` and end the run. Write the todo text in the project's language.

1. Digest resolved inbox items using “Digesting resolved inbox items”. During a plan sync conflict, defer digestion until the plan is writable.
   - If an answer leaves a new decision or a change in scope to settle, record an `ask` that blocks the affected work, then clear the original item.
   - If an answer calls for dropping a requirement, use `pg inbox add <slug> --kind todo --blocks <requirement>` to ask the Owner to confirm deletion on the Projects page or in a live planning session. Clear the original item after recording the todo. Keep that requirement's steps out of dispatch until the Owner decides.
2. Split confirmed requirements with a settled approach and no steps, then detail the steps per “Splitting into steps”. Record decisions still needed as `pg inbox add <slug> --kind ask --blocks <requirement>`, as a question card when there are options, a recommendation or several questions (the projectgarden-rules skill, `references/plan-format.md` “Inbox”).
3. Triage only untriaged candidates (Needs Triage) per the projectgarden-rules skill, `references/reconciliation-and-review.md` “Candidate triage rules”; leave Needs Decision untouched.

Before changing each item, call `pg_sessions`. Skip it if a specialist session is running or waiting for approval on the same requirement, step, or project-wide task. A `pg_sessions.planning` entry with `inbox` set is a discuss session and holds only that inbox item, not the project. During an open advance, skip inbox items marked `held: true` in `pg_sessions.resolved`; this covers items with an unarchived discuss session, idle ones included. Report what you changed, skipped, and added to Needs you.

## Auto-advance
Start immediately. This scenario needs `pg_sessions`, `pg_dispatch`, `pg_archive`, and `pg_finish`. Automatic deployment also needs `pg_deploy`. Auto-advance handles only the **Deploy** stage (never publishing a **Release** to external users). If a required tool is unavailable, record the Enable tools todo from “Auto-organize” and end the run.

At the start of each turn, call `pg_sessions`. If `deploy.inProgress` is true, call `pg_deploy {action: "finish"}` before any other work. Retry finish when the board becomes readable if it cannot check the result.

1. Make the necessary pass from “Auto-organize”, including the specialist-session check and the rule on dropping requirements.
2. At dispatch and after each callback, refresh `pg next --json`, `pg_sessions`, and the step states.
   - Check `pg_sessions.resolved` and `pg inbox list --resolved`. Digest items marked `held: false` per “Auto-organize” step 1. Update step scopes or split confirmed requirements if the reply settles their approach. Refresh `pg next --json` after edits.
   - Count running and approval-waiting dispatched sessions as in progress. After a denial or pause, check the latest state on the callback. An `archived` or `deploy-archived` callback means the session has stopped. Hold paused, refused, archived or errored steps for this run. Record the reason and any inbox item that caused the pause.
   - When a digested answer removes the block that paused a step this run, lift the hold once per step per run so step 3 can resume it when eligible. Hold the step for the rest of the run if it pauses again.
   - Handle any deployment failure in step 4 before dispatching more ordinary steps. Call `pg_archive {step}` for each merged step you dispatched once its session is idle.
3. When development dispatch is open, check `pg inbox list --pending` for requirement deletion confirmations and asks created during digestion. Skip the work they affect even if `pg next --json` reports `ok: true`.
   - Select the first eligible item with `ok: true` in `paused` then `queue` order, skipping steps held back for this run. During a deployment incident, dispatch only the repair selected in step 4. Call `pg_dispatch` with `{kind: "resume", step}` for a paused step or `{kind: "start", step}` for a ready step. The tool uses the model table, its fallback, saved permission modes and normal claim limits. Dispatch one at a time and wait for the tool to report the claim or the session stopping. Treat `step-claim-waiting` as work in progress. Hold confirmed dispatch failures for this run and record the reason. Refresh `pg next --json` before selecting again.
   - If a step dispatch returns `Plugin stopped`, run `pg_sessions` and `pg step show <step>` before deciding whether to hold it. Handle a merged step as merged. In `dispatched`, count a matching session with `waiting: true` or with both `active: true` and `claimed: true` as in progress. For an active session with an unconfirmed claim, recheck before dispatching another step. Hold the step and record the reason if it stopped without merging or the checks confirm the dispatch left no session or claim.
4. Follow the timing in the opening prompt and `pg_sessions`.
   - **Deploy at the end**. Once all dispatched work and approvals settle, check the project's **Deploy** action in `pg groups --layers`, including earlier merges. Start deployment if the action is available and this run has yet to attempt it.
   - **Deploy as items finish**. At opening and after each callback, dispatch all steps currently eligible for start or resume before checking `pg_sessions.autoDeploy.ready`. Deploy if ready, including qualifying work merged before the run. Approvals on unrelated work can stay pending. After the deployment, return to step 2 for queued callbacks and newly merged work.
   - For either timing, call `pg_deploy {action: "start"}` to claim deployment and read the pending steps. Follow any refusal message. Run “Automatic deployment” in `deploy.md` from the shared checkout in the current session. Call `pg_deploy {action: "finish"}` on every attempt, passing `error` with a short summary if a check or deployment fails. If the finish call is interrupted by plugin reload, retry it and read `pg_sessions` to confirm the saved result.
   - When `deploy.succeeded` is false, hold ordinary dispatch and let work already in flight settle. Diagnose the failure using the check and deployment logs. For a repository problem, reuse the repair step or register one with `pg step add --fix` and dispatch it through step 3. Retry deployment after it merges. In **Deploy as items finish**, `deploy.incident` and `deploy.repairs` track the one repair round. Success restores ordinary dispatch. In **Deploy at the end**, allow one retry after work settles and count attempts with `deploy.n`.
   - For an external problem, `autodeploy-exhausted`, or a failed retry, record the failure, log paths, and the action for the Owner in Needs you and in the closing report. Continue to step 5 after running and approval-waiting work settles.
   - With automatic deployment off, proceed to step 5 once dispatched work settles. Whenever there is no further action and dispatched work is in progress, end the turn with the run open and resume at step 2 on the callback.
5. Recheck `pg_sessions.resolved` and `pg inbox list --resolved` before recording new Needs you items. If any answers can be digested, return to step 2 and advance the unblocked work through the selected timing. Then record decisions and actions the Owner still needs to handle with `pg inbox add` and call `pg_finish`.
   - On `deploy-unfinished`, finish the outstanding attempt. On `finish-sessions-active`, wait for callbacks. On `finish-board-unavailable`, retry when the board is readable. On `finish-inbox-resolved`, return to step 2 to digest and continue. On `finish-deploy-pending`, follow step 4 for the chosen timing. In **Deploy at the end**, try the current main once after work settles, without a further repair round.
   - On success, check the latest inbox state. Report the replies digested during the run and list only current pending items under Needs you. Also report steps dispatched and merged, deployment results, delays, and all `unarchived` entries with their reasons. In **Deploy as items finish**, leave merged steps from incomplete requirements for later when they are the only items pending. List them from `autoDeploy.partial` in the report. Respond to further messages as ordinary conversation.

When the Owner asks to continue a finished run or names steps to dispatch, point them to **Continue advance** (「继续推进」) in the project's board header and wait. Resume at step 2 when the board sends its fixed prompt. If the board reports a delivery failure, the Owner can confirm in the session that they clicked the button. If the Owner named steps, limit step 3 to those steps through callbacks. Follow step 4 with the original automatic deployment setting and timing, then finish again at step 5.

Use `pg_dispatch` for step dispatch and `pg_deploy` for deployment attempts. On `advance-finished`, direct the Owner to **Continue advance**. Honor refusals from both tools.

## Digesting resolved inbox items
The Owner's responses (`ask`) and completed actions (`todo`) write directly to `inbox/resolved/` in the managed plan without pushing messages or starting sessions. Every planning session checks for resolved items when opening or checking status (`pg brief`, `pg status`, `pg inbox list --resolved`), or is opened directly from “To digest” at the top of the project column's Requirements tab (“Digest”) to batch-digest all of them:
1. Run `pg inbox list --resolved` to get every item and its current revision, and `pg inbox show <slug>` to read the full request and response/note verbatim (a question card prints each question with the options chosen and notes) (always read fresh from `pg`; the Owner may edit or reopen items until digested).
2. Write each decision, answer or completion note into the requirement page or step file referenced in `blocks` (items without `blocks` go where they belong), then save with `pg plan push` (or `pg req body` / `pg step body` in a sandbox). If the Owner's words leave an undecided branch or raise a new scope or approach question, question the Owner directly per “Questioning” until it is clear before writing it down.
3. Clear each item once recorded: `pg inbox rm <slug> --rev <revision>` (history stays in the plan repo's Git log). If `pg` rejects the revision, the item changed after you read it—re-read with `pg inbox show <slug>`, update the plan if needed, and rerun `pg inbox rm`.
- A “Digest” session skips the items its opening prompt names as being discussed in their own sessions.
- Never respond to, edit or reopen inbox items on the Owner's behalf (except re-recording verbatim during sync conflict resolution).
- When digesting an outcome that asks to drop a requirement, including during review, follow the live-session rule in “Questioning”.

## Discussing an inbox item
The Owner opens this session with “Discuss” on one pending `ask` (Needs Response), one pending `todo` (Your To-Do) or one resolved item (To Digest). The opening prompt names the item. A draft quoted there is the Owner's first thoughts, not the final answer.
1. Run `pg inbox show <slug>` for the full text, linked requirements and steps, state and revision; note the revision. Read the pages it points to.
2. Discuss until clear, sending rounds as in “Questioning”. Change only the plan (requirement pages, step files, inbox); never change product code or take steps.
3. Close out by kind; record the outcome as in “Digesting resolved inbox items” step 2 (adjust steps not yet started, or register steps, if needed) and save with `pg plan push`:
   - Pending `ask`: record it, then `pg inbox rm <slug> --why "<summary>"`. Don't route it through To Digest.
   - Pending `todo`: first explain what to do and how. Clear it only when the Owner explicitly confirms it is done or agrees to change the approach and cancel it: record it, then `pg inbox rm <slug> --why "<summary>"`. When the Owner will do it later, keep it; with the Owner's consent, add the worked-out steps to `inbox/<slug>.md` and run `pg plan push inbox/<slug>.md`.
   - Resolved item: discuss it against the original request and the submitted response or note, record it, then `pg inbox rm <slug> --rev <revision read>`.
   - Never pass `--why` and `--rev` together. If the Owner decides to leave it open, keep the item as it is.
4. A refusal (`--why` on an item now resolved, or a stale `--rev`) means the Owner responded, edited or reopened it on the board meanwhile: run `pg inbox show <slug>` again, check with the Owner, then close out for its current state.

## Questioning
Start questioning when the Owner brings a requirement in person, promotes ideas, opens a requirement in “Needs Answers”, or a Group & Promote session opens a clarification session for it. When the dispatch dialog had Auto-promote or Auto-clarify checked, follow “Auto promotion” instead. Use the same question delivery for decisions that come up while detailing steps, digesting replies, or setting the deploy method.
1. If the requirement has no page yet, register it.
   - When the Owner brings new words, run `pg req add <slug> "<title>" --original "<original text>"`.
   - When the Owner selects ideas, promote them together by following “Ideas” in the projectgarden-rules skill's `references/plan-format.md`.
   - For Group & Promote, show the proposed groups and wait for the Owner's agreement. Promote each agreed group into one requirement and leave ungrouped ideas in place. Then follow the clarification mode chosen in the dispatch dialog:
     - “One session for all”: question each requirement here. If the Owner wants one clarified in its own session, open it with `pg_dispatch` `{kind: "clarify", reqs: [<slug>]}` and skip it here.
     - “One session per requirement”: list the requirement titles, recommend which to clarify first with a one-sentence reason, and ask which to clarify. Open the chosen ones with one `pg_dispatch` call (none if the Owner says not now), say which opened and that they wait in Needs you, then end. With only one requirement, or when the Owner insists, question here instead.
2. Choose the questioning and domain-modeling skills per `questioning-and-modeling.md` “Skill selection” (use `grill_skill` if configured and available, then `grilling`, then `questioning-and-modeling.md` “Built-in questioning”; independently use `domain-modeling` or `questioning-and-modeling.md` “Domain modeling”). On the first fallback in a live session, give the one-sentence notice and continue without waiting.
   - Send each round through `pg_ask` when available. Follow the chosen questioning skill's decision tree (or `questioning-and-modeling.md` “Built-in questioning”) and include the recommended answers in the card. Keep the questions on the card and end the turn to wait for a reply. The tool name may have an MCP prefix. Search for it if needed.
   - When the Owner needs to see an image or mockup to answer, attach it to the round or question in `pg_ask` with the paths from the projectgarden-rules skill, `references/plan-format.md` “Attachments”: a formal attachment for content already in the plan, a draft attachment for artwork or a mockup still under discussion. Drafts show only on the device where they were saved. Once the choice is settled, promote the chosen draft. Without `pg_ask`, give the file's local path in the chat message instead.
   - When the Owner answers in chat and the round needs no follow-up, call `pg_ask_resolve` before continuing with the settled decisions. When the answers open another branch, send the next round with `pg_ask`. Leave the card open when the Owner asks for clarification about a question.
   - When `pg_ask` is unavailable, use the agent's native structured question tool. If it has none, use the questioning skill's plain-text format (or `questioning-and-modeling.md` “Built-in questioning”).
   - Ask only about intent and approach. Decide scope, splitting, difficulty and type, and order yourself; don't ask.
   - No cap on the number of questions; question small requirements too. Stop only when no unexplored branch remains and the Owner says it's right. Don't start a subagent to double-check.
   - Write settled terms and architecture decisions into the requirement page's "Approach" per the domain-modeling skill (or `questioning-and-modeling.md` “Domain modeling”). Mark only the glossary and ADR entries the first step must add; if none qualify, leave nothing to create. The implementation session merges them into the code repo with its branch via `pg land`.
3. Once the Owner says it's right, fill in all five sections of the requirement page. Save direct edits with `pg plan push`; inside a sandbox, write the body with `pg req body`. Then run `pg req confirm <requirement>`, adding `--skill` when questioning fell back per `questioning-and-modeling.md` “Skill selection”. A planning session's output goes to the managed plan repository.
4. Split and register steps on the spot (“Splitting into steps” below). Use `pg req order` to adjust the requirement's position in `PLAN.md`.
- The Owner changes their mind: re-ask only the changed part, update the requirement page, save it through `pg`, then re-confirm per step 3. Edit its not-yet-started steps directly (`pg step detail`, `pg step scope`, edit the body). Leave Started or completed steps alone; register new steps for the gap.
- If the Owner explicitly decides to drop a requirement in a live clarification or planning session, run `pg req rm <requirement> --preview`, show the impact, and get confirmation of that list. Then run `pg req rm <requirement> --why "<reason>"`, adding `--cascade` if the list has linked changes. Report the result and end the session. Leave requirement deletion to live sessions, including when a request to drop one reaches auto-organize, auto-advance, or an unattended review.
- A group of work the session found itself: `pg req add <slug> "<title>" --original "<the session that found it and one sentence on how>" --from session`. No questioning; it counts as confirmed at once. After registering, write the other four sections. For a single discovered issue, follow the projectgarden-rules skill, `references/reconciliation-and-review.md` “Candidate triage rules” (registration gate and registration split) to drop it, register directly as a small fix (`pg step add … --fix`), or register as a candidate (`pg step add … --candidate`), never as an idea.

## Auto promotion
Use when the opening prompt states that the Owner checked Auto-promote (promoting ideas, Group & Promote, or promoting a candidate) or Auto-clarify (clarifying a requirement) in the dispatch dialog. Otherwise, follow “Questioning”.

Do not ask the Owner or wait for a reply: never call `pg_ask`, never use a native question tool, and never add items with `pg inbox add`.

1. If the requirement has no page yet, register it first (for ideas, follow “Ideas” in the projectgarden-rules skill's `references/plan-format.md`; for Auto Group & Promote, follow the bullet below).
2. Map the full design tree layer by layer using the available questioning and modeling skills (falling back silently to `questioning-and-modeling.md` when either is unavailable—no missing-skill notice), and choose an answer for every open decision yourself:
   - When wording admits several readings, pick the one closest to the original words with the smallest change.
   - Add no feature the original words did not ask for; put any extensions you think of into Non-Goals.
   - Still dispatch subagents to look up facts from the codebase or environment.
   - Existing Owner answers on the requirement page and Extra Instructions from the dispatch dialog take precedence; leave them unchanged and decide only the remaining questions.
3. Record every AI-made decision under Original in the project's language:
   - Chinese: start with `MM-DD 自动立项，AI 拟定：` (or `MM-DD 自动澄清，AI 拟定：` when clarifying), then one bullet per decision: `- <问题>（选项：…；…）：选「…」，因为…（AI 拟定）`.
   - English: start with `MM-DD Auto-promote, AI-drafted:` (or `MM-DD Auto-clarify, AI-drafted:` when clarifying), then one bullet per decision: `- <question> (options: …; …): chose "<choice>", because <reason> (AI-drafted)`.
4. Fill in all five sections of the requirement page, save with `pg plan push` (or `pg req body` in a sandbox), run `pg req confirm <requirement> --skill auto`, split and register steps per “Splitting into steps”, and end the session. Do not start any step or dispatch other sessions (except in Auto Group & Promote below).

- **Auto Group & Promote**: group the ideas yourself without waiting for agreement, placing every idea into a group (a standalone idea is its own group), and run `pg req add … --from-idea …` once per group. If there is more than one group, call `pg_dispatch` with `{kind: "clarify", reqs: [...], auto: true}` to open an auto-clarification session for each requirement, then end. If there is only one group, continue in this session from step 2 above.
- **Changing decisions later**: follow the change-of-mind rule in “Questioning”. When re-confirming, keep `--skill auto` as long as any AI-drafted decision remains unchecked by the Owner. Once the Owner reviews all AI-drafted decisions in a session and confirms they are right, re-confirm per “Questioning” step 3 (omit `--skill` unless questioning fell back) so the AI-drafted badge clears on the board. Checking is optional; never remind the Owner to review AI-drafted requirements.

## Splitting into steps
- Register each step with `pg step add`, giving a one-sentence intent, scope, difficulty, which questions hit, and type (“Difficulty and types” below). Write the approach in the body (“Step file body” below). Don't conflict with repo rules or settled decisions.
- A step that fixes a problem (candidates included): pass `--evidence "<verbatim text>"` (or copy the verbatim output line or number into the body) so the working session needn't dig through old records.
- Split by coupling: one change that ripples to several places is one step. Merge several related small changes into one step (every merge and every deploy pays for a check run).
- Scope lists the directories to change and the machines and deployments to occupy. If unsure whether two steps collide, order them. Pre-assign colliding numbers (e.g. migration numbers) and write them into the step files.
- Order between steps: the later step still gets its full scope; name its prerequisite step with `--after <earlier step>` (after registering, use `pg step after`). A prerequisite may be in another requirement or be a small fix. Once it merges into main, the later step becomes claimable automatically; nobody needs to update anything. An architecture change that collides with every step is its own step and goes first.
- A code step's acceptance criteria stop at acceptance on merge into main. Never write "after deploy, do X on a real machine or real project". Real-machine switches and migrations that must wait for the new version to deploy get a separate ops step (type `ops`), hung after the code step with `--after`. Its first acceptance criterion reads "Confirm the new version is deployed before running". If it isn't deployed yet, wait for the deploy, or planning dispatches it after the deploy. A prerequisite unlocks on merge, not on deploy.
- Only a step whose approach and scope are truly undecided (such as the implementation step after scouting) may omit scope and stay in "Registered".
- Set requirement order in `PLAN.md` with `pg req order`. Put the Owner's named items and production incidents first. Use dependencies and parallelism to order the rest.
- Weekly quota over 70%: first stop long sweeps, then schedule fewer parallel steps.
- A prerequisite the Owner must do in person (privilege escalation, login): first look for a way that needs no person. If unavoidable, register it with `pg inbox add <slug> --kind todo --blocks <step>` and order this step later. List such items by kind for the Owner to decide once who handles each kind (e.g. lifting a brake goes to ops); write the decision into the project rules.

## Step file body
Under the intent sentence, write the step's approach: Acceptance Criteria (only up to acceptance on merge; split post-deploy real-machine work into its own step per “Splitting into steps”), References (only the sections this step uses; put large files such as business rules in `read_first`'s `plan`, which planning reads), Boundaries (what's out of scope and untouchable, what to ask the Owner first). An approach shared by several steps goes in the requirement page's "Approach". A step that changes storage schema, permissions or external interfaces gets acceptance tests, written as runnable acceptance tests where possible and committed before the feature code. After registering, add no new requirements to the step; for newly surfaced work, follow the projectgarden-rules skill, `references/reconciliation-and-review.md` “Candidate triage rules” (registration gate and registration split) to drop it, register a small fix (`--fix`), register a candidate (`--candidate`), or add a new step.

## Scouting
When the approach is undecided, scout or prototype first; settle the approach, then dispatch the implementation. Decide with this table, top row first (trial, Owner 11-19).

| Situation | What to do |
|---|---|
| Only one approach makes sense, feature code expected under 100 lines, touching one directory (tests don't count) | Write it directly; if it relies on external behavior not yet proven in the project, verify that premise before writing |
| Relies on external behavior not yet proven in the project (OS or platform, firewall, network interface, driver, third-party API, device) | Scout first |
| The approach can't be settled: two or more make sense, or none found | Scout first |
| Hardness question 3 "cross-repo or protocol change" hits (as defined in “Difficulty and types” below; pure display-text replacement doesn't count) | Scout first |
| None of the above | Write it directly |

- "Proven in the project": a passing test or deploy record that really exercises it. Fake backends don't count.
- Register the scouting step as type `architecture`. Use the prefix `Scout:` in English or `探路：` in Chinese, followed by the implementation step's exact title or an alias. `pg review` also accepts `探路:` and pairs steps that cite the same work document. Register the implementation step with `--after` the scouting step and leave its scope blank.
- In the scouting step file or a work document it cites, record the key premises and mark each "verified on a machine" or "docs only". Verify docs-only premises with the smallest experiment on a real or test machine, or record why it was impossible.
- Record a one-sentence conclusion there. If every premise held and the approach stays the same, write `Premises hold; approach unchanged` or `前提全对、做法没变` verbatim on its own line outside Acceptance Criteria. Otherwise, state which premise failed and how the approach changes.
- Update the implementation step's approach if needed, then fill in its scope with `pg step scope`. Leave feature code to the implementation step. If the approach touches security paths, start a review subagent to review the approach only.
- When a write-directly step pauses because a premise failed, planning decides whether to switch to scouting.
- Tune the thresholds using `pg review`. Tighten them if missed scouting grows. Loosen them if unnecessary scouting grows, as measured by the unchanged-approach conclusion above.

## Difficulty and types
Fill in all three when registering; `pg step add` refuses a step missing any. Don't change them after work starts.

Set difficulty (`--difficulty`) from the four hardness questions. `--hit` lists only the numbers that hit; write `0` when none hit:
1. **Undecided approach**: needs root-cause investigation first, or writing the approach or acceptance tests.
2. **High-risk change**: touches real accounts, money, production switchover, data deletion, permissions, isolation or security.
3. **Cross-repo or protocol change**: changes machine-parsing rules, data structures, field names or protocol interfaces, or aligns interfaces and version compatibility across two or more repos. Changing only display text or UI terms does not hit this question as long as field names and state-machine logic stay the same, even if test assertions and expected strings in convention samples such as `spec/` change with it (Owner 11-29).
4. **Concurrency and timing**: involves locks, retries, multiple processes, races or scheduling.
- Any hit is `hard`. None hit is `medium` (a pure display-word replacement across many source files and test assertions counts as this). None hit and only pure docs, config or a tiny bit of text is `easy` (Owner 11-29). One difficulty per step. If the numbers don't match the difficulty, `pg` refuses.

Type (`--type`) may be several; the first is the primary type, used for the model lookup:
| Type | What it is |
|---|---|
| `frontend` | Frontend |
| `backend` | Backend |
| `architecture` | Architecture; scouting counts as this |
| `docs` | Docs: rules, skills, notes |
| `ops` | Ops: machine setup, deployment, networking |
