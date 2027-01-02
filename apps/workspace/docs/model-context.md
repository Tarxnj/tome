# What the model sees

Ask “Build a trip budget dashboard. Show me the page as you work.” [Preview](chat.md#live-preview) follows local HTML and PDF drafts. For a working app, the agent can open the project in the same panel.

## Ask about this workspace

The guide distinguishes [host switches](app-extensions.md#turn-host-features-on-or-off) from device views and explains [how pairing works](phone.md). It points to **Activity → Work in progress** for active chats and to the host settings for [automatic backups](recovery.md) and [local diagnostics](desktop.md#local-diagnostics). If the backup service is disabled, the guide directs you to **Workspace defaults** for diagnostics. It does not include a pairing code, a tunnel invitation or an inventory of paired devices.

After you grant [Work on this device](app-extensions.md#manage-plugins-in-a-chat), the next direct owner message adds three tools. `inspect_tome` reports the running app directory, version, available settings, plugins and tools. The inspector uses the launcher’s installation check even when tome runs in the background. For an installation that includes source, it reports the source paths and the Git revision if present. That revision identifies the checkout. Local edits or a previous build can differ from it. A packaged installation can have no source directory.

Use `manage_archive` to list other private chats in this profile and project. Each page has up to 40 entries. To continue, pass `nextBefore` as `before`. To archive or restore, pass the chat `id` and its `updatedAt` as `ifUpdatedAt`. To remove an archived chat, also supply the exact listed title. The host requires a separate confirmation. Listing omits shared chats and returns titles, not transcripts.

`manage_plugin` can validate a draft, apply a chat-created plugin during the turn or queue a change. The host rechecks access and the selected revision before applying a change. For a requested interface change, the instructions point to [workspace controls](ui-extensions.md#change-the-interface-from-chat) or a sandboxed HTML panel. Drafts need no additional code review or preview. Appearance preferences use a separate [settings card](ui-extensions.md#customize-by-chat) with **Apply**, optional preview and **Undo**. Downloading a package from Git or npm needs a one-time decision covering the specified version and its required plugins. Normal tool policies still apply. **Waiting for agents to finish** means the change is pending. After activation, the agent can [check a live control](app-extensions.md#check-a-live-control) and correct an error before replying.

Open [Agent instructions](chat.md#inspect-agent-instructions) to compare system text, prompt sections and tool schemas across model requests. The recorder observes the effective instructions after request hooks and before provider encoding. A snapshot can include an attempt that failed at the provider. Compare a project conversation with its helper thread to see which instructions each received.

Try “Which tools can you use here, will you ask before acting, and how do I turn a tool off?” The host includes a short guide in the system prompt for a user conversation. Answering these questions needs no extra tool call. The agent can point you to a setting without gaining permission to change it.

The guide includes the app version, the workspace **Ask before acting** switch and the approval policy for this chat. A chat override takes precedence over the agent and workspace defaults. Standing rules, service confirmations and host policies still apply. See [approval choices](chat.md#choose-who-approves-actions).

tome lists the tools available to this agent and names host tool extensions that supply them. It gives instructions for creating a tool or skill only when that action is enabled. Use `/tools` to change access. The next model request reflects the change, including in a running session worker. An earlier reply or tool result can still mention an old setting.

The guide explains **Steer now**, **Queue**, where to check this device’s keyboard shortcuts and how to set up a phone. It includes **Automations** and `/schedule` when available and reports the managed Linux background switch. The `/agent` and `/tools` commands follow their own services independently. Device preferences, credentials, hidden extension inventories and the full manuals stay out of this guide. It does not prove that a connected account works or that a device is online. Delegated and external agent requests identify the assignment or the remote requester and omit the owner guide.

The host labels guest inputs with the guest name and marks automated inbox requests as `[Automation]` for the model. The transcript keeps the message text. In a conversation with active guest access, the system guide identifies a shared conversation and leaves out the owner name. This does not remove information already in messages, project files or earlier model requests. The host checks permissions independently of anything written in a prompt.

## Ask tome to look up a guide

Try "Look up how to invite a guest to edit my document. Give me the guide name and section." For a programming question, ask "Find `createRuntime` in the installed API reference. Which options can I pass?"

Check **Tool access → tome guides** if the agent cannot look this up. An existing profile or project can have a saved list of tools that excludes new ones.

The `lookup_docs` tool searches documentation packaged with this build and [guides from enabled extensions](app-extensions.md#give-your-extension-a-guide). It reads a section on demand. It has no file path or URL parameter. Guide text is reference material. A guide can describe a tool that is unavailable in this chat.

| Action    | Input and result                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `list`    | List guide IDs and titles. Use `scope: "api"` to list TypeScript reference pages.                                                     |
| `search`  | Supply `query`. Optionally restrict it to one `guide` or use `scope: "api"`. The tool matches all words in a section or its guide ID. |
| `outline` | Pass an exact guide ID such as `app/sharing`. The result gives headings and section numbers starting at 1.                            |
| `read`    | Pass a `guide` and optionally a `section`. The result contains up to 6,000 UTF-16 units of Markdown.                                  |

For another page, pass `nextStart` back as `start` with the same request. Lists, searches and outlines return up to 12 items per page.

## Follow a request

1. **Your message.** The [runtime](../src/workspace-runtime.ts) checks that the selected skill is available to this agent. It adds the selected instructions to this turn, resolves permitted file mentions and prepares attachments. Other skills stay out unless you enable [discovery](connections-and-skills.md#choose-who-can-use-a-skill). In that case the model sees a short list of matching command names and summaries and can request one skill's instructions. An [approved project skill](connections-and-skills.md#project-skills) follows the same pattern. The host verifies its path, contents and read permissions again when the model requests it. A guest suggestion that you add to your draft is quoted. File mentions inside quoted lines stay literal.
2. **Instructions.** The [chat extension](../plugins/chat/server/system-prompt.ts) combines the agent's identity and instructions with the assigned role, workspace, machine and current tools. A read-only assignment is identified here. Tool access is enforced separately by the host.
3. **Project guidance.** When [Instruction files](chat.md#workspace-instructions) permits it, the [files extension](../plugins/coding/server/project-instructions.ts) checks the workspace root for `AGENTS.override.md`, then `AGENTS.md`, then `AGENTS.MD`. Each file must fit in 8 KiB. Optional parent project rules appear before the workspace root. A file read can add closer guidance from up to 16 folders. Each set keeps whole sections, nearest first, within 16,384 UTF-16 units. These files cannot grant tool access.
4. **History.** The [framework](../../../packages/agent/src/agents/prompt-builder.ts) records named sections and tool definitions, then records changes as the conversation progresses. It can rebuild the baseline after compaction. The provider may still count earlier messages and instructions toward input tokens.
5. **Tools.** With [Code Mode](connections-and-skills.md#code-mode), the [request hook](../plugins/coding/server/code-mode.ts) keeps enabled file reads, writes, edits, shell commands, history search, subagent creation and Code Mode directly available. The request separates direct calls from script names. Scripts can also call the listed direct tools when allowed. Use `await searchTools(query)` to find tools and `await describeTool(name)` to check arguments. Disabling Code Mode leaves enabled tools directly available.

## What drawing a model can see

You control [agent access to a board](sharing.md#ask-tome-about-a-drawing) separately from sharing a Notes group with a person.

- **Attach view** adds the title, board ID, saved version and visible area to your message. It tells the agent where to look. A subsequent `read_board` request can return marks and a picture. The agent can also request another area of that board.
- **An @ mention** includes a picture of the board and a short list of marks in the message itself. The selected model must accept images and the chat must allow reading that board without a prompt. A crowded picture can omit marks.
- **Editing** requires the board’s edit grant and the corresponding tool permission. If a drawing changes after selection, attach the current version again. Each [tool call](spec.md#drawing-boards) checks access when it runs.

Removing access prevents new reads. A message or tool result that already included the drawing can remain in conversation history.

## How drafts become visible

The [agent instructions](../plugins/agents/server/instructions.ts) suggest saving early and revising the same file when the chat can write, edit or run a shell locally and the Preview and Computer features are on. With shell access the agent is prompted to run relevant tests and keep files it needs to reopen inside the workspace. The instruction to share a file appears only with `send_file`.

The host owner or an authorized agent can [run a project](chat.md#run-a-project). In Preview, **Run** opens the local HTML draft. The filename menu lets the owner choose an HTML entry or `package.json` and select **Start preview**. In local owner chats, `preview_app` opens an HTML page or runs the development script from a workspace-relative `package.json`. With Code Mode enabled, the agent calls `tools.preview_app({entry:"site/package.json"})`. Calling again with the same entry checks the title and browser errors. The agent needs command access. Read-only, remote and delegated work has no launch tool.

In a [private SSH project](machines.md#preview-a-remote-app), a user can enable `remote_port` with `remote_command`. The agent can request a loopback forward, list the forwards it owns in that chat, or close one by remote port. Opening and closing require confirmation. The owner selects the forwarded app in Preview.

**Screen** shows a separate browser that opens public URLs. It cannot observe clicks in **Preview**. Ask the agent to run the project’s own tests and report what it verified.

The [draft watcher](../plugins/preview/server/output-watcher.ts) reports a saved file to its own chat. File tools can report a path directly. For a shell command, the watcher checks up to 16 explicit workspace-relative paths while the command runs and once when it finishes. Quote names with spaces. A similar filename in a different folder does not count. If a script builds the path at runtime, ask tome to share the finished file or run an HTML page or `package.json` with `preview_app`. An incomplete draft may need another save before it opens. The browser decides when to show the panel. A shared copy appears separately under **Chat files → Artifacts**.

For Word and Excel edits the agent receives a path to a working copy in a writable local workspace. The prompt contains no automatically extracted paragraphs, cells or formulas. Document editing depends on the available tools.

## History search

To search with the optional `search_history` tool, pass `query` (1–512 characters). Optionally set `limit` (1–20, default 8) and `scope`. The default `conversation` searches this chat. Use `workspace` when the user asks to recall earlier chats. The host restricts results to user-started chats with the same profile and project, including the same absence of a project. Active guest grants on either side exclude the match. The tool is unavailable for isolated, delegated or remote work.

Results are short quotations of visible messages and tool outcomes. The tool uses the same substring and accent matching as **Search**. In this chat, a result with one original message includes its `entryId`. Workspace results omit these IDs.

To read visible text in the current private chat, omit `query` and pass one `read` object.

| Request                                       | Result                                                                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `{"read":{"entries":[12,19]}}`                | Up to 20 selected IDs in conversation order. Missing IDs and IDs from other chats contribute no text.      |
| `{"read":{"from":12,"through":30},"limit":8}` | An inclusive range. Omit `through` for an open end. Continue with `nextEntryId` as `from`.                 |
| `{"read":{"beforeContext":true},"limit":3}`   | The last three visible entries before the latest context boundary, or an empty list if no boundary exists. |

Each page shares a budget of 6,000 Unicode code points among the requested messages. To continue a long message, pass its ID alone in `entries` and its `nextStart` as `start` inside `read`.

Quotations grant no authority to run an action. The tool cannot retrieve saved skill bodies, notes, raw tool payloads or reasoning blocks. Disable the `history` tool group on the host to remove the tool while keeping owner search.
