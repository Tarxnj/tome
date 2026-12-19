# tome desktop app

Use the desktop app to work with an agent in its own window. Ask for a report, inspect a website as it changes or open a repository and follow the edits. The agent works on the computer running the host. You can use the same host from a browser or a paired phone.

On the host, open a chat and select **⋯ (Conversation details) → [Scheduled work](background-tasks.md)**. You can also type `/schedule`. The answer appears in the same conversation.

## Open tome

| What you want                       | Where to start                                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A native desktop window             | [Install tome Desktop on Linux](desktop-and-cli.md#install-from-github), then open **tome** in your app menu.                       |
| A workspace without a native build  | [Install the local host](desktop-and-cli.md#install-from-github) and run `"$HOME/.local/bin/tome" --open`. This opens your browser. |
| A phone connected to this workspace | [Pair your device](phone.md). The host computer needs to stay on.                                                                   |
| A terminal session                  | [Use the CLI](desktop-and-cli.md#use-the-terminal) with the same host.                                                              |

**How do extensions start?** The desktop window connects to a local host or starts one. For a custom offer, [launch the host with the file](app-extensions.md#publish-a-versioned-bundle) first. Open the desktop window on the same port. Use the same launch options on subsequent starts. Settings builds TypeScript offers on the host. A prebuilt `.mjs` also works. The host loads the installed copy with Node. The window reads the views over HTTP and listens for changes over a WebSocket.

**Where are my chats?** The window uses the running host on the selected port. The managed host stores data under `~/.local/share/tome/data`. A checkout launched directly defaults to `~/.tome-workspace`. If you see an empty workspace, check the port and data directory before importing a backup.

To work with someone else, open **Settings → Devices** and choose [private invitations](sharing.md#enable-invitations) or [temporary guest links](sharing.md#invite-a-guest-without-a-vpn). In a chat, **Share** shows who has joined. Select a name to see their permissions.

## Find an action

Open **Activity** and choose a profile or project to see its 200 most recent events. Search by tool, action, subject, decision or agent name. Choose an outcome to narrow the list. **Clear filters** appears when no results match. If the host cannot load activity, choose **Retry**. **Export CSV** includes up to 1,000 recent events across all workspaces, even when the screen is filtered.

## Choose a theme

Open **Settings → Appearance**, or type `/theme` in a conversation. **Black** keeps the background still. **Nocturne** adds silver folds that move behind the workspace. Select **Still** to freeze the scene. [Adjust motion, contrast and text](desktop-and-cli.md#customize-the-desktop-theme) on each device.

## Configure tome

A new workspace has one agent, **tome**. Start typing on Home. Use **Choose project** below the message box for work in a specific folder. The location beside it tells you which computer will run the work. You can switch between code and everyday requests in the same chat.

Open the **tome** menu beside the logo and choose **Agent settings**. You can also type `/agent` in a chat.

- Set your instructions, model and workspace folder. Choose **Save changes**.
- Choose **Manage tools** to change which actions the agent can use.
- Under **Status**, choose **Pause** to stop accepting new requests. You can still read previous chats and return here to **Resume**.
- Open **Projects** to group chats by folder. A project can follow your defaults or override the model and instructions.
- Ask tome to split an assignment. [Subagents](subagents-and-a2a.md#follow-a-delegation) work in threads under the conversation that started them.

### Switch profiles

Open the menu beside the logo and choose **New profile**. Enter a name and optional instructions, then choose **Create profile**. In **Agent settings**, choose its model, color and tools. To make a research profile read-only, disable tools that change files or run commands and review its connected apps.

With two or more profiles, choose a name from **Switch profile** in that menu or from the picker under the Home message box. Home and the sidebar show that profile’s chats and projects. The tab remembers your selection. Opening a chat switches to its profile. Switching leaves running work alone.

Use **Choose project → New project** for a separate folder. To work on existing files, choose a project under **Other projects · shared files**. After you start a chat it appears in this profile’s project list too. The two profiles see the same files, including uncommitted edits. Their chats stay separate. Use different folders for independent files. Profiles share an owner account, settings and host. They do not isolate users.

A project chat combines the selected profile’s instructions with the project instructions. Both must allow each built-in tool. For a restricted app connection, select both under **Workspace access**. A running tool can still finish after you change access. Personal preferences stay out of project chats.

### Find past work

Use **Search** to find visible messages, note text, tool names and outcomes, or a saved skill by name or summary. Try a distinctive part of a file name. Search treats punctuation literally. In a private personal or local project chat, ask “Find where we discussed the invoice date in my other chats here.” Enable `search_history` in tool settings if needed. Recall stays within the same profile and project and skips active guest shares.

### Save personal preferences

Open the tome menu and choose **Memory**, or type `/memory` in a personal chat. Enter a preference such as “Use Canadian spelling and show prices in CAD.” Choose **Save memory**. Each profile starts with empty memory. tome saves only the preferences you enter here.

The host stores up to 2,048 characters and sends them to the selected model on future personal requests. Keep secrets out. Project chats, active guest discussions and delegated work do not receive these preferences automatically. Memory is unavailable when the host isolates workspaces or disables the agent settings service.

Reopen **Memory** to edit the text. Choose **Clear text → Save memory** to forget it for future requests. Existing transcripts and backups keep their history. If another device saved a change, tome keeps your draft visible. Copy it before closing the dialog. Reopen Memory to review the saved version and merge your edits.

## Try a first task

1. On **Home**, choose **Connect AI** and [connect a model](providers-and-auth.md). Select the model in the message box. Open [Thinking level](chat-and-voice.md#read-a-live-reply) beside it when available. You can explore the interface before connecting.
2. Ask “Make a monthly budget as a single HTML page with income, expenses and a savings total. Show me a draft, then add a chart.”
3. Follow [live tool activity](chat-and-voice.md#watch-tools-and-read-code). If a decision appears, review the action and the file it affects before allowing it.
4. Open [Preview](chat-and-voice.md#live-preview) if it did not open automatically. Check the totals and ask for a change in the same chat.
5. Open **Chat files** on desktop or **Files** on a phone. Select **Artifacts** to find files shared in chat. A draft on disk can appear in Preview before the agent shares it. Use **Computer → More panels → Files** to browse workspace files.

## Find a feature

| I want to…                      | What to use                                                                                                                                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep instructions for a project | Choose a project folder and add [workspace instructions](chat-and-voice.md#workspace-instructions). Choose **Project settings** to adjust model and tool access.                                                                                        |
| Review work in progress         | Open **Subagents** for [delegated work](subagents-and-a2a.md#follow-a-delegation). Open a subagent to inspect its conversation.                                                                                                                         |
| Work on code                    | Open the [repository](chat-and-voice.md#work-with-a-local-repository). Inspect [file changes](chat-and-voice.md#inspect-a-file-change), check a specific revision or [review a separate worktree](tasks.md#review-a-finished-worktree).                 |
| See what ran                    | Use [Activity](chat-and-voice.md#watch-tools-and-read-code) for commands and tool output. Use **Changes** for file edits and verification results.                                                                                                      |
| Inspect a site or take control  | Open [Computer → Screen](chat-and-voice.md#watch-an-agent-use-its-computer). This controls the agent’s browser. It needs a supported browser on the host.                                                                                               |
| Review a document               | [Open an attachment beside chat](chat-and-voice.md#read-an-attachment-beside-chat) or [preview a project](chat-and-voice.md#run-a-project). Creation and editing depend on [tools available on the host](chat-and-voice.md#create-and-share-documents). |
| Speak instead of typing         | [Set up dictation or calls](chat-and-voice.md#speak-to-an-agent). Check the speech provider and [microphone permission](desktop-and-cli.md#desktop-microphone).                                                                                         |
| Connect a service               | [Connect an app](connections-and-skills.md#connect-an-app), give the agent the tools it needs and [choose when to ask](chat-and-voice.md#choose-who-approves-actions).                                                                                  |
| Reuse a procedure               | Save a [slash command](connections-and-skills.md#slash-command-skills) or use [project skills](connections-and-skills.md#project-skills).                                                                                                               |
| Understand cost and context     | Open **Conversation details → Context and spending**. [How usage is measured](model-context.md) explains what the model sees.                                                                                                                           |
| Change the workspace            | [Arrange panels](ui-extensions.md#move-a-panel-or-group), [customize appearance](desktop-and-cli.md#customize-the-desktop-theme) or [install a workspace module](ui-extensions.md#install-a-workspace-module).                                          |
| Work with another person        | [Invite a guest](sharing.md), [grant steering](sharing.md#steer-the-agent-together), [share a running app](sharing.md#share-a-running-app) or [collaborate on notes](sharing.md#share-notes). Reserve owner pairing for your own devices.               |
| Work on a second computer       | [Link hosts](machines.md), follow a remote task or [send a task to another agent](subagents-and-a2a.md#send-a-task-from-the-app).                                                                                                                       |
| Save or recover work            | [Back up your workspace](desktop-and-cli.md#move-or-back-up-a-workspace). To move the database and managed files to another machine, [copy a stopped workspace](desktop-and-cli.md#copy-a-stopped-workspace).                                           |

Open **Settings → Plugins** to [choose optional host features](app-extensions.md#turn-host-features-on-or-off) or change [views on this device](ui-extensions.md). For a trusted [versioned bundle](app-extensions.md#publish-a-versioned-bundle), choose **Update** beside the active version. Expand **Update history** to inspect changes. Choose [**Restore**](app-extensions.md#restore-an-extension) to return to the previous copy. To connect your own phone, use [Settings → Devices](phone.md).

## Work in a folder

Choose **Projects → New project → Choose folder** and open the folder you want the agent to use. Select **Use this folder**, check the suggested name and select **Create project**. Open **Advanced** to change the settings source before creating it. To change the starting folder for ordinary chats, see [Choose a working folder](desktop-and-cli.md#choose-a-working-folder).

## Leave work running

By default, quitting the desktop app stops the host it launched. On Unix, allow up to five seconds for the host to close its database, browser and terminals. With the managed Linux installation, open **Settings → General** and enable **Keep running in background**. Wait for the window to reconnect. **Stop host** stops work now and keeps your login preference. Turn the switch off to stop automatic startup too. See [background controls and terminal commands](desktop-and-cli.md#run-the-host-in-the-background). A sleeping or powered-off computer cannot execute work. Read [what resumes after an interruption](desktop-and-cli.md#resume-work-after-a-power-outage) before relying on unattended work.

[Update or remove the managed Linux desktop and host together](desktop-and-cli.md#restart-update-or-remove). For a local desktop build, rebuild the executable when you update the checkout. [Signed desktop updates](desktop-and-cli.md#signed-desktop-updates) require a distribution configured with a release feed and verification key.

## Local diagnostics

1. Open **Settings → Data & Backup → Local diagnostics** on the host. If you disabled the backup extension, look in **General**.
2. Turn on recording and repeat the slow operation. Reopen the panel. It refreshes every three seconds while recording is on and the panel is visible.
3. Look for long bars beside model calls, tool execution or other steps. Each bar is relative to the slowest visible step. The short number after `#` identifies the run. A retry shows its attempt number. A failed step and a command that returned a nonzero exit code can look different. Check the command output in the chat.
4. Choose **Clear timings** to start a fresh measurement. Turn the switch off to stop and erase the history. Neither action removes chats.

This is off by default. The choice persists across restarts. The host saves timings for all profiles in `diagnostics.sqlite`, separate from the workspace database. Only the newest 50 retained entries appear. At most 1,000 entries are kept. Entries expire after 24 hours and are pruned on open, reads, writes and an hourly sweep while running. The recorder excludes prompts, replies, tool names and arguments, credentials and raw errors. There is no remote exporter. Paired phones and guests cannot open the report.
