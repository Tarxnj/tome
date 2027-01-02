# Connections, skills and tools

Use the [extension chooser](app-extensions.md) to decide between a skill, saved tool, remote app, trusted module or a server feature. An offered module installs locally. Its tools still need to be enabled for each workspace.

## Connect an app

Open **Settings → Apps → MCP apps → Connect app**. Pick an app and choose which workspaces may use it. The preset supplies the server address. A connection card shows the sign-in or connection status. Expand **available tools** to see what the service offers. Use **Workspace access** on the card to change where those tools are available.

When a connected app returns more than 50 KiB of text or 2,000 lines, the agent sees the beginning and end with an ellipsis between them. Images remain visible. Ask for a narrower query or a specific page if you need the middle. The workspace does not save a separate file for an oversized reply.

The connection form selects the active profile. Select the profile and project together to use a restricted app in that project’s chats. **All profiles and projects** includes future profiles and projects. Clearing that option selects just the current profile. Pinning or reordering projects never changes the selection.

For another service, type its name and press **Search**. The host sends the submitted search text to the [public MCP Registry](https://registry.modelcontextprotocol.io/). Keep private details out of searches. Results show compatible HTTPS Streamable HTTP endpoints from the latest active listings. Review the publisher and address. Selecting a result fills in the connection form. Nothing is installed or connected until you choose to connect.

For a URL from the service, choose **Custom MCP app** and paste the endpoint. Keep **Automatic** selected for most HTTP servers. Use HTTPS for remote sign-in. Paste only the address here. If a service needs a token, choose **Access token** and enter it in that field. Changing the address clears any token or client ID you entered.

If the address matches the Gmail, Google Calendar or Google Drive preset, choose [**Set up Google sign-in**](providers-and-auth.md#connect-a-google-workspace-app). The form hides the other sign-in methods. If you switch back to a service that uses an access token, enter its token again.

1. Choose **Connect** for automatic or token access. For **Browser sign-in**, choose **Set up sign-in**. A public server can return its tools straight away. An app that requests sign-in shows its status on the card.
2. Check the destination and expand **Requested access** if it appears. Choose **Continue to** followed by the app name. Finish in the browser on the computer running tome. No token needs to pass through a chat. If the final page can’t reach tome, use [**Browser couldn’t return?**](providers-and-auth.md#remote-mcp-sign-in).
3. Return to tome. It loads the available tools using the new sign-in, even if it was already reconnecting. Use **Sign out** to remove the saved browser grant from this host.

You can choose **Cancel sign-in** while tome prepares the link or while the request is pending. Cancelling invalidates any link already issued for that request.

If the server requires a registered public client, choose **Change sign-in → Browser sign-in → Use a registered client ID**. Register the return address shown there. To replace a manual token, choose **Change sign-in → Access token**.

Changing the sign-in method keeps the app’s name, workspace assignments and tool prefix. Signing out, switching accounts or replacing a token cancels pending tool requests and clears saved approvals for those tools. Automatic token renewal preserves approvals. If you close the host during renewal and the service takes too long to reply, you may need to sign in again. If you change accounts or remove access while an action is running, the chat won’t receive its result. Check the service before retrying to avoid repeating a change. [Host setup and troubleshooting](providers-and-auth.md#remote-mcp-sign-in)

If an HTTP service is temporarily offline during discovery, the card shows the next retry time. **Reconnect** tries again immediately. Turning off the connection cancels the retry. After five failed retries, check the address or service and reconnect by hand. A rejected sign-in waits for you.

For a trusted local program, choose the standard input/output transport and enter its command. The command runs on the host. Search never downloads or runs packages. A [host module](desktop-and-cli.md#load-a-trusted-module) is a separate way to extend the app with local code.

To set local tool permissions, type `/tools` in a chat in that workspace. The coding group opens first. Switch individual tools on or off, then choose **Save tools**. Use **Apps** to inspect a connected server’s tools and choose the workspaces that can access them.

For a project that follows parent settings, a **Restricted** switch means the parent limits access. Change the parent’s selection first. Editing a project’s instructions leaves its tool selection intact. Restoring a parent permission can restore a previously selected tool. It cannot enable a tool the project never selected.

During a long call, an app can report its progress in the chat. If the app goes silent for 25 seconds or the call reaches five minutes, tome stops waiting. A remote change can still have happened. Check the service before retrying a write.

Connected apps group tools under `mcp__<app-slug>`. For example, `mcp__issues__read_issue` belongs to the `mcp__issues` group. The host registers a group after connecting. The agent still needs permission to use the app and its tools.

Use the registered name for a permission rule. For instance, a server can offer both `read.issue` and `read_issue`. Their names end in `read_x2e_issue` and `read_issue`. Very long names end in a stable digest. The server receives the original name.

On the first upgrade from older naming, tome marks rules for ambiguous or shortened names. This includes remote rules that specify a tool or a tool prefix in the scope while the tool field is `*`. The machine and argument restrictions still apply.

A marked **Allow** changes to **Ask**. **Deny** and **Ask** still apply to every tool that shared the old name. Pending decisions for those names are cancelled and previous conversation approvals expire. Review marked rules, remove the ones you intend to replace and set new decisions for each tool. Other rules keep their decisions.

| Connection                      | What to provide                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                          | Choose [**Browser sign-in**](providers-and-auth.md#connect-github) to use your GitHub registration, or **Access token** for a scoped token. [GitHub MCP server](https://github.com/github/github-mcp-server)                                                                                                                                       |
| Gmail                           | Choose **Read only** for inbox work or **Read, draft and send** to create Gmail drafts and send messages. Select [**Set up Google sign-in**](providers-and-auth.md#connect-a-google-workspace-app), register a client if asked, then choose **Continue to Google**. [Google Workspace setup](providers-and-auth.md#connect-a-google-workspace-app) |
| Google Calendar or Google Drive | Use Google sign-in to read events or find and read eligible Drive files. [Calendar tools](https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server) · [Drive tools](https://developers.google.com/workspace/drive/api/guides/configure-mcp-server)                                                                         |
| Custom HTTP                     | Enter the Streamable HTTP address. Start with **Automatic**. If needed, select **Browser sign-in** or **Access token**.                                                                                                                                                                                                                            |
| Local stdio                     | An executable, arguments and any environment variables that this service needs.                                                                                                                                                                                                                                                                    |

For a local command, enter its executable separately. Use **Choose folder** to set the program’s working folder on the host. Leave it blank to inherit the host’s current folder. This sets the starting directory. It does not restrict which files a program can access. Quote arguments containing spaces. Use `""` for an empty argument. tome highlights unclosed quotes before starting a command. Put each environment variable on a separate line as `KEY=value`.

A local server should write one JSON-RPC 2.0 message per line to standard output and send logs to standard error. tome ignores plain text and JSON log lines without `jsonrpc`. It reports malformed JSON-RPC envelopes and message handler failures through the transport error callback.

### Edit a connection

If tome flags an older address containing credentials, it shows only the site and keeps the connection offline. Replace the address and revoke any token that was part of the URL.

On the computer running tome, choose **Apps → Edit connection**. Renaming an app updates the name the agent sees without interrupting the connection. Its tool prefix stays the same.

Changing a URL, local command, arguments, working folder or connection type clears the old sign-in and tool approvals. Review the new destination before entering any credentials. For a local command, enter environment variables last. Choose **Save changes**. Enabled apps connect immediately. Disabled apps stay off. The selected profiles and projects keep access. Review **Workspace access** before enabling a replacement for a different service.

To change only a token or login, use **Change sign-in**. If another window changed the app, reopen the editor to load the latest settings.

### Use an existing mcp.json file

In **Connect app**, open **Use an mcp.json file** and choose a JSON file up to 1 MiB. Pick **Review** beside one server. Check its address or local command and workspace access. Only the connection you confirm goes to the host. Editing the file later has no effect on saved connections.

```json
{
	"mcpServers": {
		"Issues": { "url": "https://issues.example/mcp" },
		"Catalog": { "url": "https://catalog.example/mcp", "oauth": { "clientId": "registered-desktop" } },
		"Reports": { "command": "reports", "cwd": "/work/reports", "args": ["--mode", "read"] }
	}
}
```

- Use one top-level map named `mcpServers` or `servers`. Leave out `type` or specify `http`, `streamable-http` or `stdio` to match the endpoint. Disabled entries stay unavailable.
- For HTTP, use a URL without credentials, a query or a fragment. The form starts with **Automatic**. An `oauth` object selects **Browser sign-in** and can supply a public `clientId`. You can also use a bearer token in the `Authorization` header over HTTPS. Choose one method per entry. Editing the URL clears the imported ID or token. Other headers and variable substitutions are unsupported.
- A local command can supply an absolute `cwd` on the host, literal `args` and an `env` object of string values. The review shows variable names. Select **Remove variables and edit command** to change the executable, folder or arguments without forwarding those values to another program. Use a separate `NAME=value` line per variable when entering values yourself. Use letters, digits and underscores. Start with a letter or underscore.
- Review arguments carefully. They are visible in connection settings. Put secrets in the environment or use browser sign-in. The host starts a confirmed local command immediately and again on startup while it stays enabled.

### Add from an app

A connected app can offer reference material or reusable prompts even when it has no tools. In a private chat with access, type `/context` or open **Conversation details → Add from an app**. Choose the app if more than one is available.

1. Choose a resource to read its text. For a lookup such as an issue by number, choose an item under **Look up a resource**, fill in the fields and select **Preview resource**. For a reusable prompt, enter its arguments and select **Preview prompt**. Preview sends those values to the connected app.
2. Review the result. **Back** cancels a pending request. Closing the dialog leaves your draft alone.
3. Select **Insert in draft** to append a quote. Edit it as needed and send the message when ready.

If the app reports changes, the open list refreshes without replacing the text you’re reviewing. The picker supports text up to 65,536 UTF-16 code units. An app cannot use it to add instructions automatically. If the app disconnects, the picker clears its preview. If access is removed while content is loading, select the item again after access returns. Select another app to continue, or check the connection and the chat’s profile and project grants. Shared chats, subagents and automated runs cannot use this picker.

### Sign in during a chat

In a private chat, ask tome to connect a service or use an app. For example, “Connect Google Calendar and find a free hour tomorrow.” The first connection needs a [Google OAuth client](providers-and-auth.md#connect-a-google-workspace-app). You can set it up in Apps on the host.

If you [share the chat](sharing.md#steer-the-agent-together), start a private chat to connect another app. Sharing hides app setup and private history search. It leaves tools from previously connected accounts available within the chat’s permissions.

1. If the app is new, review the server address and where the tools will be available. Choose **Add and connect** on the host computer only if you trust the address. This saves the app for the active profile and, in a project chat, the current project. The agent cannot select other profiles, start a program or supply credentials.
2. If a sign-in is required, check the reason, select **Sign in** and complete the browser step on the host. If you see **Open Apps**, complete setup on the host under **Set up sign-in** or **Change sign-in**. Return to the same chat.
3. Choose **Resume chat** when the card reports a connection. **Decline** lets the agent continue without using the request. A saved connection remains in **Apps** until you remove it. If a pending sign-in link can’t be cancelled, reconnect to the host and try **Decline** again.

The `app_access` tool lists the HTTP apps assigned to the chat, whether each is connected and how many tools it can call. **Resume chat** becomes available once the app connects. Some apps only provide prompts or resources through `/context`. If none are available, tome says so and you can continue the conversation without signing in again. It accepts an existing `appId` or a `suggest` value and a reason. A suggestion can name a built-in service or give an HTTPS endpoint without a username, password, query or fragment. A loopback server on the host can use HTTP. Enter local commands in **Settings → Apps**. New connections and sign-ins need your decision even when routine actions run automatically. Sharing a chat or changing tool access can block a pending request. If the tool is missing on an older profile, check **Connected apps and agents** in `/tools`.

### Keep tools current

On startup, tome reconnects enabled apps in the background. A slow service can delay a chat that needs it. Other chats can open immediately. **Reconnect** refreshes the tools manually. When you disconnect an app, its tools disappear immediately. Reconnecting waits for the previous program to stop. Closing the host also waits for any disconnection already in progress. Servers can also announce changes while you work. When a server drops a session, tome tries to open a new one and reload its tools. If a write was interrupted, check the service before asking the agent to repeat it. [Chat permissions](chat.md#choose-who-approves-actions)

For example, ask “Summarize my latest pilot thread and draft a reply in Gmail.” With mailbox write access, a successful draft call creates a draft in your mailbox. Ask to send when it is ready. If Google requests confirmation, tome shows Google's preview and waits for **Allow once** or **Decline**. The decision survives a host restart. Your Workspace administrator and the account's granted scopes determine which actions Google permits. [Google Workspace confirmations](https://developers.google.com/workspace/guides/mcp-elicitation)

## Create a tool from chat

Ask “Make a word-count tool and use it on ‘red green blue’.” Enable **Save a tool** in **Tool access** if it is switched off.

1. The model calls `save_tool` with a name, a description of its input, JavaScript and an example. Your chat's approval setting applies to creating or updating it.
2. tome runs the example in QuickJS. A successful definition is saved in SQLite for the agent that created it. The server registers it and updates the active conversation. A failed example leaves the previous definition in place.
3. On the next model call in the same run, the agent can call `custom_word_count` with `{"input":"red green blue"}` and get `3`. Restarting the server reloads saved definitions.

The JavaScript is a function body. It receives one JSON value as `input`. This word counter accepts a string.

```js
return (input.match(/\S+/g) || []).length;
```

Open **Tools → Created by this agent → View definition** to inspect the source. Switch it off and save to hide it from the agent. An update to a disabled tool keeps it disabled. **Remove tool** deletes the definition. Each invocation gets a fresh sandbox with a 30-second deadline and a 64 MiB memory limit. Use a connected app for remote actions, or a trusted Node extension for host hooks and background jobs. [Permissions](security.md#tools-created-in-chat)

## Code Mode

**Code Mode is on by default.** Ask “Use Code Mode to calculate the total of 19.95, 4.50 and 8.25, then add 5% tax.” The agent can run a short JavaScript program and return the answer, **34.34**. It can also call enabled tools from the same script. For example, it can list files, read two reports and compare their totals.

In a new local personal chat, the agent can read, write and edit files, run a shell command, look up local tome help, [search chat history](model-context.md#history-search), start a subagent and run Code Mode directly. It can use scripts for tools such as file search, browser control and connected apps. The list depends on permissions and where the chat runs. Turn Code Mode off to offer enabled tools directly.

Open **Conversation details → [Agent instructions](chat.md#inspect-agent-instructions)** after a reply to see the tool names offered on that request. Use **Tool access** in settings to change what the agent can use.

A script can use `await api({ query: "search", limit: 3 })` to discover up to three matching tools, then `await describeTool("grep")` to check arguments. For example, `await tools.grep({ pattern: "1.2", literal: true, glob: "*.md", contextLines: 1 })` finds the text “1.2” in Markdown files and shows a line on either side of each match.

This example reads two files concurrently. A change that depends on a read must wait for that read.

```js
return await Promise.all([
  tools.read({ path: "README.md" }),
  tools.read({ path: "package.json" }),
])
```

The host can run independent direct inspections together. A direct batch containing a command or change runs in order. A script controls its own ordering. Only group independent operations. If a script stops, earlier changes can persist.

Type `/tools` and find **Run Code Mode**, change the switch and select **Save tools**. The setting applies to this agent across chats and survives a restart. tome updates the available tools when you send the next message.

- The default tool set includes `codemode`. An upgrade adds it once to the visible built-in agent if its tool list still matches the old default exactly. Existing custom lists stay as configured.
- By default a script runs in QuickJS with a 30-second deadline and a 64 MiB memory limit. In **Settings → Permissions → Code Mode**, set the time to 1–600 seconds and the memory to 8–256 MiB. Choose **Save limits**. These settings apply to new scripts. A paused script keeps its original deadline and memory cap across restarts. It has no direct file, process or network access. It can use the tools this agent may call. Read-only subagents cannot use Code Mode.
- **Ask for actions** checks each tool the script requests. The built-in script itself runs without a second prompt. **Ask each time** also checks the script. Saved script approvals match the exact code. A script can time out while waiting on an action. [How approvals work](security.md#code-mode)
- To keep a calculation for later, ask the agent to [save a tool](#create-a-tool-from-chat). A saved tool takes JSON input and cannot call other tools.

The [Code Mode extension](../plugins/coding/server/code-mode.ts) uses `@tome/tools` and keeps file and appearance cards from completed script calls. The default omits extra model helpers.

A trusted Node host can supply its own `createCodemodeExtension` in `extensions` to override it. Passing `[]` to `server.runtime.reloadExtensions` restores the built-in version and keeps each workspace’s saved permissions. [Reload host extensions](#extend-an-agent-in-node)

## Slash-command skills

Choose **Skills → New skill**. Enter `release-check` under **Slash command slug**. Add a title and instructions, then choose **Save skill**. If `/release-check` already exists, the form keeps your draft. Choose a different name or use **Edit** on the saved skill.

On Home or in chat, type `/` to see the skills available in the current workspace. Start a conversation for [chat commands](chat.md#commands-in-chat) that need existing messages, such as `/compact`.

Type part of the name and select a match with **Enter** or a tap. When its name appears above the message, add any details and send. Typing `/release-check for the web app` invokes the saved skill with “for the web app” as its message. Press Escape before sending if you mean the literal text. For app actions and search, the [default shortcut](desktop.md#keyboard-shortcuts) is **Ctrl+K** or **Cmd+K**. Choose the model in the message input and use `/compact` for an early summary.

You can also ask “Save a `/weekly-review` skill that asks me for the three open decisions.” The agent calls `save_skill` under the chat’s approval policy. Its saved skill appears in that agent's tome after approval. Selecting the skill adds its instructions to the next message. A skill can direct the agent to call an enabled tool. [Saved tool example](#create-a-tool-from-chat)

To put a saved skill in Git, open **Skills → Edit → Download SKILL.md**. Move the download to `.agents/skills/<name>/SKILL.md` in your project. Use the `name` inside the file for the folder. The download uses the form’s current instructions and short summary, falling back to the title. It collapses repeated hyphens in the slug and removes a trailing hyphen. It leaves private sharing rules behind. With discovery off, the exported skill requires manual selection in tome. Exporting does not change the saved command. A saved command with the same name still wins.

### Choose who can use a skill

In **Skills**, open a command with **Edit**. Both options start off. Leave them off for a command you select yourself. The command remains available in its assigned workspaces.

- **Let the agent find this skill** adds the command name and short summary to the model's context in your chats. If the summary is empty, tome uses the title. Describe when the skill is useful. For `/expense-check`, try “Check a travel budget for duplicate expenses.” The model can use `load_skill` to read the instructions only when relevant. Keep **Read skill** enabled under the agent's **Tool access**. Subagent threads and external tasks do not receive this directory.
- **Share with A2A peers** publishes the command name, title and summary on the public agent card when an eligible agent is exposed. Authenticated peers can request the skill for that agent. Keep private details out of public fields. Local discovery and peer sharing work independently.

**Save skill** updates the fields you changed. If you edit only **Short summary** while someone turns off peer sharing in another tab, saving your summary keeps sharing off.

You can turn either option off later. tome checks access when loading the skill. Information already sent can remain in conversation history or a peer's cached list. Skills saved by an agent and commands brought in through a portable archive start with both options off. A complete database restore retains the saved options.

## Prompt templates

For a reusable slash command with arguments, put a Markdown file in `.tome/prompts` in a local workspace or a configured SSH project folder. For example, save this as `.tome/prompts/briefing.md`.

```text
---
title: Prepare a briefing
description: Choose a topic and audience.
---

Review {{1}} for {{audience|the team}}. Include {{2..|the recent changes}}.
```

In that workspace type `/briefing "mobile search" tests risks audience=editors`. Open **Prompt preview** to check the wording before sending. The model receives “Review mobile search for editors. Include tests risks.” After sending, open **Sent prompt** on the message to see the accepted text.

If your template says `Review {{1}}` and you enter `/review checkout urgently`, **Unused arguments** shows `urgently`. Choose **Send message** to review the full prompt. **Include unused arguments** appends the extra words in order. The preview shows `Review checkout urgently`. Choose **Omit unused arguments** to send only `Review checkout`. Confirm the message, or choose **Cancel** to keep editing. The same review applies when you queue a message or steer a turn.

An unused named value keeps its name, such as `audience=editors`. To fill one parameter with several words, put them in quotes. With `/review "checkout urgently"`, the template uses both words without a separate review.

Use `{{1}}` for the first positional argument, `{{2..4}}` for arguments two through four, `{{2..}}` for the rest after the first, and `{{*}}` for all positional arguments. Write `name=value` for a named argument. Use single or double quotes to group words. A single quote opens a group at the start of an argument or after `=`. In `don't` or `author=O'Neil` the apostrophe stays in the word. Use double quotes around `"Sam's notes"` to pass it as one argument. A backslash escapes the following character outside single quotes. A fallback after `|` fills in a missing argument. Values are plain text. No shell command runs when tome expands a template.

Selecting a chat, project, profile or helper keeps its full label together as one argument, even when the name contains spaces or quotes. File references such as `@"release plan.md"#L1` also stay together. For example, type `/briefing @` and select a chat named **Mobile search**. Its label fills `{{1}}`. A template with double braces must use every argument with attached context. If the preview reports an omitted selection, move it into a parameter the template uses, remove the file reference or choose **Detach context** on the chip.

### Keep all arguments in order

To accept free text and preserve extra words automatically, add `arguments: positional` to the file header. For example, save this as `.tome/prompts/publish.md`.

```text
---
arguments: positional
---

Publish ${2:-notes} for $1.
```

Type `/publish "new readers" "" tag=ready`. The preview shows “Publish notes for new readers.” followed by `tag=ready` on a new line. Each extra appears once, in the original order. In this format, `=` stays in the word and quotes group words only at the beginning of an argument. An unclosed quote stays in the text. A backslash before a matching quote inside a group inserts that quote.

Use `$1` for the first argument, `$@` or `$ARGUMENTS` for all of them, `${@:2}` for the tail or `${@:2:3}` for up to three starting at the second. Defaults apply to missing and empty values. tome expands parameters once and preserves selections even when they appear among the extras.

### Access and limits

Templates are owner commands. The host checks workspace read access when listing the commands and again on send. An always-ask reading policy or disabled file access hides templates. An SSH project needs a configured folder, agent access to that computer and read access for the person choosing the template. The command stays bound to the computer and file you reviewed. Saved skills take precedence over matching template names. If a file changes, review the new template and select it again. If tome can’t reload a draft’s template, it keeps the selection and pauses sending. Choose **Try again** to reload the template or **Remove skill** to use the draft as ordinary text. Use 2–40 lowercase letters, digits or hyphens in a file name, starting with a letter or digit. tome checks the first 32 eligible files in name order. Each file must be at most 16 KiB with up to 16,000 characters of instructions.

## Project skills

A project skill is an ordinary folder on this computer or a configured SSH machine. You can ask the agent to write one with the usual file tools, or bring one in with the project. For example, create `.agents/skills/budget-check/SKILL.md`.

```text
---
name: budget-check
description: Review a travel budget before sharing it.
---
Group expenses by date. Read references/categories.md for the category list.
Flag duplicate charges and total each category.
```
Commit the folder with the project. A skill can include these files.

```text
.agents/skills/budget-check/
  SKILL.md
  references/categories.md
  scripts/total.mjs
  assets/report.html
```

Paths in the instructions start at the skill folder. The agent reads supporting files as needed. Enabling the skill does not execute scripts or approve their contents. Review those files separately before running them. A tool list in the header grants no access.

1. Open **Skills → Project skills**. Choose the project and check the folder or SSH name. Choose **Refresh** after editing a file.
2. Expand the skill and read its YAML header and instructions. Choose **Enable this version** only if you trust them.
3. Type `/budget-check` and add your request, or ask the agent to check the budget. The model sees the enabled name and description and can request the instructions with `load_skill`. To keep a skill available only through `/`, add `disable-model-invocation: true` to the header before review. A selected skill keeps `$1` and `{{name}}` literal and appends your message below the instructions.
4. Choose **Disable** to revoke that version. tome checks the path and contents of `SKILL.md` at discovery and load. Edits need a fresh review. Restoring the exact reviewed version restores its eligibility unless disabled. The review covers `SKILL.md` only.

The YAML `name` must match the folder. Use 1–64 lowercase or uncased letters, decimal digits and single hyphens between words. A `description` can span lines and must contain 1–1,024 characters. Use `compatibility` for required software or services (1–500 characters). The agent sees these requirements when the skill loads. License, metadata and tool hints stay visible in the review. The UTF-8 file can be up to 256 KiB. When names collide, a saved command takes priority, followed by a project prompt, then a file skill.

The review list checks the first 64 matching directories in name order. It skips symbolic links and isolated workspaces. For SSH projects, set a workspace folder and allow both **Read** for the person reviewing the file and work on the machine for the project. Switching machines, changing folders or replacing a saved SSH connection requires a fresh review. Check that file reads are allowed without prompting and that `read` and `load_skill` are enabled for the conversation. Only eligible owner chats can load the reviewed instructions. They are never published in the agent card.

## Conversation Tools

In a chat, type `/` in the message box on desktop or phone, then select a command.

- `/fork` starts an independent thread from the current state. Use the branch icon beside a message to start at that point.
- `/compact` requests a summary early. You can add instructions, such as `/compact Keep the release checklist.` Long conversations also compact automatically when enough history is available.
- `/export` downloads the saved conversation as Markdown in chronological order. tome fetches older pages without scrolling the chat. If a page fails to load, retry the command. No partial file is saved.
- `/stop` interrupts a run. Check [waiting messages](chat.md#queue-or-steer) before resending anything.

You can also use the controls around the message box.

- **Steer now** sends a correction for the next break between steps. **Queue** saves a follow-up for after the reply. These controls also work inside a subagent thread.
- Press **Ctrl+K** or **Cmd+K** by default to find a project, conversation, page or action.
- **Computer → Files** lets you browse the current workspace and preview text or code. On hosts with [private chat folders](desktop-and-cli.md#give-each-chat-its-own-files), it follows the active conversation.

## Extend an agent in Node

A trusted host extension can [choose a model for one request](../../../docs/building-an-agent.md#choose-a-model-for-one-request) through `hooks.selectModel`. Only route to providers authorized to receive the chat history. The model picker keeps its saved default. [Host routing test](../plugins/providers/test/model-routing-and-cache-usage.test.ts)

For the desktop launcher, use [a trusted module path](desktop-and-cli.md#load-a-trusted-module). Programmatic hosts can supply `extensionFiles` and `watchExtensions` alongside `extensions`. Watched reloads rebuild the complete startup list. Use one owner for updates to avoid a later file edit replacing a manual reload.

Run this example in a [built workspace checkout](../../../docs/install.md#set-up-a-source-checkout). Enable the tool under **Tool access → Host plugins**. Call `await server.close()` when the host shuts down.

```ts
import { defineExtension, defineTool } from "@tome/agent";
import { Type } from "@tome/ai";
import { createTomeServer } from "@tome/server";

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

To remove the host extensions, pass an empty array. The standalone tome registry also supports install, uninstall and reload for extensions that contribute tools, hooks, wrappers and background work. [Node host](../src/http/http-server.ts)

## Store integration data

A trusted TypeScript server integration can keep its own records alongside an agent conversation. Use the `server` and `Type` from the [Node example](#extend-an-agent-in-node) to create a chat for the default agent. For another agent, pass its ID instead of `agent-tome`. The desktop chat's saved JavaScript tools use their existing sandbox and tool API.

```ts
import { conversationId } from "@tome/agent";
import { defineTable } from "@tome/tables";

const channel = await server.runtime.createChannel({ agentId: "agent-tome" });
const reviews = defineTable("helpdesk.reviews", Type.Object({ channelId: Type.String() }));
await server.runtime.store.transaction(async (tx) => {
	await reviews.put(tx.store, "invoice-42", { channelId: channel.id });
	await tx.store.putState(conversationId(channel.runtimeConversationId), "helpdesk.status", "in review");
});
```

The table stores the channel ID. The conversation state uses its numeric runtime ID. Both writes commit together. Keep the same application-qualified table name across releases. A complete workspace SQLite backup includes integration rows. The [CLI guide](desktop-and-cli.md) describes transcript exports and full backups.

## How a connected tool gets its name

Each saved connection has a short name for its tools. Two connections named My Docs receive `my_docs` and `my_docs_2`, even when you add them at the same time. Connected agents have their own set of names. Renaming a workspace leaves these names in place.

tome uses the same [tool binding](../../../packages/mcp/README.md#stable-tool-names) to register a tool and to check a profile's access. For example, a server can offer both `read.issue` and `read_issue`. They keep distinct names even when the tool list is filtered or reordered. Use the names in the current tool list for custom rules. A connected app still receives its original tool name. The workspace treats ordinary connected tools as unsafe to repeat after an interruption.
