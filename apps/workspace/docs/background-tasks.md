# Schedule work and receive events

Use an existing chat for a task that should run later, or send events from a trusted local integration. tome stores the task before confirming it. At the due time, the agent uses that chat’s model, tools, history and approval settings. The answer appears in the conversation.

## Schedule a task

1. On the host computer, select **Automations** in the sidebar. Search by chat title or project, then choose a conversation. From an open chat, select **⋯ (Conversation details) → Scheduled work** or type `/schedule` and press Enter.
2. Enter a task such as “Read the project notes and summarize anything that needs my attention.” Choose a local start time. Choose **Once**, **Every hour**, **Every 24 hours** or **Every 7 days**, then select **Schedule**.
3. Open **Scheduled work** again to check progress or cancel a queued task. Use **Next page** and **Previous page** to browse more than 100 tasks. To stop work already in progress, use **Stop** in the conversation. A stopped or failed run ends its series. Submit a new task to start another.
4. Leave the host running. To close the window and keep working, enable the [background host](desktop-and-cli.md#run-the-host-in-the-background) first. On a managed Linux desktop, use **Settings → Workspace defaults → Keep running in background**. The app never turns this on by itself.

When you move a chat to another computer, queued tasks stay on the original host. On that host, open **Automations**, select the moved chat, then select **Cancel** beside a queued task. You can also check the schedule while the transfer awaits confirmation. You cannot schedule or retry tasks in the original chat.

If the computer sleeps through three intervals, the host runs one catch-up task and schedules the next future interval from the original start. “Every 24 hours” is elapsed time. The local start hour can shift when daylight saving time changes. An earlier start time runs as soon as the chat is available. No model is called while waiting for a future task. Actual runs can incur provider charges.

Use a dedicated chat with the fewest tools the task needs. Check its [approval policy](chat-and-voice.md#choose-who-approves-actions) before scheduling. A request for approval waits in the regular conversation while other chats continue. Dismissing the schedule dialog does not cancel work. Deleting a chat removes its inbox and pending deliveries. An external action that already reached another service cannot be recalled.

## Use the terminal

Find the chat ID with `tome chats`. Replace `CHAT` below with that ID. The first command schedules a daily check beginning at 14:00 UTC. The final command cancels the next occurrence and ends the series.

```sh
tome inbox CHAT --id morning --at 2027-01-04T14:00:00Z --every 1440 "Read the project notes and summarize changes"
tome inbox CHAT
tome inbox CHAT --id morning
tome inbox CHAT --id morning --cancel
```

To handle a new event now, run `tome inbox CHAT --id receipt-7 "Summarize receipt 7"`. Use one ID per event from the source. Retry an uncertain submission with the same ID and identical input. A new ID creates new work. Use `--json` for machine-readable output and `--port` for a non-default host port. Treat a successful submission as acceptance. Read the event to check the outcome.

## Connect a trusted source

Use a local process to check the sender’s identity and choose which events to forward. The process can run the CLI with an argument array or use the [authenticated local API](http-api.md). Keep the host session private. Never put untrusted text into a shell command, expose the owner API as a public webhook or give a sender unrestricted access to the agent.

All paths below start with `/api/channels/CHAT/inbox`. These operations are available on the host for owner conversations. Paired devices, guests and subagent conversations cannot schedule work here.

| Method and suffix        | Result                                                                                                                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST at the base path    | Submit JSON such as `{"id":"receipt-7","content":"Summarize receipt 7"}`. Returns HTTP 202 after saving, including an identical retry. Reusing an ID with changed details returns 409. |
| GET at the base path     | Up to 100 records. Pending tasks come first, newest requests first within each group.                                                                                                  |
| GET `/receipt-7`         | Current status, start time, repeat interval, attempt count, next check and most recent result.                                                                                         |
| POST `/receipt-7/cancel` | Cancel a queued event.                                                                                                                                                                 |
| POST `/receipt-7/retry`  | Retry a delayed or paused handoff. The equivalent CLI option is `--retry`.                                                                                                             |

IDs are unique per chat. Use up to 128 letters, digits, dots, underscores or hyphens and avoid a leading dot. For listing and submission the host omits result text. Read an individual event to get it. The host trims `content` and accepts up to 32,000 characters. Optional `at` is Unix time in milliseconds. Optional `everyMinutes` is an integer from 1 through 525600. Omit it for one run. Use `deliver: true` only after configuring a receiver.

The [inbox extension](../plugins/inbox/server/routes.ts) stores each request in the host database. Its single [worker](../plugins/inbox/server/inbox-worker.ts) starts with the host and sleeps with no scheduled checks when the queue is empty. Run one locked host for each database. If an acknowledgment is lost after admission, the runtime reuses the same submission. The worker reads that submission’s answer, even if another message has arrived. It never treats an unanswered run as a successful delivery.

If the agent is paused or the conversation has moved, an unstarted task stays queued on this host. You can cancel it while you decide what to do. The host checks again every five seconds. If the agent already accepted the task, the worker recovers its saved answer even when the profile has since paused.

To page through the list, start with `GET /api/channels/CHAT/inbox?cursor=`. The reply contains `jobs` and `next`. URL-encode each `next` value and pass it as `cursor` until `next` is `null`. Status changes can move a job between pages. Start at the first page again for the current order.

A row advances from `queued` through `admitting` and `running` to `done`. External delivery adds `delivering` and ends in `sent`. Successful repeating tasks return to `queued` with a new delivery ID and the next time. An unanswered run, a missing saved reply or a reply marked as failed or interrupted becomes `failed`. The reason appears in `result`. The host skips external delivery for these outcomes. A cancelled task remains `cancelled` so a duplicate request cannot recreate it. A temporary handoff failure retries after 1, 2, 4, 8, 16, 32 and 64 seconds. After eight failed attempts, `checkAt` is null. Open **Scheduled work**, check the setup and select **Retry**. For a task that is still queued, **Cancel** also remains available. For a model failure, inspect the conversation before submitting a new ID.

## Optional delivery to another service

Ordinary replies stay in the chat. To also send the final text of a specific task to a receiver you operate, prepare a private JSON file outside the workspace. Each entry binds one chat to one address. Use a fresh high-entropy secret of at least 32 characters, shared only with the receiver.

```json
[
	{
		"channel": "CHAT",
		"url": "https://example.com/tome/results",
		"secret": "REPLACE_WITH_A_PRIVATE_RANDOM_SECRET"
	}
]
```

1. Replace the example values. Restrict the file to the service account. On Linux and macOS use `chmod 600`.
2. Set `TOME_OUTBOX_FILE` to the absolute path before starting the host or enabling the background service. Restart after editing the file. Use HTTPS, or HTTP on 127.0.0.1 or [::1] for a local test. Redirects are refused.
3. Choose which requests to deliver, for example `tome inbox CHAT --id report-7 --deliver "Summarize the report"`. Neither the model nor an incoming request selects the destination. A change of address or secret blocks pending deliveries to the changed destination. Restore the original configuration before retrying.
4. Verify the lowercase hexadecimal HMAC-SHA256 in `x-tome-signature` over the exact request body using the shared secret. The POST body contains `channel`, event `id`, `deliveryId` and final text `result`. The receiver should save the result and the unique `Idempotency-Key` together before returning a 2xx status. Return success for a previously accepted key without repeating its effect.

The sender waits up to five seconds for the HTTP response. A successful status acknowledges delivery. A failure to discard the response body does not trigger another attempt. A lost response can cause another attempt with the same delivery ID. The receiver must deduplicate it. This mechanism does not connect to a mailbox or authorize a third-party account. The final answer can contain private information.

Run with `--without-apps inbox` to omit the service and its chat command. Existing rows remain on disk and resume when enabled again. Use a full [workspace copy or database backup](desktop-and-cli.md#move-or-back-up-a-workspace) for recovery. An exported transcript does not move the queue. Restoring an older database can replay events, so stop the old host and reconcile deliveries first.
