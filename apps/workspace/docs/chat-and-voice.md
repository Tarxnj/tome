# Chat controls and voice

Open a conversation or start from Home. Pick a model in the message input. Open **Thinking level** beside the model name to choose how much effort to spend. The bars show the current level. Each choice has a short description. The menu appears only for models with supported levels. Changing it in a conversation saves the choice for the next request. The model picker shows the provider for each model.

A dot labelled **Unread reply** marks a new answer in the conversation list. Open the chat to see it. tome clears the dot when the answer loads in a visible tab. Paired devices share this read state. Reading a message leaves the conversation order unchanged.

If sending the first message fails, the draft stays in the message box. Pin and delete errors appear above the page. If the host cannot read an attached image or document, the model receives its name and an unreadable file notice. Attach a fresh copy to try again.

The [first-use guide](README.md) explains how a conversation, a turn, a parent task and a subagent fit together in the same chat.

Long chats open at the latest reply. tome requests about 80 stored entries at a time. Saved text appears while rich formatting loads. Scroll up and select **Show earlier messages** to read further back. Once you reach the start of the messages on your device, tome asks the host for the next page. It keeps your place and groups each tool result with its call. If the connection fails, retry in the same spot.

Loading more history changes what you can read. It leaves the model’s context unchanged.

## Read a live reply

**Working…** means the host is waiting for visible output. **Thinking…** and an elapsed timer appear when the provider reports reasoning. After five seconds without text, **Waiting for summary** explains the delay. The timer measures time in this view.

A summary opens automatically as the provider sends it. Select the row to collapse it. After the answer is saved, open **Reasoning summary** to read it again. Some providers send a summary only at the end or supply none. Choosing a higher effort cannot make a provider share a summary.

## Follow a tool call

A tool appears in the conversation as soon as the provider identifies the call. **Preparing** means the agent is still assembling the request. **Running** starts when the host begins executing it. If a confirmation is required, the action waits for your decision.

| Tool      | What you can see                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Read      | The file path and requested line range when specified. Expand the row for the result after the file passes the consistency check. |
| Write     | The newest lines of proposed content as the model sends them.                                                                     |
| Edit      | The current replacement with removed text in red and added text in green. A number identifies which replacement you’re watching.  |
| Bash      | The command and recent output. Scroll up to pause following the output and scroll back to the bottom to resume.                   |
| Extension | The tool name, status and any progress the extension publishes. Expand the row for details.                                       |

tome uses the file extension for syntax highlighting in reads, proposed writes, replacements and saved changes. Commands use shell colors. Tool details can also highlight JSON, diffs and status words such as `PASS` and `ERROR`. Text appears immediately while colors load. Unknown formats and very large excerpts stay readable as plain text. A colored status word is part of the tool’s output. Check the exit status to see whether the command succeeded. If the tool reaches its live output limit, expand the row to see how many lines or bytes were omitted. The final result can differ from this live excerpt.

A draft can change, fail or be declined. Check **Changes** for saved edits. Providers that send complete calls in one event can skip the visible drafting phase. A quiet command can stay at **Running** until it exits. Expand a finished command to check its output and exit status.

## Use the workspace

**Subagents** shows who is working. Select a name to see the assignment. The workspace puts **Preview**, **Changes**, **Files**, **Terminal** and **Subagents** first when available. Open **More panels** for the other views. [Follow a task from assignment to verification](tasks.md)

Choose **Computer** for live activity, workspace files, browser control and a terminal. **Preview** opens when you select a supported attachment. After an edit or write, click the changed file count above the prompt to open **Changes**. This count covers distinct paths from successful tool calls since the last message. Use the repository view for the current Git diff. **Changes** shows successful edits, writes and recognized project checks. Ordinary shell commands stay in Activity. New script edits and writes keep their file names after restart, even when the argument preview is cut short. Use the tabs in one resizable pane. The desktop follows visual browser actions. File operations and ordinary commands stay inline. Opening a preview, changes or a discussion keeps that view in front.

On a phone the workspace opens only when requested and fills the conversation area. Close it to return to your draft and see replies that arrived while it was open. On desktop, **Expand workspace** hides the conversation and **Restore workspace** brings back the split view.

On desktop, choose **Split workspace** to keep two tabs visible. Choose **Side by side** or **Stack panels**. Use the selector in the second panel to switch tabs. When a tab is available, **Split right** or **Split below** places it alongside that panel. Drag a divider or focus it and use the arrow keys. **Expand workspace** gives all panels more room. **Restore workspace** brings chat back. **Close panel** removes one view and **Close split** returns to a single view.

To exchange two open secondary panels, choose the other view marked **(swap)** in the selector. The layout saves the main split ratio. This browser stores nested panels and their dividers for each chat. Open the workspace again to restore that arrangement. Unavailable views drop out when the layout reopens. Narrow windows show one panel and restore the split when there is room.

Expand a Code Mode step to see each nested call, duration and any failure. When a tool supplies a target, the step can still identify it after a restart or a shortened input preview. Check the status before treating a target as a completed change. The host keeps a short output preview for successful writes and edits. Look under **Tool output** for the confirmation and **Script output** for the script result. If a later step fails, earlier writes may already be on disk.

**Needs you** keeps pending decisions above the message input even when you scroll up. Review the request and choose **Decline** or **Allow once**. Open **What will my approval cover?** to see the exact scope and longer-lived choices when available. In chat, press 1 to allow the first request once or 4 to decline. Keys 2 and 3 only work when those extra choices are open. Text entry, open dialogs and the terminal suppress shortcuts.

On a host with [sharing enabled](sharing.md), use **Share** for a guest discussion. Messages in the private message input and posts in the discussion have separate destinations.

Select **Preview** on a PDF to open it in the browser’s PDF viewer. A browser without a viewer can still download the original. PDF preview is for the person reading the file.

## Work with a local repository

Open **Projects → New project → Choose folder**. Choose the root folder of a local Git repository you trust on the host and select **Use this folder**. Start a conversation. Use the **Thread sidebar** button beside the terminal to open project controls. On wide windows, tome remembers your choice for all conversations on this device.

1. **Browse files** shows the project folder. Open a local text file and choose **Edit file**. Save with Ctrl+S or ⌘S. A stale save leaves the draft open so you can copy your changes before refreshing. The editor accepts complete UTF-8 files up to 256 KiB. Paired owners can edit these same files. Files on a separate remote machine use previews.
2. Choose **Git changes** or the branch name to inspect working and staged changes. Select a path to view its diff. Stage a new file to see its added lines. Expand **Recent commits** to inspect up to 20 local revisions. **Unstage** leaves your working copy intact.
3. Check every staged file, including files staged outside tome. Enter a commit message and choose **Commit locally**. Git uses the host repository and its configuration. A changed index requires another review. Use **Refresh repository** if you edited elsewhere.
4. Select **New worktree** for parallel work. Give it a new branch name. tome opens a separate project and chat at the latest local commit. Uncommitted files stay in the original checkout. A worktree shares Git objects with its parent. It does not isolate system access.
5. When two or more models are connected, **Run in parallel** lets you send a new prompt to selected models. Each gets its own branch from the latest commit, a project and a fresh conversation. Every run can incur provider charges. The results link to each thread. If a launch fails, check its error and the created projects before retrying. The threads are independent once submitted.
6. Press Ctrl and the backtick key to toggle the terminal. Use the terminal for remote operations and diverged branches. [Review a finished subagent](tasks.md#review-a-finished-worktree) on the host.

The Git controls require the host workspace, Git on the host and a project with a shared local folder. The host owner can omit them with `--without-apps git`. [Repository requests](http-api.md#local-repository-and-file-edits)

Select **Mark reviewed** in **Git changes** to record the revision you checked. **Changes** and **Git changes** also show the latest recognized project check. A new edit, stage or commit can invalidate the record. Choose **Refresh** after external edits. [Understand the check label](tasks.md#check-the-exact-revision)

## Commands in chat

Type `/` on Home or in a chat. Use the arrow keys and Enter, or tap an item. The highlighted result stays visible as you move through a long list. Local actions open the same controls you use with the mouse.

| Type                           | Result                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/theme`                       | Open [Appearance](desktop-and-cli.md#customize-the-desktop-theme) on this device.                                                  |
| `/help`, `/new`                | List commands or start a chat in this workspace.                                                                                   |
| `/agent`, `/projects`          | Open agent settings or conversations grouped by project.                                                                           |
| `/memory`                      | [View, change or clear preferences](desktop.md#save-personal-preferences) for this agent’s personal chats.                         |
| `/model`, `/permissions`       | Choose the model and effort, or open chat approvals.                                                                               |
| `/schedule`                    | [Schedule or cancel work](background-tasks.md) in an owner chat on the host.                                                       |
| `/status`, `/compact`, `/fork` | In a conversation, open usage details, compact context or branch the chat. Compaction can use model tokens.                        |
| `/export`                      | Download the full saved conversation as Markdown, including messages you haven’t scrolled to.                                      |
| `/stop`                        | Request a stop during an active turn.                                                                                              |
| `/changes`                     | Inspect saved edits and writes since the latest message. Local Git checks can also open this panel. See **Activity** for commands. |
| `/tools`                       | Open tool access for the current agent without leaving the conversation.                                                           |
| `/mcp`, `/skills`              | Open connected apps or saved skills.                                                                                               |
| `/tasks`                       | Return Home for pending decisions, running work and recent chats.                                                                  |

A saved [skill](connections-and-skills.md#slash-command-skills) can also take a message, such as `/weekly-report for design`. A local command takes precedence over a skill with the same name. You can still attach that skill with **Use a skill**. Escape dismisses the picker so you can send the current text literally. Paths like `/usr/local/bin` work as text.

## Continue a conversation

tome uses the first message as the title. It collapses whitespace and shortens long openings locally. Click or tap the title at the top of the chat to rename it. Press Enter to save or Escape to cancel. A later message keeps your chosen title.

During a turn, **Queue** saves a follow-up for after the current work. Switch to **Steer now** to give the agent new guidance at the next opportunity. An action already in progress can finish before it sees the message. Use [Subagents](subagents-and-a2a.md#follow-a-delegation) to inspect a helper’s own conversation.

The **In progress** list on Home puts pending approvals first, including decisions for subagents. Other subagent activity stays in **Subagents** inside the parent chat. **Recent chats** shows up to three main conversations with messages and no work in progress. Use the sidebar to find older threads. Reveal fork actions by hovering or focusing a message, or open **Message actions** on a phone. The icons below a reply copy it, generate a new reply or start a separate conversation at that point. The pencil under your message lets you edit it and send it as a new branch. Hover or focus a button to identify it. The original conversation stays available.

Open **⋯** beside **Computer** for **Conversation details**. Check total, input and output tokens and estimated cost when available. Input includes **Uncached**, **Cache read** and **Cache write**. Expand **Usage by response** for the breakdown of each reply. See [Control prompt cost](providers-and-auth.md#control-prompt-cost). A turn with several model calls can have several entries. These totals describe past usage. They do not measure remaining room in the model’s context window.

Expand **Context and spending** after a reply. The meter shows the current context and how much room is left when the model publishes a limit. The two thresholds show when background work can start and when the next request may need to wait. tome estimates the share used by instructions, `AGENTS.md`, each selected skill, files, tool definitions, tool results and messages. The estimates divide the current context among those sources.

Use **Spending by** to compare this chat with its subagents. Choose day, month, project or agent, model or machine for a breakdown of saved replies on this host. Dates use UTC. Machine means the execution workspace assigned to the reply. A separate agent host keeps its own records. A fork contributes only new replies to the spending chart. Missing prices are flagged. Deleting history can change the totals.

Token totals count processing across requests. A conversation can reuse the same context many times. Its total token count can exceed the model’s context window. Responses can include instructions, skills, tools and earlier messages in one prompt. The provider usage record covers the whole request, so a skill’s share of the cost cannot be read directly from it.

**Automatic compaction** summarizes older context for the model while preserving your transcript. When there is enough history to summarize, tome can prepare a summary in the background or wait for one before the next model request. On a context overflow it can compact and retry once. A single very large prompt can still exceed the limit. Use `/compact` to request an earlier summary. **Settings → General → Compact spacing** only changes the gap between messages.

Attach, paste or drop up to six files at a time. Larger batches stay unsubmitted so you can split them. If one upload fails, check the files already attached before retrying.

You can type your next message while the host accepts the previous one. If a send fails, the draft stays in the message input. **Live updates paused. Reconnecting…** means this window has lost its event connection. Leave it open. It refreshes the chat when the same host returns. Reloading the page or closing the window can discard unsent text. Before resending a message after an outage, check whether it already arrived.

## Choose who approves actions

**Edit and fork** creates a new branch with your revised request. **Regenerate** sends the same request again on a new branch. Both keep the original chat intact and carry forward its read-only restriction and approval setting, even for the first request. By default, branches share the agent's workspace and file changes can affect both branches. With [private chat folders](desktop-and-cli.md#give-each-chat-its-own-files), a branch starts with an empty folder. The conversation history still includes earlier messages and tool results.

New workspaces run enabled local tools without routine prompts. Turn on **Settings → General → Ask before acting** to review changes. Type `/permissions` to change the policy for one chat. On Home, your choice applies to the conversation you create. Choose **Use workspace setting** to follow the workspace preference when the agent uses that default. **Ask for actions** lets ordinary read-only tools run. **Ask each time** asks about tools that have no saved decision. **Auto-approve** lets this chat run its enabled local and connected tools. An explicit denial and read-only child restrictions still apply.

When a tool asks, choose **Allow once**, **Allow in this chat**, **Always allow for this agent**, or **Decline**. Expand **Full arguments** to inspect a long command or the canonical file path. **What will my approval cover?** explains which future calls the grant covers. A decision, standing rule and audit entry commit together. tome redelivers a committed decision if the host stops before the waiting tool receives it.

With **Ask for actions**, built-in [Code Mode](connections-and-skills.md#code-mode) can calculate and inspect allowed tools without pausing for the script itself. Writing a file still goes through the same check as a direct edit. Choose **Ask each time** to review the script too. Manage saved decisions under **Settings → General → Standing rules**.

A [host policy](app-extensions.md#add-an-approval-policy) or connected service can require a decision even in automatic mode. If the only choices are **Allow once** and **Decline**, the choice applies to this call. Check the proposed path and the reason.

Code Mode shows the script and its calls while it runs. You can collapse it at any time. When a successful script returns a file or appearance card, expand **Script source** to inspect the code. Expand a completed step to inspect it again. A failure count identifies partial success. Expand a call to inspect its recorded arguments and any error. Choose **Script output** for the overall result. Earlier writes can remain on disk even when a later step fails.

## Workspace instructions

For instructions you can edit inside tome, choose **tome → Agent settings → System instructions**. For a project, use **Project settings** and check whether instructions follow a parent. Saving these fields keeps them in the workspace database. To keep rules with the source code, create an `AGENTS.md` file in the working folder. The profile field does not edit that file.

Set the agent’s workspace to a trusted project folder. On a host with private chat folders, put the project and its instructions in that chat's folder instead. For example, put “Preserve an explicit retry count of zero. Run `node --test` after edits.” in `AGENTS.md`, then ask tome to fix the retry policy. A root `AGENTS.override.md` takes precedence. tome can include this guidance in the model prompt for any chat using that workspace, so leave secrets out.

Automatic loading needs the read tool and a policy that permits reading without a prompt. It skips links, non-text files and files larger than 8 KiB. tome does not search outside the workspace. When the agent reads a file, tome also checks instructions along its directory path, up to 16 levels deep. The same filename precedence applies in each directory. Instructions alone cannot enable tools or approve actions.

Mention up to four relative paths such as `@src/retry.ts` or `@src/retry.ts#L2-L9`. Use a filename with an extension and no spaces. Eligible files must fit in 128 KiB. Each excerpt contributes up to 12,000 characters, along with relevant folder guidance. Those contents travel to your model provider with the request. tome skips unavailable or restricted files. Ask it to read a file explicitly when your policy requires approval.

## Inspect a file change

When an edit needs approval, **Proposed replacements** shows the text the agent wants to remove and insert. **Full arguments** shows the entire request. The file stays unchanged until you approve and the edit succeeds.

After a successful edit, open **Edited file** in chat. The green `+` count shows added lines and the red `−` count shows removed lines. The numbers line up in one column. A removed line uses its original number. Added and unchanged lines use their numbers in the updated file. If you replace line 2, you see a red `2 −` above a green `2 +`.

**Expand diff** gives you more room. On desktop, choose **Unified** for a single list or **Split** to see each version with its own line numbers. Narrowing the window to phone width switches back to **Unified**. **Copy patch** includes the file and hunk headers even when the preview hides them.

A saved change represents one tool call. Open **Computer → More panels → Files** to see what is on disk now. For a whole-file write, tome can compare small text files when it may read the original automatically. Otherwise it shows **Written content**. Shell commands, nested tool calls and external editors can change files without producing a diff in chat.

## Watch tools and read code

The host can run independent `read`, `find`, `grep` and `ls` calls together. A batch that includes an edit, command or other sequential operation runs in order. For an interactive session, select **Computer → More panels → Terminal** and choose the [named shell](app-extensions.md#work-on-a-project) the agent opened. Switching back to **Your shell** leaves its process alone.

**Preparing** means the model has proposed a named call. Its arguments can still be forming. **Waiting approval** means the call needs a decision. **Running** appears after the tool passes its checks. A tool that reports progress shows a short preview while the row is closed. Expand the row to inspect the arguments and latest output. Tools that only report a final result can stay quiet until they finish. Refreshing the page reloads the current view. The saved result appears in the conversation. Open a shared file's download card to save it.

For a direct shell command, **Exit 0** means the command reported success. A nonzero exit means it reported a different outcome. For example, a test runner can report failing tests or a search can find no matches. Read the output for that exact command. A later successful command says nothing about an earlier failure. tome preserves the assistant’s reply alongside the results.

Code blocks in replies have syntax highlighting. Under **Computer → More panels → Files**, open a source file to see its indentation and language colors. Unknown file types and truncated text previews use plain text. **Copy** copies the file preview.

Type `/tools` or choose **Manage tools** in agent settings. Read, write, edit and shell controls appear first. Commands can read and change files even when file tools are off. For read-only work, also disable commands, terminals and any extensions that can change files.

Expand a group or search to see other tools. **Save tools** changes access across chats in this workspace. **Cancel** discards your changes. Open **Apps** to select which workspaces can use a connected service.

## Find a file

Open **Chat files** on the desktop or **Files** on your phone. Select **Artifacts** for files the agent shared, **Uploads** for files you added or **All files** for both, including files saved before source tracking. Search by filename or chat title to narrow the latest 100 matches. An unfinished draft stays in Preview. Ask the agent to share a file to keep it here. Choose **Open chat** for the conversation, **Download** for the original, or **Preview** for a supported document or source file. A revision request returns to the original conversation. **Computer → More panels → Files** shows the agent’s working directory, which can include files it has never shared.

To try a visual artifact, ask “Make a single HTML page with a styled table and expandable notes. Use inline styles, save it as report.html and share it here.” Keep the file within 256 KiB. Choose **Preview** on the file card. Switch to **Source** to inspect the code. Inline styles and native controls such as expandable details work. The preview blocks scripts, external resources, links and form submissions. Download only files you trust. Markdown offers **Read** and **Source**. For another version, ask the agent to share a revised file.

To search the agent’s workspace, ask “Find all `*.csv` files under reports, search them for Quarterly and share the budget here.” The `find` tool matches names without regard to case. A wildcard pattern with a slash, such as `reports/*.csv`, starts at the selected folder. The `grep` tool searches file contents and `send_file` adds a download to the chat.

## Live preview

Try “Make a one-page dashboard for my expenses.” You can ask for early drafts, but opening Preview requires no special wording. [What the model sees](model-context.md) explains when tome suggests saving an early draft. As the agent saves a supported file, **Preview** opens beside the chat if the space is free. If you’re working in another panel or on a phone, select **Live draft** and the filename above the message box. Reopen it there after closing Preview. A new revision can change the live draft. Choose **Preview** on the attachment to inspect the copy that was shared.

- For a PDF, use the browser viewer or download the file.
- For a self-contained HTML page, Preview keeps the styles that depend on attributes of `<html>` and `<body>`, such as the selected theme. Scripts start off. Choose **Run interactive preview** only for code you trust. The sandbox allows inline scripts for that version only. Saving a new version resets this choice. External scripts, network requests through fetch and form submissions are blocked. For separate assets or a development server, use [Run a project](#run-a-project).
- **Ask for changes** prepares a message for you to edit and send. **Download** saves this version. Ask the agent to share the finished file in chat to keep an attachment after the host restarts.

Live preview follows local `.html`, `.htm` and `.pdf` files saved with file tools. During a shell command it also checks relative paths named in the command, including files in subfolders. Indirect names, remote edits and unrelated background writes may require explicit sharing. Incomplete files may need another save. The host keeps recent draft pointers in memory. HTML must be UTF-8 and fit in 256 KiB. PDFs can be up to 20 MiB.

## Run a project

Try “Build a budget dashboard, open it in Live Preview and check the month picker.” For a multi-file site, the agent can open an HTML entry and load its local assets. For an app, it can start the project's development server inside the same panel. You can keep chatting while the page changes.

The host needs Chromium and the Preview and Computer services. In a writable local chat, the agent needs **Run commands** and **Run apps in Live Preview**. Starting a project can execute its code. Review unfamiliar scripts and dependencies first. Saving a manifest alone never runs it.

To start the viewer yourself on the host, open **Preview**.

1. When a draft is visible, expand **Website options** below it. For a static site, choose **Run as app**. To use another entry, enter its relative HTML path, such as `site/index.html`. Assets must be under that file’s directory. A saved change to a loaded local file reloads the preview.
2. For a trusted project with dependencies already installed, choose its `package.json` and **Start development server**. This runs `npm run dev` on the host. The server needs to honor the loopback address and port tome supplies. Servers with live updates can refresh the running page as files change. Use **Reload** for other servers.
3. In a remote project, start the server on its assigned machine, [forward its port](app-extensions.md#run-a-command-on-another-machine) on the host and choose that forward in Preview.
4. Click, type or scroll inside the running preview. Switch between **Phone** and **Desktop** to check the layout. On a paired phone, open **Files → Preview**. A preview started by the agent or host appears on the phone. The phone can interact with it and stop it. **Stop** closes the viewer and any development process tome started. It leaves an independently started remote server running.

Closing the panel leaves the viewer available for up to three idle minutes. The host supports three simultaneous previews. If the browser disconnects or the development server exits, tome releases its slot. Fix the startup error and run the project again. **Phone** changes the viewport. Test touch, keyboards and hardware features on a real device before shipping.

### Can the agent test the app I see?

Ask “Run this project's tests, fix any failures, then rerun them. Tell me which screens you checked.” The agent can check the running page title and reported errors with `preview_app`. With shell access the agent can run the project's tests against the same files, including browser tests when the project has them. **Screen** shows a separate browser for public sites. It cannot open localhost or observe your clicks in **Preview**. If the preview reports an error, choose **Ask for a fix**, review the message and send it.

## Create and share documents

Ask “Create a proposal and budget. Share both files here.” With file access and a suitable installed program or connected service, the agent can produce Word, Excel, PDF or PowerPoint files. Open the downloads in your usual editor. Each file can be up to 20 MiB.

For a revision, attach the original `.docx` or `.xlsx` and say what to change. For example, “Change B2 to seven hours, preserve the formulas and share the revised workbook.” In a writable local chat the agent gets a working copy and can use its available tools to inspect or edit it. tome preserves the original download. Check the returned file in your usual editor.

Chat includes up to 12,000 characters per text attachment. Images can accompany the text. Other binary attachments supply metadata. For documents without a local reader, include the relevant text or page images.

## Speak to an agent

1. Open the microphone button in the message input. It shows which speech service will receive the audio.
2. Choose **Dictate a draft** to edit the words before sending. Choose **Start voice call** in an existing conversation to send each spoken request when you pause.
3. For host transcription, **Finish dictation** or **Send now** ends the current utterance early. You can also pause briefly. Keep speaking while a task runs. **Queue** places the next request after it. **Steer now** delivers it at the next supported interruption point.
4. Use **Mute**, **Interrupt reply**, or **End call** in the call controls. Ending the call releases the microphone. The chat retains its transcript, accepted tasks and pending approvals. Use the chat's stop control to cancel a task.

Replies use the browser or operating system's speech synthesis when available. Spoken and typed messages use the same tools, approvals and model settings. tome holds input audio in memory for transcription. The speech service controls its own retention.

### Speak replies locally

If this device lacks a usable voice, install [eSpeak NG](https://github.com/espeak-ng/espeak-ng) on the host. Set `TOME_ESPEAK_CLI` to its executable name or absolute path when starting the app. Combine it with local transcription for a two-way conversation.

```sh
TOME_ESPEAK_CLI=espeak-ng TOME_WHISPER_MODEL=/path/to/ggml-tiny.en.bin npm start
```

In a voice call the host synthesizes up to the first 3,000 characters of a reply. The device plays the WAV audio and the microphone waits until playback ends. Interrupting a reply cancels playback. A failed player leaves the full text in chat. If you unplug the microphone, reconnect it and start a new call. See [local verification](local-verification.md) for a repeatable two-turn test.

### Use local transcription

A trusted local voice adapter can also be a `.cjs` file. tome runs it with the current Node executable and passes the same arguments and standard input as the native tool.

For a small English model, install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) on the tome host and obtain its `ggml-tiny.en.bin` weights. Set the model path when starting the built app. Set `TOME_WHISPER_CLI` to the executable path if `whisper-cli` is outside the host's PATH.

```sh
TOME_WHISPER_MODEL=/path/to/ggml-tiny.en.bin npm start
```

Open **Voice input**. Check for **Whisper on your host**, choose **Dictate a draft**, say a short sentence and pause. Check that the draft matches your words before sending. In an existing chat, **Start voice call** submits each complete utterance automatically. A call uses turn-by-turn transcription and optional speech playback. It does not dial phone numbers.

The local process reads one WAV clip through standard input and exits. It accepts one clip at a time and reloads the model for each clip. The model and executable stay on your host. The app never switches from a failed local model to a cloud service automatically. Your chat model and connected tools can still be remote.

To check both paths with a recorded sample, build the app, install Chromium, then supply a short WAV with one spoken phrase and a trailing second of silence. Give the test a word from the phrase. It uses a temporary workspace and a scripted assistant.

```sh
TOME_WHISPER_MODEL=/path/to/ggml-tiny.en.bin \
  node apps/workspace/plugins/voice/test/local-voice.browser.mjs /path/to/speech.wav forward
```

### Keep the model loaded

For frequent speech, a compatible server can keep the model in memory. Unset `TOME_WHISPER_MODEL` first. Run these commands in two shells.

```sh
whisper-server -m /path/to/ggml-tiny.en.bin --host 127.0.0.1 --port 8080 --inference-path /v1/audio/transcriptions
```

```sh
TOME_TRANSCRIPTION_URL=http://127.0.0.1:8080/v1/audio/transcriptions \
TOME_TRANSCRIPTION_MODEL=local npm start
```

The same settings work with a hosted multipart transcription endpoint. Supply its credential using `TOME_TRANSCRIPTION_KEY` on the server. Model sign-ins and microphone credentials have separate scopes. For an embedded recognizer, supply `voice: { label, transcribe }` to `createTomeServer`.

### Troubleshoot the microphone

Without a host recognizer, a browser that offers speech recognition can use its own speech service. Availability depends on the browser, OS, language and microphone permission. Its service may send audio to a provider. A loopback transcription endpoint keeps voice input on the host. Use HTTPS or localhost for microphone capture. If the browser refuses permission, check the site and operating system settings. If recognition reports a network error, retry after reconnecting, choose a local model or dictate into the message box with your device keyboard. If the desktop webview lacks capture or playback, try the local URL in a current browser.

### Reuse voice in another tome app

Use `openVoiceCall()` from `@tome/browser/voice` to handle utterances, mute, reply playback and hang-up. Pass the transcript to your own conversation or job. On the server, `createHttpTranscriber()` from `@tome/ai/audio` accepts a recording and returns text. tome uses both public entry points.

## Watch an agent use its computer

On desktop, visual computer tools open **Screen** when they start. Successful commands fold into the transcript. Expand a row to inspect its output or open **Activity** to see the history. A pending approval leaves the pane closed. Close the pane or choose a tab to keep that choice for the current run.

When the agent opens a page, **Activity** shows its title or the web address if the title is still loading. tome retries while Chromium starts. If startup fails, the host releases the browser process. Check that the host account can run the selected browser, then choose **Retry browser** in **Computer → Screen**. To select a different executable, set `TOME_BROWSER_PATH` and restart the host. The rest of the workspace remains available if the browser fails.

On narrow screens, chat stays visible while tools run. Tap **Computer** to see the latest activity, files or browser. In **Screen**, **Take control** hands the browser to you. Use **Return control** to let the agent continue. If you open the same screen on two paired devices, closing one keeps your control on the other. Closing the last screen releases the pause. If the browser connection breaks, the agent regains control and the screen reconnects. Check the page before continuing. The old tab and unsaved form entries may be gone.

Open **Terminal** to run commands on the host. Connected owner devices see the same shell for an agent by default. A host with private chat folders shares a shell only across devices viewing the same chat. **Reset** starts a fresh shell for everyone connected to that terminal. Saved files stay in the workspace. Running commands and unsaved shell state are lost.

## Read an attachment beside chat

Choose **Preview** on a supported file. Markdown opens in **Read** mode. **Source** shows the original Markdown. Source files use syntax highlighting where available. Text previews accept up to 256 KiB. Use the divider to resize the panel, or press Escape to dismiss it. On a phone use **Close** or swipe right from the left edge.
