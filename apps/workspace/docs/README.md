# tome app guide

[Desktop app tour](desktop.md) · [Open a native window](desktop-and-cli.md#tauri-2-desktop-app) · [Use a browser](desktop-and-cli.md#install-from-github) · [Pair a phone](phone.md)

Use the **workspace** to talk to an agent, connect a service or review tool calls. The [tome framework](../../../docs/README.md) runs model requests, tools and durable tasks. The app adds projects, chat, files, sharing and device pairing.

On the host, [save a report across conversations](reports.md) or [answer mentions in Discord](discord.md) from **Settings → Plugins**. Open **Settings → Data & Backup** to choose [where to store credentials](credential-storage.md).

On the host, choose **Automations** from the sidebar or **⋯ → Scheduled work** in a chat to [run a task later or repeat it](background-tasks.md). Leave the host running to work while the window is closed.

[First request](#try-a-first-request) · [Queue or steer](chat-and-voice.md#queue-or-steer) · [Agent instructions](chat-and-voice.md#inspect-agent-instructions) · [Live preview](chat-and-voice.md#live-preview) · [Link computers](machines.md) · [Share a discussion](sharing.md)

## Try a first request

If no provider is connected, choose **Connect AI** on Home. On first use you can sign in or choose **Skip for now** to explore. If saving fails, the setup screen stays open so you can retry. After setup, **Connect AI** opens provider settings directly. To try a real chat, review a file and reopen the conversation, start a [guided session](desktop.md#try-a-guided-session).

Try “Make a simple monthly budget as a single HTML page. Show the first draft before adding totals.” Open **Preview** to inspect the saved draft. Ask for a change in the same chat. If a step needs permission, check the requested action and the project folder before accepting.

Try `/help` in the message input. Type `/theme` to [choose Black or Nocturne](desktop-and-cli.md#customize-the-desktop-theme) and adjust motion, colors and typography on this device. Type [@ to pick a file or insert a name](chat-and-voice.md#add-a-file-by-name) or ask “Explain @src/index.ts#L5-L20.” To change what this agent can do, type `/tools`. Read files, Write files, Edit files and Run commands appear first. Open another group or search for a tool. Saving applies the changes to all chats with that agent.

To recover your chats on another computer, [set up automatic backups](recovery.md) on the host. Save the original key separately before you need it.

Open **Settings** with the gear on desktop or **Open navigation → Settings** on a phone. Use [Find a setting](desktop.md#find-a-setting) to look up a control. Choose **Workspace defaults** for your model and folder, **Preferences** for your name and message spacing, **Permissions** for approvals, **AI Providers** for model accounts, **Devices** to pair or revoke a phone and **Data & Backup** for snapshots and archives. **Appearance**, **Layout** and **Plugins** customize the app.

Open **Home** to resume work. Look under **Needs you** in the sidebar for conversations awaiting approval. Open **tome → [Agent settings](desktop.md#configure-tome)** for instructions, model and tools. Choose a folder with **Choose project** below the prompt or keep working without a project. Choose **Projects** in the sidebar to open or create a project. On a phone, use **Open navigation → Projects**. **Chat files** collects downloads. Choose **Apps** to connect a service.

The sidebar groups active and pinned chats first, then shared discussions, project chats and other conversations. Use the [default search shortcut](desktop.md#keyboard-shortcuts) Ctrl+K or ⌘K, filter by project, or drag the divider to resize. Pin a thread to keep it near the top. Archive a quiet thread to fold it away on the host and your paired devices. Expand **Archived** and choose **Restore thread** to bring it back. A new message also brings it back. Archiving keeps the conversation on the host.

In [Subagents](subagents-and-a2a.md#follow-a-delegation), follow an assignment and [check the results](tasks.md). [Link your computers](machines.md) to see a remote conversation, send work or transfer a Git project from the machine map.

Open the [thread sidebar](chat-and-voice.md#work-with-a-local-repository) for local files, the terminal, Git and token use.

To change the chat interface, [install a reviewed React module](ui-extensions.md#install-a-workspace-module) on this device. If you run extensions that can block other chats, the host also supports [dedicated session workers](desktop-and-cli.md#run-chats-in-separate-processes). To keep two chats from editing the same files, choose [private chat folders on Linux](desktop-and-cli.md#give-each-chat-its-own-files).

Try [choosing a workspace per project](ui-extensions.md#choose-a-workspace-per-project), [changing the layout by chat](ui-extensions.md#customize-by-chat), [dictation or voice calls](chat-and-voice.md#speak-to-an-agent), [connect an app](connections-and-skills.md#connect-an-app) or [adjust chat appearance](desktop-and-cli.md#customize-the-desktop-theme). The agent can add tools to its own toolbox when you enable that capability. Choose a wallpaper in **Settings → Appearance** or [install a panel and Home widget](ui-extensions.md) in **Settings → Plugins**. The [counter example](ui-extensions.md#install-a-file-on-this-device) works without a model connection. [Pin a panel, rearrange Home and save a layout](ui-extensions.md#arrange-the-workspace).

[Move a panel group](ui-extensions.md#move-a-panel-or-group), [edit a shared page](sharing.md#edit-a-document-together), [save short notes](sharing.md#share-notes) or [enroll a host from Devices](relay.md).

## Set up a project or extension

In **Open navigation → Projects → New project**, choose a folder and check the suggested name. **Advanced** lets you change [which settings the project follows](app-extensions.md#work-on-a-project). Start a chat in the project. Try “Start a named helper called editor. Give it read-only access to the draft. Ask for a list of unclear terms.” You can ask the [same helper](subagents-and-a2a.md#work-with-a-named-helper) a follow-up.

[Choose a feature, try a trusted tool or start a smaller host](app-extensions.md). [Build, update and restore an extension across open chats](app-extensions.md#publish-a-versioned-bundle). For a different interface on just this device, [install a workspace](ui-extensions.md#install-a-workspace-module).

## Choose who can participate

[Set up independent hosts](hosting.md#prepare-a-host-for-each-owner) for customers who need separate files, accounts and command execution.

Select [Settings → Devices → Connect Tailscale](phone.md#set-up-the-host) for a phone you own. A paired device acts as you. For feedback from a person, use [private invitations](sharing.md#enable-invitations) or [a temporary link](sharing.md#invite-a-guest-without-a-vpn), open a chat you started and choose **Share**. A collaborator can post a suggestion. You can also [grant steering](sharing.md#steer-the-agent-together) or let them [try one running app](sharing.md#share-a-running-app). For work on a second computer, use [Send task](subagents-and-a2a.md#send-a-task-from-the-app). To keep working while your devices are asleep, [run a dedicated host](hosting.md).

**Preview** follows new drafts automatically when the desktop panel is free. On a phone tap **Live draft** above the message box. **Chat files → Artifacts** lists files shared by tome. **Uploads** lists your own. To try a multi-file site, [run a project](chat-and-voice.md#run-a-project) in Preview. **Preview** opens a document alongside your conversation. **Changes** shows file edits and checks for the reviewed revision. Open **Activity** for ordinary commands. **Activity**, **Files**, **Screen** and **Terminal** show work on this agent's computer. Drag the divider to resize the workspace, or focus it and use the arrow keys. On a phone, close the pane or swipe from its left edge.

## What can my agent do?

Ask **What can you do in this chat?** The system prompt lists the tool names tome offers to the model. Each tool also has a description and input schema. tome builds this list from agent settings, registered extensions, connected apps and restrictions on the current task. The list updates when you submit a new message. Saving a tool in chat also updates the next model call in that run.

| What you want                                                                      | Where it happens                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read or edit a project, run a command, or share a file                             | Enable the workspace tools under **Tool access**. The tool row shows when work starts. Expand it to inspect the call and its output. A shared file appears as a download.                                                                                                         |
| Calculate a total or combine tool results in a script                              | [Code Mode](connections-and-skills.md#code-mode) is on by default. Change **Run Code Mode** under **Tool access → Code Mode**.                                                                                                                                                    |
| Use a browser                                                                      | Enable the browser tools. **Computer → More panels → Screen** shows the agent's browser and lets you take control.                                                                                                                                                                |
| Find a service, read an inbox, draft or send mail, look up events, files or issues | Open **Settings → Apps → MCP apps → Connect app**, choose an app and select the workspaces with access. Gmail offers read-only access or optional drafting and sending. [Connect an app](connections-and-skills.md#connect-an-app)                                                |
| Look up a setting or API                                                           | [Ask for a guide](model-context.md#ask-tome-to-look-up-a-guide).                                                                                                                                                                                                                  |
| Make an illustration or sort a request                                             | [Connect a specialist model](providers-and-auth.md#generate-images-and-classify-information).                                                                                                                                                                                     |
| Write with another person or the agent                                             | [Edit a document together](sharing.md#edit-a-document-together) in Notes.                                                                                                                                                                                                         |
| Create and revise documents                                                        | Use an available program or connector to create a file. [Follow drafts](chat-and-voice.md#live-preview), request changes and download the result. [Document creation and uploads](chat-and-voice.md#create-and-share-documents)                                                   |
| Make a reusable tool                                                               | Enable **Save a tool** and describe a calculation or text operation. The agent can test, save and use it in the same chat.                                                                                                                                                        |
| Delegate a task to another machine                                                 | Connect an A2A agent running there. Remote delegation appears in the prompt when the agent has the tool and the workspace has an enabled peer. The receiving agent uses its own workspace and tool permissions. [Remote tasks](subagents-and-a2a.md#connecting-remote-a2a-agents) |
| Talk, change models or adjust approvals                                            | Use the chat controls. You start microphone capture, pick the model and set the approval policy. The policy decides whether an offered action can proceed.                                                                                                                        |
| Find an attachment or request changes                                              | Open **Chat files** on desktop or **Files** on mobile to search across chats. [Find a file](chat-and-voice.md#find-a-file)                                                                                                                                                        |
| Use a phone when my desktop is closed                                              | Keep the host running and pair an iPhone or Android phone in **Settings → Devices**. [Protected HTTPS and phone setup](phone.md)                                                                                                                                                  |

Put instructions you want to reuse in agent settings, in the project's `AGENTS.md` or in a skill. Use the chat transcript and **Activity** to check what the agent actually did.

## Follow one request

Suppose you give the agent two invoices as text and ask it to review them. Your messages, the replies and tool results belong to a **conversation**. The **agent** has instructions, a model and a set of tools. It can compare the invoices and reply in that conversation. Your next message can continue the same conversation.

If the agent delegates, the **parent task** coordinates the review. A **child task** handles one part of it. A **subagent** is a separate AI agent that can do that work in its own conversation. For example, a tax-checking subagent can review one invoice while the parent works on the other. A child task can also run ordinary code, such as adding line items. On a delegation card, choose **Open thread** to read the subagent’s conversation. The parent normally waits for its owned work. Stopping the parent cancels unfinished owned work. Completed and cancelled threads collapse into a history row. Expand it to reopen the conversation. A failed task or a request for approval stays visible.

| Term                    | What it means in tome                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chat or conversation    | The history you can return to. One conversation can contain many turns.                                                                          |
| Task or run             | One piece of work with an outcome. A run ID identifies a particular execution.                                                                   |
| Turn                    | A turn handles one model response and any tools it requests. A single reply can take several turns.                                              |
| Fork and compaction     | Fork opens a new conversation at a chosen point. Compaction summarizes older context for the model.                                              |
| Skill and connected app | A skill supplies reusable instructions. A connected app can supply tools, such as reading a calendar.                                            |
| Tool                    | An action the agent may request, such as reading an invoice. The chat’s policy determines when to ask for approval.                              |
| Extension               | Code that supplies capabilities to the runtime. Apps can expose tools through MCP. Chat-authored tools are saved and run in the agent’s sandbox. |
| Engine and store        | The engine runs and resumes work. The store keeps chat entries and application data. The local tome host uses SQLite.                            |

## Choose a guide

[Review project skills](connections-and-skills.md#project-skills) · [See who read a shared post](sharing.md#presence-and-read-receipts) · [Join a computer](machines.md#join-from-settings) · [Try phone access](phone.md#temporary-phone-test)

For a release check, follow [local verification](local-verification.md). It separates tests on a temporary workspace from phone and account checks.

- Open a first chat, pick a model, adjust effort or record voice input. [Chat and voice](chat-and-voice.md) · [Provider setup](providers-and-auth.md)
- Delegate a task, follow its thread, or connect another agent. [Subagents and A2A](subagents-and-a2a.md)
- Add a tool, connect an app or create a reusable skill. [Connections, skills and tools](connections-and-skills.md)
- Back up a workspace, inspect the HTTP API or understand what data the host stores. [Desktop and CLI](desktop-and-cli.md) · [HTTP API](http-api.md) · [Security](security.md)
- Trace the code behind a request. [Architecture](architecture.md) · [What the model sees](model-context.md) · [Source layout](source-layout.md) · [Behavioral specification](spec.md)
