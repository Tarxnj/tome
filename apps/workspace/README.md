# tome desktop app

[Desktop app tour](docs/desktop.md) · [Build the native window](docs/desktop-and-cli.md#tauri-2-desktop-app) · [Install tome](docs/desktop-and-cli.md#install-from-github)

Version 0.0.1 · Run `tome --version` to check the installed app.

In a chat, open **⋯ → [Scheduled work](docs/background-tasks.md)** to run a task once or repeat it. You can also type `/schedule` or submit events from a local integration with `tome inbox`. Replies appear in the same chat. On a managed Linux desktop, turn on **Settings → Workspace defaults → Keep running in background**. Use **Stop host** to pause work without changing login startup.

[Workspace guide](docs/README.md) · [How devices connect](docs/architecture.md#which-computer-acts-on-a-request) · [Share one item](docs/sharing.md#share-one-item-with-one-person) · [Review project skills](docs/connections-and-skills.md#project-skills)

The tome workspace is a local-first agent application built with the [tome framework](../../docs/README.md). Its [built-in host](src/extensions/app-registry.ts) runs [application plugins](docs/app-extensions.md#publish-a-versioned-bundle). It can edit files, run commands, use a browser, work with connected apps and ask for approval in the same conversation. You can type, dictate or speak while a task runs. The app keeps conversations and pending approvals in SQLite on your machine.

tome starts with one profile. [Add a profile](docs/desktop.md#switch-profiles) to keep another set of chats, instructions and tools. A conversation holds the messages. A task is the work being done. The agent can review two invoices itself or start a child task and delegate one to a subagent. A subagent’s thread stays available after the task finishes. [First-use guide and glossary](docs/README.md)

Start a conversation on Home. For a first run, try the [guided session](docs/desktop.md#try-a-guided-session). Choose a folder only when you need one. The same conversation can hold a budget, a website preview or a code change. Choose **tome → [Agent settings](docs/desktop.md#configure-tome)** to edit your defaults. Open **Projects** to return to a folder and its conversations. Use `/agent` and `/projects` from chat. Paired devices use the same running host. Choose **Archive thread** to put a chat away on all of them. **Restore thread** or a new message brings it back.

In a private chat on the host, choose **This computer → [Work on this device](docs/app-extensions.md#manage-plugins-in-a-chat) → Allow access**. That chat can inspect the running installation and apply plugins with your account’s permissions. You can revoke access in the same place.

Ask [what tome can do in this chat](docs/model-context.md#ask-about-this-workspace). Use `/tools` to change the agent's tools or `/permissions` to choose when it asks. On the host, open **Settings → Plugins** to [switch optional features on or off](docs/app-extensions.md#turn-host-features-on-or-off), manage trusted modules or [customize this device](docs/ui-extensions.md).

Use **Subagents** to [follow assignments and verify a revision](docs/tasks.md). A background writer can work in a separate Git folder while you continue in the original one.

Use **Chat files → Artifacts** to find work the agent shared. To try a website as it changes, [run it in Preview](docs/chat-and-voice.md#run-a-project). To use a second computer, [choose how to connect](docs/subagents-and-a2a.md#work-across-computers).

Try “Build a monthly budget as an HTML page. Save a first draft, then add a spending chart.” [Live preview](docs/chat-and-voice.md#live-preview) follows supported files as the agent saves them. Choose **Ask for changes** to continue editing or **Download** to keep a copy.

[Code Mode](docs/connections-and-skills.md#code-mode) keeps the default tool list small. The model can read, write, edit, run commands, start a subagent and run a script. Scripts reach the other enabled tools, including connected apps. On a fresh workspace, enabled local tools can edit files and run commands without asking. Use **Settings → Permissions → Ask before acting** or type `/permissions` in chat to review actions. Saved rules still apply.

Open **Projects → New project → Choose folder** to pick a [working folder](docs/desktop-and-cli.md#choose-a-working-folder) on the host. The folder suggests a name. Under **Advanced** you can choose which settings the project follows. In a conversation, use **Subagents** above the message box to [follow delegated work](docs/subagents-and-a2a.md#follow-a-delegation). Open the [thread sidebar](docs/chat-and-voice.md#work-with-a-local-repository) to edit a file, review a Git diff, commit staged changes or start a separate worktree. For an interactive build, enable `terminal` and open **Computer → Terminal** to follow the same shell. For an optional host tool, try [Word Count](docs/app-extensions.md#try-a-host-tool). The [extension guide](docs/app-extensions.md) explains which features you can turn off or replace and what runs on each device.

[Ask in chat](docs/ui-extensions.md#customize-by-chat) to try a new look. For example, “Use a navy sky, make the text larger and move Files first.” Preview it on your screen before you keep it. The agent can also draft a widget for you to inspect and install.

Home puts pending decisions and active work first. Collapse the sidebar to see up to three recent conversations under the prompt. On the host, open **Automations** to [schedule work in a chat](docs/background-tasks.md). Connect a service under **Apps**. In [Settings → Appearance](docs/desktop-and-cli.md#customize-the-desktop-theme), set wallpaper visibility and blur in active chats, accent colors and reading size on each device. [Settings → Plugins](docs/ui-extensions.md) lets you install a panel, Home widget or settings from one HTML file. [Try a counter](docs/ui-extensions.md#install-a-file-on-this-device) without a model. Under **Conversation views**, choose how tools appear in chat. A trusted module can add [a tool, a full panel and a live result card](docs/ui-extensions.md#try-the-word-count-extension).

[Follow work in the conversation](docs/chat-and-voice.md#follow-a-tool-call). Inspect a read, watch a proposed edit and follow command output. Open **Changes** to review saved edits.

[Arrange panels](docs/ui-extensions.md#move-a-panel-or-group) around a file, [edit a live document](docs/sharing.md#edit-a-document-together) or [sketch on a shared board](docs/sharing.md#draw-together) beside a chat. For access away from home, use [encrypted relay enrollment](docs/relay.md#managed-enrollment-with-host-tls). A managed host can [run in the background](docs/desktop-and-cli.md#run-the-host-in-the-background). See [signed updates](docs/desktop-and-cli.md#signed-desktop-updates) for packaged desktop releases and [extension sharing](docs/sharing.md#share-extension-content) for guest access.

Choose the [workspace panel side](docs/ui-extensions.md#arrange-the-workspace) in **Settings → Layout**. Open a file beside the chat, switch to **Changes** to inspect an edit or **Activity** to follow execution. A request under **Needs you** waits for your decision. On a phone, the workspace fills the screen.

[Create linked projects](docs/app-extensions.md#work-on-a-project), [assign a helper to a machine](docs/subagents-and-a2a.md#give-a-helper-a-machine), or [require a structured reply](docs/subagents-and-a2a.md#ask-for-a-structured-answer). See [where each feature lives](docs/source-layout.md#feature-index).

tome starts as a private workspace. Open **Share** in a chat. If sharing is off, choose **Open Devices** to set up private invitations or [temporary guest links](docs/sharing.md#invite-a-guest-without-a-vpn). In **Share**, see who joined and choose who may [steer the agent](docs/sharing.md#steer-the-agent-together) or [try a live preview](docs/sharing.md#share-a-running-app). You can [share selected attachments](docs/sharing.md#change-or-end-access) with individual guests, block an item for one person in a shared discussion and [schedule daily database snapshots](docs/hosting.md#daily-database-snapshots) on a private volume. A dedicated host can offer [guest discussions](docs/sharing.md) and [incoming remote tasks](docs/subagents-and-a2a.md#send-a-task-from-the-app). Enable each separately. [Host on a spare PC or private VM](docs/hosting.md)

tome starts with the Standard workspace. [Set a different view per project](docs/ui-extensions.md#choose-a-workspace-per-project) in **Settings → Layout**. You can also [replace a single control](docs/ui-extensions.md#replace-one-control) with a trusted workspace module. Try [Review](examples/review.mjs) to add a checklist to a draft before sending it. Use **Add controls only** to [combine several modules](docs/ui-extensions.md#combine-workspace-controls) in that layout. [Reading Tools](examples/reading-tools.mjs) adds a citation prompt and shows word counts in Files.

Most installations can keep the shared runtime. Use [session workers](docs/desktop-and-cli.md#run-chats-in-separate-processes) to run active chats in separate Node processes while the host stays available for other chats and approvals. On Linux, [private chat folders](docs/desktop-and-cli.md#give-each-chat-its-own-files) also separate files, shell commands and live terminals.

For a personal Linux, macOS or Windows setup, [install from a trusted GitHub checkout](docs/desktop-and-cli.md#install-from-github). In an interactive host terminal, use **Settings → Data & Backup → Manage installation** to restart, update, roll back or remove a managed copy. Run `tome status` to check the local host. The source workflow below keeps the app in your checkout.

[Link your own computers](docs/machines.md) to choose where a task runs, follow a remote chat or move a Git project. In **Devices**, [choose what each computer can do](docs/machines.md#choose-what-a-linked-computer-can-do) and [which workspaces may use an SSH target](docs/machines.md#choose-workspaces-for-ssh-access). Choose one ID for an exact grant or use a project rule to include linked children. To work with a guest, [share a discussion](docs/sharing.md) and set [workspace limits](docs/sharing.md#project-limits).

Try "Check the installed guide and tell me how to connect a model." With the [guide tools](docs/model-context.md#ask-tome-to-look-up-a-guide), tome can cite its local manuals. [Specialist models](docs/providers-and-auth.md#generate-images-and-classify-information) can create images or classify text while you keep your current chat model.

## Quick start

tome has a native desktop app built with Tauri 2. The [source installer](docs/desktop-and-cli.md#install-from-github) builds it automatically. You can also [build it from a checkout](docs/desktop-and-cli.md#tauri-2-desktop-app). The commands below start the browser interface. Both interfaces use the host for conversations, tools and files.

Use [Node.js 22.19 or later](../../docs/install.md#nodejs-versions). Node 26 requires 26.15.1 or later. Run the commands below at the repository root. npm links the app directly to the local framework packages.

```sh
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:4188` (or run `npm exec --no -- tome --open`).

Choose **Connect AI** on Home to [find a provider](docs/providers-and-auth.md), including [models supplied by plugins](docs/providers-and-auth.md#plugin-providers). **Skip for now** lets you explore the app. You can return through **Settings → AI Providers**.

Open the tome menu and choose **Memory** or use `/memory` to [save preferences](docs/desktop.md#save-personal-preferences) for that agent’s personal chats. Memory starts empty.

## What runs locally

The workspace keeps its own chats, attachments, file previews, diffs and approvals. To give tome access to a service, connect it and enable the tools it needs. Use [MCP connections](docs/connections-and-skills.md) for service-specific tools. Sign in through the browser when prompted. You can [edit an address or command](docs/connections-and-skills.md#edit-a-connection) without setting up workspace access again. An installed program or a connected tool can create a document. The workspace can keep the result in **Chat files** after the service is disconnected.

Start with `npm start -- --without-apps preview,voice` to omit live drafts and speech services. Chat file uploads, downloads, text previews and PDF viewing stay available.

On the local host, **Settings → Plugins** offers two opt-in features. [Reports](docs/reports.md) can turn a chat request into a reusable table. [Discord](docs/discord.md) connects a bot to selected channels with its own reply model. Set up [credential storage](docs/credential-storage.md) and export a recovery key before moving a workspace.

Use [`tome tui`](docs/desktop-and-cli.md#use-the-terminal) from a terminal to search recent chats, send messages and check active work.

## Commands

| Command           | Purpose                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `npm run build`   | Build the framework followed by the app workspaces                                                      |
| `npm start`       | Run the local tome server on `http://127.0.0.1:4188`                                                    |
| `npm run dev`     | Run the local server with `--dev` (allows Vite origin `http://localhost:5173`)                          |
| `npm run dev:web` | Run Vite hot-reload frontend dev server (proxies `/api`, `/.well-known`, and `/ws` to `127.0.0.1:4188`) |
| `npm run check`   | Typecheck the workspaces and tests, then check npm versions against the dependency notices              |
| `npm test`        | Run all Vitest security, auth, runtime, subagent, A2A, PTY, and CDP tests                               |
| `npm run verify`  | Run Biome lint and format checks, build, typecheck and test                                             |

## Make the workspace yours

Open the gear on desktop or **Open navigation → Settings** on a phone. Use **Find a setting** to search for a project, tool or control. Start with [Workspace defaults, Preferences and Permissions](docs/desktop.md#find-a-setting). **Data & Backup** lets you [save and download a verified database copy](docs/desktop-and-cli.md#data-and-backup). Open **Settings → Layout** to pin destinations, order Home widgets, save a layout or choose which panel opens with a project. Open **Settings → Appearance** to [choose a theme](docs/desktop-and-cli.md#customize-the-desktop-theme). **Black** is the default. **Nocturne** draws a moving silver surface behind the workspace. Open **Preview** on a file in chat to read it beside the conversation. [Workspace guide](docs/ui-extensions.md#arrange-the-workspace)

To add capabilities, choose an [app or agent tool](docs/connections-and-skills.md), install a [sandboxed view](docs/ui-extensions.md) or configure a [trusted host module](docs/desktop-and-cli.md#load-a-trusted-module). A [versioned bundle](docs/app-extensions.md#publish-a-versioned-bundle) lets you update a tool, its service and its views while chats stay open. Offer a TypeScript entry file for automatic builds. Use [Update history and Restore](docs/app-extensions.md#restore-an-extension) to return to the previous revision.

Open **tome → Agent settings** to change the instructions, model and tools. Managed installations use `~/.local/share/tome/data` on Linux and macOS or `%LOCALAPPDATA%\tome\data` on Windows. A source checkout uses `~/.tome-workspace`. You can [choose a different data directory](docs/desktop-and-cli.md#data-and-backup). [Interface language](docs/desktop.md#change-the-interface-language) and appearance preferences stay on each device.

To add a rule such as “ask before editing Markdown,” try the [approval policy example](docs/app-extensions.md#add-an-approval-policy).

## Using tome

Type a message or dictate a draft. While the agent works, [steer the current task or queue a follow-up](docs/chat-and-voice.md#queue-or-steer). Expand a tool row to see its progress, any approval request and the latest output. Select a finished edit’s filename to open the file.

Open **⋯ → Conversation details** to inspect the [saved instructions and tool list](docs/chat-and-voice.md#inspect-agent-instructions) or check [context remaining, spending and cache costs](docs/providers-and-auth.md#control-prompt-cost).

Type `/` for [chat commands](docs/chat-and-voice.md#commands-in-chat). Try `/changes` after an edit or `/tools` to change the active agent’s access. Under **Subagents**, you can [review a finished worktree](docs/tasks.md#review-a-finished-worktree). The [terminal client](docs/desktop-and-cli.md#use-the-terminal) uses the same host and approvals.

Use **Settings → Apps → MCP apps → Connect app** to find a service or enter a trusted server address. You can also [choose built-in extensions](docs/desktop-and-cli.md#choose-built-in-extensions) at startup without changing saved agent settings.

For a coding task, select the project folder as the agent’s workspace. If file access permits it, the agent reads [workspace instructions](docs/chat-and-voice.md#workspace-instructions) automatically. Open an **Edited file** row to [compare the old and new lines](docs/chat-and-voice.md#inspect-a-file-change), or expand a command to inspect its output and exit code. The same chat can also work with documents, apps and saved tools.

For speech without a separate server, [run Whisper on demand](docs/chat-and-voice.md#use-local-transcription). For spoken replies on systems with no device voice, optionally set `TOME_ESPEAK_CLI=espeak-ng`. The app ships without a speech model. You can also use keyboard dictation.

| I want to…                                                               | Guide                                                                                           |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Use tome on my iPhone or Android phone                                   | [Scan the host address, pair the web app and enable notifications](docs/phone.md)               |
| Preview a shared web page or inspect its source                          | [HTML and Markdown files](docs/chat-and-voice.md#find-a-file)                                   |
| Find reports or revise a workbook                                        | [Search files across chats](docs/chat-and-voice.md#find-a-file)                                 |
| See what my agent can do in this chat                                    | [Available tools, connected apps and chat controls](docs/README.md#what-can-my-agent-do)        |
| Pick a model, adjust thinking, approve an action, or make a voice call   | [Chat and voice](docs/chat-and-voice.md)                                                        |
| Connect GitHub, Gmail, Google Calendar, Drive or a custom MCP service    | [App connections and permissions](docs/connections-and-skills.md#connect-an-app)                |
| Run a web app, watch changes or download a finished document             | [Live preview and document sharing](docs/chat-and-voice.md#live-preview)                        |
| Calculate a result or chain several enabled tools in one script          | [Code Mode is on by default](docs/connections-and-skills.md#code-mode)                          |
| Ask the agent to create a tool, use it immediately and keep it for later | [Create a tool from chat](docs/connections-and-skills.md#create-a-tool-from-chat)               |
| Configure a model account or a local inference server                    | [Providers and credentials](docs/providers-and-auth.md)                                         |
| Delegate to a project or an external agent                               | [Subagents and A2A](docs/subagents-and-a2a.md)                                                  |
| Watch a tool run, inspect code or download a result                      | [Live tools and code](docs/chat-and-voice.md#watch-tools-and-read-code)                         |
| Customize the desktop app or add a tool                                  | [Desktop customization](docs/desktop-and-cli.md#customize-your-desktop-workspace)               |
| Start the desktop launcher or back up my workspace                       | [Desktop and CLI](docs/desktop-and-cli.md), [data and recovery](docs/spec.md#data-and-recovery) |

To work across machines, open **Settings → Devices**. For your phone, choose [Connect Tailscale](docs/phone.md#set-up-the-host). If you already configured a [private HTTPS address](docs/phone.md#other-connection-options), the QR code uses that address. Scan the code, then enter the separate eight digits on your phone. The optional [tome Tunnel](docs/relay.md) package connects the host to a gateway you run. Use [guided enrollment](docs/relay.md#connect-from-settings) to enter an invitation or retry the connection. To relocate your files and chats, [copy a stopped workspace](docs/desktop-and-cli.md#copy-a-stopped-workspace). The map shows paired devices, configured SSH targets and connected agents. You can [follow a remote task or copy an idle chat](docs/subagents-and-a2a.md#send-a-task-from-the-app) to another tome host.

### Investigate a slow turn

Open [Activity](docs/desktop.md#find-an-action) to find a running or waiting chat. Choose the chat to continue. On the host, [set up automatic backups](docs/recovery.md) to keep up to 48 encrypted revisions on a separate drive. On a new host, use [Restore a workspace](docs/recovery.md#from-the-desktop) to review a saved revision before reconnecting project folders.

On the host, open **Settings → Data & Backup → Local diagnostics**. Turn on recording, run the task and return to see the latest step durations. Choose **Inspect traces** to follow one request across a restart. Turn recording off to erase them. [Storage, limits and access](docs/desktop.md#local-diagnostics)

### Inspect running work and saved widgets

On the host, open [Live worker activity](docs/desktop.md#live-worker-activity) to see which sessions are waiting or running. You can check memory and CPU time without saving a timing history.

In an [interactive answer](docs/chat-and-voice.md#interactive-answers), adjust values and compare results. Choose **Add to draft** to bring your choices into the message box for review.

Open [a widget shared in chat](docs/chat-and-voice.md#use-a-widget-from-chat) to switch versions or restore a previous save. A copy installed on Home has separate device storage.

## Building with tome

Start with the [feature index](docs/source-layout.md#feature-index). In [plugins](plugins), each feature keeps its host code, views, shared contract and tests together.

The [behavior specification](docs/spec.md) covers permissions, live computer activity and recovery. The [API reference](docs/http-api.md) lists HTTP routes, event streams and Node entry points. The [security model](docs/security.md) describes the local host and its trust boundaries.

## Update the framework packages

Edit the framework in `packages/`. Run `npm run build` from the repository root to rebuild the framework and app together. Restart the server to load the new packages. The app uses the same lockfile as the framework.

`npm run verify` checks the source, builds the app and runs its tests. After building, `npm run test:app:browser` exercises the normal web interface in Chromium. Install it with `npx playwright-core install chromium` or set `CHROMIUM_BIN` to a compatible local executable.

A subagent has its own conversation. The parent task supervises the subagent’s child task. Choose **Open thread** on its card to see its work. Trusted server integrations can keep typed application rows in the same database. [Delegation](docs/subagents-and-a2a.md) · [Server extensions](docs/connections-and-skills.md#store-integration-data)

## License

MIT. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.txt). Third-party AI provider names and marks belong to their respective owners and are used only to identify supported model integrations.

See [local verification](docs/local-verification.md) for the combined browser and server coverage command, the WebKit phone check, offline voice tests and the remaining checks on real hardware.
