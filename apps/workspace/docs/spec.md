# tome behavior specification

## Desktop workspace

In **Settings → General**, saving the profile sends only the changed name and working folder. A completed save leaves any newer edits in the form. A refresh discards unsaved edits. See the [settings fields](http-api.md#workspace-settings).

The [native desktop window](desktop.md) connects to a local host. The launcher checks `/api/health` before opening the window and refuses a service with a different identity. It starts a Node host only when the port is free. On normal exit it stops only the child it started. A separately managed host keeps running. The browser workspace and native window share the host database. Each client keeps its own display preferences.

[Phone access](phone.md) starts off. The default connection is private Tailscale Serve. A successful connection survives host restarts at the same HTTPS origin. Explicit host configuration takes precedence. Only the local host can change the connection or issue owner pairing codes. [Guest discussions](sharing.md) require a separate opt-in and an individual invitation. Pausing guest access preserves owner sessions.

Opening [Computer → Screen](chat-and-voice.md#watch-an-agent-use-its-computer) attempts a browser launch on demand. The host reports [browser readiness](http-api.md) separately from host health. After a failed launch the owner can retry without restarting the workspace.

When opening a new document, the browser waits up to 2.5 seconds after navigation starts for that document’s load event. A delayed event from a previous page or an embedded frame cannot finish that wait. A change within the same document skips the wait. If a page has no title yet, the activity shows the URL.

Stop follows the run on screen. A delayed click for a finished turn leaves a newer turn and its pending decisions alone. A guest can request cancellation only with an effective stop grant. [Request format](http-api.md#stop-a-displayed-run)

A thread keeps its conversation ID through a host restart. Sidebar width, archived thread timestamps, split layouts and the thread sidebar choice belong to the device. New activity resurfaces a locally archived thread. Closing a view leaves the underlying run active. The [Subagents panel](subagents-and-a2a.md#follow-a-delegation) lists live and failed work separately from collapsed history.

The [local editor and Git controls](http-api.md#local-repository-and-file-edits) run on the host. A save uses the reviewed file version. Stage, unstage and commit use a repository snapshot. Files can change outside tome. Review before committing. Worktrees are regular Git checkouts and branches. Creating one leaves the original working directory in place.

## Local diagnostics

Recording starts disabled on a fresh host. Only a local owner can enable it, read the timings or erase them. An enabled host retains at most 1,000 completed steps and filters out entries at least 24 hours old. When a worker reports a time ahead of the host clock, the host uses the receipt time so clock differences cannot extend retention. A clear invalidates queued and in-flight records. The setting survives a normal host restart. Disabling also clears history. Agent execution and failure propagation must work with unavailable recording storage. See [API](http-api.md#local-diagnostics) and [tests](../plugins/workspace/test/diagnostics.test.ts).

## Scheduled work

The optional [inbox](background-tasks.md) accepts owner requests by chat and event ID. An identical retry returns the saved request. A changed request conflicts. Each occurrence has its own stable submission and delivery key. A successful repeat advances directly to the first future interval. Approval and tool policy apply as in the original chat. A delivery retry never starts another model turn. The receiver owns deduplication. The host runs one inbox worker per workspace database.

## Tasks and revision checks

The sidebar groups active and waiting descendants under the parent. The compact bar prioritizes pending decisions and unresolved failures. History stays available when a task ends.

In an eligible local Git project, `spawn_subagent` automatically creates a separate worktree for a writable background run. The host saves the mapping with the channel. Explicit isolation requires a committed local project and a valid worktree. A fork of an isolated chat keeps its worktree. [Scope and cleanup](tasks.md#work-in-a-separate-folder)

A review applies to the displayed Git snapshot. A recognized check through the workspace shell records a command label, exit status and time. A current result requires matching snapshots at start, finish and read time. An earlier check that finishes late cannot replace a newer one. tome keeps the last check for each folder. [API limits](http-api.md#local-repository-and-file-edits)

## Home and appearance

A fresh host starts with one profile named tome. Migration 19 marks the built-in profile and existing projects explicitly and binds existing chats to tome. A project has an optional owning profile. Creating a project from a profile leaves project instructions empty unless supplied. Creating from another project may copy or inherit its instructions. Forks retain the selected profile. Workspaces with additional profiles expose a switcher on Home and in the tome menu. The desktop command `/agent` opens settings. [Switch profiles](desktop.md#switch-profiles)

Project chats intersect the profile and project tool sets, subagent and delegation flags. A restricted app must grant access to both IDs. The stricter approval policy supplies the combined default. A custom profile’s selected model takes precedence over project defaults. An explicit chat choice still wins. Each profile keeps its own personal preferences.

Home orders pending approvals ahead of running main conversations. Active subagents without a pending approval stay under their parent. The recent list contains at most three main conversations with a last message, ordered newest first. It excludes delegated threads and work already shown in progress. The sidebar shows recent threads. With the sidebar closed, Home shows the recent list. A fresh workspace has no user skills. A project chat identifies its selected profile and names the project separately. The prompt distinguishes the project name from the assistant and the selected model. When projects are enabled, the Home picker can create a project or select one. **New chat** returns to Home without creating an empty conversation. Direct chat creation from project or agent settings starts a conversation immediately. Project settings follow the selected base by default. The project can resume following an overridden field. Parent restrictions still apply to tools.

The [appearance picker](../plugins/appearance/web/theme-picker.tsx) offers two built-in themes. **Black** is the default and uses `wallpaper: "Plain"`. **Nocturne** uses `wallpaper: "Nocturne"`. Both select Dark mode on this device. Custom gradients, photos and imported display settings are separate. The client stores these choices per device. [ThemeFileSchema](../plugins/appearance/contract.ts) requires a name and six-digit hex accents for light and dark modes. JSON imports must fit in 4 KiB. Unknown fields fail validation. Exports replace photos with `Plain`.

[Nocturne](../plugins/appearance/web/nocturne.tsx) projects a mesh on the device. Drift moves the mesh, Glow changes its lighting and Still renders a static frame. Reduced motion stops animation. Hidden documents stop drawing. A [workspace backdrop](ui-extensions.md#react-to-a-reply) takes precedence. New successful text replies signal completion. Opening a saved chat is silent.

**Reset appearance** selects Black, Dark mode, default accent colors, Drift, Sans, Classic, Off, Regular and Standard. It sets visibility to 65% and blur to 1 px. Switching themes keeps a saved photo available. Removing the active photo restores `Plain`. [Browser checks](../plugins/appearance/test/themes.browser.mjs)

The [appearance tool](ui-extensions.md#customize-by-chat) returns a validated proposal. Empty changes, unknown keys, duplicate pins and access-policy fields are invalid. Preview is temporary. Keep writes to the current device. Undo restores the previous choices while the card remains mounted, including whether the device inherits the host theme. The default agent has this tool. Manually restricted agents retain their tool lists.

## Interface extensions

Device views and panels switch immediately. A host owner can [switch optional built-ins](app-extensions.md#turn-host-features-on-or-off) while tome runs. Tool changes require idle agents and workers. A paired device cannot change this selection. Host exclusions and service dependencies take priority.

Each [app extension](app-extensions.md) owns a service name. An embedded replacement with that name supplies the handler in place of its bundled service. Unknown launch exclusions, duplicate registrations and more than one active worker launcher fail startup. A custom launcher enables session workers and cannot override private folder isolation. A disabled service contributes no handler or agent entry. Its declared tool groups are excluded from host and session workers. After a startup error the host closes successfully started services in reverse order.

A trusted [workspace module](ui-extensions.md#add-local-commands-and-chat-views) can provide navigation, a message input, a transcript, a layout, wrappers for individual messages and tool calls, a waiting indicator, a backdrop, a draft view and local slash commands. The extensions settings page uses standard navigation for recovery. Enabled page definitions supply destinations, Home shortcuts and corresponding slash commands.

The local owner can install only modules offered by the operator. Management rejects paired devices and live mutations in private mode. Failed imports or registry changes keep the previous installation. Removing the file from the offer list excludes it on the next launch. Review code before installation because the module runs with host privileges.

The device selects one [chat workspace](ui-extensions.md#choose-a-chat-workspace). Standard is the only included workspace. The selector appears when a second workspace is available. The web build discovers trusted components in `src/extensions/workspaces`. The owner may also [install a standalone module](ui-extensions.md#install-a-workspace-module) in this browser after reviewing its code. Selection loads only the chosen module. Removing the selected module restores Standard. Each workspace can supply a layout, a message input for Home and chat, and a conversation transcript. Standard components fill omitted slots. Unknown saved selections use Standard. A failed load or render offers a reset. Device-installed HTML stays inside its frame.

A [trusted module](ui-extensions.md#add-views-to-a-trusted-tool) may supply an application panel and an optional chat card or workspace pane for one of its own tools. The server validates the complete set of tools, panel IDs and tool view IDs before replacing registrations. Removing a view dismisses its pane and keeps the underlying results. Cards receive a single status and display value. Panes receive the matching calls from the loaded conversation. These frames cannot save device state. [Registration tests](../test/host/extensions/host-extensions.test.ts) · [Live view tests](../plugins/tools/test/tool-progress-and-code.browser.mjs)

An enabled [UI extension](ui-extensions.md) can contribute a panel, a Home widget or settings. Home places widgets between running work and recent chats. Enabling and disabling are device preferences. Removing a device extension clears its saved state. Host replacement validates the whole list before notifying clients. Invalid updates preserve the active list. Each frame can save its own JSON value up to 16,384 characters. [Host tests](../test/host/extensions/ui-extensions.test.ts) and [browser tests](../plugins/extension-manager/test/extensions.browser.mjs)

In a host running session workers, a managed module update must pass validation in the host and every active worker. The host defers new worker launches until the update finishes. A failed update leaves the previous installed module selected. The [two-worker test](../test/host/session-workers.test.ts) exercises rejection and retry.

## Conversation and execution

The workspace keeps a request ID for a failed draft while the message form remains open. Retrying the same request after a lost reply returns the original submission, including after a host restart. A successful send or an edit starts a new request. The terminal follows its own submission through completion. The host rejects unavailable attachments and skills before committing the message or changing the agent configuration.

The [workspace guide](model-context.md#ask-about-this-workspace) is part of the user conversation's system prompt. The host generates the navigation hints from the enabled application services and launch mode. The request uses the current tool set, workspace approval preference and chat or agent policy. Dedicated workers receive the same navigation hints. A subagent or external request receives no owner guide. Prompt text cannot enable an action or authorize a call.

Only independent batches of built-in `read`, `find`, `grep` and `ls` calls may overlap. A mixed batch keeps its execution order. Per-call approvals, assignment limits and read-only checks still apply.

A [named helper](subagents-and-a2a.md#work-with-a-named-helper) has a separate conversation. Initial context is fresh, recent text or a fork through the preceding completed answer. Retrying a fork uses the original conversation. Follow-ups reuse the thread. A sibling may await a reply from an idle helper. A busy sibling accepts an asynchronous message. Use `action: 'wait'` to wait for existing work without a new message. Delivery of [background results](subagents-and-a2a.md#choose-what-to-share) occurs on the next model request. The caller can opt into one tool-free correction of a malformed structured reply. Only the parent can configure, stop, archive or restore a helper. Tool restrictions apply to nested calls and forks. Waiting calls can require a [validated JSON answer](subagents-and-a2a.md#ask-for-a-structured-answer).

The local [terminal client](desktop-and-cli.md#use-the-terminal) shares the host’s HTTP session policy, tool registry and approvals. A terminal submission to an existing busy chat uses the engine’s reject policy. A rejected request must leave the conversation preview and history intact. The `--read-only` option for new chats limits model tools and skips creating document working copies. Forks inherit the read-only flag and the source approval mode.

Type `/` on Home or in a conversation to see actions and eligible skills. Actions open existing controls. A skill with arguments sends those arguments together with its instructions. An unknown command waits for correction or Escape. If the requested skill is unavailable, the host rejects the request.

[Session workers](desktop-and-cli.md#run-chats-in-separate-processes) default to off. With workers enabled, a single locked host launches up to four chat processes. A process claims work only for its own tome conversation ID. Other chats wait durably for capacity. The host handles shared services, approval decisions and work without a conversation. A worker's lifetime may be shorter than its chat. Closing an idle process leaves its stored waits intact. One chat can resume in a new process after a decision or crash.

[Isolated workspaces](desktop-and-cli.md#give-each-chat-its-own-files) imply session workers on Linux. The data directory records the choice across restarts. The host refuses to start if it cannot create the required namespaces. Conversation IDs determine persistent project folders. File tools, working copies, @mentions, project instructions, previews, commands and terminal sessions follow the active chat. A fork or subagent gets a new folder. The server validates the chat against its agent before opening files or a terminal. Browser control and connected services remain shared by the owner.

For a [versioned offer](app-extensions.md#publish-a-versioned-bundle), the host accepts prebuilt `.mjs` and TypeScript `.ts`, `.mts` or `.tsx` entry points. A list request can build code. It cannot import the candidate or change the selection. The host checks the digest of the reviewed output before import. It validates the service, registry and active workers before it replaces the saved selection.

One atomic file replacement saves the content hash, enabled state, previous revision, build inputs and successful change record. The previous revision is the last different installed copy. Disable and enable preserve it. Restore exchanges the two copies after verifying the selected bytes. Remove drops both copies and retains history. None of these actions edit the offered source.

Each offer retains 50 numbered decisions, including failed attempts when storage permits. A failure before publication preserves both selected revisions. An interruption can leave no entry for an unfinished attempt. Startup reads the last saved decision and discards unreferenced outputs. A worker that misses a saved change must reload that decision on its next launch. [Update and recovery checks](../test/host/extensions/module-updates.test.ts)

The host loads a bundle service once per active revision. Existing host calls can finish on the old revision. New requests use the selected service. Clients fetch the combined [extension views](http-api.md#extension-views) after a change or reconnect. These guarantees cover registration and selection. They cannot undo effects of extension code. [Lifecycle and recovery tests](../test/host/extensions/bundles.test.ts)

The host only imports modules named in its launch configuration. A successful watched reload combines the module list with the programming interface's fixed extensions and preserves the built-in and connected tools. Entry files and local static ESM imports reload together. A rejected edit keeps the previous registrations in running processes. Newly launched workers need valid module files on disk. In worker mode, use extension files for all host modules. Under isolation, keep local imports inside a [configured bundle folder](desktop-and-cli.md#give-each-chat-its-own-files).

An agent has a workspace, instructions, a model and an enabled tool set. A chat identifies one tome conversation for that agent. A run executes submitted work. A subagent is another agent with its own conversation. An owned child keeps the parent busy until the child settles. A foreground tool wait parks in the engine and survives restarting the host. In tome, a child run can also perform ordinary background work without a model.

The file list returns at most 100 recent attachments linked to existing chats, with optional filename or chat title search. The chat message input leaves a draft upload unlinked until the message is submitted. A tool can share a file directly in its active chat. File revisions open the original chat and use the same tool permissions and approval policy.

A message can include text, attachments and a skill. Text uploads contribute up to 12,000 characters each. Word and Excel uploads supply local working copies in writable local conversations. Other chats receive metadata. PDFs and PowerPoint files supply attachment metadata. Files shared by an agent retain their original bytes for download. Idle chats begin a turn. A busy chat can queue a follow-up or steer its current turn. Each accepted message takes its model, thinking level and active tool selection from the chat and agent configuration. The model receives the tool names and coding instructions that apply to that turn. A reconnect restores saved text, available thinking summaries and tool output for the current run. Leftover progress from earlier runs cannot make an idle chat appear busy. Forking creates an independent conversation branch. Compaction summarizes older context. [Chat](chat-and-voice.md), [subagents](subagents-and-a2a.md)

If the host cannot clear a draft after saving an answer or tool result, it logs a warning and keeps the committed result.

With the same persistent data and tools, the host resumes outstanding work when it restarts. Replay-safe tools can execute again. Interrupted unsafe calls preserve committed progress and surface the uncertain external outcome. The host uses SQLite WAL with `synchronous=NORMAL` by default. A sudden power loss can undo recent commits. Use `TOME_SQLITE_SYNCHRONOUS=FULL` to sync each commit. If saving an interrupted model or tool checkpoint fails, the host warns that the latest draft may be missing. [Restart behavior](desktop-and-cli.md#resume-work-after-a-power-outage)

The first database open commits the workspace schema, migrations, user settings and the default agent together. An unsupported workspace version fails before initialization. Concurrent openers observe the same initialized database. [Database initialization test](../test/host/database-initialization.test.ts)

A successful send clears only the submitted message input values in the open conversation. A failed send retains the draft. An open tab reconnects after the host restarts at the same address. It fetches the current state and leaves unsent text in place. A browser reload can lose a draft. [Host restart test](../test/browser/chat-browser.mjs)

A shared HTML file can render beside chat or show its source. The preview runs in a sandboxed frame with scripts, external resources and form submissions disabled. A downloaded copy opens under the user's own browser settings.

The conversation details panel shows the current settings, usage totals and per-response token counts including cache reads and writes on desktop and phone. The optional [context and spending breakdown](chat-and-voice.md#continue-a-conversation) estimates current token shares and groups saved reply costs by chat family, time, project, machine or model. The compact spacing preference changes presentation. tome's automatic compaction changes the model context while preserving the stored transcript. Use `/compact` for an early summary, `/fork` for a new branch and `/export` to download the full saved conversation as Markdown. Export and regeneration can read earlier pages without expanding the visible chat.

Once the runtime accepts a message, a failure to save or refresh its sidebar summary cannot turn it into a failed send. The host logs a warning. The summary can stay stale until the next turn. A failed upload link can leave a file out of Files while the transcript still has the attachment. A reply still ends if saving its sidebar summary fails. [Message recovery tests](../plugins/chat/test/conversation-history.test.ts) If stopping a chat fails, deletion stops before the chat record is removed.

Viewers connecting together wait for the same browser stream. If the browser disconnects, a replacement waits for the old process to release the agent’s browser profile. Closing the agent cancels any queued reconnect. On reconnect the first image comes from a live frame or a fresh screenshot. A newer frame takes precedence over a screenshot still in progress. If startup fails, every waiting viewer sees the error. Reconnect to try again. If a static preview fails to reload, it reports the error alongside the previous frame. A successful navigation clears the message.

### File tool failures

If a request supplies a malformed `edits` value, the edit fails before the tool writes the file. A valid single replacement in the same request cannot override that error.

Local `grep` and `find` calls report an error for a missing search root. If the search skips unreadable entries or reaches its scan limit, the result includes an incomplete search notice. Choose a narrower folder to check the remaining files.

## Permissions and live activity

The chat shows a [reasoning indicator](chat-and-voice.md#read-a-live-reply) only on a provider signal. A live summary starts expanded when text arrives. A saved summary starts collapsed. Completed content replaces streamed fragments. Redacted blocks and signatures do not appear in chat. The host clears the live indicator between turns and reconciles it against saved replies.

On a new message, the capabilities section distinguishes direct tools from actions available inside Code Mode. The direct list matches the model declarations. A connected app's access list controls which workspaces receive its tools, including when a saved tool list contains an old app tool name. [Available capabilities](README.md#what-can-my-agent-do)

The client ignores delayed tool events and errors from an older run while another run is active. Computer actions check cancellation and wait for agent control before acting. Taking control pauses new agent inputs. It cannot undo a click already sent to the browser. [Stream tests](../test/browser/live-events.test.ts) and [computer tests](../plugins/computer/test/terminal-and-browser.test.ts)

A named model proposal can appear as preparing before approval. Only visual computer tools open Screen automatically on desktop. Below 768 CSS pixels it updates the suggested tab without covering the conversation. A running tool can publish output before returning. The collapsed row shows a short preview and the expanded row shows the latest progress. A view refresh recovers current progress. A settled call displays the saved result and attachment details. When a top-level bash call returns an exit code, the tool result retains it in `details.exitCode`. The transcript displays the code without inferring a verdict for other commands or changing the model’s words. A completed source-file download remains available after a page reload. A remote A2A result includes the peer's state and its task ID when supplied. An `input-required` task awaits the receiving host's approval or input. [Live tools and code](chat-and-voice.md#watch-tools-and-read-code) · [Delegation](subagents-and-a2a.md#connecting-remote-a2a-agents)

The message input lets the user inherit an agent policy, ask for actions, ask about every unmatched tool call, or auto-approve the chat’s enabled tools. A saved matching rule can allow, deny or request confirmation. tome-specific rules take precedence over workspace rules. A disabled tool and the read-only child restriction are enforced at execution. Connected services ask by default unless an applicable grant or explicit chat auto-approval permits the action.

The [approval extension](app-extensions.md#add-an-approval-policy) checks direct and nested calls after argument hooks. A policy can require a one-time decision or deny a call. A denial takes precedence over requests to ask. A pending decision survives a policy reload. The host requires a stored decision for the same call and arguments before resuming it.

In chat, each script groups its nested calls by `parentCallId`. Completed scripts can show the recorded input preview, duration, status and error for each call. The host keeps a bounded preview, which can end inside a value. The app shows incomplete text as a preview. A tool can supply a separate [target](../../../docs/runtime-contract.md#nested-call-targets) that survives restart. For successful writes and edits, the recorded display path takes precedence over the requested path. A successful nested call does not guarantee that its full output was stored.

A decision records the approved invocation, its arguments, its scope and its audit event in SQLite. The host redelivers a committed decision after interruption. Execution events drive the computer pane. File tools open Files, browser tools open Screen, and shell commands open Activity. Closing the pane or changing the tab gives the user control of its display for the rest of that run. The Terminal tab runs an interactive shell separate from the agent's command calls. [Approval and computer guide](chat-and-voice.md), [policy](../plugins/approvals/server/policy.ts)

## Connected apps and extensions

Open **Settings → Plugins** to manage host features and device views. The workspace uses [the shared plugin package](../../../packages/spine/README.md) for lifecycle management, worker updates, local revision history, permissions and client connections. The workspace owns the authentication rules for each route.

A workspace plugin can declare a host service and an agent contribution together with `definePlugin` from `@tome/server/v1`. The workspace uses the [host lifecycle](../../../docs/spec.md#application-plugin-lifecycle). An embedded application passes plugins in `appExtensions` at startup. A managed TypeScript file supplies a single versioned plugin. Its host service runs on the host, and each active worker validates the same agent contribution. Managed files cannot replace the worker launcher or declare startup dependencies. A device-local view remains on that device.

[Built-in extension groups](desktop-and-cli.md#choose-built-in-extensions) are loaded once per runtime. Excluded groups stay absent across trusted module reloads. Saved agent choices are preserved. The active tool set takes account of the registered tools, agent settings, app assignments, delegation policy and read-only status.

Search is opt-in. Only the search query goes to the public directory along with fixed pagination and version parameters. Selecting a result fills in the server address for review. Connecting, choosing workspaces and authorizing actions are separate steps. Canceling a sign-in invalidates the pending attempt. A late callback cannot reactivate it.

Local provider callbacks show success after the provider accepts the token exchange. A failed exchange leaves the browser on an error page. Device-code providers display their own sign-in pages. The app shows completion after saving the connection.

If initial tool discovery fails, Apps keeps the original failure message when the transport closes. Reconnect after the service recovers to load the tools again.

Remote MCP apps can sign in through the browser, verify a one-use callback, store grants encrypted and refresh expiring credentials. The callback distinguishes a connected app from a saved grant that still needs tool discovery. A revoked grant requires the user to reconnect. [Remote MCP sign-in](providers-and-auth.md#remote-mcp-sign-in)

The host checks the shape of provider credentials before saving them and after decrypting them. The decrypted kind must match the stored kind. A damaged credential reports a recovery error without including its contents. Google sign-in and connection discovery use the same token and expiry checks.

A saved skill or connection with an empty `agentIds` list is available in every workspace. A missing, malformed or mixed-type list fails to load. The host also validates approval arguments, policy names, conversation roles and subagent statuses against the shared contracts before presenting them.

Apps are opt-in. Each new connection has exactly one endpoint. A local process requires a nonempty command and an HTTP service requires an HTTP or HTTPS URL. The host rejects contradictory endpoints before writing to storage. When loading existing rows it ignores any field belonging to the inactive transport. [Endpoint examples](http-api.md)

An app specifies a transport and which workspaces may use its tools. In the connection form, the initial selection and the selection after clearing **All profiles and projects** both use the selected profile ID. Pinned projects have no effect on either selection. tome handles JSON-RPC, pagination and tool-list notifications. tome supervises local MCP processes and supplies encrypted per-service credentials. Gmail, Calendar and Drive request their service's read scope. Gmail can additionally request draft and send access. Google Workspace tools use stateless discovery, per-request capabilities and paginated results. When Google requests one-time confirmation, the pending run stores the request state, shows the provider's question and resumes with the user's decision and the original arguments. Expiring account tokens can refresh while a grant remains valid. A user-supplied bearer token follows its issuer’s renewal policy. A2A connects a remote agent through its agent card and JSON-RPC API. Trusted host plugins can supply and reload tools through the server’s Node API. [Connections and extensions](connections-and-skills.md)

[A2A text tasks](subagents-and-a2a.md#receive-a-task-from-another-agent) support send, status and cancellation. Discovery records the selected RPC address and protocol version. A failed refresh blocks dispatch. A task belongs to the receiving workspace. Private chat IDs cannot be used as peer tasks, and pending local approvals remain under the receiver’s control.

The [device map](phone.md) distinguishes paired clients, SSH targets and independent agents. When following a task, tome can request tool names and states. A [reviewed copy](subagents-and-a2a.md#copy-a-chat-to-another-host) creates an idle conversation at the destination. The sender retains the original. Only a new local request can start work in the copy.

The default [Code Mode](connections-and-skills.md#code-mode) menu includes `read`, `write`, `edit`, `bash`, `spawn_subagent` and `codemode` when allowed. Other script-callable tools use discovery inside the sandbox. Tools restricted to model callers stay direct. With Code Mode disabled, the agent sees all its enabled model tools directly. An owner-supplied Code Mode extension controls its own presentation.

An approved script still passes each action through the same permission checks. A nested action with a saved wait can resume after the host restarts. An interrupted action that may have taken effect and has no saved result can report an interruption instead of repeating the action.

Default agent permissions include `codemode`. Explicit tool lists, including an empty list, are respected. Turning it off removes the tool and its script instructions from the next model request. A chat or standing grant for a script matches its exact source. With the default policy the built-in sandbox may run without a prompt. Each action it requests follows the same tool grants and checks as a direct call. An explicit ask-each-time policy also covers the script. A host replacement for Code Mode receives ordinary tool checks.

Agent settings and `/tools` use one editor for agent permissions. Saving changes the selected tools across that agent’s conversations. Disabling a tool blocks the call even if the model saw it earlier. Calls inside a script use their parent call ID and local ID together to keep live output separate. A completed file or appearance action can add a card to the transcript. [Tool access](connections-and-skills.md#code-mode)

Tools authored in chat belong to their creator agent. `save_tool` validates the name and runs the example before persisting the JavaScript. The first save enables the tool for that agent. A successful update replaces the code and preserves its enabled setting. The registry refresh makes the tool available on the next model request in the same conversation. Startup restores saved definitions. Selecting an agent-authored skill adds its instructions to a message. [Create a tool or skill](connections-and-skills.md#create-a-tool-from-chat)

## Voice input

Browser voice submits recognized text through the same conversation API. The microphone and reply playback have separate controls. Hang-up releases capture while accepted work and pending approvals continue. tome uses an injected transcriber, an on-demand local Whisper process, an HTTP service or available browser recognition in that order. Dictation creates an editable draft. Call mode sends each completed utterance. Browser errors stop automatic retries. Reply playback uses the device synthesizer by default or the configured host speech program. Failure leaves the reply available as text. A microphone disconnect ends capture. [Voice input and playback](chat-and-voice.md)

## Optional discussions

A [discussion invitation](sharing.md#give-a-person-access-to-more-discussions) identifies a guest. Optional workspace, ancestor project, local project and conversation rules can include other user-started discussions. Any matching block wins. A viewer rule caps the role even in the original chat. Removing a cap restores the saved role if other rules permit. A broader editor rule cannot promote a direct viewer in the original chat. Inherited roles start with no task control or private history. A file or extension item needs a separate individual or discussion-wide grant. A read grant caps overlapping edit grants. Each action also requires the applicable workspace, ancestor project, local project and conversation limits. The limits apply to posting, history, downloads and stopping a run. The server checks current access for each request, including previously issued file URLs. Changing limits does not delete invitations or move access between projects.

A [shared extension item](http-api.md#extension-resources) belongs to a conversation. The same item ID in a different conversation requires a separate grant. An individual block overrides a discussion grant. Removing that block restores any applicable discussion grant. Text and JSON edits require an editor role, a writable item, a matching revision and permission to post. JSON reads and writes must match the declared schema. Downloads require both history and download access.

The [resource policy](../plugins/sharing/server/resource-policy.ts) resolves grants by invitation, discussion, extension and item. It applies to attachments, shared Notes and registered extension items. A personal block wins over all positive grants. Read access limits overlapping edit grants. Attachment links require downloads. Notes and extension items require shared history. A registered download requires both. Items without a grant stay private. Other host functions, including tools, credential management and terminal sessions, are outside this guest interface.

A writable item can offer named actions. Only effective editors can use them. When actions are present, the host rejects full replacements. The host reads the current value, compares revisions, applies the selected transformation, checks the output and writes through the extension in one transaction.

Task control and history access default to `none` on every invitation. An owner can grant `status` or `stop` for task control, and `answers` or `conversation` for history. A permission update resets omitted grants to `none`. The UI sends all three selections together. A history grant shares up to 50 messages with up to 16,000 characters each. The response omits tool calls, thinking, compaction records and attachment metadata. Shared text can include information from those sources. Guests cannot approve tools. A discussion post never starts an agent turn.

[Session access](sharing.md#steer-the-agent-together) starts disabled. A joined direct collaborator can receive a steering grant if posting and shared history are effective and replies or both sides are visible. The host checks membership before preparing the request and again before submission. The guest name and delivery choice persist with the message. Retries use an admission key scoped to the membership and nonce. Switching to viewer clears steering and reduces preview interaction to watching. Choosing private history clears steering. Changing a project or chat limit only pauses the affected grants.

A local preview has one random grant ID per launch. An explicit read grant permits frames and a collaborator edit grant also permits pointer and keyboard input. Both require the history limit to allow sharing. Disabling posting suspends interaction. Forwarded ports and inherited memberships have no preview grant. [Session tests](../plugins/sharing/test/multiplayer.test.ts)

The feature requires an HTTPS origin and explicit enablement. It applies only to user-started chats. The host creates an invitation for one guest label and role. Claiming it atomically consumes the secret. Role and expiry are checked on each authenticated request. A revoked or expired membership cannot read the feed or post again. A viewer can read. Only the owner and collaborators can post.

A post is ordered by a database sequence and identified for retries by channel, author ID and client nonce. Retrying the same body has no extra effect. Changing the body under the same nonce returns a conflict. The server supplies the author's label and owner flag. The latest 100 posts form the guest view. Removing a member keeps the posts. Restarting the host preserves valid memberships. The dedicated guest entry point receives no workspace credentials, approvals, terminal or event socket. A separate member grant allows downloads of an individual chat attachment. A role change leaves file grants unchanged. Membership removal revokes all grants.

Only an explicit owner action moves a suggestion to the private draft. Sending that draft starts a normal turn using the owner's policy. The owner can post a selected answer or grant history access. [Usage and limits](sharing.md)

## Remote tasks

[Send task](subagents-and-a2a.md#send-a-task-from-the-app) targets an enabled, connected agent by its saved ID. The host sends the selected text. The receiver owns execution, approval and cancellation. A status check uses the task ID and never resubmits the prompt. An immediate message may have no task ID. An interrupted request can leave work running at the receiver. Confirm the result there before sending it again. Optional HTTPS task ingress requires a separate explicit setting and bearer token.

## Agent memory

Workspace database migration 14 stores [saved preferences](desktop.md#save-personal-preferences) by agent ID. Only an explicit save changes the text. Editing pins the revision seen when the draft began. A reconnect can refresh the saved text without replacing an open draft or its revision. If the two versions differ, the editor blocks the stale save. The [memory endpoint](http-api.md#agent-memory) checks the revision and writes in one transaction. Clearing deletes the row. Deleting the agent also removes the row.

Prompt construction reads preferences for a matching user-started personal chat. It skips projects, remote and read-only runs, and chats with unexpired guest grants. Isolated workspaces and hosts without the built-in agent settings service disable recall. Preferences convey context only and grant no tools or permissions. The bootstrap response omits the text.

## Paired devices

The QR code contains the phone origin only. The phone form suggests an editable device name. The desktop creates one-use pairing codes that expire after five minutes or five incorrect attempts. Another code replaces the active code. The desktop can cancel a code or revoke an existing device while the phone listener is off.

**Check host** rechecks the local Tailscale connection. **Check connection** makes a fresh request from the paired device to the host. A failed check clears the previous success message. A paired browser uses its own revocable session to access the same single-owner workspace. Phone sign-in, live events and notification links have a separate loopback listener. A device that expires or is revoked loses its existing live connection and cannot start a new one. The mini PC remains the task host. [Phone setup](phone.md)

## Data and recovery

The default host holds an exclusive SQLite transaction in a separate `owner.sqlite` file while it owns the data directory. Two instances cannot own one directory concurrently. Closing the process releases ownership without taking a write lock on the application database. Once tome acquires the lock, it replaces a timestamped `server.lock` left after a crash, even if the operating system reused the old process ID. A live process referenced by an older PID-only marker still blocks startup to protect workspaces opened by earlier hosts. `--no-lock` disables that guarantee. Session workers require locking.

Hosts can opt into [daily database snapshots](hosting.md#daily-database-snapshots). Settings exposes verified backup creation, authenticated downloads, deletion after confirmation and portable JSON import and export. The shared SQLite database stores tome conversations, engine state and tome records. Workspace files, attachment bytes, the master key and browser profiles live on disk. A verified SQLite backup checks the database copy. Keep the master key, workspace files and attachments separately when moving a complete installation. The JSON interchange export includes conversations, agents, skills, agent-authored tools and chat settings. Import keeps an existing host tool or saved definition when its name is already present and preserves the receiving agent’s existing tool selection. Imports accept older chat records that inherit their agent’s approval setting. Model credentials and service connections must be configured on the destination of a JSON import. [Backup commands](desktop-and-cli.md), [archive implementation](../plugins/backups/server/archive-service.ts)

tome checks the conversation archive and chat metadata before it restores agents. If a chat field has an invalid type, import stops. An agent whose directory name resolves to `.` or `..` is skipped. Existing agents keep their workspace directories.

The local host, its operating system account, installed extensions and connected services define the deployment trust boundary. Browser-worker execution in the tome framework lets developers build a different browser-only app. tome’s server and local tools run in Node. [Security model](security.md)

## File changes in chat

**File changes** includes successful edits and writes from the current request. Commands stay in Activity and the transcript. A recognized check can open **Changes** for a local checkout. Verification follows the checkout revision, even across requests. Reading earlier messages leaves stored entries and fork positions intact.

Host-only [worktree actions](tasks.md#review-a-finished-worktree) require a finished same-project subagent, the assigned branch, matching parent and child snapshots and an idle project. Integration can fast-forward, merge, squash or rebase in the child before fast-forwarding. Git first checks the combined tree without writing files to the parent. A conflict blocks integration. A resolution request targets the original writable child and requires a later review. Discard keeps the branch and prevents the removed checkout’s conversation from silently executing in the parent directory. A stopped workspace copy relocates complete internal worktrees, clears cached verification and rejects external links.

An edit proposal displays the requested replacements. A successful direct edit uses the recorded unified patch. A direct write can also attach a patch when automatic reads are permitted. Each input must be plain UTF-8 text of at most 128 KiB. To keep the host responsive, comparison stops at a 4,000-line edit distance or a 40 ms computation budget. A write can succeed without a patch. Reopening a conversation does not recompute changes from the current workspace.

The client counts added and removed lines from one file's patch, excluding headers and missing-newline markers. It falls back to plain text for malformed patches, patches longer than 524,288 characters or more than 6,000 hunk lines. Keyboard and touch users can inspect changes without starting a new run.

Unified changes use one aligned column with original numbers for deletions and updated numbers for all other lines. Split changes retain both sides' numbers. Below the desktop breakpoint, an open split view returns to unified. The preview shows hunk headers only when there are multiple hunks. Copying preserves all headers. [File change tests](../plugins/coding/test/file-diff.test.ts) · [Browser scenario](../plugins/coding/test/file-diff.browser.mjs)

## Workspace behavior

[Nested panels](ui-extensions.md#move-a-panel-or-group) support moving subtrees within a desktop secondary split. A move preserves internal ratios and each view occurs at most once. A target inside the source group leaves the tree unchanged.

[Guest limits](sharing.md#project-limits) intersect ancestor projects, the current project, the conversation and the invitation. A missing parent or cycle grants no access. [Note edits](http-api.md#notes) validate access and the previous revision inside the same transaction. The host rejects stale writes. The sharing switch never publishes a new group automatically.

A [relay](relay.md) registers a single connection per hostname with an operator-issued secret. It forwards only to the phone listener. Device pairing, discussion access and individual file checks still run on the host. Only the desktop can enroll or reconnect the workspace. Enrollment requires the configured workspace and gateway addresses. A saved grant is reused on restart.

The [offline copy](desktop-and-cli.md#copy-a-stopped-workspace) requires a stopped host and a fresh destination. It retains the master key, rebases managed paths and clears device and guest access in the copy. The source remains available for recovery. Only one copy should run.

On desktop, the workspace can split vertically or horizontally and nest panels for different tabs. Removing an unavailable tab collapses its divider. The main split ratio persists with the selected layout. The browser profile stores the secondary panel tree per conversation in local storage. Restoring it filters duplicates and unavailable tabs. Selecting another open secondary tab swaps the two panels. A phone shows one panel at a time.

Code Mode can persist up to 500 characters of successful nested text output for tools named by `previewOutput`. The workspace selects `write` and `edit`. Script results remain separate from nested tool details.

The new project form suggests the local folder name until the user edits the name. Advanced options select a settings source and enable following its settings by default. The project starts with a copy of those settings. An optional parent link resolves model settings, instructions and tool restrictions through the hierarchy. Local overrides take precedence. Missing or circular links cannot grant tools. A remote alias constrains machine selection. A configured remote root selects that machine for coding tools, Files, and the default terminal. File previews use the same 256 KiB cap as local previews. A missing assignment cannot route an operation to the host. Only the parent can change a helper’s assigned machine. It can wait for the current turn to finish. The operation preserves the conversation and tool limits. A [handoff](subagents-and-a2a.md#give-a-helper-a-machine) optionally copies one selected report. Current processes stay on their original machine. Portable import assigns a new local folder and preserves the parent link and machine restriction. Remote execution still requires host configuration.

A named terminal belongs to a host data directory, chat and folder. The tmux process can outlive the app. Reboot ends the process. Local port forwards close with the host. tome terminal and remote command tools are opt-in and unavailable with private folders. The system cannot infer that a command succeeded from a disconnected shell.

For a workspace with a root `AGENTS.override.md` or `AGENTS.md`, the first existing file in that order is eligible for the model prompt. The read tool must be available. The loader skips automatic inclusion under Ask each time or a matching ask or deny rule. Only a single-link regular UTF-8 file of at most 8 KiB passes the loader. No package scripts run during discovery. A successful workspace read also checks ancestor directories inside the workspace, up to 16 levels. An explicit file mention accepts up to four paths per user message, at most 128 KiB per eligible file and up to 12,000 excerpt characters per path. [Project context tests](../plugins/coding/test/project-context.test.ts) [Prompt and restart tests](../plugins/coding/test/project-instructions.test.ts)

Navigation and enabled extension panels share one list. Named layouts store pinned order, Home widget order and side panel width on the current device. The user can always reach Home, Settings and pending approvals. Device installation and visibility updates use separate keys per extension. Module files run on the host. HTML panels run in isolated browser frames.

Chat keeps active and failed subagent cards visible. Successful and cancelled conversations move into expandable history. Active and past lists longer than four items each get a search field and a bounded scroll area. Filtering does not change or stop work. Active work is queried independently of the recent-history limit, including when an approval predates more than 100 finished runs.

An explicit [app preview](chat-and-voice.md#run-a-project) opens a separate browser profile per chat. Only the host may start a viewer. The host closes a viewer on stop, chat deletion, shutdown or three minutes of inactivity. A configured project machine may use a registered port forward for that machine. A local project may start a trusted development script or serve static project assets. The host keeps at most three viewers. Agent-shared files and uploads record their source when the attachment is saved. Earlier files have an unknown source.

The [live preview](chat-and-voice.md#live-preview) service tracks the latest supported local file per chat for up to 256 chats in memory. A matching revision is required to read a draft. A new revision never inherits permission to run inline scripts. At widths of 768 pixels and above a free workspace can show the draft automatically. Narrow layouts use an explicit preview action. A manual panel selection takes precedence. The desktop thread sidebar starts closed and its preference spans chats. Workspace visibility and blur affect only the shared background. Zero visibility unmounts it outside Home.

Shared document preview uses the attachment’s stored identity. Markdown has reading and source modes. Text and code previews reject binary content containing a zero byte and files over 256 KiB. The original remains downloadable.

A host or an authorized local agent can [open an app](http-api.md#running-app-previews). Each conversation has one viewer. The host manages up to three viewers, including those requested by session workers. The agent tool requires `bash` and `preview_app` and accepts a local HTML entry or package manifest. A second request for the same entry inspects the running viewer. A host action can also open an existing remote port forward. An idle viewer expires after three minutes.

### Local history index

The workspace builds an SQLite FTS5 trigram index from existing records at first startup and maintains the projection with transactional triggers. Source records remain authoritative. Queries of at least three Unicode characters use a quoted match. Shorter queries search only projected text with escaped wildcards. Tool results contribute the tool name and outcome, never the raw result. Reasoning blocks and skill bodies are excluded. [History search](model-context.md#history-search)

### Host shutdown

The desktop launcher retries connection and health checks within a 12-second deadline. It requires HTTP 200 and a healthy tome service. On Unix it sends SIGTERM to a host it spawned and waits up to five seconds before a forced stop and reap. Startup failure uses the same cleanup. A separately managed host remains running when the window closes.

Concurrent callers of `close()` share one shutdown. The host attempts each cleanup step in order, including database close and lock release. Callers receive the original error for one failure or an `AggregateError` for several. If startup and cleanup both fail, the startup error comes first.

## Installation and recovery

The Linux source installer builds the native window and the workspace in parallel. The local Cargo `launcher` profile skips Rust optimization and strips symbols. Signed desktop builds use the separate release profile. A failed step cancels the other build and prevents activation. Browser-only installs skip Cargo. The installer keeps detailed build output in a private temporary file on failure unless the operator selects verbose output.

The managed launcher selects a single build. A confirmed restart uses the same port and launch flags without opening another browser tab. The requesting page reloads after the event socket reconnects. A failed update build restarts the previous selection. An update prepares the next build, prunes development dependencies and checks the command entry before switching the link. Closing an active managed installation requires confirmation on its host. A managed uninstall never follows an external project symlink. Each removal option has a distinct data policy in the [installation guide](desktop-and-cli.md#restart-update-or-remove).

Workspace schema version 3 adds per-invitation permissions for Notes. The group revision changes with content and permission writes. Guest discovery, reads and writes use the same effective permissions. Private groups stay hidden. A failed migration rolls back the schema transaction. An unknown later version stops startup.

A credential decryption failure stops a credential update. Restore the matching `master.key` before trying again. A full backup must include the key separately from the database snapshot.

## Background operation, releases and access

A [managed login service](desktop-and-cli.md#run-the-host-in-the-background) restarts a failed process independently of a desktop window. A healthy external host survives window exit. [Native releases](desktop-and-cli.md#signed-desktop-updates) verify the artifact and version before asking to restart.

Workspace schema version 4 adds resource grants by membership, extension and item. Grant checks inherit the discussion policy. Revision checks and writes share one transaction. The [host TLS relay](relay.md#managed-enrollment-with-host-tls) consumes each invitation once. A workspace configured for host TLS refuses to start without both certificate files.

## Owner machine group

Only an explicitly provisioned machine can see its group. The trusted gateway checks both memberships on every routed request. A job, phone session or guest link confers no directory access. A failed automatic placement is never retried against a different host after dispatch.

Schema version 17 adds directional machine grants, the origin of chats created by a peer, an SSH agent list for each configured alias and the destination enrollment of a pending transfer. A host validates the gateway’s caller proof and checks the latest grant at request admission. Group membership alone allows status only. Chats, replies, starting work and importing projects require access on the receiving host. Only the local owner edits the rules. Competing changes to the same revision return one success and a conflict. An enrollment change invalidates the old pair’s grants and blocks resuming transfers bound to that pair.

Schema version 18 adds workspace limits and optional project rules for linked computers and SSH work. Existing machine lists keep their exact scope. The host resolves the project and its linked ancestors at request time. A matching block overrides all grants in that tree. A broken or cyclic tree cannot supply an inherited grant. Project rules for a linked computer affect chat reads and replies. Starting tasks and transferring projects remain independent. Guest rules never grant access to the machine itself.

SSH rules act on agent and project IDs independently of linked hosts. Existing configured SSH targets allow agents with enabled tools until the owner restricts them. Disabling a target for an agent leaves the owner’s terminal and file access intact. See [machine access](machines.md#choose-workspaces-for-ssh-access).

Workspace schema version 7 adds an outgoing transfer record per source chat. A reviewed [Git move](machines.md#move-one-conversation) stores its pending snapshot before the network request. New messages and compaction are blocked on that source. A receipt replaces the pending bytes. Retrying the same transfer reuses the destination conversation. This is a resumable handoff between independent stores. It cannot atomically commit both databases or move an executing process.

The snapshot digest covers Git data, visible turns and the bytes of referenced uploads. Review returns upload names and sizes. A change after review requires a fresh digest. The receiving host records its own attachment IDs with the imported chat and reuses them on a retry. The [transfer limits](machines.md#move-one-conversation) apply before handing off the chat. The model receives only a bounded text excerpt.

## Read state

The owner and paired devices share the time of the latest acknowledged answer. An acknowledgement updates only the matching assistant answer and does not change the activity timestamp. A hidden tab waits until it is visible. [Read state checks](../plugins/chat/test/read-receipts-and-settings.test.ts)

## Skill visibility

Workspace schema version 8 adds separate local discovery and A2A publication flags. The [upgrade](../test/host/database-initialization.test.ts) keeps existing commands manual and adds `load_skill` to records with `save_skill`. A disabled Skills group prevents both actions. Instructions for an explicitly selected command remain part of its user turn.

An eligible owner chat sees the names and summaries of discoverable commands. The [skill extension](../plugins/authoring/server/saved-tool-definitions.ts) checks agent scope again on load. It cannot publish a command or overwrite an opted-in command through `save_skill`. Peer requests need [separate permission](../plugins/a2a/test/a2a-v1.test.ts). The portable archive importer skips a command if none of its assigned workspaces can be restored. [Loading, revocation and import tests](../plugins/authoring/test/agent-authored-tools.test.ts)

## Discussion participants and local skills

Version 9 scopes item grants to an invitation and discussion. Inherited members can receive specific files and resources. Grants require current access on each read or edit. The [presence checks](../plugins/sharing/test/presence.test.ts) cover separate readers and monotonic acknowledgement of shared posts. Private conversation read state stays separate.

Version 10 records a project skill by agent, slug and digest of the absolute path and contents. Discovery and loading recheck file access and the reviewed revision. No project instructions enter the public agent card. [Project skill checks](../plugins/skills/test/project-skills.test.ts)

## Shared item upgrades

Version 16 records temporary invitations in `tome_app_temporary_members`. Stopping guest links, losing the tunnel or starting the host removes those memberships. Private grants survive. See the [guest lifecycle tests](../plugins/sharing/test/guest-links.test.ts).

Version 12 adds individual blocks for extension items. Version 13 migrates attachment and selected Notes grants into the same policy. Removing an attachment or Notes group removes its grants. The [migration tests](../plugins/sharing/test/shared-resource-grants.test.ts) reopen the database and recheck access.

Version 15 adds a nullable list of allowed action IDs to an individual resource grant. Existing grants retain their earlier scope. A named list can only narrow effective edit access. If none of its actions remain available, the collaborator can only read the item. The host checks the current grant and revision inside the write transaction.
