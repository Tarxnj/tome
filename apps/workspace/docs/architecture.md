# Architecture

The workspace is a TypeScript application in `apps/workspace/`. It owns the host and uses `@tome/agent`, `@tome/ai`, `@tome/kit`, `@tome/engine-sqlite`, `@tome/environments`, and `@tome/tools`.

The workspace can [record local step timings](#diagnostic-data-flow). Recording is off by default. The chat usage view reads recorded model usage separately. A developer embedding the framework can [opt into diagnostic traces](../../../packages/telemetry/README.md) without changing how the workspace stores chats.

## Application boundaries

The workspace uses [`@tome/kit`](../../../packages/kit/README.md) for plugin selection, service lifetimes, module history, resource checks and workers. It supplies the workspace database, owner and guest policy, route handlers and files. The [browser client](../web/src/lib/http-client.ts) supplies the session credential. The [event subscriber](../web/src/lib/server-events.ts) requests a fresh snapshot after a reconnect or a gap in the event sequence. The sequence belongs to one connection. Only the workspace owns the stored conversation. The server authorizes each socket before the event hub sees it.

The [application registry](../src/extensions/app-registry.ts) selects workspace features. [PluginHost](../../../packages/kit/src/host/index.ts) checks dependencies, starts their services and drains requests during a change. The [runtime](../src/workspace-runtime.ts) supplies the enabled tools to `@tome/agent` and opens the SQLite engine and conversation store on the same database. The workspace retains the credentials, routes and guest access rules. The [event hub](../src/http/websocket-events.ts) delivers live events to authorized clients.

The [session pool](../../../packages/kit/src/host/workers.ts) decides when workers are needed. The [session scheduler](../src/workers/session-workers.ts) starts separate processes on demand when enabled. An idle worker yields its place to queued work and otherwise stays warm for about three seconds. Pending decisions and history survive worker retirement. A separately supervised host can outlive the desktop window. A phone or an optional relay is a client of that host.

See [what the model sees](model-context.md) for the path from a message through instructions and tools to a live draft.

[Session services](../src/workers/session-services.ts) define allowed calls and their result types. The parent handles requests for browser control, preview, connected apps and token renewal through [kit calls](../../../packages/kit/src/transport/calls.ts). Each child process has a separate connection. Stopping a chat cancels its wait and signals the host. Disconnecting releases pending calls. Completed external actions may still need reconciliation.

### Live resources

[Notes](../plugins/notes/contract.ts) defines the visible data and allowed changes. [The route](../plugins/notes/server/routes.ts) checks membership and access on the same database transaction as the operation. The owner and guest use separate authenticated endpoints. The [view](../plugins/notes/web/notes.tsx) subscribes to one [resource view](../../../packages/kit/src/client/resource-view.ts) per mounted chat. It refreshes after a save and polls five seconds after each read settles. Switching chats drops late responses. An unavailable view hides the previous data.

Opening a document or drawing starts a separate editing session. [Text edits](../plugins/notes/server/document-sync.ts) use positions and a document version. [Drawing edits](../plugins/notes/server/board-sync.ts) use mark IDs and per-mark versions, so people can edit different parts of a board concurrently. Both use the group’s [access and presence checks](../plugins/notes/server/document-live.ts). A pointer moves without adding a database revision. A saved drawing survives a restart. Collaborators can see an unfinished stroke, but the host does not save that stroke until the editor sends a completed change.

### Diagnostic data flow

The workspace supplies a [telemetry adapter](../plugins/workspace/server/step-timing.ts) to the existing agent runtime. For a completed agent step, it maps the activity to a fixed label and hashes the run and step identifiers. Session workers send that small record to the host over their existing channel. The host validates worker messages. The [workspace adapter](../plugins/workspace/server/local-diagnostics.ts) provides the allowed fields and error response to the [SQLite recorder](../../../packages/kit/src/diagnostics/node.ts). Each change of recording state and each clear starts a new generation. Completions carrying an older generation are dropped even if the worker is still running. Recording can drop samples under load or during a crash. Recovery uses the durable store independently.

## Tasks and project files

The host records a child’s worktree with its channel. The execution environment, preview, file browser and Git controls resolve the folder from the channel. A shell check takes two revision snapshots, one before running and one at the end. Review and check results belong to the working folder. [Request contract](http-api.md#local-repository-and-file-edits)

## Inside the app

A [feature folder](source-layout.md) can supply a contract, a host service, a browser view and tests. The build targets select the files they need. The host owns the database. A view requests a change through the host and observes its result.

The app decides which owner or guest may perform an action. [Authentication primitives](../../../packages/kit/src/auth/node.ts) handle token checks, pairing codes and invite redemption. [Activity](../plugins/approvals/server/active-work.ts) turns the engine's live graph into chat rows. A view receives state labels and counts without the underlying workflow input.

The [backup service](../plugins/backups/server/continuous.ts) selects portable files, checks the SQLite snapshot and schedules retries. The [replica writer](../../../packages/kit/src/backup/node.ts) verifies blocks and publishes revisions. The app owns relocation and permission cleanup. [Recovery](recovery.md) covers the operator steps.

## What an extension controls

The [app registry](../src/extensions/app-registry.ts) starts services and disposes them in reverse order. A service can contribute agent behavior in the shared process. A [configured agent file](app-extensions.md#try-a-host-tool) works across processes. Trusted workspace modules run on one client. HTML panels have a separate, sandboxed view API. The host keeps the session checks, event connections and persistence even when a service is absent.

## Where a task runs

The [desktop launcher](../desktop/src-tauri/src/main.rs) displays the web app and connects to an existing host. If it starts a host itself, quitting the launcher also stops that host. A [separate service](desktop-and-cli.md#resume-work-after-a-power-outage) keeps running after you quit. Each workspace has one active host.

The [phone](phone.md) uses the same workspace through an optional second listener. The [Tailscale connection](../plugins/devices/server/tailscale.ts) starts a foreground Serve process for a dedicated loopback port. The host saves a successful address and guest preference in `tailscale.json` in its data directory. Closing the host ends its Serve session. A new host process restores the saved address only on the matching machine name and network.

With `TOME_RELAY_FILE`, the CLI starts the outbound client from `@tome/tunnel` after this listener binds. The host reports connection status to Devices and closes the client on shutdown. The desktop uses loopback port 4188 by default. Manually configured phone proxies default to loopback port 4189. HTTPS terminates at a trusted proxy or [on the workspace](relay.md#managed-enrollment-with-host-tls). Closing the phone app leaves accepted tasks on the host. If the host loses power, tasks wait for it to restart. A [background service](desktop-and-cli.md#run-the-host-in-the-background) can reopen it after login.

On shutdown the host stops accepting connections. It gives requests 1.5 seconds to finish, then closes any remaining connections, including phones still negotiating TLS. The [notification sender](../plugins/devices/server/phone-notifications.ts) cancels pending delivery and keeps unconfirmed notices in SQLite. During normal operation it retries a delivery that takes more than eight seconds.

### Conversation scheduling

[Session workers](desktop-and-cli.md#run-chats-in-separate-processes) use the same database and admission path as the shared runtime. The scheduler looks up runnable conversation IDs in tome. An application can supply [one worker launcher](app-extensions.md#choose-how-session-workers-start) or use the built-in local process. The host claims work with no valid conversation ID. Each worker claims only its own ID. SQLite preserves queued work, leases, signals and approval decisions across process loss. Process messages carry live deltas and requests to use a host service. They carry no durable queue.

The host owns the connection to the browser and each MCP server. A worker sends a typed request after the tool permission checks. Stop propagates to the host request. Process exit cancels outstanding requests. The host coordinates OAuth refresh so two chats need not rotate the same credential independently.

With [private chat folders](desktop-and-cli.md#give-each-chat-its-own-files), the host assigns each conversation a directory and starts its worker with a restricted view of the filesystem. The application runtime keeps the SQLite mounts. Shell commands get a narrower view that excludes those mounts. The host checks the channel ID before serving a file or opening a terminal. A terminal has independent scrollback for each chat.

## Who can do what

When separate customers need their own execution environment, [prepare one VM per owner](hosting.md#prepare-a-host-for-each-owner). Sharing a discussion keeps the work on a single owner's host.

The workspace handles roles, sharing, identity and display. The framework handles admitted work, execution and recovery. An invitation can separately grant posting, task status, cancellation, selected history and individual attachment downloads. Discussion posts stay separate from agent input. The [session access checks](../plugins/sharing/server/session-access.ts) allow an explicitly authorized collaborator to send a named instruction through the same conversation runtime. A separate grant exposes frames and optional input for one local app preview. A remote peer can start tasks on exposed agents, so its credential is reserved for trusted hosts. See [discussion access](sharing.md) and [host deployment](hosting.md).

## A request from input to completion

The [chat route](../plugins/chat/server/routes.ts) passes each message to the [runtime](../src/workspace-runtime.ts). [Message submission](../plugins/chat/server/submit-message.ts) checks the channel, sender and request ID. [Channel streams](../plugins/chat/server/channel-streams.ts) carry updates to the client and drain on shutdown. The interface stops showing live progress when it receives `stream.end`. The engine can still be saving the final run status. After a restart the app loads the saved [conversation entries](../../../packages/agent/src/store/sqlite/conversation-schema.ts).

| At this point             | What happens                                                                                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Before a turn             | The message input handles local commands. The host resolves the agent, permitted project guidance, attachments and tools. [Model context](model-context.md)                                            |
| While work runs           | A worker reads committed work. The interface listens for progress and reloads the saved transcript after reconnecting. An interrupted external action may need reconciliation.                         |
| When a tool needs consent | The worker stores the pending decision. A configured notification can lead a paired device back to the conversation.                                                                                   |
| When a file changes       | Local file tools and supported shell output can update a draft. A project preview uses a separate browser profile. A shared file gets an attachment in chat. [Preview](chat-and-voice.md#live-preview) |
| When work is delegated    | A supervised child writes to its own conversation. The next model request can include a finished background result. [Subagents](subagents-and-a2a.md)                                                  |
| After a restart           | The host reloads enabled extensions and saved tools. Workers reclaim pending work from storage. Backup copies live separately from the working database.                                               |

[Code Mode](connections-and-skills.md#code-mode) lets one script combine several tool results. When a nested call needs approval, its child task owns the wait. tome stores the decision against that task so the worker resumes the correct call. The parent script receives the result. Saved tools have a separate sandbox with JSON input and output.

The browser library owns capture and playback. The host can run a local Whisper process per clip, use the AI SDK HTTP transcriber or accept an injected adapter. Browser recognition is available when the host has no transcriber. End-of-call and task cancellation are independent actions.

tome queries the public MCP Registry only on an explicit search. The search returns service descriptions and addresses. The user reviews the URL, selects workspaces and signs in separately. GitHub and compatible remote services use the HTTP MCP client with either remote OAuth or bearer tokens. On startup, the host reconnects enabled apps in the background. Work that needs a pending tool waits for its app. Gmail, Calendar and Drive share Google sign-in and use the same client for Google's stateless requests. When Google requests confirmation, the server saves its request state with the pending tool call. The chat shows Google's message. The host can restart before the user approves or declines. [Connect an app](connections-and-skills.md#connect-an-app)

## One runtime for web and terminal

The terminal client and web message input submit to the same running host. The client can exit while an approval is pending. The host keeps the run and its saved decision. The CLI does not open a second engine to send messages.

The core extension supplies the agent and tool sections. The files and skills extensions add eligible context. See [what the model sees](model-context.md). The [approval extension](../plugins/approvals/server/approval-extension.ts) runs last so it checks the final arguments after other tool hooks. It enforces tool access, checks optional [host policies](app-extensions.md#add-an-approval-policy), and records activity. The host owns authentication, durable decisions, and execution. The client owns the approval card. [Built-in groups](../plugins/tools/contract.ts) provide file access, shell, named terminals, remote commands, browser, web, delegation, skills, tool creation and Code Mode. The host selects these groups at startup and combines them with trusted modules, saved tools and MCP connections. The runtime chooses the active tools for each workspace and applies the chat’s read-only restriction. New sessions and reloads honor the launch selection. Device-specific panels and themes stay in the web client.

## Interface extensions

The host validates [UI definitions](../plugins/extension-manager/contract.ts) at startup and on replacement. The [client registry](../plugins/extension-manager/web/ui-extensions.tsx) combines the host list with device installations. A [sandboxed frame](../plugins/extension-manager/web/extension-frame.tsx) receives the current view, theme and its own saved data. The parent accepts size and state messages from that frame. tome continues to manage agent tools and jobs separately. [Install or write an extension](ui-extensions.md)

## Build targets

- `tokens` supplies the light and dark OKLCH colors. To change the defaults, edit [the palettes](../tokens/src/index.ts) and run `npm run build`. [Appearance controls](desktop-and-cli.md#customize-the-desktop-theme) apply device preferences over those colors. A host can supply shared overrides in `appearance.css`.
- `shared` exports TypeBox request and response schemas, derived TypeScript types, provider catalog metadata, human-readable tool labels, and deterministic profile colors.
- `server` runs the HTTP and WebSocket listeners, encrypted credential store, tome runtime, terminals, browser and connected services.
- [`web`](../web/package.json) builds the React frontend with Vite, Tailwind CSS, Base UI, TanStack Query, Streamdown and xterm.js.
- `desktop` builds the optional Tauri 2 desktop launcher (`src-tauri/src/main.rs`).

## Where to change the server

Start in [the HTTP server](../src/http/http-server.ts) for authentication or listener setup. Each request passes through the shared checks before it reaches the relevant route.

| Change                                                                       | Implementation                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which tools a conversation can use                                           | [Built-in groups](../src/extensions/tool-groups.ts), [tool installation](../src/extensions/install-tools.ts), [tool availability](../src/extensions/available-tools.ts) and [agent context](../src/agent-context.ts)                                             |
| How to run a turn or reload extensions                                       | [Runtime](../src/workspace-runtime.ts), [workspace environments](../src/workers/workspace-environments.ts) and [channel lifecycle](../plugins/chat/server/channel-lifecycle.ts)                                                                                  |
| When to ask permission, how to decide and how to export the audit log        | [Tool approval](../plugins/approvals/server/approval-gate.ts), [approval store](../plugins/approvals/server/approval-store.ts), [audit events](../plugins/approvals/server/audit-events.ts) and [approval routes](../plugins/approvals/server/routes.ts)         |
| Connect an MCP app or another agent                                          | [Connection routes](../plugins/connections/server/routes.ts), [saved connections](../plugins/connections/server/connection-store.ts), [MCP manager](../plugins/connections/server/mcp-connections.ts) and [agent manager](../plugins/a2a/server/agent-bridge.ts) |
| Restore agent settings and conversations without inserting duplicate records | [Archive service](../plugins/backups/server/archive-service.ts) and [archive inserts](../plugins/backups/server/archive-inserts.ts)                                                                                                                              |
| Upload and download files                                                    | [Attachment routes](../plugins/attachments/server/routes.ts)                                                                                                                                                                                                     |

Keep request and response schemas in [the shared package](../src/contracts/). Keep credentials and database operations in the server. See [connecting an app and creating a tool](connections-and-skills.md) for the user-facing flow.

## Shared SQLite WAL Database

The host keeps private invitations and temporary memberships in the same database. A [separate listener](sharing.md#invite-a-guest-without-a-vpn) accepts only temporary membership IDs registered for the current connection. Guest requests take a snapshot of active shared-resource services. Each service stays alive until the request finishes.

At startup each [agent runtime](../src/workspace-runtime.ts) calls `sqliteEngineFactory.create({ db, … })` with its process's open connection. The runtime passes the resulting engine to `createRuntime` and closes it on shutdown. The host closes the connection after the store and engine have stopped. Changing installed extensions leaves the engine in place.

The database `tome.sqlite` in the [host data directory](desktop-and-cli.md#data-and-backup) uses WAL journaling, `synchronous: "NORMAL"` and foreign keys. Set `TOME_SQLITE_SYNCHRONOUS=FULL` on the host to sync every commit to storage. Each host connection [groups queued transactions](../../../docs/operations.md#group-concurrent-sqlite-writes) without a fixed timer. Successful saves return after SQLite commits. A callback error rolls back its own changes. A failed shared commit rejects every save in that batch.

Workspace directories, attachments, browser profiles and the key file or keychain reference live in the data directory. Set `--data-dir` or `TOME_DATA_DIR` to change the location. Use [workspace recovery](recovery.md) and keep the [exported key](credential-storage.md) separately.

- `tome_*`: Conversation transcripts, structured entries, state snapshots, and model usage managed by `SqliteConversationStore`.
- `tome_engine_*`: Durable workflow runs, leases, checkpoints, and approval sleep signals managed by `SqliteDurableEngine`.
- `tome_app_*`: Application tables for settings, encrypted credentials, custom model endpoints, agents, channels, attachments, skills, agent-authored tools, approval rules, pending/decided approvals, subagent runs, A2A peers, MCP servers, and audit events.

The host saves pending approvals in SQLite. After a restart, a run waiting for permission to execute a command can [resume when the decision arrives](../plugins/approvals/server/approval-gate.ts).

## Object connections

The [upgrade handler](../src/http/websocket-upgrade.ts) accepts `/ws/objects` for a signed-in host or paired owner. The server supplies the caller identity. Both object and event connections share [heartbeat and reconnect handling](http-api.md#event-streams-and-host-apis). Guest connections use the discussion endpoints. Each [application service](../src/extensions/app-registry.ts) can publish named objects and typed catalog contributions. The [plugin host](../../../packages/kit/src/host/index.ts) activates them with the service selection.

A [widget view](../plugins/attachments/web/widget-preview.tsx) opens a handle for one attachment. The [widget service](../plugins/attachments/server/widgets.ts) reads files in the same chat and widget ID. Each save checks a revision, updates the history and refreshes connected views. A running frame sends its last acknowledged value with each proposal. The host uses [mergeJson](../../../packages/kit/src/state/delta.ts) inside the write transaction to retain independent edits. A copy between versions requires an empty destination and an unchanged source. The [worker inspector](../plugins/workspace/web/worker-activity.tsx) requests a current sample over HTTP only while the host opens the panel. Both use the same [application object contracts](../../../packages/kit/docs/live-application.md).

## Live channels

The host pings each event connection every 25 seconds. If the client has not replied by the next ping, the host closes that connection. The [web client](../web/src/lib/server-events.ts) also abandons a WebSocket that takes more than 25 seconds to open. The event client requests a heartbeat on open and after each pong. After the first heartbeat, 50 seconds of silence prompts a fresh connection. It retries a dropped connection after 400 milliseconds and doubles the delay after each failed attempt, up to eight seconds.

A local tab loads the session from the same origin’s app page again because the host issues a fresh session on startup. The development server uses its session route. Paired devices keep their own cookie. Once connected, the client refreshes cached queries without reloading the page. It uses the active run ID to discard late updates from another run before notifying the computer panel or showing an error.

On `compaction.updated`, the client refreshes the channel to show [context compaction](chat-and-voice.md#compact-a-conversation). Cancelling a manual summary targets `compaction.runId`. The message stream has its own run ID.

The desktop and optional phone listeners serve the same three WebSocket paths. The desktop checks the local session. The phone listener checks the configured origin and a revocable device cookie.

1. `/ws/events` or `/ws/events?sequence=1`: Broadcasts streaming text deltas, thinking deltas, tool preparation, start, progress and end events, approval requests and decisions, channel updates, OAuth session state transitions, subagent lifecycle updates, and computer activity/control events.
2. `/ws/computers/:agentId/terminal` carries a binary PTY stream and JSON `input`, `resize`, `snapshot`, `ready` and `reset` frames. The [byte cursor](http-api.md#named-terminal-sessions) lets an open panel resume without repainting the terminal after network interruption. Chats with the same agent and local folder share the default shell. Each worktree has its own shell. In private mode, `channelId` selects the chat’s terminal and scrollback. Named sessions use the chat ID and session name. Remote workspaces use the configured remote session.
3. `/ws/computers/:agentId/screen`: JPEG screencast frames and human mouse/keyboard/wheel/navigation events forwarded over Chromium DevTools Protocol (CDP) when the user holds the **Take Control** lease.

Closing a panel detaches its socket and leaves the shell running. When a local Unix shell shuts down, the terminal also stops its foreground job. A detached background service can outlive the shell. Reset restarts the selected default shell on the host or over SSH. With [remote tmux](app-extensions.md#run-a-command-on-another-machine), it reattaches to the existing session. After a discard request passes review, tome closes the [terminal connections](../plugins/computer/server/browser-sessions.ts) for that folder and stops the child chat’s named sessions. This releases the working directory on Windows. tome checks the branch, revision, contents, lock and other users of the checkout again before asking Git to remove it.

For module ownership and public types, see the [source layout](source-layout.md). The [API reference](http-api.md) lists operations and authentication.

## Device preferences and extension loading

The [layout provider](../plugins/workspace/web/layout.tsx) combines the app destinations with enabled panels and supplies the sidebar, mobile navigation and Home widgets. Width, named layouts, wallpaper and accent are device preferences. The [server](../src/http/http-server.ts) resolves only configured host modules, validates each batch with the runtime and closes its watcher at shutdown. The [UI registry](../plugins/extension-manager/web/ui-extensions.tsx) merges host and device preferences. A panel cannot register a host tool.

The shell reads a [project preference](../plugins/workspace/web/project-view.ts) for the selected Home project, project page or conversation. Each entry can override the device workspace, point to a saved layout and set a starting panel. The [layout provider](../plugins/workspace/web/layout.tsx) applies the saved layout and project adjustments without overwriting device defaults. A profile keeps a separate draft for the current visit to Home. Switching workspace components preserves that draft.

[Chat workspaces](ui-extensions.md#build-a-chat-workspace) provide trusted React components. The client chooses a primary layout, either built in, bundled or an owner-approved [local module](ui-extensions.md#install-a-workspace-module). It [combines controls](ui-extensions.md#combine-workspace-controls) from enabled device and project modules in that layout. A pending load, failed control or disabled module leaves the other controls available. The module receives the application's React instance and the standard shell, layout, message input and transcript. [Individual controls](ui-extensions.md#replace-one-control) receive the standard element and its callbacks. The Plugins settings route always uses the built-in components. [Local commands and views](ui-extensions.md#add-local-commands-and-chat-views) run in this same browser session. Theme files contain validated display settings. The [panel tree](../plugins/workspace/web/panel-layout.ts) tracks open tabs and collapses empty splits. The app renders the approval tray alongside the chosen input. Each component has a standard fallback. [Conversation views](../web/src/extensions/conversation-views.tsx) add cards to tool rows and register a workspace tab and command when a matching pane has results. The built-in [File changes](../plugins/coding/web/changes.tsx) uses the same registration mechanism with a compiled renderer. Host HTML runs in an isolated frame. The app keeps command execution, approval decisions and the underlying transcript under its own control.

The [service registry](../src/extensions/app-registry.ts) applies [optional host switches](app-extensions.md#turn-host-features-on-or-off) to running services. Tool changes wait for an idle host. An active worker keeps its current tool set and a busy host rejects the switch so the owner can retry.

## Linked host boundaries

The [machine map and transfer sequence](machines.md) show how owner groups use a trusted gateway. The gateway checks group credentials and forwards requests to the destination’s listener. The destination checks the caller’s enrollment against its stored permissions and chooses its own workspace, model and tools. SSH agent selection is a separate local policy. A group connection never mounts another host’s SQLite database. A reviewed Git conversation move sends a snapshot with its own digest and receipt. The destination restores the files and imports the messages and their uploads into its own workspace.

## Which computer acts on a request?

Pairing keeps a single host in charge. [Linked machines](machines.md) each have their own database and execution environment. A [guest invitation](sharing.md) cannot select a host. A [temporary phone link](phone.md#temporary-phone-test) supplies a route to the owner listener for pairing. It does not create a group.
