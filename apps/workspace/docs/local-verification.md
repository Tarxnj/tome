# Verify a local build

The [browser startup tests](../plugins/computer/test/devtools.test.ts) simulate a browser that announces its port after 25 seconds, a late tab and a stalled launch. The [worker preview test](../test/host/session-workers.test.ts) checks that the preview stays closed until approval, then verifies the tool result, completed turn and page title.

On Linux, the [package checks](../../../.github/workflows/verify.yml) and [catalog review](../../../.github/workflows/catalog.yml) use [the same Chrome installation](../../../.github/use-chrome.sh) for the host and browser tests. If a local test reports `No usable sandbox`, set `TOME_BROWSER_PATH` and `CHROMIUM_BIN` to the absolute path of a working system Chrome or Chromium executable. Keep its sandbox enabled.

If Chromium exits with `Socket path too long`, check `TMPDIR`. On Unix the test runners use `/tmp` when the resolved temporary path exceeds 55 bytes to leave room for browser and worker sockets. This applies to test processes only. The desktop updater can still build in a separate temporary directory on disk.

[Work on this device](../plugins/extension-manager/test/device-work.test.ts) tests session access, revocation, tool policies, failed updates, rollback and restart. The [browser scenario](../plugins/extension-manager/test/device-work.browser.mjs) grants access, reloads the chat, installs a plugin through the agent, revokes access and opens the resulting panel. The [worker tests](../test/host/session-workers.test.ts) exercise the same host checks from a separate process.

[Agent settings](../plugins/agents/test/agent-settings.browser.mjs) checks that blank names and folders block a save, only the chosen color is marked as selected, and a pending save keeps newer edits. A project rename must preserve access changes saved from another session.

[Profile tests](../plugins/agents/test/profiles.browser.mjs) verify search isolation across profiles, preserve unsaved edits through a failed save and reopen a chat from search. [Chat tests](../test/browser/chat-browser.mjs) exercise keyboard shortcuts while typing and retry a failed approval decision.

[Sign-in tests](../plugins/connections/test/connection-routes.test.ts) use simulated discovery responses. They check the selected resource, allowed endpoints and client registration before authorization. [Local grant tests](../plugins/connections/test/mcp-oauth.test.ts) use a temporary loopback server for token refresh and revocation. Live account checks are separate.

[App sign-in](../plugins/connections/test/mcp-sign-in.test.ts) runs a protected loopback server. It checks the challenge, requested access, cancellation, changing methods, restarting during an approval and loss of an assignment. The [browser flow](../plugins/connections/test/mcp-sign-in.browser.mjs) opens consent from Apps and a private chat. [Connection recovery](../plugins/connections/test/remote-and-local-tools.test.ts) replaces an expired session without repeating the last action. These fixtures require no provider account.

The [project browser suite](../test/browser/projects-browser.mjs) exercises independent host instances for extensions, repository changes, file previews and chat history. Coverage runs each scenario in a separate browser and reports it by name. The [long conversation test](../plugins/chat/test/long-conversation.browser.mjs) starts with plain replies at phone width, grows to 198 entries, renders a formatted reply and checks reading position while loading earlier pages. It then exports all 503 messages in a second chat before scrolling, retries a failed page and checks that an incoming message preserves the expanded history. The [workspace copy test](../plugins/backups/test/workspace-copy.test.ts) restores a linked worktree from a remounted copy after removing its temporary source. It verifies the index, working files, Git pointers and channel mapping.

The [inbox tests](../plugins/inbox/test/inbox-delivery.test.ts) cover duplicate events, missed intervals, approval waits, recovery of an admission, signed delivery and retries after a lost response. The [chat browser check](../plugins/chat/test/message-input.browser.mjs) schedules a task from **Conversation details**, reopens it with `/schedule` and cancels it without calling a model.

[Appearance](../plugins/appearance/test/appearance.browser.mjs) covers an existing background photo, failed storage, a cancelled change and removal after a reload. Reopen the app in a separate browser profile to confirm the photo stays private.

[Interface language](../plugins/appearance/test/language.browser.mjs) checks language download retries, changes to the device language, an open tab, a simulated tab restore and a pending approval. [Activity](../plugins/approvals/test/active-work.browser.mjs) checks a failed load and retry, singular and plural tool counts, a parent chat waiting for a decision, a nested subagent, keyboard navigation and a French Canadian phone layout. [Language switching](../plugins/appearance/test/interface-languages.browser.mjs) exercises all nine choices at phone width, device region and script selection, right-to-left keyboard resizing and a draft that stays intact while a second tab changes language. [Recovery](../plugins/backups/test/continuous.test.ts) checks that a pending edit still requires a decision on the new computer and cannot write to the old folder.

[Agent navigation](../plugins/subagents/test/threads.browser.mjs) checks assignments and history on a desktop and a narrow screen. The [phone scenario](../test/browser/phone-browser.mjs) pairs a separate browser profile and checks that signing in to a connected app still requires the host computer.

The [worktree and revision checks](../plugins/git/test/verification.test.ts) run a background writer, fork its conversation and inspect the original folder. They run real shell commands with zero and nonzero exits. The [repository tests](../plugins/git/test/repository.test.ts) cover equal-length edits, branch histories with merged work and selection of the common base. The [range checks](../plugins/git/test/reviews.browser.mjs) exercise filters and paging on 29 files, stage one selected path, compare through uncommitted work and clear a comparison before its reply arrives.

The [shared package](../shared/package.json) marks the [connection contracts](../plugins/connections/contract.ts) as a module with import-time behavior. It registers the HTTP and service URL formats. Keep other shared contracts free of import-time changes so the browser can skip unused schemas. After changing these registrations, check both the owner and guest builds and try an invalid connection URL.

The web build writes Brotli and gzip copies for scripts, style sheets and JSON assets of at least 1.5 KiB. The project browser suite compares their decoded bytes with the final assets. The [chat browser test](../plugins/tools/test/tool-progress-and-code.browser.mjs) checks highlighted TypeScript, C++ and Emacs Lisp in one response. The [asset tests](../test/host/web-assets.test.ts) check preferences, missing variants and HTTP 406 when the browser rejects every available variant. Simple single-line replies can render before the browser downloads the Markdown renderer.

The [history tests](../plugins/chat/test/conversation-history.test.ts) branch outside the recent transcript and recover an active run after stale checkpoints. The [screen tests](../plugins/computer/test/terminal-and-browser.test.ts) cover a shared startup failure and a page that changes while the viewer is disconnected. The [connection tests](../plugins/connections/test/connection-routes.test.ts) exercise failed discovery and successful reconnection with a local fixture.

The [host extension test](../test/host/extensions/host-extensions.test.ts) watches a file, checks that invalid replacements preserve working tools and removes the module. The [browser scenario](../plugins/extension-manager/test/extensions.browser.mjs) loads the Word Count example and checks its standalone panel and two results in a conversation. [Tool progress](../plugins/tools/test/tool-progress-and-code.browser.mjs) checks the live card, filtered data, phone layout and removal during a session. [File changes](../plugins/coding/test/file-diff.browser.mjs) checks disabling and restoring recorded diffs.

The [search tests](../plugins/workspace/test/workspace-search.test.ts) reopen a database with missing or outdated search indexes, triggers and views. They check both existing history and new writes after repair.

The [Preview browser test](../plugins/preview/test/live-preview.browser.mjs) switches between a saved copy, a changing draft and a running app. It checks the displayed revision while a refresh is pending, throttled reconnects, and stopping from a second window. The [guest browser test](../plugins/sharing/test/session.browser.mjs) checks that the returning tab requests a full frame after a connection failure. The [viewer tests](../plugins/preview/test/session-lifecycle.test.ts) deliver an old desktop image with a new phone size and check that it cannot replace the current picture. The [draft tests](../plugins/preview/test/live-preview.test.ts) check nested shell writes, revision isolation, stale links and live updates from a local development server. A [worker test](../test/host/session-workers.test.ts) verifies that the host serves a preview opened by another process. The [browser check](../plugins/preview/test/live-preview.browser.mjs) runs a local page and a shared copy, follows an agent launch in the same panel and tests phone input, delayed keystrokes, hidden tabs, failed refreshes and downloads. The [sharing tests](../plugins/sharing/test/multiplayer.test.ts) revoke guest access during a pending frame and check that the host keeps its preview.

The [theme and command scenario](../plugins/appearance/test/themes.browser.mjs) counts the two built-in choices, samples frames to check motion and tests reduced motion and Still. It imports and exports settings, checks visibility and blur, then installs a trusted module. It changes a theme mid-turn without adding a message or a model call, checks a real tool row and counts the browser’s audio starts for the completed reply. The [workspace browser scenario](../plugins/extension-manager/test/extensions.browser.mjs) opens a document, resizes a nested split with the keyboard and switches to phone width. The [phone test](../test/browser/phone-browser.mjs) checks a paired phone over local HTTPS, including a wallpaper upload, an independent choice, a reload and rejoining sync. The [upgrade test](../plugins/appearance/test/appearance.browser.mjs) starts with a device-only photo and checks deletion from a second browser profile. Browser emulation does not verify physical devices or audible playback.

The [appearance browser test](../plugins/appearance/test/customization.browser.mjs) sends a chat request, previews the result, cancels, keeps, undoes, reloads on a phone-sized screen and installs a generated widget.

The [skill browser test](../plugins/skills/test/skills.browser.mjs) downloads a saved command, reviews the file in a project and submits it as a slash command. The [plugin browser test](../plugins/extension-manager/test/device-work.browser.mjs) breaks a live control, checks the desktop error category and applies a repair in the same chat. The active draft must survive. The [project appearance test](../plugins/appearance/test/project-appearance.browser.mjs) keeps and undoes a proposal under a saved project layout. It checks that Undo preserves a newer opening panel and cannot replace a newer pin order or count. The [peer tests](../plugins/a2a/test/a2a-v1.test.ts) check discovery, task state, cancellation, peer changes and unsupported interfaces. These tests use local fixtures.

The [account routing tests](../plugins/providers/test/account-routing.test.ts) exercise a host with two simulated provider sessions. They check saved model choices after a restart, renewal, unavailable models, disconnection and reconnection. They do not use customer accounts.

The [Steps test](../plugins/chat/test/steps.browser.mjs) opens a pending decision, delivers a correction, queues a follow-up and reviews an earlier reply as another answer arrives. It also retries a failed history request. The [activity test](../plugins/chat/test/turn-activity.browser.mjs) follows a tool through a reload and checks repeated call identifiers.

The [queue tests](../plugins/chat/test/message-queue.test.ts) hold a tool at approval and deliver a burst of corrections before a group of follow-ups. The [restart check](../plugins/chat/test/message-receipts.test.ts) reopens a host with pending messages. The [attachment check](../plugins/chat/test/queued-attachments.browser.mjs) restores two files and a skill, including a failed edit and a retry. The [browser scenario](../plugins/chat/test/message-queue.browser.mjs) checks a second window, a parent with its helper open, Enter and Alt+Enter, sending a second message before the first HTTP response, delayed and lost receipts, editing, cancelling, narrow screens and restoring unsent text after Stop. It also switches between parent and helper drafts during a slow edit, reloads a failed request, removes a selected skill and checks that blocked browser storage cannot prevent startup. The [helper lifecycle test](../plugins/subagents/test/subagent-lifecycle.test.ts) checks a sibling steering a busy helper.

The [scroll test](../plugins/chat/test/follow-latest.browser.mjs) opens a 96-message chat at desktop and phone widths. It checks the latest reply after a send, a reload and two changes in the space above the message box within a single frame. A gentle upward scroll as the reply grows must pause following. While the reader looks at earlier messages, a reply from another device must leave the reading position alone. **Jump to latest** resumes following. A reply stays unread while the user reads history or covers the conversation with a full-screen panel. The [long conversation test](../plugins/chat/test/long-conversation.browser.mjs) simulates a reconnect after 165 messages and checks the reading position and every intervening row.

The [compaction test](../plugins/chat/test/compaction.browser.mjs) checks keyboard commands, draft retention, progress after reconnect, cancellation from a second window and the saved summary.

The [streaming endpoint test](../plugins/providers/test/streaming-endpoint.browser.mjs) connects an authenticated local server through Settings, discovers a model, streams a summary, text and a split tool call, then reads a file. It checks the messages sent to the model. Both corrections arrive with the tool result, and both queued messages wait for the next turn. The test runs in Chromium and WebKit without a provider account.

The [reply test](../plugins/chat/test/reply-stream.browser.mjs) sends an entire answer in one block. It checks successive browser frames for forward progress, whole characters and a smooth transition to the saved answer. It also checks the first turn from Home with a delayed frame, reduced motion, reopening a saved chat, quoting a reply and retrying a failed instructions request. Both the Chromium and WebKit runs include it.

The [summary test](../plugins/chat/test/reasoning-summary.browser.mjs) checks formatting during a reply and after a reload. The [tool browser scenario](../plugins/tools/test/tool-progress-and-code.browser.mjs) checks that file drafts appear before a write or replacement reaches disk. It checks syntax colors as long HTML drafts advance into embedded styles and scripts, and follows extension progress across a browser reload. The [event tests](../test/browser/live-events.test.ts) exercise late frames, two concurrent calls, bounded proposals and terminal results. [Workspace view tests](../test/browser/session-panes.test.ts) check saved and live results across turn boundaries.

The [usage test](../plugins/chat/test/usage-report.test.ts) checks the context breakdown, helper spending, fork accounting and the saved prompt. The [Code Mode checks](../plugins/coding/test/project-tools.test.ts) compare the tool list with the provider request. The [personal context test](../plugins/agents/test/agent-identity.test.ts) simulates a failed guest lookup. A [paired phone](../plugins/devices/test/paired-phone.test.ts) loses access to instructions on sign-out, and a [guest](../plugins/sharing/test/discussions.test.ts) cannot read them.

The [copy test](../plugins/a2a/test/thread-copy.test.ts) checks review, concurrent retries and continuation on a second host. The [remote task browser test](../plugins/a2a/test/remote-task.browser.mjs) follows a tool through a decision on another local server.

The [tunnel checks](../plugins/devices/test/phone-tunnel.test.ts) launch a temporary executable in place of the connector. The suite checks token permissions, recovery after a crash and shutdown, without opening a public route. To test a real deployment, follow [the cellular test](phone.md#access-over-cellular-data).

Use Node.js 26.15.1 LTS, npm 12, Chromium and OpenSSL. Node.js 22.19 with npm 11 is also supported. From the tome root run the following commands. Point `CHROMIUM_BIN` to the Chrome or Chromium executable if the system path differs. Browser checks use temporary data directories, a scripted model and local fixtures for external sign-in.

```sh
npm ci
npm run verify
npm run test:app:browser
npm run test:coverage
npm run test:app:coverage
```

`verify` checks the source, builds the production app, checks TypeScript, local documentation links and the npm dependency inventory, and runs the test suite. The browser command uses the ordinary build. It checks message actions, command exit codes after a reload, proposed and completed edits, split and unified diffs, patch copying, the on-demand phone workspace, token details, file selection, a verified backup and JSON round trip, approval and tool updates, local computer control, app and account setup, files and the phone layout in Chromium.

The [multiplayer checks](../plugins/sharing/test/multiplayer.test.ts) exercise two guests, duplicate messages, withdrawal of steering during model setup, inherited restrictions and a real local development server with a new preview ID after restart. The [browser checks](../plugins/sharing/test/session.browser.mjs) use an isolated guest browser, a simulated model and an interactive page to check steering, frame decoding, input and revocation. The [sharing controls](../plugins/sharing/test/sharing.browser.mjs) also run with failed permission updates and a dropped connection during a guest edit. Check that the previous permissions remain visible and that the editor keeps the draft for retry.

## Measure chat responsiveness

From the repository root, run the [chat benchmark](../test/browser/chat-benchmark.mjs) on an idle machine. The workspace CI job runs the same command with system Chrome.

```sh
npm run build
node apps/workspace/test/browser/chat-benchmark.mjs
```

Each of five trials starts a temporary host, stores 1,000 alternating messages in SQLite and opens a fresh browser context. The trials share one Chromium process. The JSON includes the browser version, viewport, individual samples and their median. For repeatable measurements, use the same machine, browser and build settings.

- `hostMs` covers host creation after module loading. `homeMs` starts at navigation and ends when the message box is visible and enabled. Both exclude browser launch.
- `openMs` starts at the sidebar click and ends when the latest reply is on screen. `earlierMs` starts at **Show earlier messages** and ends when the first formatted reply on that page renders. The app keeps the reading position, so that reply can be above the viewport.
- `firstTextMs` and `completeMs` start at **Enter** and end at the first visible text and the full saved reply. Both include the local model's scripted delay of 80 tokens per second.
- `keyP50Ms` and `keyP95Ms` measure keydown to the second animation frame for a 21-character draft. Playwright types with a 10 ms delay. `keysDuringReply` counts keystrokes that overlap the reply.
- `frameP95Ms` and `frameMaxMs` report animation frame intervals during the turn. `longTasks` counts browser tasks of at least 50 ms. Each percentile uses the nearest rank within one trial.

The benchmark records each page or reply change one animation frame after it first meets the condition. This estimates when the change could be seen. It cannot measure physical display latency. CI checks paging, streamed text, saved messages and draft preservation. Timings and memory have no pass threshold.

In the last trial, the same tab returns Home and reopens the chat once to warm up. The benchmark requests garbage collection and records JavaScript heap bytes, DOM nodes and event listeners after warmup and after 10 and 20 more visits. Add `--soak` for 100 and 200 visits. The samples exclude other processes. Growth alone cannot establish a leak.

## Agent behavior and recovery

Run `npm run test:evals` at the repository root after building. [Behavior tests](../test/evals/agent-behavior.test.ts) use fixed model responses and inspect the actual workspace after allowed and denied operations. The same command covers profile boundaries, history visibility and integration of conflicting edits. For engine checks, follow [memory and recovery tests](../../../docs/install.md#memory-and-recovery-tests).

To check the [timing control](desktop.md#local-diagnostics), enable it from the host, complete a chat and reopen Settings. Check the model timing, clear the list and run another turn. Disable recording and restart. No entries should return. The [worker tests](../test/host/session-workers.test.ts) cover live changes and worker replacement. The [device tests](../plugins/devices/test/paired-phone.test.ts) check that a paired phone without administration cannot use the endpoint. The [administration test](../plugins/devices/test/device-administration.test.ts) grants one of two phones access, restarts the host, revokes the grant and checks the open worker connection closes. The [browser test](../plugins/devices/test/device-administration.browser.mjs) changes the grant while the phone is in Settings.

## Verify plugin boundaries

1. Run `npm run test:framework -- packages/kit` to check the shared host, grants, revisions, reconnects, [session pool](../../../packages/kit/test/session-pool.test.ts) and [device events](../../../packages/kit/test/device-events.test.ts).
2. After the build, run `node apps/workspace/examples/plugin-host.ts` at the repository root. The [example](../examples/plugin-host.ts) starts a temporary workspace and checks that both an authenticated request and a scripted agent return `shipped` for ticket 42. The application check runs this example too.
3. Run `npm test -w @tome/workspace -- test/host/extensions test/host/session-workers plugins/sharing/test` to check activation, rollback, worker recovery and sharing permissions.

## Session and workspace checks

[Desktop and phone navigation](../test/browser/navigation-browser.mjs) delays responses while you move between conversations and checks failures during model selection, workspace startup and device customization. The [retry scenario](../plugins/chat/test/chat-recovery.browser.mjs) sends a second question before retrying the first. It verifies which prompt and attachment go to the host. The [branch checks](../plugins/chat/test/chat-branches.browser.mjs) cover read-only chats, opening an earlier branch and expanding a saved handover summary.

The [chat tests](../test/host/runtime-and-approvals.test.ts) interrupt a stop, a summary save and a model update, then verify the next action. The [account browser fixture](../plugins/providers/test/accounts.browser.mjs) interrupts a sign-in status check and retries when the window regains focus. The [screen](../plugins/computer/test/terminal-and-browser.test.ts) and [preview](../plugins/preview/test/live-preview.test.ts) tests reject a browser command and check that reconnecting or saving another edit restores live output.

The [database tests](../test/host/database-initialization.test.ts) check the default sync mode, saved approval settings and rollback when a shared commit fails. The [recovery tests](../test/host/power-recovery.test.ts) kill and restart a host under both `NORMAL` and `FULL`. They cover safe and unsafe tools, saved results and pending decisions inside and outside a script. They leave the operating system running, so they cannot establish what survives a power cut.

The [project checks](../test/browser/projects-browser.mjs) verify profile selection, draft retention and the project picker. The [profile upgrade test](../plugins/agents/test/profiles.test.ts) checks that older databases keep profiles and conversations when the host removes the retired preferences table.

[Shortcut checks](../plugins/workspace/test/keyboard-shortcuts.browser.mjs) record replacement keys, reopen them in another tab, try conflicting bindings and send corrections and follow-ups during a task. [Storage tests](../plugins/workspace/test/shortcut-storage.test.ts) cover unavailable browser storage. Other checks exercise [waiting tasks](../plugins/workspace/test/pending-work.browser.mjs), [Git comparisons and review comments](../plugins/git/test/reviews.browser.mjs) and [custom model settings](../plugins/providers/test/endpoint-models.browser.mjs).

The [settings test](../test/browser/settings-browser.mjs) runs the appearance, panel and preview checks on a separate host from agent settings, connections, account prompts and slash commands. It checks that a failed startup or conversation request can be retried. [Settings navigation](../plugins/workspace/test/settings-navigation.browser.mjs) exercises desktop search, phone navigation, unsent drafts and chat overrides. [Capability tests](../plugins/chat/test/available-capabilities.test.ts) check the instructions a model receives as features change.

The [navigation test](../test/browser/navigation-browser.mjs) runs at desktop and phone widths. It interrupts requests, changes searches before the response and moves to another page while a chat is created or deleted. The last page the user selected must stay open.

The [desktop test](../test/browser/chat-browser.mjs) holds back a chat response until a newer approval has arrived. The decision must remain visible after the older response arrives. It also checks that `/permissions` saves a chat preference without a permanent control in the message input. The [tool progress test](../plugins/tools/test/tool-progress-and-code.browser.mjs) delivers a transcript after a newer tool event and checks that the preparation step, live output and final result remain visible at the right time.

The [repository browser test](../plugins/git/test/repository.browser.mjs) uses a disposable Git repository. It edits a file through the application, reviews the patch, stages and unstages the file, commits locally, creates a linked worktree and checks that the original branch stayed put. It checks that conflict markers block staging, opens the file in the editor, saves a resolution and verifies both merge parents. It also reviews a completed checkout at phone width, integrates it, cancels a discard and then confirms removal. The [thread browser test](../plugins/subagents/test/threads.browser.mjs) follows work at two screen widths and verifies filtering and navigation back to the parent. Neither test needs an external model account.

The worker tests include an update that succeeds in the host process and fails in two workers. The [sharing tests](../plugins/sharing/test/discussions.test.ts) verify that a project limit can suspend a previously granted download. The [tunnel test](../plugins/devices/test/phone-tunnel.test.ts) runs a local stand-in and verifies startup, shutdown and process environment. It never exposes a port to the Internet.

The [standalone tunnel test](../../../packages/tunnel/test/tunnel-lifecycle.test.ts) sends HTTPS traffic through a temporary gateway to a local service without a workspace. The [relay tests](../plugins/devices/test/relay.test.ts) check refusal of invalid grants, connection recovery and revocation on both a new request and the periodic check. During shutdown, the relay must close an idle connection and one midway through a TLS handshake within two seconds. The client may receive a connection reset as the socket closes. The [sign-in test](../plugins/connections/test/mcp-oauth.test.ts) checks renewal after restart, token rotation and concurrent requests against a local provider. The [recovery test](../plugins/backups/test/workspace-archive.test.ts) opens a downloaded database with a separately saved key after removing the test source. It checks a private note and an encrypted test credential. A database snapshot alone omits workspace files.

The [phone controls check](../plugins/devices/test/connection-controls.browser.mjs) exercises setup, HTTPS approval, pairing and disconnect with simulated connection states. The [Linux approval tests](../plugins/devices/test/tailscale-operator.test.ts) use a substitute for the system prompt. The [host checks](../plugins/devices/test/tailscale.test.ts) use a disposable Tailscale command. None requires changing the operator on your computer.

Before relying on remote access, verify the protected address from a second network. Test pairing, disconnect and reconnect, notification delivery and revocation on the intended devices. Test OAuth consent and refresh with an actual provider account.

Run the [extension benchmark](../../../docs/install.md#measure-workspace-extensions) for startup, load, update and unload timings with up to 50 extensions.

The [update tests](../test/host/extensions/module-updates.test.ts) change a TypeScript import, reject a stale review and restore without source files. They also check numbered history, damaged fallback bytes and disabled state. The [bundle tests](../test/host/extensions/bundles.test.ts) compile a TypeScript extension with multiple files. They interrupt the host before and after it saves a selection, force a failed save and unload a tool during a call. The [browser checks](../plugins/extension-manager/test/extensions.browser.mjs) keep a panel open in another tab during updates and restores. The [reconnect check](../test/browser/chat-browser.mjs) keeps a draft on screen during a host restart.

The [worker tests](../test/host/session-workers.test.ts) exercise a custom launcher with two real processes and a safe retry after an unexpected exit. The [service tests](../test/host/extensions/app-extensions.test.ts) exercise authentication, replacement, opt-outs, startup rollback and repeated project chats. The [host module tests](../test/host/extensions/host-extensions.test.ts) check a rejected update, restart, missing source and removal. When a local shell is available the [runtime tests](../test/host/runtime-and-approvals.test.ts) also send a real shell command, read its output through a terminal WebSocket and confirm a different chat has no session.

For optional remote checks, use a disposable test account and a verified host alias. [Create a remote project](app-extensions.md#run-a-command-on-another-machine), run a harmless print command and check the tool output. A different listed alias must be refused in that project. Forward a test HTTP server, verify its response, close the forward and check the list is empty. A listening port alone does not verify the remote destination.

Run `npm test -w @tome/workspace -- test/host/session-workers.test.ts` for the [process tests](../test/host/session-workers.test.ts). They run a local model endpoint, compare process IDs, inspect live events, restart a host with a pending approval, interrupt both safe and unsafe calls, change a model endpoint between turns, exercise delegation and verify a single connected MCP service. The browser cancellation test uses a controlled host method. [Account tests](../test/host/database-and-auth.test.ts) use a local provider to check concurrent renewal and revocation.

On Linux with Bubblewrap, the same suite creates two chats with identically named files, checks direct worker and shell visibility, opens real terminal sockets, verifies file previews and reloads the host without a flag. It also downloads the shared file, checks a fork and delegated chat for distinct folders, replaces a watched extension helper and checks that deleting a chat closes its terminal. A skipped Linux test gives no evidence about your machine. Run the [manual two-terminal check](desktop-and-cli.md#give-each-chat-its-own-files) on the intended host.

The [collaboration test](../plugins/attachments/test/widget-drafts.browser.mjs) opens a widget as owner and guest in two contexts. It checks cursor presence, remote changes, owner-only suggestions, a permission downgrade and removal. The [document test](../plugins/notes/test/documents.browser.mjs) recovers a missed edit in a long document. Both run in the phone browser suite.

The [widget browser test](../plugins/attachments/test/widgets.browser.mjs) edits one file in two windows. It checks independent writes, conflict recovery, copying between versions, and restoring an older value. The [history tests](../plugins/attachments/test/widget-history.test.ts) also check chat boundaries, save limits and concurrent requests.

The [workspace browser test](../plugins/extension-manager/test/extensions.browser.mjs) installs [Studio](../examples/studio.mjs) after review. It checks the draft indicator, sends a message, declines a tool at phone width, switches back and recovers from a broken module. A separate file test loads a panel, checks its shared widget state and removes it. The [appearance test](../plugins/appearance/test/themes.browser.mjs) checks motion, the operating system’s reduced motion preference, local theme files and commands during a turn.

The [project workspace checks](../plugins/workspace/test/project-workspaces.browser.mjs) switch projects, profiles and browser contexts. They cover project-only installation, edits from a tab with outdated settings, failed writes, layout resizing, phone navigation, removal, replacement and recovery. The [control checks](../plugins/workspace/test/workspace-controls.browser.mjs) change settings through a module, edit separate profile drafts and reuse the built-in delete confirmation. [Control composition](../plugins/workspace/test/workspace-parts.browser.mjs) checks ordering and scope. [Update and recovery checks](../plugins/workspace/test/workspace-updates.browser.mjs) exercise two tabs, broken files, late loads and returning to standard navigation. The [view tests](../plugins/workspace/test/workspace-views.browser.mjs) cover fallback, the file editor and a narrow header. Run them with the other settings cases from the repository root.

```sh
node apps/workspace/test/browser/settings-browser.mjs
```

## Setup, branches and computer recovery

The [first-run check](../plugins/home/test/first-run.browser.mjs) temporarily rejects a settings save and checks that the user can retry. The [guided session](../plugins/home/test/guided-session.browser.mjs) resumes a saved step in a fresh browser. The [guide service tests](../plugins/home/test/session-guide.test.ts) check account and profile boundaries, delayed writes and deleting a chat. The [branch test](../plugins/chat/test/chat-branches.browser.mjs) edits the initial message, regenerates a reply and edits a follow-up. It checks both the saved approval mode and the tools available to the model.

The [browser check](../plugins/computer/test/computer.browser.mjs) first supplies a program that cannot open a browser, restores Chromium at the same path and retries through Screen. The [host lock tests](../test/host/security.test.ts) cover simulated process ID reuse, active ownership and older markers.

The [preview lifecycle tests](../plugins/preview/test/session-lifecycle.test.ts) check that a project script and its nested development server stop after a host disconnect on Linux and macOS, even when the server ignores the first shutdown signal. They also hold a candidate port open, confirm the project starts once on a different port and check that a canceled launch never runs its script. They delay webpage scripts and interrupt frame capture during navigation and resizing. Check that each viewer still gets the picture while the title catches up, and that a missing first frame is retried without reporting an app error.

The [browser process test](../plugins/computer/test/devtools.test.ts) captures a frame, then disconnects the host without a shutdown command. Chromium must exit within five seconds. Both Screen and live app previews use this launcher.

The [computer tests](../plugins/computer/test/terminal-and-browser.test.ts) use two clients, reset an exited shell and disconnect Chromium during manual control. The [screen check](../plugins/computer/test/computer.browser.mjs) interrupts the first connection attempt for both Screen and Terminal before a socket exists. Each panel must recover without a page reload.

## Check collaboration and remote work

`npm test` includes [guest access](../plugins/sharing/test/discussions.test.ts) and [two-host tasks](../plugins/a2a/test/agent-to-agent.test.ts), [recovery](../plugins/subagents/test/subagent-lifecycle.test.ts) and [helper results](../plugins/subagents/test/named-subagents.test.ts). Run `npm run build`, then `npm run test:app:browser` and `npm run test:webkit` for [owner and guest sessions](../plugins/sharing/test/sharing.browser.mjs). These tests use a disposable HTTPS proxy and independent browser storage. They exercise posting, role changes, draft preservation, reload, revocation and denial of owner routes. The desktop browser also submits a task to a test peer and retrieves its result by ID.

The [drawing tests](../plugins/notes/test/board.test.ts) cover a lost reply across a restart, a stale edit after a clear and a group turning private. [Agent tests](../plugins/notes/test/board-tools.test.ts) check the picture and text sent to the model and a view that changed after selection. The [two-browser test](../plugins/notes/test/boards.browser.mjs) checks touch, keyboard editing, following each other at different window sizes, editing with an agent, reconnecting and losing access.

Check the service and proxy examples with `systemd-analyze verify apps/workspace/deploy/tome.service` and `caddy validate --config apps/workspace/deploy/Caddyfile`. Verify the real deployment separately with the [host guide](hosting.md).

## Check the command paths

The [terminal test](../test/host/chat-cli.test.ts) exercises a temporary running host with a scripted model. It covers read-only chats and forks, tools, approval decisions and a busy conversation. [Extension selection](../test/host/extensions/extension-selection.test.ts) checks repeated reloads. The [message input scenario](../plugins/chat/test/commands.browser.mjs) uses real browser input for commands, skills and the agent tool dialog. The [file scenario](../plugins/coding/test/file-diff.browser.mjs) edits a temporary file and checks the recorded changes.

## Read the numbers

`npm run test:coverage` covers the framework. Its report excludes the app and the separate native launcher. Use the app coverage command to measure the web client and server together.

The browser checks move panels with mouse and keyboard, verify **Tunnel connected**, pair a simulated phone over a temporary TLS relay and edit shared notes. The [relay test](../plugins/devices/test/relay.test.ts) restarts the gateway and revokes a connected host. [Notes tests](../plugins/notes/test/notes.test.ts) cover concurrent revision conflicts and inherited access. Use a physical phone on cellular data for the final deployment check.

`test:app:coverage` instruments a temporary web build, runs the desktop and phone browser scenarios alongside the server tests and maps executed lines back to their source files. It also measures TypeScript child workers through their runtime source maps. Each source line counts once across the browser, host and worker reports. Percentages round down to two decimal places so `100.00%` requires a hit on every measured line. The check requires hits in the workspace shell, the offline reconnect page, the new profile form and the session worker. The phone tests exercise the packaged offline page. A separate test measures the same reconnect code with a simulated clock. Browser tests save counters before each navigation and before closing each tome page. During coverage runs, the browser fixtures load the host from TypeScript so the server report includes their requests. Workers publish a snapshot only after writing all counters. If a worker stops mid-write, its unfinished file stays out of the report. See `apps/workspace/coverage/full/lines.json` for the hit map. Only the temporary build emits the hidden source maps needed for coverage. The test discards that build when it finishes. The report covers application TypeScript in this repository. It excludes the Rust shell, styles, bundled tome dependencies, device tests and manual account checks. Run the separate framework suite in the tome checkout.

## Check translations

Run `npm run check:languages` at the repository root after installing dependencies. The [checker](../scripts/check-languages.mjs) reads the built-in labels, plugin messages and offline screen as data. Duplicate, missing, blank or obsolete entries, invalid plurals and mismatched placeholders fail the check. The normal app check includes it.

Use `npm run check:languages -- --base <commit>` to compare the working tree with a specific revision. An unavailable revision fails the command. Without `--base`, the checker tries `HEAD` locally and `HEAD^` in GitHub Actions. If Git or that history is unavailable, it still validates the current catalogs.

A `stale` finding means the English text of a named message changed while its translation stayed the same. It fails the command only with `--base`. For example, changing `activity.child` in [books.ts](../web/src/languages/books.ts) can produce this warning.

```text
fr/activity: stale · child
  - en "Subtask of {name}" · parameters {name}
  + en "Child task of {name}" · parameters {name}
    fr "Sous-tâche de {name}" · parameters {name}
```

Read `-` as the previous text and `+` as the current text. The checker prints unchanged text once. It shows each plural form by name. Update `activity.child` in the [French book](../web/src/languages/fr/books.ts), keep `{name}` and repeat the command. Other languages stay on the review list until their translations change. Inline labels use English text as the key, so a rename can appear as a missing label and an obsolete one.

For a side-by-side review of text, run `npm run check:languages -- --changes fr --base HEAD`. The report includes edited translations, additions and removals for French even when all checks pass. Substitute another catalog tag, such as `zh-Hant`, to review it. This option needs Git history. The checker still validates every language.

Check tone, meaning, wrapping, dates, plurals and reading direction on screen. [Language selection](ui-extensions.md#translate-a-workspace-control) tries a compatible script first, then a base language if one is available.

## Phone and desktop

The [source update tests](../plugins/installation/test/source-updates.test.ts) cover check frequency, stale commits, interrupted builds and waiting for work to finish. The [host controls tests](../plugins/installation/test/host-controls.test.ts) check paired-device restrictions. The [browser tests](../plugins/installation/test/background.browser.mjs) exercise the update notice, unsent draft warning, manual recheck, cancellation and a host that returns before the reconnect event.

On Linux, macOS or Windows install the [desktop prerequisites](desktop-and-cli.md#install-from-github), then run `npm run test:desktop:install`. This exercises the last **committed** revision from a local clone. It builds the desktop in a temporary home, starts the web host, fetches its UI, updates from a second local commit, refuses a changed build and an incompatible schema, rolls back and removes both builds. It checks that application data survives the removal. Allow space for two builds and a Cargo target directory. Set `TMPDIR` (`TEMP` on Windows) to a directory on disk if temporary storage is limited. Use `npm run test:desktop:install -- --web` to repeat the lifecycle without the native launcher. This test does not open a native window.

On Linux, install the [native prerequisites](desktop-and-cli.md#prerequisites-linux), Cargo and the Tauri 2 CLI. From the repository root, run the following commands for an isolated updater test.

```sh
npm run build
npm run test:desktop:update
```

The [test script](../scripts/test-desktop-update.sh) builds two temporary AppImages, signs them with a disposable key and runs the native tests against a loopback feed. It removes the key and test builds on exit. Choose a directory on disk with `TMPDIR` if your temporary filesystem has a small quota. The first run can download build dependencies. This test leaves your installed application and release feed untouched.

### Use existing signed builds

On Linux, test two signed AppImage builds with the same disposable signing key and increasing versions. Each directory must contain the signed AppImage and `latest.json`. From the repository root, point the variables below at those two directories and the public key file.

```sh
TOME_TEST_PREVIOUS="$old_dir" TOME_TEST_NEXT="$new_dir" \
TOME_TEST_PUBLIC_KEY="$(cat "$public_key")" \
cargo test --release --locked --manifest-path apps/workspace/desktop/src-tauri/Cargo.toml \
  --test update_signature -- --include-ignored
```

The test uses a temporary installation path. It checks the original signature, rejects a modified update, installs the next version, verifies and restores the backup, then removes the test copy. It does not launch the desktop window or contact a release server.

Install Playwright's matching WebKit build and run the phone scenario again. The harness uses a local TLS certificate and a temporary paired device. It checks photo sync in both directions, opting out and returning, and preserving separate navigation. On WebKit it also restores the previous desktop photo format and checks that a chat can repair a broken plugin while keeping an unsent draft. Chromium can also exercise a simulated service worker event. Neither engine can confirm delivery from a mobile push service.

```sh
npx playwright-core install webkit
npm run test:webkit
cargo test --locked --manifest-path apps/workspace/desktop/src-tauri/Cargo.toml
```

The desktop command requires the [desktop build prerequisites](desktop-and-cli.md). Run it separately from JavaScript coverage.

The [panel checks](../plugins/workspace/test/settings-navigation.browser.mjs) open the overflow menu and switch tabs while focus changes. The [attachment check](../plugins/attachments/test/media.browser.mjs) exercises an unreadable video, cancels a simulated share sheet and checks that the chat route and draft survive. To check playback on a phone, share a short MP4 in chat, tap the card, play and seek, then close Preview. Check that the original draft is still there.

## On real devices and accounts

- Pair an iPhone in Safari and an Android phone in Chrome through the intended [private HTTPS address](phone.md). Install the Home Screen app, switch between Wi-Fi and cellular, lock the phone and check notification delivery and the link back to the right chat. Revoke the device and check that the old session closes.
- Sign in to each provider or app you will offer. Confirm the consent screen, account and scopes. Restart the host, check refresh after expiry, revoke access at the provider and reconnect. Use a test account for writes. Browser fixtures cannot confirm a provider's current callback policy or account permissions.
- In a disposable workspace, interrupt a long task and restart the host with the same data directory. Check the last saved progress and pending approvals. Verify the outcome of an interrupted external write at its destination before retrying. See [recovery behavior](desktop-and-cli.md).

### Check an optional remote workspace

Configure a [machine and folder](app-extensions.md#run-a-command-on-another-machine) with a marker file unique to that folder. Ask the project to read the marker and print its working directory. Open the same file in **Computer → Files** and check the directory in **Terminal** before and after a reset. Repeat from a helper assigned to the machine. Remove the alias from the test host and restart. The project must refuse remote workspace requests without showing host files.

## Delegation and sharing checks

Run `npm test -w @tome/workspace -- plugins/chat/test/archive plugins/subagents/test plugins/execution/test/remote-workspace.test.ts plugins/sharing/test plugins/backups/test/workspace-archive.test.ts`. These use temporary files, an assigned test folder, simulated model replies and a local guest session. They exercise a move during approval, duplicate uploads, background delivery, JSON correction, individual downloads, revocation and daily snapshots. Run `npm run test:app:browser` for panel placement, keyboard resizing, draft retention across screen sizes and guest download controls. Use a second physical device to check notification delivery and network reconnection.

## Local checks and live checks

The phone suite uses a Pixel 7 browser profile in Chromium and an iPhone 15 browser profile in WebKit. It taps the pairing form, exercises approvals and downloads, switches panels through **More panels**, rotates the viewport and revokes the session over a local TLS relay. Both browser suites also check long skill names, command help, keyboard scrolling and panel navigation at 320 pixels wide.

Validate push delivery, background suspension and Wi-Fi to cellular handoff on physical devices. Check account renewal with a test account and an actual provider.

The [installer interruption test](../plugins/installation/test/build-interrupt.test.ts) starts a temporary installer on Unix. A simulated build helper ignores the first shutdown signal. The test checks that it cannot finish writing after cancellation.

The [project restart test](../test/host/project-restart.test.ts) creates a report and invites a reader. It starts a file preview and a development server in turn, waiting for the first JPEG from each. Then it closes the host, checks that the server stopped and edits the file before reopening the project. The reader can still download the shared copy. Only the owner can see the original patch and review comments.

With Go 1.24 or newer, run `go vet ./...` and `go test ./...` in `packages/environments/native`. CI runs both on Windows, macOS and Linux. The Linux Node 26 job adds `-race` to `go test` to check concurrent access. The [SSH environment tests](../../../packages/environments/test/ssh-environment.test.ts) send the same file and process operations to the JavaScript and native workers when both are built. The TypeScript line report excludes Go.

The [installation tests](../plugins/installation/test/maintenance.test.ts) use temporary folders and a local Git fixture. They cover a failed update, a successful replacement, backup preservation and refusal to follow a substituted data directory. Before distribution, run a clean install from the release repository and repeat the recovery drill on independent storage.

The [workspace copy test](../plugins/backups/test/workspace-copy.test.ts) changes mount points and removes the source fixture before reopening the destination. It checks project files, attachments, credentials, device access and failure cleanup. Repeat the test on a different physical machine before relying on it for disaster recovery.

The [enrollment test](../plugins/devices/test/relay-enrollment.test.ts) uses separate endpoint certificates, checks concurrent enrollment and restarts the host with its saved grant. The [resource tests](../plugins/sharing/test/shared-resource-grants.test.ts) exercise grants, stale writes and revocation. The phone browser suite goes through the host TLS path and edits an extension resource. Run `cargo test --locked --manifest-path apps/workspace/desktop/src-tauri/Cargo.toml` for desktop startup checks and a loopback test of signed, modified and incorrectly versioned downloads. No installer runs during the test.

## Skill visibility

Save a command with both options off. Confirm it still works when selected. Turn on **Let the agent find this skill** and check its summary in a fresh owner chat. The full instructions should appear only after the tool runs. Check that the public agent card omits it. Enable peer sharing separately on an exposed agent and check again. Turn both options off and verify a new peer request is refused. Use test text without confidential content.

## Linked computers

From the repository root after building, run the following checks. They use temporary directories, loopback ports, a disposable certificate, local Git and a scripted model. Install Chromium and OpenSSL first.

```sh
npx --no-install vitest run packages/tunnel/test
cd apps/workspace
npx --no-install vitest run plugins/devices/test plugins/execution/test/remote-workspace.test.ts
node test/browser/machines-browser.mjs
node test/browser/machines-browser.mjs --webkit
```

[Exercise machine rules](../plugins/execution/test/remote-workspace.test.ts) with an exact grant, a linked child, a blocked parent and a missing or cyclic parent. [Check guest access](../plugins/sharing/test/multiplayer.test.ts) by applying workspace Viewer to a direct collaborator with steering. Confirm that steering pauses, then restores when the restriction is lifted. [Verify upgrade and shared actions](../plugins/sharing/test/shared-resource-grants.test.ts) after reopening the database.

Verify that ordinary grants cannot list machines and new members cannot browse chats or send tasks. Allow one chat, check a different chat stays hidden, then revoke access. A stale window must refresh before saving. Remove an agent’s SSH access and confirm that the owner can still open a file. Change a tracked file after review and confirm the old digest fails. Drop a receipt and check that resuming returns one destination chat. Repeat on two real machines before relying on remote access.

## Verify sharing, project skills and connected computers

The [local guest tests](../plugins/sharing/test/guest-links.test.ts) use a temporary tunnel process fixture with a real loopback listener. They cover a race to claim one invitation, rejected host requests and revocation. Testing an actual public address requires starting guest links and joining from another network.

Use two independent browser profiles on disposable workspaces. In one, [invite a collaborator](sharing.md). In the other, accept, read a post and close the discussion. Check the receipt on the owner screen and wait over 30 seconds to see the online indicator clear. Revoke the invitation and verify that the old page cannot load another post.

[Review a project skill](connections-and-skills.md#project-skills). Enable it, edit the file and confirm that the next refresh requires review again. Remove read access and check that the instructions are unavailable. For an SSH project, try the same name in a second project with the same folder path. The second file needs its own review. Remove the agent’s work permission on the first machine and confirm that its project commands disappear.

Open the [machine map](machines.md) and stop a linked test host. Confirm that it is no longer eligible for **Auto**. Restart it and check that the same test conversation reappears. A browser profile can exercise mobile layout and pairing. Verify notifications, cellular access, account renewal and recovery on separate hardware before relying on them.

## Failure and recovery checks

Use `npm test -w @tome/workspace -- plugins/backups/test/continuous.test.ts plugins/approvals/test/active-work.test.ts plugins/devices/test/paired-phone.test.ts plugins/workspace/test/diagnostics.test.ts` from the repository root. These tests exercise a missing drive, a second host with a different data directory, an approval parked during transfer, guest access cleanup, owner-only task visibility and the workspace administration checks for backup and trace controls.

Run [the read-only check](recovery.md#check-the-saved-copy) with your separate key. Try a wrong key against the disposable revision and verify that the command refuses it and creates no files.

For a physical restore, follow [the recovery guide](recovery.md) on an independent computer with disposable data. Verify the original host is stopped, compare restored files and pending decisions, then reconnect devices. The local integration tests use temporary hosts on one computer.

- [Connection controls](../plugins/devices/test/connection-controls.browser.mjs) simulate status and settings responses on desktop and phone. They check disconnect, retry and guest invitation toggles without joining a real private network. [Host tests](../plugins/devices/test/tailscale.test.ts) exercise the command interface with a temporary executable.
- [Linked host checks](../test/browser/machines-browser.mjs) exercise two local hosts and the relay. They verify that unsent replies stay with their chat, page through remote messages and interrupt a transfer after delivery by denying the sender’s receipt write. Resume must open the transferred project.
- [Managed startup](../plugins/installation/test/managed-cli.test.ts) simulates Linux service handoff and failed activation. The [CLI tests](../test/host/cli.test.ts) exercise startup and shutdown with a temporary data folder.

- [Service switches](../test/host/extensions/app-extensions.test.ts) exercise route and tool changes, persistence and a failed settings write. [Worker checks](../test/host/session-workers.test.ts) cover switching after a worker exits.
- [Machine tests](../plugins/devices/test/owner-network.test.ts) move a long chat and an upload between local test hosts, change an upload after review and retry a lost receipt.
- [Shared items](../plugins/sharing/test/shared-resource-grants.test.ts) exercise restricted actions, revocation and schema upgrades.
- [Guest access](../plugins/sharing/test/discussions.test.ts) checks conditional reads through a role change, a new file grant and removal. [Concurrent updates](../plugins/sharing/test/multiplayer.test.ts) change permissions while chat history and task status load.
- [Browser connection tests](../plugins/computer/test/devtools.test.ts) simulate malformed events, a failed send and a closed connection. [Rendered messages](../plugins/tools/test/tool-progress-and-code.browser.mjs) exercise syntax highlighting and check the font of a rendered formula. [Terminal recovery](../plugins/computer/test/socket-recovery.browser.mjs) checks that the input stays invisible while the terminal receives keystrokes.

- [Host shutdown](../test/host/shutdown.test.ts) forces a runtime failure. Both shutdown callers observe the failure and the next host can acquire the lock. The CLI tests deliver a second stop signal during a pending phone tunnel shutdown. They check that the host closes once, releases the data folder even if the tunnel fails and reports the exit status after cleanup.
- [Terminal recovery](../plugins/computer/test/computer.browser.mjs) rejects the first reset, checks the visible error, and retries.
- [Device preferences](../plugins/workspace/test/device-preferences.test.ts) blocks browser storage and restores it after a change.
- [Project searches](../plugins/coding/test/project-tools.test.ts) distinguish a missing folder from a successful search with no matches.
