# Connections, skills and tools

Use the [extension chooser](app-extensions.md) to decide between a skill, saved tool, remote app, trusted module or a server feature. An offered module installs locally. Its tools still need to be enabled for each workspace.

## Connect an app

Open **Apps & A2A → MCP apps → + Connect app**. Pick an app and choose which workspaces may use it. The preset supplies the server address. A connection card shows the sign-in or connection status. Expand **available tools** to see what the service offers. Use **Workspace access** on the card to change where those tools are available.

The connection form selects the active profile. Select the profile and project together to use a restricted app in that project’s chats. **All profiles and projects** includes future profiles and projects. Clearing that option selects just the current profile. Pinning or reordering projects never changes the selection.

For another service, type its name and press **Search**. The host sends the submitted search text to the [public MCP Registry](https://registry.modelcontextprotocol.io/). Keep private details out of searches. Results show compatible HTTPS Streamable HTTP endpoints from the latest active listings. Review the publisher and address. Selecting a result fills in the connection form. Nothing is installed or connected until you choose to connect.

If the service needs a special URL, enter it under **Custom MCP app**. For a trusted program installed locally, choose the standard input/output transport and enter its command. Choose one connection method per app. The local command runs on the computer hosting tome. A remote app uses an HTTP or HTTPS address. Search never downloads or runs packages. A [host module](desktop-and-cli.md#load-a-trusted-module) is a separate way to extend the app with local code.

To set local tool permissions, type `/tools` in a chat in that workspace. The coding group opens first. Switch individual tools on or off, then choose **Save tools**. Use **Apps** to inspect a connected server’s tools and choose the workspaces that can access them.

For a project that follows parent settings, a **Restricted** switch means the parent limits access. Change the parent’s selection first. Editing a project’s instructions leaves its tool selection intact. Restoring a parent permission can restore a previously selected tool. It cannot enable a tool the project never selected.

Connected apps group tools under `mcp__<app-slug>`. For example, `mcp__issues__read_issue` belongs to the `mcp__issues` group. The host registers a group after connecting. The agent still needs permission to use the app and its tools.

Use the registered name for a permission rule. For instance, a server can offer both `read.issue` and `read_issue`. Their names end in `read_x2e_issue` and `read_issue`. Very long names end in a stable digest. The server receives the original name.

On the first upgrade from older naming, tome marks rules for ambiguous or shortened names. This includes remote rules that specify a tool or a tool prefix in the scope while the tool field is `*`. The machine and argument restrictions still apply.

A marked **Allow** changes to **Ask**. **Deny** and **Ask** still apply to every tool that shared the old name. Pending decisions for those names are cancelled and previous conversation approvals expire. Review marked rules, remove the ones you intend to replace and set new decisions for each tool. Other rules keep their decisions.

| Connection                      | What to provide                                                                                                                                                                                                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                          | Choose **Browser sign-in** with a registered GitHub app, or **Access token** for a scoped token. [GitHub MCP server](https://github.com/github/github-mcp-server)                                                                                                          |
| Gmail                           | Choose **Read only** for inbox work or **Read, draft and send** to create Gmail drafts and send messages. Select **Set up Google sign-in**, then **Continue to Google**. [Google Workspace setup](providers-and-auth.md#connect-a-google-workspace-app)                    |
| Google Calendar or Google Drive | Use Google sign-in to read events or find and read eligible Drive files. [Calendar tools](https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server) · [Drive tools](https://developers.google.com/workspace/drive/api/guides/configure-mcp-server) |
| Custom HTTP                     | A Streamable HTTP MCP URL. Choose browser sign-in for a service with OAuth discovery and public client registration, or supply its bearer token.                                                                                                                           |
| Local stdio                     | An executable, arguments and any environment variables that this service needs.                                                                                                                                                                                            |

For a local command, enter its executable separately. Quote arguments containing spaces. Use `""` for an empty argument. tome highlights unclosed quotes before starting a command. Put each environment variable on a separate line as `KEY=value`.

A local server should write one JSON-RPC 2.0 message per line to standard output and send logs to standard error. tome ignores plain text and JSON log lines without `jsonrpc`. It reports malformed JSON-RPC envelopes and message handler failures through the transport error callback.

For browser sign-in, open the link on the computer running the host and approve the provider’s requested access. tome stores the grant encrypted and refreshes it when the service supplies a refresh token. An expired or revoked grant can require another sign-in. A provider that needs a pre-registered client can require owner setup. [Host credentials](providers-and-auth.md#remote-mcp-sign-in)

The workspace uses `@tome/mcp` for discovery, pagination, streamed responses and tool-list notifications. Each tool has a name such as `mcp__calendar__list_events`. The app shows its connection status and offers **Reconnect** to repeat discovery. If an app removes a tool, the agent stops accepting calls to it after the tool list refreshes. Select **Reconnect** if the app did not announce a change. Standing permission rules and chat approval settings apply to connected tools. [Chat permissions](chat-and-voice.md#choose-who-approves-actions)

For example, ask “Summarize my latest pilot thread and draft a reply in Gmail.” With mailbox write access, a successful draft call creates a draft in your mailbox. Ask to send when it is ready. If Google requests confirmation, tome shows Google's preview and waits for **Allow once** or **Decline**. The decision survives a host restart. Your Workspace administrator and the account's granted scopes determine which actions Google permits. [Google Workspace confirmations](https://developers.google.com/workspace/guides/mcp-elicitation)

## Create a tool from chat

Ask “Make a word-count tool and use it on ‘red green blue’.” Enable **Save a tool** in **Tool access** if it is switched off.

1. The model calls `save_tool` with a name, a description of its input, JavaScript and an example. Your chat's approval setting applies to creating or updating it.
2. tome runs the example in QuickJS. A successful definition is saved in SQLite for the agent that created it. The server registers it and updates the active conversation. A failed example leaves the previous definition in place.
3. On the next model call in the same turn, the agent can call `custom_word_count` with `{"input":"red green blue"}` and get `3`. Restarting the server reloads saved definitions.

The JavaScript is a function body. It receives one JSON value as `input`. This word counter accepts a string.

```js
return (input.match(/\S+/g) || []).length;
```

Open **Tools → Created by this agent → View definition** to inspect the source. Switch it off and save to hide it from the agent. An update to a disabled tool keeps it disabled. **Remove tool** deletes the definition. Each invocation gets a fresh sandbox with a 30-second deadline and a 64 MiB memory limit. Use a connected app for remote actions, or a trusted Node extension for host hooks and background jobs. [Permissions](security.md#tools-created-in-chat)

## Code Mode

**Code Mode is on by default.** Ask “Use Code Mode to calculate the total of 19.95, 4.50 and 8.25, then add 5% tax.” The agent can run a short JavaScript program and return the answer, **34.34**. It can also call enabled tools from the same script. For example, it can list files, read two reports and compare their totals.

On a fresh agent the model sees six direct tools. It can read, write, edit, run a shell command, start a subagent or run Code Mode. **Tool access** shows the full enabled set. File search, browser control and connected apps remain available through scripts. Turn Code Mode off to offer enabled tools directly. A read-only chat has its own limited list.

A script can use `await describeTool("find")` to check arguments. This example reads two files concurrently. A change that depends on a read must wait for that read.

```js
return await Promise.all([
  tools.read({ path: "README.md" }),
  tools.read({ path: "package.json" }),
])
```

The host can run independent direct inspections together. A direct batch containing a command or change runs in order. A script controls its own ordering. Only group independent operations. If a script stops, earlier changes can persist.

Type `/tools` and find **Run Code Mode**, change the switch and select **Save tools**. The setting applies to this agent across chats and survives a restart. tome updates the available tools when you send the next message.

- The default tool set includes `codemode`. An upgrade adds it once to the visible built-in agent if its tool list still matches the old default exactly. Existing custom lists stay as configured.
- A script runs in QuickJS with a 30-second deadline and a 64 MiB memory limit. It has no direct file, process or network access. It can use the tools this agent may call. Read-only subagents cannot use Code Mode.
- **Ask for actions** checks each tool the script requests. The built-in script itself runs without a second prompt. **Ask each time** also checks the script. Saved script approvals match the exact code. A script can time out while waiting on an action. [How approvals work](security.md#code-mode)
- To keep a calculation for later, ask the agent to [save a tool](#create-a-tool-from-chat). A saved tool takes JSON input and cannot call other tools.

The [Code Mode extension](../plugins/coding/server/code-mode.ts) uses `@tome/tools` and keeps file and appearance cards from completed script calls. The default omits extra model helpers. For the desktop launcher, use [a trusted module path](desktop-and-cli.md#load-a-trusted-module). Programmatic hosts can supply `extensionFiles` and `watchExtensions` alongside `extensions`. Watched reloads rebuild the complete startup list. Use one owner for updates to avoid a later file edit replacing a manual reload.

A trusted Node host can supply its own `createCodemodeExtension` in `extensions` to override it. Passing `[]` to `server.runtime.reloadExtensions` restores the built-in version and keeps each workspace’s saved permissions. [Reload host extensions](#extend-an-agent-in-node)

## Slash-command skills

Open **Skills** and save a set of instructions such as `/release-check`. On Home or in chat, type `/` to see the skills available in the current workspace. [Built-in chat commands](chat-and-voice.md#commands-in-chat) are always available on Home.

Type part of the name and select a match with **Enter** or a tap. When its name appears above the message, add any details and send. Typing `/release-check for the web app` invokes the saved skill with “for the web app” as its message. Press Escape before sending if you mean the literal text. For app actions and search use **Ctrl+K** or **Cmd+K**. Choose the model in the message input and use `/compact` for an early summary.

You can also ask “Save a `/weekly-review` skill that asks me for the three open decisions.” The agent calls `save_skill` under the chat’s approval policy. Its saved skill appears in that agent's tome after approval. Selecting the skill adds its instructions to the next message. A skill can direct the agent to call an enabled tool. [Saved tool example](#create-a-tool-from-chat)

### Choose who can use a skill

In **Skills**, open a command with **Edit**. Both options start off. Leave them off for a command you select yourself. The command remains available in its assigned workspaces.

- **Let the agent find this skill** adds the command name and short summary to the model's context in your chats. If the summary is empty, tome uses the title. Describe when the skill is useful. For `/expense-check`, try “Check a travel budget for duplicate expenses.” The model can use `load_skill` to read the instructions only when relevant. Keep **Read skill** enabled under the agent's **Tool access**. Subagent threads and external tasks do not receive this directory.
- **Share with A2A peers** publishes the command name, title and summary on the public agent card when an eligible agent is exposed. Authenticated peers can request the skill for that agent. Keep private details out of public fields. Local discovery and peer sharing work independently.

You can turn either option off later. tome checks access when loading the skill. Information already sent can remain in conversation history or a peer's cached list. Skills saved by an agent and commands brought in through a portable archive start with both options off. A complete database restore retains the saved options.

## Project skills

A project can carry its own instructions in a file. The owner reviews that file before tome lists its name and summary for the agent. For example, create `.agents/skills/budget-check/SKILL.md` inside the local project folder.

```text
---
name: budget-check
description: Review a travel budget before sharing it.
---
Group expenses by date. Flag duplicate charges and total each category.
```

1. Open **Skills → Project skills**. Choose the agent and check the displayed folder. Choose **Refresh** after editing a file.
2. Expand the skill and read the full instructions. Choose **Enable this version** only if you trust them.
3. In an owner chat for that project, ask “Check my travel budget for duplicate charges.” The model can request the instructions with `load_skill`. It still needs permission for every tool in the instructions.
4. Choose **Disable** to revoke that version. tome checks the exact path and file contents at discovery and load. A changed file needs fresh review. Restoring the exact reviewed version restores its eligibility unless you disabled it.

Use a folder name of 2–40 lowercase letters, digits or hyphens starting with a letter or digit. Match it in `name`. Use simple single-line fields, a description of at most 240 characters and instructions of at most 16,000 characters. The whole UTF-8 file must fit in 64 KiB. Set `disable-model-invocation: true` to exclude a file. A saved command with the same name takes precedence.

The review list checks the first 64 matching directories in name order. It skips linked files, remote projects and isolated workspaces. Check that file reads are allowed without prompting and that `read` and `load_skill` are enabled for the conversation. Project skills stay local to eligible owner chats. They are never published in the agent card.

## Conversation Tools

In a chat, type `/` in the message box on desktop or phone, then select a command.

- `/fork` starts an independent thread from the current state. Use the branch icon beside a message to start at that point.
- `/compact` requests a summary early. Long conversations also compact automatically when enough history is available.
- `/export` downloads the saved conversation as Markdown in chronological order. tome fetches older pages without scrolling the chat. If a page fails to load, retry the command. No partial file is saved.

Other chat controls

- **Steer vs. Queue:** While an agent is actively running, switch the tome pill between **Queue** (`followUp`) and **Steer now** (`steer`) to redirect the active run between tool calls.
- **Command Palette (`Ctrl+K` / `Cmd+K`):** Jump to any tome, conversation, page, or theme toggle from the keyboard.
- **Computer → More panels → Files** lets you browse the current workspace and preview text or code. On hosts with [private chat folders](desktop-and-cli.md#give-each-chat-its-own-files), it follows the active conversation.

## Extend an agent in Node

A trusted host extension can [choose a model for one request](../../../docs/building-an-agent.md#choose-a-model-for-one-request) through `hooks.selectModel`. Only route to providers authorized to receive the chat history. The model picker keeps its saved default. [Host routing test](../plugins/providers/test/model-routing-and-cache-usage.test.ts)

For the desktop launcher, use [a trusted module path](desktop-and-cli.md#load-a-trusted-module). Programmatic hosts can supply `extensionFiles` and `watchExtensions` alongside `extensions`. Watched reloads rebuild the complete startup list. Use one owner for updates to avoid a later file edit replacing a manual reload.

A trusted Node host can supply a tome extension when it starts tome. Enable its tools under **Tool access → Host plugins**.

```ts
import { defineExtension, defineTool } from "@tome/agent";
import { Type } from "@tome/ai";
import { createTomeServer } from "./server/dist/index.js";

const label = defineTool({
	name: "project_label",
	description: "Read the project label.",
	parameters: Type.Object({}),
	async execute() {
		return { output: [{ type: "text", text: "Research" }] };
	},
});

const server = await createTomeServer({
	extensions: [defineExtension({ name: "project", tools: [label] })],
});
```

To add a navigable panel, result card or workspace pane in the same module, use the [host view guide](ui-extensions.md#add-views-to-a-trusted-tool).

After editing a trusted extension, supply the full set of host extensions again. The next turn uses the new tools. The built-in tools and connected MCP apps retain their registrations. tome refreshes the tools picker in connected clients. Invalid or duplicate registrations fail before replacing the working set.

```ts
server.runtime.reloadExtensions([updatedProjectExtension]);
```

To remove the host extensions, pass an empty array. Add speech input through the host's `voice` option. The standalone tome registry also supports install, uninstall and reload for extensions that contribute tools, hooks, wrappers and background work. [Node host](../src/http/http-server.ts)

## Store integration data

A trusted TypeScript server integration can keep its own records alongside an agent conversation. Use the store exposed by the instance returned from `createTomeServer()`. The desktop chat's saved JavaScript tools use their existing sandbox and tool API.

```ts
import { defineTable } from "@tome/tables";
import { Type } from "typebox";

const reviews = defineTable("helpdesk.reviews", Type.Object({ channelId: Type.String() }));
await server.runtime.store.transaction(async (tx) => {
	await reviews.put(tx.store, "invoice-42", { channelId: channel.id });
	await tx.store.putState(conversationId, "helpdesk.status", "in review");
});
```

Here `conversationId` is the tome conversation ID for `channel`. Both writes commit together. Keep the same application-qualified table name across releases. A complete workspace SQLite backup includes integration rows. The [CLI guide](desktop-and-cli.md) describes transcript exports and full backups.

## How a connected tool gets its name

tome uses the same [tool binding](../../../packages/mcp/README.md#stable-tool-names) to register a tool and to check a profile's access. For example, a server can offer both `read.issue` and `read_issue`. They keep distinct names even when the tool list is filtered or reordered. Use the names in the current tool list for custom rules. A connected app still receives its original tool name. The workspace treats ordinary connected tools as unsafe to repeat after an interruption.
