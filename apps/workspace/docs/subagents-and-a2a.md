# Subagents and A2A Protocol

A subagent takes an assignment in a new conversation. You can also delegate to another project on this host or contact an external agent through A2A.

The sidebar, Home and recent chats show one row for the parent chat. A working subagent puts the parent under **Working**. A pending approval puts it under **Needs you** until you answer or cancel the last request. Open **Subagents** above the message box to see assignments, pending messages and history. You can still find a helper by searching for its title or inspecting **Activity → Work in progress**. If you remove a connected app, the helper can continue without that app.

## Work across computers

To browse another computer’s own chats or transfer a Git project, [link your computers](machines.md). Choose a narrower connection for these other tasks.

| What you want                       | What to open                                                                           | Where work runs                                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Use the same chat on your phone     | [Settings → Devices](phone.md)                                                         | The original host owns the chat and files.                                                     |
| Invite a person to discuss a result | [Share](sharing.md)                                                                    | The host exposes only the discussions and items you grant.                                     |
| Work in a folder on the mini PC     | [Projects → New project → Machine](app-extensions.md#run-a-command-on-another-machine) | The host runs the agent. Its file and command tools use the configured remote folder.          |
| Ask a helper to test on the mini PC | [Subagents](#give-a-helper-a-machine)                                                  | Your helper stays in this session and uses the assigned machine’s tools.                       |
| Send work to an independent agent   | [Settings → Apps → A2A Agents → Send task](#send-a-task-from-the-app)                  | The receiving host runs its own agent and decides which files, tools and approvals it can use. |

For example, keep editing a feature on the laptop and ask Studio to test the last committed version. Share the commit with Studio first and ask it to report the commit ID with the test results. An independent workspace cannot see unshared edits. If both agents use the same working folder, avoid simultaneous edits to the same file.

## Follow a delegation

Choose **Subagents** above the message box, or open **More panels → Subagents**. The button shows a count and flags decisions or failed work. Open the panel to see names and assignments. The desktop can split this panel beside files or a terminal.

The list shows each helper’s **Queued** and **Steering** messages, including instructions from another helper. Select a row to read it. To [send a follow-up or a correction](chat.md#queue-or-steer) to a particular helper, choose **Open thread** and type there. If the helper had finished, its row shows the new work and any approval it needs. The next reply replaces its previous summary. Open [Steps](chat.md#review-steps-for-a-reply) in the helper’s thread to inspect earlier work. In that thread, select your waiting message to **Edit** or **Cancel** it. Instructions from another agent are read-only here. If the work stops, check **Not sent** before starting another task.

If the button is missing, open **tome → Agent settings** or **Project settings**. Turn on **Allow subagent spawning** and check that **Tool access** includes `spawn_subagent`. A conversation with previous assignments keeps its panel even if you disable spawning.

Ask in chat to delegate a task. For example, “Have one subagent read the failing tests and another check the documentation.” The panel follows this conversation’s assignments. Choose **Open thread** to inspect a subagent’s messages, then **Back to parent conversation** to return. Running work, approvals and failures remain visible. Completed or cancelled work folds into a count. Expand the count to reopen a thread. An open conversation stays where you left it when work finishes. Older active runs stay in the approval list even after many newer tasks finish.

For editing work, [choose a workspace](tasks.md#work-in-a-separate-folder). A writable background subagent in a committed local project gets a worktree by default. Use `workspace: "shared"` if the task requires the parent’s uncommitted files. The branch name appears on its card. Commit the changes in that thread. On the host, [inspect, integrate or discard the checkout](tasks.md#review-a-finished-worktree).

## Delegation tools

- `spawn_subagent` starts a conversation for a role and task. Use `readOnly: true` for inspection, `modelId` to select a model or `wait: false` to continue in the background.
- `check_subagent` checks progress or waits for a result.
- `message_subagent` sends a follow-up or manages a named helper.
- `list_agents` lists active local workspaces and enabled A2A peers.
- `delegate_to_agent` looks up an exact ID first, then a unique name without regard to case. If names collide, use the ID from `list_agents`. Approval applies to that ID. If the name points to another destination before approval, submit a new request. Name-based restrictions still apply when you use an ID. The destination supplies the folder, instructions, skills, model and approval policy.
- `a2a_call_agent` sends a task to a connected remote A2A agent. The chat asks by default. A matching rule or explicit chat auto-approval can permit the call.

### Find a thread

Open a helper’s thread from the conversation to follow its work. Completed and cancelled threads collapse into history. Expand the history to revisit one. Each list gets a filter when it has more than four entries. Search by role, task, agent name, status or answer. Clearing the filter shows the full loaded list again. All running and waiting helpers remain available alongside the most recent 60 records. When a session worker exits, the host checks the helpers of that conversation. When the host restarts, it checks active helpers across all conversations. See the [helper API](http-api.md#follow-helper-work) for both lists.

Use `tools` to narrow an assignment to specific tool names. An empty list gives the helper no tools. If a read-only request includes an unavailable tool, tome rejects it before creating the helper and reports which tools the assignment allows. Retry with the tools you need from that list.

### Work with a named helper

Give `spawn_subagent` a `name` to reuse the same conversation. A name starts with a letter and can contain up to 48 letters, digits, underscores and hyphens. Enable `message_subagent` when it is disabled. There is no need to name a one-off helper.

```json
{
	"name": "editor",
	"role": "Copy editor",
	"task": "Check the opening of report.md.",
	"tools": ["read"],
	"readOnly": true,
	"resultFields": { "clear": "boolean", "reason": "string" }
}
```

The tool checks required fields, drops extra fields and reports invalid JSON or a type mismatch as a tool error. Use up to 32 fields of type `string`, `number` or `boolean`. Structured answers require waiting. By default a helper receives the assignment. With `context: "recent"` the host also includes the last 12 user and assistant text messages, capped at 12,000 characters in total.

The parent can call `message_subagent` with `{"action":"send","name":"editor","message":"Now check the conclusion."}`. The parent waits for a reply unless it sets `wait: false`. The parent can `list`, `stop`, `archive`, `restore` and `configure` helpers. Use `{"action":"answer","name":"editor"}` to read the stored status, summary and error without starting work. Siblings with messaging enabled can read an active team member’s answer too. Archive an idle helper to pause team messages until the parent restores it. Archiving keeps the name reserved. Deleting the helper’s conversation removes it from the team and frees the name. Configure can select a model or narrow the tool list. It cannot widen the assignment. The name directory belongs to one conversation. A fork starts a new directory.

To request a specific model, pass `modelId` when starting a helper or configuring a named one. If the provider does not offer that model, tome rejects the request and leaves existing settings unchanged. Omit the field to use the configured defaults.

### Choose what to share

Choose how much of the parent conversation a new helper receives. This choice affects the first assignment. Follow-ups use the existing thread.

| `context`           | What the helper receives                                                                                                                                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"fresh"` (default) | The assignment with no parent messages. Give the helper the goal, relevant paths and expected result.                                                                                                                                                |
| `"recent"`          | The assignment and up to 12 recent user and assistant texts since the last compaction, including the current request when available. The excerpt keeps the last 12,000 UTF-16 units and excludes tool output.                                        |
| `"fork"`            | A branch of the parent history up to the start of the current turn. It includes the previous compaction summary and applicable tool results. The current request and the call to start the helper stay out. With no earlier history it starts fresh. |

Both context options that include parent messages can send private information to the helper’s selected model. Keep the default when the assignment stands alone.

A sibling with `message_subagent` can send a message to another named helper in this chat. It normally continues without waiting. Use `wait: true` to await a reply from an idle sibling. To wait for current work without sending another assignment, call `{"action":"wait","name":"editor"}`. Both the parent and a sibling can wait this way, including while the editor is blocked on approval. A blocking call returns the result of the work it waited for, even if the helper has taken another assignment by the time the caller resumes. Use an asynchronous send for a message that should steer ongoing work.

Background work with `wait: false` leaves a reminder in the sender’s conversation. tome keeps these reminders internally. Open **Subagents** to see the work and read the result. On the next model request after completion, the host includes up to four results, with up to 2,000 characters per answer. A helper reused before delivery contributes its latest result. The host labels the excerpts as untrusted data and clears each reminder after a successful response. It does not start a paid turn to announce a result. Forks start with an empty list.

### Ask for a structured answer

Use `resultSchema` to request a JSON answer from `spawn_subagent`, `delegate_to_agent` or a waiting `message_subagent` send. Choose either a schema or the shorter `resultFields` form. This example checks every line number in a list.

```json
{
	"role": "Editor",
	"task": "Find sentences that need a citation.",
	"context": "fork",
	"tools": ["read"],
	"resultSchema": {
		"type": "object",
		"properties": {
			"lines": { "type": "array", "items": { "type": "integer", "minimum": 1 } }
		},
		"required": ["lines"],
		"additionalProperties": false
	}
}
```

The host checks the schema and validates the reply with TypeBox. A schema can contain up to 16,000 serialized characters. A missing field, unexpected type or invalid JSON returns a tool error. Set `repair: true` alongside the structured request to allow one additional formatting attempt after an invalid final reply. New tool execution is blocked during correction. If the corrected reply still fails validation, the caller receives an error. A follow-up requesting correction must start on an idle helper. Validation happens after the work. It cannot undo an action the helper already performed.

### Give a helper a machine

First [configure a remote workspace](app-extensions.md#run-a-command-on-another-machine) on the host. Enable `remote_command` on the parent agent. Ask for a helper with `machine: "studio"` and a tool list such as `["read", "ls"]`. A remote project can use only its own alias. A local project stays local. A regular agent can choose from the host’s configured machines. A named helper keeps the assignment across messages. To change an idle helper’s machine, send `{"action":"configure","name":"editor","machine":"studio"}`. The helper keeps its conversation and tool limits. Files stay on their original machine by default. Reopen Files or Terminal after switching.

```json
{ "action": "configure", "name": "editor", "machine": "studio", "wait": true, "carryFile": "report.txt" }
```

With `wait: true` the parent waits for the current turn to complete before switching. An unfinished command or live shell never moves. The optional `carryFile` copies one readable UTF-8 text file up to 256 KiB to the same relative path. Both agents must be allowed to read and write. Use an existing destination folder, a new filename and no hidden path components. Keep tool and model changes in separate requests. If the transfer fails, the assignment stays on the original machine. Recheck both sides after an interrupted transfer. For binary files use [Files](app-extensions.md#run-a-command-on-another-machine). The model runs through the host’s provider. File and shell tools run in the remote account.

### Guardrails

- A new tome host permits three nested delegations. The root is level zero. Siblings share a level, so several specialists can work side by side. A trusted host can change this with `createTomeServer({ maxSubagentDepth: 6 })`. Each agent can also disable spawning or delegation.
- For read-only work, the host checks tool access before execution. Choose the smallest list of tools needed for the assignment.
- **Allow subagent spawning**, **Delegate to projects** and **Expose via A2A protocol** are independent settings for tome and each project.

## What “child” means in a chat

If you ask an agent to check two invoices, the job handling your request is the parent. It can delegate one invoice to a separate job. That job is a child. A child can perform ordinary code without a model. A subagent is a helper AI with its own instructions and conversation. Its turn can run as a child job.

tome records the parent turn as the owner of each newly delegated conversation. The parent stays busy while its owned work finishes. Cancelling the parent reaches unfinished children. The child’s thread remains available afterward. A new message in that thread after the parent has finished starts an independent turn. A fork copies chat history up to a chosen entry and starts with independent ownership.

## Receive a task from another agent

Enable A2A exposure for the receiving agent. Only visible, unpaused, exposed agents and skills explicitly [shared with peers](connections-and-skills.md#choose-who-can-use-a-skill) for those agents appear in the discovery card at `GET /.well-known/agent-card.json`. The card advertises A2A 1.0 over JSON-RPC 2.0 for text tasks. Keep private information out of names and descriptions. Discovery does not grant access to the workspace.

Send at most 20 requests in a JSON-RPC batch. The host handles them in order. It rejects an oversized batch with error `-32600` before dispatching any request. A failure within a valid batch can still leave other tasks running.

Configure a separate `TOME_A2A_TOKEN` on the receiver. Keep the desktop session token private. A client can send this request with a unique message ID.

```http
POST /api/a2a HTTP/1.1
Authorization: Bearer <peer-token>
Content-Type: application/json
A2A-Version: 1.0

{
  "jsonrpc": "2.0",
  "id": "request-1",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "message-1",
      "role": "ROLE_USER",
      "parts": [{"text": "Summarize project.txt"}]
    },
    "configuration": {"returnImmediately": true}
  }
}
```

To choose a recipient, set `params.metadata.agentId` to an exposed agent ID. Save `result.task.id` and `result.task.contextId`. Send `GetTask` with `params` set to `{"id":"<task-id>"}` to read `result.status.state` and `result.artifacts`. Send `CancelTask` with the same parameters to stop active work. These two methods return the task directly in `result`.

When the state is `TASK_STATE_INPUT_REQUIRED`, review the request on the receiving host. A peer cannot approve it by sending another message. Poll again after the decision. A completed task returns `TASK_STATE_COMPLETED`. Send a fresh message for new work. Cancellation persists across restarts. Private chats are outside the A2A task API.

A blocking send returns the answer to that message. Polling follows the latest peer request in the task, even across host restarts. Later work by the owner does not replace a completed task’s answer or add tools to its activity. Canceled and failed requests return no draft artifacts. A chat without a stored peer receipt cannot be polled. Use a fresh private chat for unrelated work. Anyone steering an active task can influence the answer that the peer receives.

| Error    | Client action                                                    |
| -------- | ---------------------------------------------------------------- |
| `-32001` | Check the task ID and whether the owner still exposes the agent. |
| `-32002` | Read the final task instead of canceling it again.               |
| `-32004` | Check the task state before attempting a follow-up.              |
| `-32005` | Send plain text.                                                 |
| `-32009` | Check the advertised protocol version.                           |

This host supports polling. It does not offer remote task enumeration, push notifications or response streams. Older clients can use `/.well-known/agent.json` with `agents/list`, `tasks/send`, `message/send`, `tasks/get` and `tasks/cancel`. Both versions reject follow-ups on finished tasks and tasks awaiting local approval. Start a new task for a new request.

## Send a task from the app

On a connected agent in **Settings → Apps → A2A Agents**, select **Send task**. Enter a self-contained request. Check the destination address, then choose **Send to agent**. For example, ask the studio computer to read a file already in its workspace. The app sends your text directly. It leaves your private conversation, attachments and local approval settings here.

You can also choose **Send task** from the map under **Settings → Devices**. The dialog refreshes active tasks about every 1.5 seconds while open. A connected tome host can show the names and states of up to 40 recent tool calls. Other agents may supply only task status and output. Close the dialog to stop polling. The remote task continues.

An immediate answer appears in the dialog. When a task ID appears, save it. Use **Check status** or **Cancel task** while the task is active. To return later, open **Send task → Find by task ID**. A receiver may need a local approval. If the connection breaks during submission, check the other computer before retrying. Each new submission can start a new task.

### Copy a chat to another host

1. On the receiver, expose the agent you want to use and connect it as a trusted peer. Both hosts need support for chat copies.
2. On the sender, choose **Send task → Copy chat**. Choose an idle conversation and a receiving agent if there are several.
3. Review the visible text carefully. It may contain private information. tome reads up to 5,000 stored entries and accepts up to 64,000 characters of conversation text. Larger copies stop with an error. The copy excludes file contents from attachments, raw tool results, hidden reasoning and compaction records. Any text already quoted in a message can travel with that message.
4. Choose **Send reviewed text**. Open the shared chat on the receiver and send a new message to continue. The receiver keeps the reviewed text as a single quoted entry and preserves read-only mode. It uses its own model, workspace and permissions.

tome checks the review again before sending. Review again if the source changed. Retrying the same copy to the same agent returns the existing chat. The original stays available. Later edits, running work and files stay on their respective hosts.

For a continuing view of selected messages, use a [viewer invitation with history access](sharing.md) on the receiving machine. Use [device pairing](phone.md) for owner access to that entire workspace.

### Receive tasks over HTTPS

For two trusted computers, the receiving host can use its existing [protected HTTPS address](hosting.md). In its host environment set `TOME_REMOTE_TASKS=1` and set `TOME_A2A_TOKEN` to a fresh random secret of at least 32 characters. Generate one with `openssl rand -hex 32`. Save it securely, restart the receiving host and configure only the agents you intend to expose.

On the sending computer, connect the receiver's HTTPS origin with that token. The proxy must pass the Authorization header. tome discovery and RPC use the configured HTTPS origin. Keep the normal desktop port private. If an identity gateway redirects non-browser calls, configure an authenticated machine route or keep using a private connection. A peer token is powerful. Read the [trust boundary](security.md#trusted-peers) before sharing one.

Sending a task starts a separate conversation on the other host. It does not transfer an active turn, terminal session or local project. Opening the same host on your own [paired phone](phone.md) lets you continue an existing conversation instead.

## Connecting Remote A2A Agents

Open **Settings → Apps → A2A Agents** and select **Connect A2A agent**.

1. Enter a display name and the remote agent's base URL (or `/.well-known/agent-card.json` URL).
2. If the agent requires a bearer token, check the address and enter the token. Changing the address clears the token in the form. tome encrypts saved tokens at rest with AES-256-GCM.
3. Click **Connect agent**. tome probes the remote Agent Card, lists discovered skills, and makes the peer available to `list_agents` and `a2a_call_agent`.

Use **Refresh** if the peer changes its advertised interface. tome looks for a same-origin A2A 1.0 JSON-RPC endpoint, with support for older cards. A failed refresh blocks new calls until discovery succeeds. A remote agent can return an immediate message or a task to poll. Each JSON-RPC reply must echo the request ID. When polling, tome also verifies that the peer returns the original task ID. These checks apply to older cards too.

If two peers share a name, use the peer ID from discovery. The approval applies to that ID. Renaming a different peer cannot transfer permission to it. An older rule that allowed a name or slug may ask again. Check the intended recipient before saving a new rule.

For example, connect a peer named **Studio** and ask “Read project.txt on Studio.” tome sends the request to the peer after the sending chat permits it. Studio reads from its workspace under its own policy. The sender receives the peer's reported state and output. A remote approval returns `input-required`. Open the receiving workspace to review it. The remote task ID is in the tool result details for A2A clients.

The desktop server listens on loopback. Connecting two physical machines requires an authenticated transport to the receiving agent. [Phone pairing](phone.md) opens the same workspace on a second screen. A2A sends a task to a different workspace. It carries task updates and results, without a screen or terminal stream. [Host and authentication](security.md)

### Connect a laptop and a mini PC

1. On the receiving mini PC, set `TOME_A2A_TOKEN` to a private random token of at least 32 characters in the host environment. A password manager can generate one. Reuse the same token after host restarts. Start the host with `--port 4190`. Enable A2A exposure for the agent that should receive work.
2. Use an authenticated private forwarder on the laptop that maps its loopback port 4190 to the receiver’s loopback port 4190. Keep the laptop’s own workspace on 4188. For a local test, run both hosts on the same machine with different data directories and ports and skip the forwarder. Keep the desktop listener private.
3. In **Settings → Apps → A2A Agents**, add the peer at `http://127.0.0.1:4190`, enter its peer token, and choose the sending agent’s delegation tool. Ask it to read a known file on the mini PC. The remote agent executes with its own workspace, credentials and approval policy.

The peer credential authorizes A2A RPC only. Each host retains its own chat history. Keep both hosts and the connection running for remote requests.

Local delegation through `spawn_subagent` or `delegate_to_agent` uses a tome-owned conversation. With `wait: false`, the parent can continue and stays busy until its owned child settles. Stopping the parent cancels its children. Restarting an interrupted local delegation reuses the same conversation and first message. A remote A2A task follows the receiving host's lifecycle.
