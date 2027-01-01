# tome desktop app

Use the desktop app to work with an agent in its own window. Ask for a report, inspect a website as it changes or open a repository and follow the edits. The agent works on the computer running the host. You can use the same host from a browser or a paired phone.

On the host, open **Automations** in the sidebar and choose a chat to [schedule work](background-tasks.md). Within a chat, use **⋯ (Conversation details) → Scheduled work** or type `/schedule`. The answer appears in that conversation.

## Open tome

| What you want                       | Where to start                                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A native desktop window             | [Install tome Desktop](desktop-and-cli.md#install-from-github), then open **tome** in your app menu.                          |
| A workspace without a native build  | [Install](desktop-and-cli.md#install-from-github) with `--web` on Linux and macOS or `-Web` on Windows. Launch with `--open`. |
| A phone connected to this workspace | [Pair your device](phone.md). The host computer needs to stay on.                                                             |
| A terminal session                  | [Use the CLI](desktop-and-cli.md#use-the-terminal) with the same host.                                                        |

**How do extensions start?** The desktop window connects to a local host or starts one. For a custom offer, [launch the host with the file](app-extensions.md#publish-a-versioned-bundle) first. Open the desktop window on the same port. Use the same launch options on subsequent starts. Settings builds TypeScript offers on the host. A prebuilt `.mjs` also works. The host loads the installed copy with Node. The window reads the views over HTTP and listens for changes over a WebSocket.

**Where are my chats?** The window uses the running host on the selected port. The managed host stores data in `~/.local/share/tome/data` on Linux and macOS or `%LOCALAPPDATA%\tome\data` on Windows. A checkout launched directly defaults to `~/.tome-workspace`. Both support [custom locations](desktop-and-cli.md#data-and-backup). If you see an empty workspace, check the port and data directory before importing a backup.

To work with someone else, open **Settings → Devices** and choose [private invitations](sharing.md#enable-invitations) or [temporary guest links](sharing.md#invite-a-guest-without-a-vpn). In a chat, **Share** shows who has joined. Select a name to see their permissions.

## Try a guided session

On the welcome page, select **Guide me through a chat and file edit after connecting**. If you already connected a model, open **Settings → Guided session → Start guided session**.

1. On Home, expand **Review setup** to see the model account, profile, project, work location, approval setting, configured file tools and skill commands. Changing the profile or project can change which tools are available. Check the folder, choose **Insert example** or enter your own request, then review it. Sending starts a real request to the selected provider.
2. For local work with the write tool enabled, the example requests a new Markdown checklist. Review any tool approvals. Open **Files**, choose a local text file, then **Edit file**. When work stops, change a line and choose **Save file**. You can choose **Skip file step**. For SSH projects or profiles and projects without the write tool, the example asks for a checklist in chat instead. Review the reply and choose **Continue**.
3. Select **Back to home**. Reopen the chat from the guide or history.
4. Choose **Finish guide**. On the host, you can also choose **Pair a phone** to finish and open [device settings](phone.md). The conversation and saved files remain available.

Before you send the first message, the guide and your draft stay on this device. After you send it, tome saves the chat ID and current step on the host for your account and profile. To continue on another device, open **Settings → Guided session → Resume guide** in the same profile, then **Reopen chat**. If the host can’t save progress, the guide warns you and you can continue locally.

**End guide** clears the current guide without changing the chat, model, drafts or settings. If the file save fails, you can retry from the editing step.

## Keyboard shortcuts

In **Settings → Keyboard shortcuts**, use **Find a shortcut** to filter by action or keys. Press Enter to edit the first matching action you can change. Escape clears the search.

Choose **Change** to replace all the shortcuts for an action. Choose **Add** to keep the current keys and add another way to run the same action. Press the keys, then choose **Save shortcut**. Escape cancels recording.

To bind a physical position, turn on **Use physical keys** before recording. A shortcut such as `Mod+[KeyA]` follows that position when the keyboard layout changes. In text fields, Select All stays available. Leave the option off for a character such as `Mod+É`.

For a two-step shortcut, press the first combination, choose **Add step**, then press the second combination and save. For example, use Ctrl+Shift+G followed by H for **Go home** and the same first step followed by S for **Open settings**. Complete the second step within 1.5 seconds. Both actions can share the first step as long as no shortcut uses it on its own.

In text fields, the terminal and the embedded browser, a plain letter or digit stays available for typing. Use a second combination with a modifier if you want to run a sequence while typing. For **Send message**, you can keep Enter and add a sequence, or choose **Change** and replace Enter so it inserts a line break. **Built in** actions keep their keys, including Shift+Enter for a new line and the approval numbers.

Use **×** to remove one of several shortcuts. **Disable** turns off the action’s shortcuts. **Reset** restores the default for one action. To undo all personal changes, choose **Restore default shortcuts** and confirm. The sidebar shows the first active shortcut on hover or keyboard focus. A count such as +2 means there are two more choices.

Changes apply immediately in this browser or desktop app. Open tabs on the same origin pick them up. Your paired phone keeps its own choices. If the browser cannot save a preference, the change lasts for the current page.

With the default keys, press **?** outside a text field for the list. Press **Alt+N** for a new chat. If you filtered the sidebar to a project, the shortcut starts there. Clear the filter to start outside that project.

### Share shortcut choices

In **Settings → Keyboard shortcuts**, choose **Export shortcuts** to download `tome-shortcuts.json`. This file includes your editable overrides and disabled actions. On another device choose **Import shortcuts**, review the proposed bindings, then choose **Apply shortcuts**. When you apply a complete, valid file, omitted actions return to their defaults. If another tab changes your shortcuts during review, tome keeps the newer settings. Import the file again to review the changes against those settings.

The review marks invalid, duplicate, reserved and managed shortcuts and shows which actions conflict. Clear a checkbox to skip a valid action. If you skip an action or the file contains rejected entries, only the selected shortcuts change. **Cancel** leaves all shortcuts unchanged. Installation and policy files still require every entry to be valid.

Use a string for a single shortcut or a list for up to 16 alternatives. Separate two steps with one space. Use `null` to disable an action. `Mod` means Command on a Mac and Control elsewhere.

```json
{
	"version": 1,
	"bindings": {
		"home": ["Mod+[KeyA]", "Mod+Shift+G H"],
		"settings": "Mod+Shift+G S",
		"terminal": null
	}
}
```

Modifiers and named keys ignore capitalization. `Super` is another spelling for `Meta`. A combination such as `Mod+Ctrl+J` needs both Command and Control on a Mac. Elsewhere it means `Ctrl+J` and conflicts with any binding already using that key. You can use `PageUp`, `PageDown`, `Home`, `End`, `Left`, `Right`, `Up`, `Down`, `Backspace`, `Insert` and `Delete` with modifiers. In a text field, terminal or editor these keys keep their normal editing behavior.

Put a physical code in brackets on either step. Letter and digit positions use `[KeyA]` through `[KeyZ]` and `[Digit0]` through `[Digit9]`. Punctuation keys use names such as `[Comma]` and `[Slash]`. Use `[IntlBackslash]`, `[IntlRo]` or `[IntlYen]` for additional layout keys and `[Numpad2]` for a separate keypad digit. A physical key can produce a different character on another layout. If one press matches two actions, a managed lock takes precedence, then the physical binding.

Use the IDs in the [shortcut list](../plugins/workspace/shortcuts.ts). Imports check for duplicate keys and ambiguous first steps on both Mac and other platforms. Installation defaults and [managed defaults and locks](desktop-and-cli.md#manage-several-installations) accept the same values. A managed lock can block one of your choices. Other alternatives keep working, and the blocked key becomes available again when the conflict disappears.

## Find a setting

Choose **Settings** in the sidebar. On a phone, open navigation first. Use **Find a setting** to search by project name, tool or topic. For example, type “run commands” and press Enter to review the coding tools. Press Escape to clear a search or dismiss an open dialog. Otherwise, Escape closes Settings on desktop and takes you back one level on a phone. You can also choose **Close settings** on desktop or **Done** on a phone. If you arrived from a chat, the draft and the open panel stay with it.

Opening a settings link leaves keyboard focus at the top of the page. Press Tab to reach the details and Page Down to scroll them. Choosing a section from the list moves focus into its details.

In **AI Providers** or during setup, use **Find a provider** to search by service or connection method. Try `anthropic api key` or `vLLM`. Press Enter in the search box to focus the first result. Select it to start connecting. Escape in the search box clears the query.

| To change                                     | Open                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| Your name or chat spacing                     | **Preferences**                                                         |
| Default model, reasoning level or folder      | **Workspace defaults**                                                  |
| Questions before actions and standing rules   | **Permissions**                                                         |
| Instructions or tools for the current profile | **Agent settings** or **Agent tools**                                   |
| Settings for a folder                         | **Projects**, then the project name                                     |
| Settings for just one conversation            | In the sidebar, open **⋯** beside the chat and choose **Chat settings** |

A model choice for one chat takes precedence. **Use default model** clears its model and reasoning override. The chat then uses its effective project or profile settings and the workspace defaults. To check what a model can actually do in that chat, see the [permissions guide](chat-and-voice.md#choose-who-approves-actions).

If a page fails or an old link shows **Page unavailable**, go back or choose **Back to home**. If Settings fails, choose **Close settings** to return to your work. **Reload tome** retries the page and clears unsent Home drafts.

## Find an action

For one conversation, open [Steps](chat-and-voice.md#review-steps-for-a-reply) above the message box or type `/steps`. Choose an earlier reply to see its saved activity.

Open **Activity**. **Work in progress** lists chats on this host that are running, queued, waiting or finishing. A child chat appears under its parent while both are active. Each row shows its own queued follow-ups and steering messages. **Waiting for another task** means a related task needs to finish first. **Waiting for a compatible worker** means the host needs an operation supplied by a worker or extension. If that continues after an update, check which extensions are enabled. When a task waits on a timer, you can see the next scheduled wake in your local time. While tools are running, you can see how many are active. A script calling a tool counts once. Choose a chat to open it. If a tool needs permission, review the request there. When all work finishes, the list disappears.

Choose a profile or project to filter live work and the 200 most recent matching events under **History**. A profile includes personal chats and project chats that used it. A project includes chats across profiles. On a phone, the details of each event stack together so you can see the decision beside the action. Search the history by tool, action, subject, decision or agent name. Choose an outcome to narrow the list. **Clear filters** appears when no results match. If the host cannot load activity, choose **Retry**. **Export CSV** includes up to 1,000 recent events across all workspaces, even when the screen is filtered.

## Change the interface language

Open **Settings → Appearance → Interface language** and choose English, Arabic, French, German, Japanese, Korean, Spanish, Simplified Chinese or Traditional Chinese. Select **Use device language** to follow your browser’s preferences. tome matches the requested language and script, including Simplified and Traditional Chinese. When only the base language is available, tome uses that translation and its reading direction. English is the final fallback.

Arabic places navigation on the right. The message field follows the direction of the text you type. Code, terminal output and addresses keep their left-to-right order. When using the device language, dates and numbers follow its region.

The choice stays in this browser or desktop profile. Open tabs in the same profile update together. You can switch while a terminal, preview or approval is open. The provider list and its sign-in instructions follow the selected language. A provider’s own login window uses that service’s settings. Chat messages, code, file names, saved tool identifiers, raw error details and exported event data keep their original text. Ask for replies in your preferred language in the conversation or agent instructions.

If a language fails to load, tome keeps the interface in English. Save any unsent changes before choosing **Reload tome** to retry. You can select **English** to stay in English.

## Choose a theme

Open **Settings → Appearance**, or type `/theme` in a conversation. **Black** keeps the background still. **Nocturne** adds silver folds that move behind the workspace. Select **Still** to freeze the scene. [Adjust motion, contrast and text](desktop-and-cli.md#customize-the-desktop-theme) on each device. Use [Chat activity](chat-and-voice.md#choose-how-much-activity-to-show) to fold routine work or open tool details by default.

## Set up a project workspace

Open **Settings → Layout → Project workspace**. Pick your project and choose what opens beside the conversation. Try **Preview** for a site, **Files** for a code review or **Notes** for a report. A phone opens the conversation first. If you have saved layouts or installed workspace modules, you can assign them here too. Changing one setting keeps the other choices already saved in another tab. Select **Use device defaults** to clear this project's choices. [Workspace options](ui-extensions.md#choose-a-workspace-per-project)

## Configure tome

A new workspace has one agent, **tome**. Start typing on Home. Use **Choose project** below the message box for work in a specific folder. The location beside it tells you which computer will run the work. You can switch between code and everyday requests in the same chat.

When Home offers a suggestion, choose it to fill the message box. Review the draft and press **Send message** when ready. Selecting a project changes the suggestions. Open **New chat** to return to Home. Use **Projects** in the sidebar for folder conversations and **Chats** for personal ones.

Before you connect a chat model, you can draft a message and use local commands such as `/permissions`. **Send message** stays disabled for ordinary messages. Choose **Connect AI** to set up a model or **Skip for now** on the welcome page to keep exploring. Connecting a model never sends your draft.

The welcome page keeps a separate Home draft for each open profile in memory. Return to each profile in the same tab within five minutes to recover its text, attachments, skill, project and approval choice. If **Connect AI** opens Settings instead, close Settings to return to the live draft. Reloading clears Home drafts.

Open the **tome** menu beside the logo and choose **Agent settings**. You can also type `/agent` in a chat.

From **Settings**, select **Agent settings** with Enter. Focus moves to the page named for your agent. Press Tab to reach **Back to home**, then Tab again to move through the settings.

- Set your instructions, model, workspace folder and [tool approvals](chat-and-voice.md#choose-who-approves-actions). Choose **Save changes**. If you clear the name or folder, fill it in again before saving. Hosts with a separate workspace per chat manage the folder automatically.
- Choose **Manage tools** to change which actions the agent can use.
- Under **Status**, choose **Pause** to stop accepting new requests. You can still read previous chats and return here to **Resume**.
- Open **Projects** to group chats by folder. A project can follow your defaults or override the model and instructions.
- Ask tome to split an assignment. [Subagents](subagents-and-a2a.md#follow-a-delegation) work in threads under the conversation that started them.

### Switch profiles

Open the menu beside the logo and choose **New profile**. Enter a name and optional instructions, then choose **Create profile**. In **Agent settings**, choose its model, color and tools. To make a research profile read-only, disable tools that change files or run commands and review its connected apps.

With two or more profiles, choose a name from **Switch profile** in that menu or from the picker under the Home message box. Home and the sidebar show that profile’s chats and projects. The tab remembers your selection. Opening a chat switches to its profile. Switching leaves running work alone.

Use **Choose project → New project** for a separate folder. To work on existing files, choose a project under **Other projects · shared files**. After you start a chat it appears in this profile’s project list too. The two profiles see the same files, including uncommitted edits. Their chats stay separate. Use different folders for independent files. Profiles share an owner account, settings and host. They do not isolate users.

A project chat combines the selected profile’s instructions with the project instructions. Both must allow each built-in tool. The stricter approval setting is the default for a new project chat. On Home, select the shield beside the attachment button or type `/permissions` to see it. If the profile is paused, choose **Manage agent** to resume it before sending a message, including in a shared project. For a restricted app connection, select both under **Workspace access**. A running tool can still finish after you change access. Personal preferences stay out of project chats.

Deleting a profile removes its personal chats. Deleting a project [removes its chats](security.md#chat-deletion) for every profile. The built-in profile has no delete option. A profile with project chats cannot be deleted. If another project inherits settings from a profile or project, tome blocks deletion of that parent too.

In **Agent settings** or **Project settings**, choose **Status → Delete**. Check the saved name, then choose **Delete** to confirm or **Cancel** to keep it.

### Find past work

Select the conversation title to rename it. Select the project name to return to the project. In a narrow chat the project and agent role sit under the title. From a subagent thread, use the back arrow to return to the parent chat.

The sidebar shows recent chats first. In a long group, choose **Show more chats** to open the next set. An older chat stays visible while you’re using it.

Use **Search** to find a conversation by title anywhere in the current profile, including chats you haven’t expanded. Exact titles come before partial title matches. You can also search visible messages, note text, tool names and outcomes, or a saved skill by name or summary. Try a distinctive part of a file name. A message sent with a skill or attachment matches its visible caption, skill command and attachment names. The search skips the attached contents and expanded instructions. Search treats punctuation literally. Type at least three characters to match common accent variants, such as `Montreal` and `Montréal`.

Choose a message or tool result to [open the matching part of a conversation](chat-and-voice.md#open-a-search-result). Compare timestamps when two results have the same text.

In a private personal or local project chat, ask “Find where we discussed the invoice date in my other chats here.” To check an exact detail after compaction, ask “Quote my original instructions from this chat.” Enable [history search](model-context.md#history-search) in tool settings if needed. Recall stays within the same profile and project and skips active guest shares. Full quotations are limited to the current chat.

### Save personal preferences

Open the tome menu and choose **Memory**, or type `/memory` in a personal chat. Enter a preference such as “Use Canadian spelling and show prices in CAD.” Choose **Save memory**. Each profile starts with empty memory. tome saves only the preferences you enter here.

The host stores up to 2,048 characters and sends them to the selected model on future personal requests. Keep secrets out. Project chats, active guest discussions and delegated work do not receive these preferences automatically. Memory is unavailable when the host isolates workspaces or disables the agent settings service.

Reopen **Memory** to edit the text. Choose **Clear text → Save memory** to forget it for future requests. Existing transcripts and backups keep their history. If another device saved a change, tome keeps your draft visible. Copy it before closing the dialog. Reopen Memory to review the saved version and merge your edits.

## Try a first task

1. On **Home**, choose **Connect AI** and [connect a model](providers-and-auth.md). Select the model in the message box. Open [Thinking level](chat-and-voice.md#read-a-live-reply) beside it when available. You can explore the interface before connecting.
2. Ask “Make a monthly budget as a single HTML page with income, expenses and a savings total. Show me a draft, then add a chart.”
3. Read the [reply as it arrives](chat-and-voice.md#read-a-live-reply) and follow [live tool activity](chat-and-voice.md#watch-tools-and-read-code). If a decision appears, review the action and the file it affects before allowing it.
4. While the agent works, type “Use Canadian dollars” and press Enter to [steer](chat-and-voice.md#queue-or-steer). Try “Then add a print view” with Alt+Enter. These examples use the [default keys](#keyboard-shortcuts). Open a waiting message above the input to edit or cancel it.
5. Open [Preview](chat-and-voice.md#live-preview) if it did not open automatically. Check the totals and ask for a change in the same chat.
6. Open **Chat files** on desktop or **Files** on a phone. Select **Artifacts** to find files shared in chat. A draft on disk can appear in Preview before the agent shares it. Use **Computer → Files** to browse workspace files.

## Find a feature

| I want to…                      | What to use                                                                                                                                                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep instructions for a project | Choose a project folder and add [workspace instructions](chat-and-voice.md#workspace-instructions). Choose **Project settings** to adjust model and tool access.                                                                                                                                         |
| Review work in progress         | Open **Subagents** for [delegated work](subagents-and-a2a.md#follow-a-delegation). Open a subagent to inspect its conversation.                                                                                                                                                                          |
| Work on code                    | Open the [repository](chat-and-voice.md#work-with-a-local-repository). Inspect [file changes](chat-and-voice.md#inspect-a-file-change), check a specific revision or [review a separate worktree](tasks.md#review-a-finished-worktree).                                                                  |
| See what ran                    | Use [Activity](chat-and-voice.md#watch-tools-and-read-code) for commands and tool output. Use **Changes** for file edits and verification results.                                                                                                                                                       |
| Inspect a site or take control  | Open [Computer → More panels → Screen](chat-and-voice.md#watch-an-agent-use-its-computer). This controls the agent’s browser. It needs a supported browser on the host.                                                                                                                                  |
| Review a document               | [Open an attachment beside chat](chat-and-voice.md#read-an-attachment-beside-chat) or [preview a project](chat-and-voice.md#run-a-project). Creation and editing depend on [tools available on the host](chat-and-voice.md#create-and-share-documents).                                                  |
| Speak instead of typing         | [Set up dictation or calls](chat-and-voice.md#speak-to-an-agent). Check the speech provider and [microphone permission](desktop-and-cli.md#desktop-microphone).                                                                                                                                          |
| Connect a service               | [Connect an app](connections-and-skills.md#connect-an-app), give the agent the tools it needs and [choose when to ask](chat-and-voice.md#choose-who-approves-actions).                                                                                                                                   |
| Reuse a procedure               | Save a [slash command](connections-and-skills.md#slash-command-skills) or use [project skills](connections-and-skills.md#project-skills).                                                                                                                                                                |
| Check agent instructions        | Open **Conversation details → [Agent instructions](chat-and-voice.md#inspect-agent-instructions)** to see the saved system instructions and tools for this chat.                                                                                                                                         |
| Understand cost and context     | Open **Conversation details → Context and spending**. [How usage is measured](model-context.md) explains what the model sees.                                                                                                                                                                            |
| Change the workspace            | [Arrange panels](ui-extensions.md#move-a-panel-or-group), [customize appearance](desktop-and-cli.md#customize-the-desktop-theme) or [install a workspace module](ui-extensions.md#install-a-workspace-module).                                                                                           |
| Sketch a diagram together       | [Create a shared board](sharing.md#draw-together) in Notes.                                                                                                                                                                                                                                              |
| Write a page together           | [Create a live document](sharing.md#edit-a-document-together) in Notes.                                                                                                                                                                                                                                  |
| Get help in chat                | [Ask tome to check its guides](model-context.md#ask-tome-to-look-up-a-guide) or find a [specialist model](providers-and-auth.md#generate-images-and-classify-information).                                                                                                                               |
| Work with another person        | [Invite a guest](sharing.md), [grant steering](sharing.md#steer-the-agent-together), [share a running app](sharing.md#share-a-running-app) or [collaborate on notes](sharing.md#share-notes). Pair your own devices. Give trusted owners [individual keys](phone.md#give-a-trusted-person-owner-access). |
| Work on a second computer       | [Link hosts](machines.md), follow a remote task or [send a task to another agent](subagents-and-a2a.md#send-a-task-from-the-app).                                                                                                                                                                        |
| Save or recover work            | [Back up your workspace](desktop-and-cli.md#move-or-back-up-a-workspace). To move the database and managed files to another machine, [copy a stopped workspace](desktop-and-cli.md#copy-a-stopped-workspace).                                                                                            |

Use the host’s [Reports](reports.md) plugin for recurring views across a profile. The [Discord](discord.md) plugin can answer allowed mentions in selected channels. Both start off and require owner setup.

In a private chat on the host, select **This computer** under the message box. Under **[Work on this device](app-extensions.md#manage-plugins-in-a-chat)** choose **Allow access**. A dot on the computer icon shows that this chat can inspect the installation, change host plugins and manage other private chats in this profile and project. Downloading a plugin from Git or npm and deleting an archived chat each need your confirmation. Open the same menu to check progress, cancel a queued change or **Revoke access**.

Choose **Plugins** in the sidebar or **Settings → Plugins** to [choose optional host features](app-extensions.md#turn-host-features-on-or-off) or change [views on this device](ui-extensions.md). For a trusted [versioned bundle](app-extensions.md#publish-a-versioned-bundle), choose **Update** beside the active version. Expand **Update history** to inspect changes. Choose [**Restore**](app-extensions.md#restore-an-extension) to return to the previous copy. To connect your own phone, use [Settings → Devices](phone.md).

## Work in a folder

Choose **Projects → New project → Choose folder** and open the folder you want the agent to use. Select **Use this folder**, check the suggested name and select **Create project**. Open **Advanced** to change the settings source before creating it. To change the starting folder for ordinary chats, see [Choose a working folder](desktop-and-cli.md#choose-a-working-folder).

## Leave work running

Quitting the desktop app stops the foreground host it launched. A host you started in a terminal or as a service keeps running. With the managed Linux installation, open **Settings → Workspace defaults** and enable **Keep running in background**. Confirm **Start background host** and wait for the window to reconnect. **Stop host** stops work now and keeps your login preference. Turn the switch off to stop automatic startup too. See [background controls and terminal commands](desktop-and-cli.md#run-the-host-in-the-background). A sleeping or powered-off computer cannot execute work. Read [what resumes after an interruption](desktop-and-cli.md#resume-work-after-a-power-outage) before relying on unattended work.

[Update, roll back or remove the managed desktop and host together](desktop-and-cli.md#restart-update-or-remove). For a local desktop build, rebuild the executable when you update the checkout. [Signed desktop updates](desktop-and-cli.md#signed-desktop-updates) require a distribution configured with a release feed and verification key.

## Back up your work

On the host, go to **Settings → Data & Backup → Automatic backups** and choose a private folder on a separate drive. After the first save, choose **Verify backup**. Save the [exported workspace key](credential-storage.md) and any external project folders separately. On the new computer, choose **Restore a workspace** in the same section. The [recovery guide](recovery.md#from-the-desktop) explains how to review a revision, reconnect projects and start the recovered host.

## Live worker activity

On the host or on a phone with [workspace administration](phone.md#grant-workspace-administration), open **Settings → Data & Backup → Local diagnostics → Live worker activity**. With the backup plugin disabled, look in **Workspace defaults**.

Expand **Host process** or a session to see the process ID, memory use, total CPU time, and uptime. Where available, compare JavaScript heap usage with **Allocated heap** and **External memory**. The Node.js row shows the runtime version, operating system and processor architecture. The list shows which sessions are queued, starting, running, idle, stopping, or recovering. A busy or starting process can appear before its measurements arrive.

Under **Live chat tasks**, expand a task to see its status and what it’s waiting for. For example, **Needs approval** means you can use **Open chat** to review the request. Under **Waiting on tasks**, select a task to jump to its current status. Select **Parent task** to jump back to the task that started it. The **Last saved step** can be different from the step still waiting.

Choose **Inspect saved steps** to see the most recent 20 steps with their times and outcomes. **Earlier steps** goes back through the run. **Back** returns to the previous page. A completed task drops off this live list. Enable local timing storage before a run if you need to review timings later.

A **Possible loop** warning means four steps in a row saved the same checkpoint without reporting progress. Expand the running task to see which steps repeated. Their numbers start at zero. The task keeps running, and the warning clears when the checkpoint changes or the task starts waiting.

The totals cover all current chat work, even when it spans multiple pages. Select **More tasks** to continue, **Inspect task** to follow a link to a different page or **See all linked tasks** for a long list of dependencies. For a task with more than eight wait reasons, select **More waits** to see the next eight. **Back** returns to the previous view. If a task finishes while you follow a link, it disappears from the live view.

The database and write-ahead log figures show file sizes on disk. A running task may show **Lease expires**, the deadline for the worker to renew its claim. **Recoveries** counts claims reclaimed by the scheduler.

The panel refreshes every two seconds while open. Collapse it to stop sampling. The host saves no measurement history here. You can inspect live work across profiles and private chat folders even when saved timings are off or unavailable. The list [has limits](http-api.md#live-worker-activity) and tells you when it omits data. A host that runs chats in the same process shows no separate worker pool.

## Local diagnostics

1. Open **Settings → Data & Backup → Local diagnostics** on the host or on a phone with workspace administration. If you disabled the backup extension, look in **Workspace defaults**.
2. Turn on recording and repeat the slow operation. Reopen the panel. It refreshes every three seconds while recording is on and the panel is visible.
3. For one conversation, open **Conversation details → Run timings**. A chat with no recorded runs explains how to start recording. For all profiles, stay in **Local diagnostics**. Each bar in the recent list is relative to the slowest visible step. The short number after `#` identifies the run. A retry shows its attempt number. A failed step and a command that returned a nonzero exit code can look different. Check the command output in the chat.
4. In **Local diagnostics**, choose **Inspect traces**. In either view, select a request by its time and short trace ID. Each bar starts when that step began, relative to the first recorded step. Gaps can include waits for approvals. You can see the time from the first start to the last finish alongside the sum of step durations, even across a host restart. Overlapping steps can make that sum longer than the time you waited.
5. Choose **Recent timings** to compare the latest steps across requests.
6. Choose **Clear timings** to start a fresh measurement. Turn the switch off to stop and erase the history. Neither action removes chats.

This is off by default. The choice persists across restarts. The host saves timings for all profiles in `diagnostics.sqlite`, separate from the workspace database. The recent list shows the newest 50 entries. A selected trace shows every retained step for that trace. At most 1,000 entries are kept. Entries expire after 24 hours and are pruned on open, reads, writes and an hourly sweep while running. The recorder excludes prompts, replies, tool names and arguments, credentials and raw errors. There is no remote exporter. On a paired device the report needs [workspace administration](phone.md#grant-workspace-administration). Guests cannot open it.
