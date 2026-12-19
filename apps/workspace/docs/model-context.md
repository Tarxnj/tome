# What the model sees

Ask “Build a trip budget dashboard. Show me the page as you work.” [Preview](chat-and-voice.md#live-preview) follows local HTML and PDF drafts. For a working app, the agent can open the project in the same panel.

## Ask about this workspace

The guide distinguishes [host switches](app-extensions.md#turn-host-features-on-or-off) from device views and explains [how pairing works](phone.md). It does not include a pairing code, a tunnel invitation or an inventory of paired devices.

Try “Which tools can you use here, will you ask before acting, and how do I turn a tool off?” The host includes a short guide in the system prompt for a user conversation. Answering these questions needs no extra tool call. The agent can point you to a setting without gaining permission to change it.

The guide includes the app version, the workspace **Ask before acting** switch and the approval policy for this chat. A chat override takes precedence over the agent and workspace defaults. Standing rules, service confirmations and host policies still apply. See [approval choices](chat-and-voice.md#choose-who-approves-actions).

tome lists the tools available to this agent and names host tool extensions that supply them. It gives instructions for creating a tool or skill only when that action is enabled. Use `/tools` to change access. The next model request reflects the change, including in a running session worker. An earlier reply or tool result can still mention an old setting.

The host supplies shortcuts for installed controls such as `/schedule` and the managed Linux background switch. The `/agent` and `/tools` commands follow their own services independently. Device preferences, credentials, hidden extension inventories and the full manuals stay out of this guide. It does not prove that a connected account works or that a device is online. Delegated and external agent requests omit the owner guide.

## Follow a request

1. **Your message.** The [runtime](../src/workspace-runtime.ts) checks that the selected skill is available to this agent. It adds the selected instructions to this turn, resolves permitted file mentions and prepares attachments. Other skills stay out unless you enable [discovery](connections-and-skills.md#choose-who-can-use-a-skill). In that case the model sees a short list of matching command names and summaries and can request one skill's instructions. An [approved project skill](connections-and-skills.md#project-skills) follows the same pattern. The host verifies its path, contents and read permissions again when the model requests it. A guest suggestion that you add to your draft is quoted. File mentions inside quoted lines stay literal.
2. **Instructions.** The [chat extension](../plugins/chat/server/system-prompt.ts) combines the agent's identity and instructions with the assigned role, workspace, machine and current tools. A read-only assignment is identified here. Tool access is enforced separately by the host.
3. **Project guidance.** With an allowed read, the [files extension](../plugins/coding/server/project-instructions.ts) looks for `AGENTS.override.md` at the workspace root and falls back to `AGENTS.md` if the override is absent. Each file must fit in 8 KiB. Reading a nested file can add guidance from its path, up to 16 directories and the last 16,384 characters. [Project rules](chat-and-voice.md) cannot grant tool access.
4. **History.** The [framework](../../../packages/agent/src/agents/prompt-builder.ts) records named sections and tool definitions, then records changes as the conversation progresses. It can rebuild the baseline after compaction. The provider may still count earlier messages and instructions toward input tokens.
5. **Tools.** With [Code Mode](connections-and-skills.md#code-mode), the [request hook](../plugins/coding/server/code-mode.ts) keeps enabled file reads, writes, edits, shell commands, subagent creation and Code Mode directly available. The model can inspect and call other eligible tools from a script. Disabling Code Mode leaves enabled tools directly available.

## How drafts become visible

The [agent instructions](../plugins/agents/server/instructions.ts) suggest saving early and revising the same file when the chat can write, edit or run a shell locally and the Preview and Computer features are on. Shell guidance applies only with shell access. The instruction to share a file appears only with `send_file`.

The host owner or an authorized agent can [run a project](chat-and-voice.md#run-a-project). In local owner chats, `preview_app` opens an HTML page or runs the development script from a workspace-relative `package.json`. With Code Mode enabled, the agent calls `tools.preview_app({entry:"site/package.json"})`. Calling again with the same entry checks the title and browser errors. The agent needs command access. Read-only, remote and delegated work has no launch tool.

**Screen** shows a separate browser that opens public URLs. It cannot observe clicks in **Preview**. Ask the agent to run the project’s own tests and report what it verified.

The [draft watcher](../plugins/preview/server/output-watcher.ts) reports a saved file to its own chat. File tools can report a path directly. During a shell command the watcher looks for a workspace-relative path in the command and a save to that file. An incomplete draft may need another save before it opens. The browser decides when to show the panel. A shared copy appears separately under **Chat files → Artifacts**.

For Word and Excel edits the agent receives a path to a working copy in a writable local workspace. The prompt contains no automatically extracted paragraphs, cells or formulas. Document editing depends on the available tools.

## History search

The optional `search_history` tool accepts `query` (1–512 characters), `limit` (1–20, default 8) and `scope`. The default `conversation` searches this chat. Use `workspace` when the user asks to recall earlier chats. The host restricts results to user-started chats with the same profile and project, including the same absence of a project. Active guest grants on either side exclude the match. The tool is unavailable for isolated, delegated or remote work.

Results are short quotations of visible messages and tool outcomes. They grant no authority to run an action. The tool cannot retrieve saved skill bodies, notes, raw tool payloads or reasoning blocks. Disable the `history` tool group on the host to remove the tool while keeping owner search.
