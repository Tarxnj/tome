# HTTP and Node API

`GET /api/agents` lists profiles and projects. Each record carries `kind`. `POST /api/agents` creates a profile and returns it with status 201. Send `name` (1–80 characters) and optionally `instructions` (up to 12,000), `avatarSeed` and `enabledTools`. New profiles start with delegation, subagents and A2A publication off. Use `PATCH /api/agents/:id` for model and tool policy changes.

Use `POST /api/projects` with `base` and optional `profileId` to choose the project’s starting settings and owner. To create a chat, send `{"profileId":"agent-tome","projectId":null}` to `POST /api/channels`. Replace `null` with a project ID for a project chat. A returned channel has `profileId` and a nullable `projectId`. The existing `agentId` field identifies the project or, in a personal chat, the profile. Callers using `agentId` instead of `projectId` can supply `profileId` for a project. Omitting it on a project selects the built-in profile. A paused or hidden profile or project prevents chat creation (HTTP 409), including requests that use only `agentId`.

On the authenticated `/ws/events?sequence=1` connection, `agents.updated` signals a profile, project or tool-access change. Read `GET /api/bootstrap` again and refresh open agent details, chat settings and file listings. A `settings.updated` event tells clients to refresh bootstrap data after workspace settings or model defaults change. A `skills.updated` event calls for fresh saved skills and any open project skill list. These events contain no instructions or credentials. After reconnecting, refresh your view before submitting work against it.

`GET /api/search?q=invoice&limit=15&profile=agent-tome` returns `messages` and optional `skills`. The owner may omit `profile` to search across profiles. The query is a literal substring of up to 512 characters. Searches of three or more characters also match common Latin accent variants. The server clamps the result limit to 1–50 per list. A message hit includes its channel, workspace, timestamp, snippet and role (`user`, `assistant`, `note` or `tool`). A hit for an individual message or tool result also includes a positive integer `entryId`. Use `GET /api/channels/:id/history?through=<entryId>` to read the page ending at that entry. The bound is inclusive. Check the last message’s `id` (`entry-<entryId>`) or `forkEntryId` for a tool result before highlighting it. An absent entry can yield a page of preceding messages. Notes and transferred groups omit `entryId`.

Skills expose the slug, title and summary. [Model recall](model-context.md#history-search) has a narrower scope.

The default server listens on `http://127.0.0.1:4188`. A normal browser session receives its token from the served page. Programmatic clients can use the authenticated Node instance's `token` in the `x-tome-token` header or as a bearer credential. Web clients can use the session cookie. Health and the agent card are public on the allowed local host. `GET /api/health` returns `ok`, `service` (`tome`), `version`, `browserAvailable` and `browserStatus`. The launcher uses this service label to detect a port conflict. Authentication still uses the local session. The session-token route is available in development mode. A host restart rotates the local session token. The event stream, Screen and Terminal reconnect automatically after a dropped connection or a failed socket opening. The browser closes a socket that takes more than 25 seconds to open. The first retry waits 400 ms. Further failures double the delay up to eight seconds. The desktop client requests a fresh session token from the same-origin app page. Closing a view cancels its pending retries. A paired phone reconnects with its own device cookie. The Workspace OAuth callback accepts the pending sign-in state.

`GET /api/bootstrap` returns workspace settings, available models, profiles, projects, chat summaries and pending approvals. The sidebar displays chats in batches. The response includes all summaries so you can search older chats, follow direct links and switch profiles.

Browsers handle compression automatically. A client can send `Accept-Encoding: gzip` for a smaller transfer or `Accept-Encoding: identity` for plain JSON. Omitting the header also returns plain JSON. If the client rejects both encodings, the host returns HTTP 406. The response is private and carries `Cache-Control: no-store`.

The web client checks typed replies against their response schemas, including replies with HTTP status 200. If it reports “Invalid response from tome.”, refresh the affected view and confirm the server and web client are on the same version. A write may already have completed. Check its result before sending it again.

Checking health never starts Chromium. The host can be healthy with `browserAvailable: false`. Use `browserStatus` to decide what to show.

| `browserStatus` | Meaning                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `missing`       | The host found no browser path.                                                                         |
| `unverified`    | A browser path exists but no live browser has been verified. Opening Screen starts a browser on demand. |
| `ready`         | A browser session has initialized and its control connection is open.                                   |
| `failed`        | Browser startup failed. The owner can retry from Screen.                                                |

Health and bootstrap report `ready` if any workspace has a working session. Otherwise a failed launch takes precedence over `unverified`. Computer status describes the current workspace only. `browserAvailable` is true only for `ready`. Use `browserStatus` to distinguish a missing browser from one that has yet to start.

[Host inbox API](background-tasks.md#connect-a-trusted-source) covers event IDs, scheduling, status, cancellation, retries and optional delivery at `/api/channels/CHAT/inbox`.

Send JSON with `Content-Type: application/json`. Backup files, attachments and screenshots return binary data. Invalid input normally returns 400, missing resources 404 and missing credentials 401. For precise request and return types, use the [web client](../web/src/lib/workspace-api.ts), [shared schemas](../src/contracts/index.ts), [HTTP handlers](../src/http/http-server.ts) and [computer routes](../plugins/computer/server/requests.ts).

## Guided session

`GET /api/session-guide?profile=PROFILE` returns `{"progress":null}` or the saved step, for example `{"progress":{"chat":"CHAT","stage":"review"}}`. The host and its paired devices use the same account. Other owners and profiles keep separate progress.

`PUT` on the same path takes `{"chat":"CHAT","stage":"review"}` after the first message. The chat must be a top-level conversation started by the user in that profile. Advance through `review`, `edit`, `history` and `return`. You can skip steps after `review`. A new guide begins at `review` in a newer chat. Send `done` to clear the matching guide. The response contains the stored progress, so an old step or a dismissal for another chat cannot move the guide backwards. The host never needs an unsent draft.

## Submit a message

After building the repository, run this example from the checkout in a trusted Node host. The workspace package returns the address and token. Configure a model connection before submitting work.

```ts
import { createTomeServer } from "@tome/server";

const app = await createTomeServer({ port: 0 });
const response = await fetch(new URL("/api/channels", app.url), {
	method: "POST",
	headers: { "content-type": "application/json", "x-tome-token": app.token },
	body: JSON.stringify({
		requestId: crypto.randomUUID(),
		agentId: "agent-tome",
		message: "Summarize the latest test results.",
	}),
});
if (!response.ok) throw new Error(await response.text());
const { channel, runId, submissionId } = await response.json();
console.log(channel.id, runId, submissionId);
```

Workspace search matches visible user and assistant text. Quotes, percent signs and underscores are literal search characters. Results are ordered newest first. [Search implementation](../plugins/workspace/server/search.ts)

The [chat request schemas](../plugins/chat/contract.ts) define the inputs for both the browser client and HTTP server. Omit `agentId` on creation to use the default agent. Creating a chat without a message, attachment or skill leaves it idle. The response includes `runId: null`. A follow-up must include message text, an attachment or a skill.

Both chat creation and follow-ups accept an optional `requestId` of 1 to 128 letters, digits, hyphens or underscores. Generate it once per intended send. If the reply is lost, retry the same body with the same ID. Reusing an accepted ID for different input returns HTTP 409. Without an ID, repeated posts are separate requests. A missing or unreadable attachment returns HTTP 400 before the model runs.

A new chat that specifies an unavailable provider or model returns HTTP 400 before reserving the opening request ID. You can correct that selection and try again. If the host already accepted the opening message, retrying the same request can recover the chat even after the provider disconnects. This lookup still checks the caller and request contents.

Set `delivery` to `steer` for the next step or `followUp` for after the current answer. The API defaults to `followUp`. The workspace sends an explicit choice. Its initial selection is **Steer now** while the agent is working. At a continuing tool boundary the workspace delivers all waiting corrections together. At the end of an answer it groups all remaining input into one new run in submission order. Each send keeps its own receipt and can be withdrawn independently until delivery.

Each accepted message returns a numeric `submissionId`. Poll `GET /api/channels/:id/submissions/:submissionId` with owner credentials to follow that message. Status is `running`, `approval` with pending `approvals` and `waiting` helper IDs, or `done` or `error` with `content`. A receipt from another channel returns HTTP 404. A request ID prevents duplicate submissions. External actions still depend on the receiving service for safe retries.

Poll `GET /api/channels/:id` to recover the current transcript and live state after reconnecting. Subsequent messages use `POST /api/channels/:id/messages` with `content`, optional `attachmentIds`, `skillSlug`, `provider`, `modelId`, `thinkingLevel` and a `delivery` of `followUp`, `steer` or `reject`. The last returns HTTP 409 when the conversation is busy. The submission receipt identifies the run. A queued message can have a null run ID. If a sidebar refresh fails after acceptance, the receipt can contain the previous channel summary. Refresh the channel instead of sending the message again. Keep the server running for active work, then call `await app.close()` when the host shuts down.

`GET /api/channels/:id/context` lists available [plugin resources](app-extensions.md#offer-context-in-chat) for an existing private local chat. Each [suggestion](../plugins/chat/context-mentions.ts) has `kind: "Extension"`, `source`, `id`, `name`, an opaque `revision` and `includesImage`. It contains no text or image payload. Insert the label returned by `mentionLabel` in `content`. For example, the item **Navigation colors** from **palette** inserts `Navigation colors (palette)`.

On `POST /api/channels/:id/messages`, include the selected objects in `mentions`. Add `start`, the zero-based UTF-16 offset of each label in the trimmed message. Use up to six non-overlapping selections in order. The host checks access and identity before accepting a new send. Remove or reselect a reference after a 403 or 409. A mismatched range or unsupported image returns 400. An oversized selection returns 413. Selected extension sources share a five-second window for lookup, reading and rechecking access. If that window expires, the host returns 504 before starting a turn. Retry the draft or remove the attachment. Typing the label alone sends plain text.

For a [selection in Notes](sharing.md#let-the-agent-help), use `{kind: "Passage", id, name, version, passage: {from, to}, start}`. Use the current document ID, normalized title and version. The half-open offsets count UTF-16 units in the document. The label is `Field guide (passage)` for a document named Field guide. Only an owner on a private local chat with `read_document` can attach a passage. On send the host follows unrelated edits and rejects a changed passage. The model gets the document title and current `read_document` arguments. Reading the text requires a separate tool call.

For [Attach view](sharing.md#ask-tome-about-a-drawing), send `{kind: "Board", id, name, version, region: {x, y, width, height}, start}`. A board named Signup uses the label `Signup (board)`. The host checks access, title and version before supplying `read_board` arguments. The region selects a view of a board the agent can already read. A changed drawing returns 409. Selecting the entire board with `@` instead sends [plugin context](app-extensions.md#offer-context-in-chat) with an image.

A message with `isToolAnswer: true` is the assistant entry that finished a request with a tool call. It is identified by its stored answer entry ID. This also applies when reading an earlier page or inherited history in a fork. Call IDs can recur in later requests.

When a request reaches a model deadline without a final assistant entry, the channel detail can include `modelTimeout`, the original step error string. This works even when the request is on an earlier page. It is absent during active work and from transfers. Check each submission’s status before sending another request.

By default, `GET /api/channels/:id` targets the latest 500 stored entries. The desktop and phone use `GET /api/channels/:id?history=page` to request a smaller first page of 80 entries. A stored entry can represent a tool result or an internal event, so the number of visible messages varies. When `earlierThrough` is present, request `GET /api/channels/:id/history?through=<earlierThrough>` with the same owner credentials. Use the positive integer exactly as returned, including when IDs skip numbers. Prepend the returned `messages` in their existing order. Repeat with the new `earlierThrough` until it is absent. An invalid position returns 400. Each page targets 80 stored entries. Page boundaries can move to keep a tool call and its results together. Incoming messages do not shift the cursor. Guest discussion links do not grant this endpoint.

Send `POST /api/channels/:id/fork` with `{}` to branch at the latest stored entry, including when the source chat is empty. Send `{ "atEntryId": 0 }` to start a branch before the first entry, or supply a positive `atEntryId` to branch at a stored entry. The host looks it up across the visible history, including entries older than the recent transcript. A branch at an assistant tool call includes its immediately following matching results. An entry outside the chat returns HTTP 400 without creating a branch. A paused or hidden assignment returns HTTP 409 even when the branch includes earlier messages.

Turns from a [transferred chat](machines.md#move-one-conversation) share one stored entry. Each has `isImported: true`. Only the final turn has a `forkEntryId`. Supply that value as `atEntryId` to include the whole group.

To retry after a lost response, send a `requestId` in the same format as for messages. Use the same device, chat and entry selection. The host returns the original branch, even if the source has gained messages or the host restarted. A different selection, device or permission set returns HTTP 409. A deleted branch returns HTTP 410. Each call without a request ID starts a new branch.

Use `readOnly: true` when posting a new chat to `/api/channels`. Chat details include `readOnly` and a fork inherits it. The terminal uses this option for inspection. Unknown, disabled or out-of-scope skills return HTTP 400. Use `skillSlug` and `content` to invoke a saved skill. The web message input resolves slash actions locally.

`GET /api/tools` returns `disabledExtensions`, `extensionTools` and an `agents` list with each visible agent’s `id`, saved `selected` tools and currently `available` tools for a regular chat. A paused agent or a project denied access to its assigned machine returns an empty available list while keeping its saved selection. Other agents remain available. Individual chat restrictions and approval rules still apply.

To withdraw your own waiting input, send `DELETE /api/channels/:id/submissions/:submissionId`. Success returns `{"ok":true}`, including a retry of a completed withdrawal. The host checks the saved message and its withdrawal receipt before committing them together. If either write fails or goes missing, both roll back and the input stays in the queue. If the response is lost, retry the same deletion. A different thread or sender returns 404. If the message has already left the queue, the request returns 409. Editing withdraws the old message and returns its contents to the input. An owner sees the original `requestId` on their own pending input when supplied. Generate a new ID when sending a revision, even if the text stays the same. Replaying the original request with its original ID does not enqueue a second copy.

### Find a chat

`GET /api/channels?q=50%25` finds the literal text `50%` in a chat name, summary, opening or latest message. An underscore also matches literally. Search ignores case and combining marks, so `ecole` matches `École`. The `waitingApproval` flag includes every pending request, even when the request is older than the latest 200 in the workspace list. Fetch the chat by ID for its full pending list.

### Follow helper work

`GET /api/subagents?channelId=<parent>` returns that chat’s 60 most recent assignments and all of its running helpers and pending approvals, newest first. Each assignment has the parent and child chat IDs. An active helper enters `waiting_approval` when its first pending request is saved and returns to `running` when the last one is decided or cancelled. The status and the approval change commit together. Open the child chat to read its messages and queue. For a workspace history across all chats, `GET /api/subagents` returns the 100 most recent assignments. That list can omit older running work. Use `activeSubagents` from `GET /api/bootstrap` for the active list.

### Change chat settings

`PATCH /api/channels/:id` saves model and thinking preferences before applying them to the session. A 503 from this step means the settings were saved but could not be applied immediately. Retry the same patch. A new message also applies the saved configuration.

Send `{ "archived": true, "ifUpdatedAt": "<updatedAt from the chat>" }` on its own to the same route. Use `false` to restore. The host returns the updated channel and sends `channel.updated` to connected clients. An absent `archived` means the chat is visible. A stale timestamp or an attempt to archive a working chat or a chat with pending approvals returns 409. Fetch current state before trying again.

### Compact a conversation

To summarize a chat, send `POST /api/channels/:id/compact` with `{}` or `{"instructions":"Keep launch dates."}`. Instructions may contain up to 2,000 characters. Check the returned `status` (`compacted`, `queued`, `skipped` or `failed`) and any `error` before reporting success.

While a summary is in progress, `GET /api/channels/:id` includes `compaction` with a `mode` of `manual`, `blocking` or `background`. The host adds `runId` when the workflow starts. This ID is independent of `streaming.runId`. When a summary needs a retry, `compaction.retryAt` gives the next attempt time in Unix milliseconds. A second manual request during compaction returns HTTP 409. During manual compaction a new owner message also returns HTTP 409. An accepted message can still be retried with the same request ID to retrieve its receipt.

To cancel a manual summary, send `DELETE /api/channels/:id/compact?runId=<id>` with the URL-encoded `compaction.runId` that the owner saw. A missing ID returns HTTP 400. An automatic, expired or mismatched run returns HTTP 409. Success returns `{"ok":true}`. The original request reports `failed` with `cancelled: true` and the cancellation reason in `error`.

### Stop a displayed run

As the owner, URL-encode the displayed `streaming.runId` and send `POST /api/channels/:id/stop?runId=<id>`. A stale ID returns HTTP 200 and leaves the current run alone. Omitting `runId` selects the current run when the host handles the request.

A guest with stop permission URL-encodes `work.runId` from the discussion response for `POST /api/share/:id/stop?runId=<id>`. During active work, a missing or stale ID returns 409. A status-only guest receives no run ID. Refresh the channel or discussion afterward to check for a new turn.

A failed stop blocks deletion of the chat or its agent. The host still attempts to stop the other helpers and their parent. Refresh the chat before retrying deletion. When a project or profile is deleted, the host emits `channel.deleted` for each removed chat and then `agents.updated`. This also closes the affected previews. See [chat deletion](security.md#chat-deletion) for data retention.

## Devices

Each record in `GET /api/devices` includes `administration`, initially false. On the local listener, `PATCH /api/devices/:id` with `{"administration":true}` or `{"administration":false}` updates that confirmed phone. The response is `{"ok":true}`. A missing, expired or unconfirmed device returns `409`. A paired device cannot change the grant. `GET /api/bootstrap` on the phone includes the current flag. A change invalidates held object connections and refreshes workspace controls. [Workspace administration](phone.md#grant-workspace-administration) below means the local owner or a paired phone with this grant.

A paired phone rechecks `GET /api/device-session` when reconnecting to live updates. An expired or revoked device receives `401` with `WWW-Authenticate: TomeDevice`. This sends the phone back to pairing. A network failure or a gateway login challenge keeps the workspace open for another attempt.

The local desktop can call `GET /api/devices/programs` to check for the `tailscale` and `cloudflared` executables. The response has one boolean per program. It neither starts a connection nor verifies account status. The route is unavailable on the paired phone listener.

The desktop uses `GET /api/devices` for the phone origin, active `pairingExpiresAt` and device list with notification flags. When tome Tunnel is configured, `relayConnected` reports whether the host has an active control connection to the gateway. Other setups omit that field. Device pairing, public DNS and listener health are separate checks. The response omits pairing and tunnel secrets. `POST /api/devices/pair` returns an eight-digit code and its expiry when phone access is configured. Pass that URL-encoded timestamp in `DELETE /api/devices/pair?expiresAt=…` to cancel it. `DELETE /api/devices/:id` revokes a device even when the phone listener is disabled. The device listener accepts a same-origin form at `POST /pair`. On success it sets a secure HTTP-only device cookie. A paired device uses `GET /api/device-session` for notification settings, `POST` or `DELETE /api/device-session/notifications` for its browser subscription, and `DELETE /api/device-session` to unpair. The phone uses the same conversation and approval routes as the desktop. [Private HTTPS setup](phone.md)

On a private host, `POST /api/devices/pair?method=link` returns `{link, expiresAt}`. The ten-minute link opens `/pair-device` with an opaque value in the URL fragment. The page removes the fragment and submits the value as `token` with a device `name` to `POST /pair` on confirmation. This replaces the previous pairing code or link. Use the same cancellation endpoint for either. A temporary address only accepts code pairing.

On `GET /api/devices`, a device with `pending: true` has redeemed a code or link and has five minutes to return the cookie. List it separately from paired devices and allow revocation. Older responses without the flag represent confirmed devices. A repeat `POST /pair` with a valid session returns a 303 redirect to `/` without issuing a cookie or consuming a code.

When the host permits private invitations, `GET /api/devices` includes `privateSharing: true`. When there is no explicit phone route, `GET /api/devices` includes `tailscale.status` (`off`, `connecting`, `connected` or `unavailable`), an optional setup `message` and the `sharing` flag when connected. On an unavailable connection, `tailscale.setup` can identify the next step (`install`, `service`, `login`, `stopped`, `starting`, `device`, `operator` or `disconnect`). `service` means the command cannot reach the local Tailscale service. `operator` means the command reports a local permission failure and asks for operator access. On Linux, `tailscale.linuxSetup` identifies an available system prompt (`prompt`) or a command the user can run (`terminal`). Omit Linux actions if absent. Only show **Disconnect Tailscale** when connected or when `tailscale.saved` is true. When `setup` is `disconnect`, the listener is stopped but the saved address could not be removed. Offer disconnect again. Automatic retries stay off until the host restarts. If Serve needs authorization, the host may return `tailscale.approvalUrl` for the network owner. The host accepts only a Tailscale Serve approval link at `https://login.tailscale.com/f/serve` with a single node ID.

The local host accepts `POST /api/devices/tailscale` with exactly one boolean field. Send `{"enabled":true}` to connect, retry or recheck an existing connection, `{"enabled":false}` to disconnect, or `{"sharing":true}` and `{"sharing":false}` to enable or pause guest access. Inspect the returned status. Setup failures return `unavailable` with a message. The host returns 409 for a conflicting configured route or a sharing change while disconnected. A paired client receives 403. On a paired phone use a fresh `GET /api/device-session` to verify reachability.

Send `{"requestOperator":true}` to the same endpoint only after the owner chooses **Allow and connect**. This action requires a loopback request, `status: "unavailable"`, `setup: "operator"` and `linuxSetup: "prompt"`. The host rejects other states with 409. It accepts no account, password, executable or extra fields. The system authenticates the owner. After approval the host retries Serve. If authorization is dismissed, show the returned setup guidance. Never send this action as an automatic retry.

For a configured gateway, `GET /api/devices` also returns `tunnel.gateway`, `tunnel.status` (`invitation`, `connecting`, `connected` or `reconnecting`) and the host TLS `certificateExpiresAt` when available. On the local desktop, `POST /api/devices/tunnel` accepts `{"action":"enroll","invitation":"<private link>"}` or `{"action":"reconnect"}`. It returns the current tunnel settings. A request with a wrong origin or expired invitation fails with 400. Missing configuration, duplicate enrollment or another setup in progress returns 409. The host checks the grant file’s parent folder before redeeming an invitation. If that check returns 409, make sure the folder exists and is writable, then retry while the invitation is valid. The phone listener rejects management requests with 403. Never log invitation bodies.

### Workspace owners

The local host administrator manages `/api/device-owners`. The API is unavailable in temporary phone mode. A paired phone and a separate owner session cannot manage owners.

| Method and suffix              | Request and effect                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET`                          | Returns `{origin, owners}`. Each owner has `id`, `name`, `workspace`, `createdAt`, `enabled` and `running`. No keys are listed. |
| `POST`                         | `{name, trusted: true, workspace?}` returns `{id, key}` once. Names are unique, up to 60 characters.                            |
| `POST /:id/rotate`             | `{trusted: true, workspace?}` ends existing sessions and returns a replacement key, restoring access if paused.                 |
| `DELETE /:id`                  | Ends this person’s sessions and stops a separate workspace. Data stays on disk.                                                 |
| `GET /:id/sessions`            | Returns `{devices}` with active and unconfirmed sessions.                                                                       |
| `DELETE /:id/sessions/:device` | Ends the selected session, including its WebSockets.                                                                            |

Use `workspace: "separate"` (default) to create a personal workspace. Set `workspace: "shared"` to grant owner access to the current workspace. Replacing the key requires the same workspace choice. A mismatch returns 409. A shared workspace runs with the host. Its owner sessions also appear in the main device list.

At the private HTTPS address, `POST /owner-login` accepts form fields `key` and `name` (device label). The origin must match. Success sets a Secure, HttpOnly, SameSite=Strict device cookie and redirects to `/`. Each sign-in uses the selected workspace’s paired-device API. `GET /api/device-session` includes `owner` for both kinds of named account. `DELETE /api/device-session` signs this browser out. See [workspace owners](phone.md#give-a-trusted-person-owner-access).

## Owner machines

The local owner session can use `GET /api/devices/network` when `GET /api/devices` reports `tunnel.machines`. The response lists `machines`, `pending` transfers and, when chat sync is available, `history` links. Each entry identifies a peer by hostname (`id`) and current enrollment (`accessId`). Its `online`, `read`, `reply`, `available`, `imports` and `busy` describe the remote host’s current response to this computer. Without task access, `available` is false and `busy` is zero. The local `grants` and `revision` describe what that peer may do here. The phone session cannot use these management routes.

The local owner can [link sign-outs](phone.md#link-sign-outs) with `POST /api/devices/sign-outs`. Send exactly the fields for one action. Copy `machine` and `accessId` from the current directory. The device ID is local to the receiving server.

| Action   | Additional fields                     | Result                                                                          |
| -------- | ------------------------------------- | ------------------------------------------------------------------------------- |
| `offer`  | `machine`, `accessId`, `device`       | A ten-minute offer with `id`, device `label` and `expires` in Unix milliseconds |
| `offers` | `machine`, `accessId`                 | `offers` addressed to this enrollment                                           |
| `accept` | `machine`, `accessId`, `device`, `id` | Confirms this link and returns `{"ok":true}`                                    |
| `cancel` | `id`                                  | Withdraws a pending local offer                                                 |
| `retry`  | None                                  | Retries delivery and returns a `pending` count                                  |

`GET /api/devices` includes optional `signOutLinks`. Each record has `id`, `session` (local device ID), `address`, `state` (`offered`, `joining`, `linked` or `ending`) and `expires` (number or null). A missing link or changed enrollment returns `409` on setup. If the peer is unreachable, a linked phone receives `503` without losing its cookie. `DELETE /api/device-session` still signs out locally. The owner can use `DELETE /api/devices/:id`. An unacknowledged remote sign-out survives restart.

Send a JSON object with `action` and `machine` to `POST /api/devices/network`. Use the hostname returned by the directory. For a named target, pass its current `accessId` with `browse`, `read`, `reply`, `run`, `history` or `move` to prevent delivery to a replacement enrollment. Automatic placement checks the enrollment it selected. A resumed move always checks the saved destination.

For [idle chat sync](machines.md#sync-idle-chats), send `{ action: "history", machine, accessId, op }`. Use the following fields in [the operation](../plugins/devices/contract.ts). Each computer must allow the chat and replies before linking. No operation starts an agent.

| Operation kind | Other fields                                                                  | Result                                                                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `empty`        | `title`, `requestId`                                                          | Creates a blank local chat and returns its `id`. Retry with the same ID and fields.                                                                                                                                               |
| `offer`        | Local chat `id`                                                               | Returns the local link `id` and makes the offer visible to that enrollment.                                                                                                                                                       |
| `link`         | Local chat `id`, remote chat ID in `remote`, remote `historyOffer` in `offer` | Returns a local link `id` after the first exchange. Refresh the directory after an interrupted request.                                                                                                                           |
| `inspect`      | Link `id`, optional earlier version ID in `earlier`                           | Returns `versions` with IDs, origin flag `local`, `current` status and timestamp `at`. The origin and time describe the last change to the text. Only current versions and the requested earlier version include message `turns`. |
| `sync`         | Link `id`                                                                     | Exchanges missing revisions. A successful exchange can still leave two versions to review.                                                                                                                                        |
| `choose`       | Link `id`, all current version IDs in `expected`, chosen ID in `keep`         | Continues the selection. HTTP 409 requires a fresh inspection.                                                                                                                                                                    |
| `stop`         | Link `id`                                                                     | Cancels an offer or removes the local link and its saved alternatives. Confirm first. Both current chats stay intact.                                                                                                             |

The last three operations return `{"ok":true}` on success. The directory reports `conflict` and `paused` for each link. A successful sync updates the local view through `channel.synced` when it adds messages.

For `run` and `reply`, include a unique `requestId` of 1–128 ASCII letters, digits, hyphens or underscores. After a lost response, retry with the same body. The host keeps the original machine and enrollment even with `auto`. Reusing the ID for different work returns HTTP 409. The receiving host checks the current permissions. Without an ID, every submission is a separate request.

| Action   | Other fields                                   | Result                                                                                                                                             |
| -------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access` | `accessId`, `revision`, `grants`               | Replace local permissions for the peer. Returns `{"ok":true}`.                                                                                     |
| `browse` | None                                           | Permitted user thread IDs, titles and activity                                                                                                     |
| `read`   | `id`, optional `before` from the previous page | Up to 100 text messages, stream excerpt, status and an optional earlier cursor                                                                     |
| `run`    | `content`, up to 16,000 characters             | Machine and new thread ID. Only this action accepts `auto`.                                                                                        |
| `reply`  | `id` and `content`                             | Machine and existing thread ID                                                                                                                     |
| `review` | Local `id`                                     | Message count (`messages`), chat text, branch, commit, `staged`, `unstaged` and new paths (`files`), upload names and sizes, total size and digest |
| `move`   | Local `id` and reviewed `digest`               | Destination ID. Retry the same pending transfer after a lost receipt.                                                                              |

For `read`, omit `before` for the latest page and a live `stream` excerpt. Pass the returned `before` unchanged for the preceding page until the field is absent. Pages exclude the cursor message, summaries, empty entries and failed or aborted replies.

The local channel and remote `browse` and `read` records use `movedTo` for the destination. Once a move starts, the source stops accepting messages. If `movePending` is true, the source still needs a receipt. Retry the saved transfer from the original host or wait for its pending request to finish before treating the move as complete.

For `access`, echo the latest `accessId` and `revision`. Start with revision zero for an unsaved rule. A stale edit or changed enrollment returns 409. Fetch again before retrying. Supply all four fields of `grants`, for example `{"chats":["chat-id"],"reply":false,"run":false,"imports":false}`. Use an empty list to clear selected chats, up to 256 distinct user chat IDs or `"all"` for every user chat. Task and import permissions include reading chats the peer created that way. Replies require a source of readable chats. The optional `grants.projects` field maps up to 256 agent or project IDs to `"allow"` or `"block"`. Include the whole map on each save. A parent grant can supply read access without a chat list. A block anywhere on the path overrides all sources of read and reply access. Project rules do not change `run` or `imports`. Clear the four permissions and omit the map to revoke access.

The trusted gateway alone uses `POST /api/network/incoming` on the phone listener with proof of the calling enrollment. The receiving host looks up its permissions on each request. Browser origins, regular grants, job tokens and device cookies do not grant machine access. See [linking and transfer limits](machines.md).

## Invitation management

Use `/api/channels/:channel/sharing/management` as an owner. Delegated guests use `/api/share/:member/management` in their authenticated session. For another shared discussion insert `/in/:channel` before `/management`. Use the invitation’s HTTPS origin. Every operation checks current permissions for the target.

- `GET` returns `SharingManagement`. Each role’s `allowed` contains indices into `targets`. The owner’s `invitations` can also include an item missing from `targets` while its link or guest sessions remain active. The owner can close or withdraw that invitation. Delegated guests see only their own actions. By default they see only their own links and no roster. Owners and named link managers also see active links from other chats at the exact workspace or project scope they manage. These entries carry `otherChat: true` without the chat ID. Withdrawing another person’s link still requires authority for the role and any group permissions.
- `POST /invitations` accepts `{"name":"Guests","role":"viewer","accessRole":"participant","target":{"scope":"conversation"},"expiresInMs":86400000,"sessionLifetimeMs":604800000,"maxUses":5}`. Lifetime values range from one minute to 30 days, uses from 1 to 1,000. The more specific `accessRole` takes priority. For group enrollment include `group` with the group ID. The response includes the secret just once in `url`. For reusable links the guest sends `{token,name}` to the regular join endpoint and opens the returned `path` in the same browser.
- `DELETE /invitations/:id` accepts `{"removeAccess":false}` to stop new joins or `true` to withdraw grants from this link.
- `POST /groups` accepts `{name,target,members}`. To edit, `PUT /groups/:id` with the current `expected` revision too. Expired guests are omitted from `members`. `DELETE /groups/:id` removes a group, closes its links and releases unclaimed invitations.
- `GET /access/:member` returns an owner-only explanation of effective access in this chat. The response includes `discussion` (`none`, `read` or `post`), `edits` for editing eligible shared items, optional `editableItems` for item-level exceptions, `manage`, `steer`, `joined` and `sources` with scope, kind, role and optional group label. Add `?scope=resource&extension=reports&id=brief` to check `item` (`none`, `read` or `edit`). Item-only invitations default to the linked item. A role assignment alone does not establish effective access. A delegated guest cannot request this view.
- `PUT /roles` accepts `{subject:{kind:"member"|"group",id},target,role}`. Select a registered role, `blocked` or `remove`. The last option removes the manual assignment only.

Only the owner can include `"delegation":{"groups":true,"links":false}` on a direct member assignment of `"role":"admin"`. Send both booleans. Omitting the object clears both permissions on that assignment. They apply to the exact target. The host rechecks the current scope, assignment and permission limits on every change.

With `groups`, the response includes `groupTargets` indices into `targets`. Use joined `members` with the matching `target`. The guest can create or edit visible groups and assign or remove group roles within their own permissions. A group with an open invitation has `canDelete:false`. The owner retains control of individual roles, blocks and enrollment by link. With `links`, the guest can also close or withdraw other people’s invitations that grant only permissions they could share, including any group role.

Use `{scope:"workspace"|"project"|"conversation"}` or `{scope:"resource",extension,id}` as the target. The [sharing guide](sharing.md#manage-invitations) explains inheritance.

## Discussion access

On the local owner connection, `POST /api/devices/guest-links` starts a temporary guest listener and `DELETE /api/devices/guest-links` closes it and revokes temporary memberships. Both return `{ "enabled": boolean }`. A paired device receives 403. A second start returns 409. An unavailable tunnel returns 503. `GET /api/devices` includes `guestLinks: true` while active.

`GET /api/channels/:channel/sharing` reports `guestLinks` as `"optional"` when both routes are active or `"only"` for a temporary route alone. When the field is absent, temporary invitations are unavailable. Use `POST /api/channels/:channel/sharing?online=1` for a temporary invitation. Omit the query for a private invitation. A disabled route cannot silently switch to the other transport. [Guest access](sharing.md#invite-a-guest-without-a-vpn)
The owner can call `GET /api/channels/:channel/sharing/presence` to read other participants’ presence and receipts without reporting their own presence or marking a post as seen.

Use `POST /api/channels/:channel/sharing/presence` as the owner, or `POST /api/share/:member/presence` as a guest. For another permitted discussion insert `/in/:channelId` before `/presence` on the guest route. Send `{"through":0}` to check in, or the numeric ID of the last visible shared post. A post from another discussion is rejected. The result is an array of other participants with `name`, `online` and their highest acknowledged `through`. [Presence and read receipts](sharing.md#presence-and-read-receipts)

An individual file or extension resource grant can target an invitation with inherited access to this discussion. Its scope stays in this discussion. History and task controls remain specific to the original invitation.

The [shared types](../plugins/sharing/contract.ts) define bodies and results. The [routes](../plugins/sharing/server/discussions.ts) separate owner actions from guest requests. A host with sharing enabled adds `discussions` to the owner bootstrap, keyed by chat ID. A `discussion.updated` event tells owner clients to refresh after a change.

| Owner route under `/api/channels/:channelId/sharing`                                | Action                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`                                                                               | Read project limits, active members, files and up to 100 posts                                                                                                                                 |
| `POST`                                                                              | Send `{"name":"Maya","role":"viewer"}`. The response contains a one-use `url`                                                                                                                  |
| `PUT /workspace`                                                                    | Replace the workspace limits. Use the same body as `PUT /project`.                                                                                                                             |
| `PUT /project`                                                                      | Set the complete policy for the chat's project with `{"posting":true,"history":true,"downloads":false,"stop":false}`. Returns `{"ok":true}`.                                                   |
| `PUT /conversation`                                                                 | Replace this chat’s limits. Use the same body as `PUT /project`.                                                                                                                               |
| `PATCH /workspace`, `PATCH /project` or `PATCH /conversation`                       | Change one limit, for example `{"downloads":false}`. Other limits stay in place.                                                                                                               |
| `PATCH /members/:id`                                                                | Send a `role` of `collaborator` or `viewer`. Optional `control` is `none`, `status` or `stop`. Optional `history` is `none`, `answers` or `conversation`. Omission resets each grant to `none` |
| `PUT /members/:id/files/:attachmentId` or `DELETE /members/:id/files/:attachmentId` | PUT accepts `{"access":"read"}`, an empty body for read access, or `{"access":"blocked"}`. DELETE clears the override. The owner sees individual IDs under `members` and `blocked`.            |
| `PUT /members/:id/session`                                                          | Set steering or live preview access for one joined member of this chat. [Request bodies](#steering-and-live-preview)                                                                           |
| `DELETE /members/:id`                                                               | Revoke this invitation or session                                                                                                                                                              |
| `POST /messages`                                                                    | Append a plain-text post as the owner                                                                                                                                                          |

For each set of limits, `PATCH` requires exactly one boolean and `PUT` requires all four. Extra fields or the wrong number of fields return 400. For concurrent edits to the same limit, the last saved value wins.

For `PATCH /members/:id`, use `expected` to detect conflicting edits. Include the previous `role`, `control` and `history` together. For example, to add task status access, send `{"role":"collaborator","control":"status","history":"none","expected":{"role":"collaborator","control":"none","history":"none"}}`. A mismatch returns 409 without saving. Fetch the current settings before retrying. A missing or expired member returns 404. Omitting `expected` skips the comparison.

`GET` includes `workspace`, `project` and `conversation` for editable local settings, `effective` for the intersection with inherited limits, and each member’s grants. A guest sees only what both the effective limits and their individual grants allow. See [Project limits](sharing.md#project-limits).

Guest URLs use `/share/:id#token` on the configured HTTPS origin. The guest page removes the fragment and asks the browser user to accept. Guest mutations require the configured origin.

To follow a discussion, retain the `ETag` from its last `GET` and send it back as `If-None-Match`. An unchanged feed returns `304` with no body. With `Prefer: wait=3` the host can hold an unchanged read for up to three seconds. It accepts whole seconds from 1 to 3 and echoes a supported preference in `Preference-Applied` on the feed. No database transaction stays open during the wait. Events trigger a new check of the guest’s access and authorized content. Revocation returns `401`. Each browser session has its own tags. Do not reuse a tag across invitations or store the feed in a shared cache.

| Guest route under `/api/share/:id` | Action                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /join`                       | Send `{"token":"<fragment>"}` to exchange an invitation for an HTTP-only cookie                                                                                                      |
| `GET`                              | Receive `name`, `role` and `posts`. A history grant adds `history` and `messages` with a session-specific `id`, `role` and `content`. A control grant adds `work: {active, canStop}` |
| `GET /files/:attachmentId`         | Download a granted file. The guest feed lists only permitted IDs and filenames.                                                                                                      |
| `POST /agent`                      | Submit a named message with a steering grant                                                                                                                                         |
| `POST /agent/withdraw`             | Withdraw your waiting request by nonce with a steering grant                                                                                                                         |
| `GET /preview/:previewId`          | Read the current preview frame. Pass `?version=N` to skip the image if it is unchanged                                                                                               |
| `POST /preview/:previewId`         | Interact with the shared preview when access is `edit`                                                                                                                               |
| `POST /stop?runId=<id>`            | With a `stop` grant, [stop the displayed run](#stop-a-displayed-run).                                                                                                                |
| `POST /messages`                   | Append a post with a collaborator session                                                                                                                                            |

Replace the guest view on `200`, keep it on `304` and clear it on `401`. If `401` came from `/in/:channelId`, check the original invitation separately. Discard the tag when leaving the session. Do not persist these responses.

Both discussion `POST /messages` routes accept `{"nonce":"91add23d-203e-4b96-9533-fe17ec61eb52","body":"Check the tax."}`. Generate a fresh nonce for each new message and reuse it for retries. Limits are 16–64 URL-safe nonce characters and 6,000 characters of text. A missing parent or a cycle in the project chain suspends access to the affected discussion. Invalid grants return 401, a role violation returns 403 and a reused nonce with different text returns 409. Once a guest has posted 1,000 times in a discussion, new posts return 429. An exact retry of a previous post still succeeds while the guest has permission to post. [Invitation lifecycle](sharing.md)

### Steering and live preview

Owner `GET /api/channels/:channelId/sharing` includes a local `previewId` while an app is running. The optional `lastGuestRequest` field identifies the most recent accepted guest input by `name` and `delivery`. Direct members have `joined`, `online`, `blocked`, `steer` and optional `preview` fields. The saved `role` stays separate from `effectiveRole`, which accounts for viewer rules and posting limits. A `blocked` member cannot participate. Use `effectiveRole` and the returned `effective` limits when displaying saved grants. The response lists inherited members separately as `inheritedMembers`. They cannot receive these session grants.

Send one change per `PUT /api/channels/:channelId/sharing/members/:id/session`. Success returns `{"ok":true}`. Other methods on this path return 404 and leave the membership unchanged. To remove a member, send `DELETE /api/channels/:channelId/sharing/members/:id`.

- `{"steer":true}` allows sending, steering and queueing. Use `false` to revoke. Granting requires a joined collaborator, history set to `answers` or `conversation`, and effective posting and history access. Changing the member to a viewer or clearing their history grant clears steering.
- `{"previewId":"<current launch UUID>","preview":"read"}` allows watching. Use `edit` for interaction or `none` to revoke it. The history limit must allow sharing. Interaction also requires effective collaborator access. Changing the member’s saved role to `viewer` reduces `edit` to `read`. Grant `edit` again after restoring the role. A changed launch ID or unclaimed invitation returns 409. An ineligible grant returns 403.

Guest `GET /api/share/:id` includes `canSteer: true` and task activity when the member can send requests. It includes `preview: {id, access}` for the current shared app. These fields disappear when access ends. A stop grant remains separate. These grants work only under the original invitation, never on `/in/:channelId`.

- `POST /api/share/:id/agent` accepts `{"nonce":"team-request-0001","body":"Use the new title.","delivery":"steer"}`. Choose `steer` to interrupt at the next opportunity or `followUp` to queue when busy. Either can start an idle conversation. The text and nonce limits match a post. Retry with the same nonce, text and delivery. A changed request with the same nonce returns HTTP 409. Success means the host accepted the request. It can still be waiting. Follow its progress in the shared chat. The host supplies the name. Where user messages are shared, the entry includes `guest: {name, delivery}`.
- A guest with steering access can see their own waiting requests as `messageQueue` in the discussion response. Each item has `nonce`, `body` and `delivery`. Send `POST /api/share/:id/agent/withdraw` with `{"nonce":"team-request-0001"}` to withdraw one. The host checks the guest session and steering grant inside the withdrawal transaction. Use a fresh nonce for a revised request.
- `GET /api/share/:id/preview/:previewId` returns `title`, `version`, `width`, `height`, an empty `error` and a base64 JPEG in `image`. The field can be empty while the first frame loads or when the frame is unchanged. `POST` accepts the [pointer and keyboard inputs](../plugins/preview/contract.ts) `click`, `scroll`, `key` and `text`. The guest has no server, port, reload or resize controls. A stopped preview cannot be reopened with its earlier grant.

### Extension resources

The owner response lists each item's extension, ID, title, kind, editable flag and individual grants. `PUT /api/channels/:channel/sharing/members/:member/resources/:extension/:id` accepts `{"access":"read"}`, `{"access":"edit"}` or `{"access":"blocked"}`. A block overrides a discussion grant. DELETE removes the individual rule, including a block. An existing discussion grant can apply again.

For an item with named actions, use `{"access":"edit","actions":["increment"]}` to restrict one collaborator. Pass 1 to 64 distinct IDs from the item's `actions` list. Omitting `actions` on an edit grant allows all current and future actions within the other sharing limits. The owner's `actionGrants` maps restricted member IDs to their lists. The guest discussion feed and the item response include only permitted actions. An open item refreshes its buttons on the next feed update. The server rechecks each write immediately. Requesting a disallowed action returns 403. A stale revision returns 409.

`GET /api/share/:member/resources/:extension/:id` checks the current guest session, discussion, item and inherited limits. For another discussion insert `/in/:channel` immediately after `:member`.

| Kind              | GET                                                             | PUT                                                               |
| ----------------- | --------------------------------------------------------------- | ----------------------------------------------------------------- |
| `text` or omitted | `text`, `revision` and effective `access`                       | Supply `text` up to 65,536 characters and the last `revision`.    |
| `json`            | The same fields with serialized JSON in `text`                  | The host validates `text` against the extension's TypeBox schema. |
| `download`        | Attachment bytes with `application/octet-stream` and a filename | Unavailable.                                                      |

When an item declares actions, an editor sees `actions` as a list of `{ id, label }` pairs. Send `{"action":"increment","revision":"…"}` with the last revision in place of the ellipsis. A raw text replacement returns 403 for these items. Combining `action` and `text` returns 400. An unknown action returns 404. The owner’s item list also includes the action names. Read-only guests receive no actions.

Invalid edits return 400. Read-only text and record edits return 403. A missing grant, blocked item, disabled extension or disallowed download returns 404. A stale edit returns 409. [Extension contract and example](app-extensions.md#share-a-resource)

## Remote task control

An owner sends `POST /api/a2a/peers/:id/tasks` with `{"action":"send","task":"Read the project brief."}`, `{"action":"status","taskId":"…"}` or `{"action":"cancel","taskId":"…"}`. Results contain `peerName`, `state`, `output` and an optional `taskId`. Read the task status from `state`. When a peer has sent no text or artifact, `output` is an empty string. The text limit is 8,000 characters. A disabled or disconnected peer returns 409. Add `"watch":true` to a send request to return the first available state. Use status requests for follow-up. With a compatible peer, `activity` lists up to 40 tool names and states. It omits arguments and results.

For a [chat copy](subagents-and-a2a.md#copy-a-chat-to-another-host), first read `GET /api/channels/:id/handoff`. Show the owner the returned `text` and check `readOnly`. Send `{"action":"copy","channelId":"…","digest":"…","agentId":"…"}` to the peer tasks route with the reviewed digest. Specify an exposed agent when the peer has several. Busy chats and changed reviews return 409. On success `state` is `copied` and `taskId` is the new chat ID on the receiver. The owner opens it locally. The peer cannot poll this private chat as a task.

The optional HTTPS receiver accepts bearer-authenticated `GET /.well-known/agent-card.json` and `POST /api/a2a`. The advertised endpoint uses the configured origin. Its credential does not authenticate owner APIs. [Remote setup](subagents-and-a2a.md#send-a-task-from-the-app)

## Discussion access rules

Under `/api/channels/:id/sharing`, owner reads include `people`, `rules` and `audience`. Both writes below use the [sharing schemas](../plugins/sharing/contract.ts).

- Each project rule in the owner’s sharing response includes `sourceProject` with its `id` and `name`. Change an inherited rule in a chat belonging to that project.
- `PUT /access` sets a conversation, project or workspace rule. Example body — `{ "scope": "project", "members": ["<invitation UUID>"], "group": "Design", "role": "viewer" }`. Use `editor`, `viewer`, `blocked` or `remove`. Supply a group name when selecting multiple invitations. Blocks win. A viewer rule also limits the original invitation. Removing a rule restores any other applicable grants.
- `PUT /audience` sets a resource’s discussion-wide access. Send `extension`, `id` and `access`. Files use `extension: "file"` and allow `read` or `private`. Writable extension items also allow `edit`. Private removes the broad grant.

Guests use their existing invitation cookie at `/api/share/:id/in/:channelId` and its discussion subroutes. The host checks current scope, role, limits and item grants again on every request.

## Chat files

`GET /api/channels/:id/preview` returns `null` or the newest `{ filename, revision, attachmentId?, entry? }`. The `preview.updated` event supplies the channel ID, relative path, revision and optional attachment ID. Paths and `entry` use forward slashes on every host. An open preview applies that revision directly and cancels any older metadata request. Fetch the current metadata when opening a chat or reconnecting. Request `GET /api/channels/:id/preview/:revision` for HTML `{ text }` or PDF bytes. Add `?download=1` for original bytes. The host rejects changed, linked, non-regular, unavailable or out-of-workspace drafts with 404. A supported but unreadable document can return 422. Refresh the metadata before retrying. These routes require the `preview` service. The latest pointers expire on host restart or eviction. Shared files use attachment IDs for persistence.

`GET /api/attachments/:id/preview` returns `{"text":"…"}` for supported text files. Use `GET /api/attachments/:id` for original bytes. The host serves PNG, JPEG, GIF, WebP, AVIF and BMP inline. Other media types download as attachments. AVIF and BMP contribute metadata to model input.

`GET /api/attachments?q=budget` returns up to 100 recent matching chat files. Add `origin=artifact` or `origin=upload` to filter before the limit. Entries without a recorded source use `unknown` and appear in the unfiltered list. Omit `q` for recent files across all conversations. Each result includes the chat ID and title, file ID, filename, type, size, modality, creation time and authenticated download URL. Unlinked uploads and local disk paths stay out of the list. `POST /api/attachments` accepts a standard padded base64 upload and an optional chat ID. The host returns 400 for malformed encoding and 413 when the decoded file exceeds 20 MiB. If the metadata transaction fails, the host attempts to remove the unregistered copy. Downloads provide a UTF-8 filename and an ASCII fallback.

### Running app previews

Use `/api/channels/:id/preview/app` with the Preview and Computer services enabled. A viewer belongs to one workspace and, for a forwarded port, one forwarding session. Changing the folder or replacing the forward invalidates the viewer even if the port number stays the same. A manifest is a launch target. The revision endpoint does not serve its contents. In a writable local owner chat the `preview_app` tool opens the same session. It accepts `{"entry":"site/package.json"}` or an HTML path and requires shell access. Repeating the entry returns the current page title or reported error. A different entry requires stopping the viewer first. The tool cannot forward a port.

- `POST` accepts a [preview action](../plugins/preview/contract.ts). On the host send `{"action":"start","entry":"site/index.html"}` or use the path to a trusted package manifest. For remote projects send `{"action":"forward","port":4192}` with an active local forward for the assigned machine. Both actions accept an optional `viewport` of `"phone"` (390 × 844) or `"desktop"` (initially 1100 × 760, the default). A second start on the same chat returns 409.
- `GET ?active=1` checks for a session. A successful start can precede the first picture. If `GET` returns empty `image` and `error` fields while the page loads, keep reading frames. Send the start action only once.
- `GET` returns a frame with a title, error, dimensions, `viewport`, `viewportId` and `version`. Pass `?version=N` to omit unchanged JPEG data. Append `&wait=1` to wait for a change or a heartbeat. Keep the previous image if `image` is empty and the version, viewport ID and dimensions still match. Check `error` even if the version is unchanged. A failed automatic reload can leave the previous image on screen.
- The host can resize the desktop page with `{"action":"fit","viewportId":1,"width":620,"height":820}`. Supply the current frame’s `viewportId`. Both sizes are integer CSS pixels, at least 120 each and at most 1920 × 1200. A resize discards pending snapshots from the previous size, even when you return to the same dimensions. Changing modes or starting another session replaces the ID. Late requests for another ID and requests in phone mode have no effect. Paired devices and guests cannot fit the host panel.
- Use `click`, `scroll`, `text`, `key`, `phone`, `desktop`, `reload` and `stop` on an existing session. For `scroll` send a point (`x`, `y`), vertical pixels in `delta` and optional horizontal pixels in `deltaX`. Each delta ranges from −2000 to 2000. A stopped or expired session returns 404 on a frame read. Guests use a separate, permission-checked endpoint for the specific preview shared with them.
- Include the visible frame’s `viewportId` in `click`, `scroll`, `text` and `key` requests. The host returns 409 if that view changed. Read the new frame before sending more input. Clients that omit this field target the current view.

## Projects and execution

When a private SSH listener opens, changes name or closes, the host sends `forwards.updated` over the authenticated event socket. Refresh `GET /api/machines` if authorized. The event carries no addresses. The agent’s [port tool](machines.md#preview-a-remote-app) uses remote port numbers. The HTTP controls below use the assigned local port to rename or close a listener.

Use the host token. For project selection and prerequisites see [Work on a project](app-extensions.md#work-on-a-project).

| Request                                        | Input and result                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/projects`                           | Supply `name`, `base` (source agent ID) and an absolute `directory` or a configured `machine` alias. An optional `instructions` string replaces the source instructions. Set `inherit: true` for linked defaults. Returns the project with status 201. Private mode returns 409.                      |
| `GET /api/terminals?agentId=...&channelId=...` | Lists named sessions in the chat’s current folder. An unavailable tool or mismatched agent returns an empty list.                                                                                                                                                                                     |
| `GET /api/machines`                            | Workspace administration required. Returns SSH aliases in `machines`, aliases with roots in `workspaces`, saved rules in `work` keyed by alias, and `forwards` with local `port`, `machine`, remote port `remote` and `name` (empty when unnamed).                                                    |
| `POST /api/machines/fingerprint`               | Workspace administration required. Send `{hostname, port}`. Returns a SHA256 fingerprint, the address and a temporary `attempt`. Verify the fingerprint independently.                                                                                                                                |
| `POST /api/machines/identity`                  | Send `{attempt}` to generate a key for this enrollment. Only the public key is returned. Repeating the request returns the same public key.                                                                                                                                                           |
| `POST /api/machines/connect`                   | Send `{attempt, fingerprint, machine, user, folder, worker, authentication}`. Tests access to an existing folder and returns the saved machine summary with status 201.                                                                                                                               |
| `POST /api/machines/connection`                | Send `{machine, id, action}` using the current connection ID. Choose `test`, `removeWorker` or `forget`. A stale ID returns 409.                                                                                                                                                                      |
| `PUT /api/machines/work`                       | Workspace administration required. Send `{"machine":"studio","agents":["agent-id"],"revision":0}`. Returns `{"ok":true}`, 404 for an unknown alias or 409 for a stale revision.                                                                                                                       |
| `POST /api/machines`                           | Workspace administration required. Send `{"machine":"studio","port":3000,"name":"Preview"}`. The name is optional. New listeners return 201 with `{port}`. The same machine and remote port return 200 with `{port, reused: true}` and keep the name. The first connection tests remote reachability. |
| `PATCH /api/machines?port=...`                 | Workspace administration required. Send `{"name":"Preview"}` for a label of up to 40 characters, or an empty string to clear it.                                                                                                                                                                      |
| `DELETE /api/machines?port=...`                | Workspace administration required. Closes the forward and current connections on the local port.                                                                                                                                                                                                      |
| `POST /api/plugin-packages`                    | Host only. Stage a Git or npm plugin, review it and install it or discard the candidate.                                                                                                                                                                                                              |
| `GET /api/host-modules`                        | Host only. [Inspect trusted offers](#host-module-updates). Checks TypeScript builds without activating them.                                                                                                                                                                                          |
| `POST /api/host-modules`                       | Host only. Apply a [module action](#host-module-updates) and return the refreshed list.                                                                                                                                                                                                               |
| `GET /api/host-modules/status`                 | Host only. Compare the saved selection with [running host and worker revisions](#host-module-updates).                                                                                                                                                                                                |
| `GET /api/host-modules/<id>/history`           | Host only. Read up to 50 changes for one offer, oldest first.                                                                                                                                                                                                                                         |

For a local project, the host creates missing folders. A file at the requested path or in place of a parent folder returns 400.

A host with SSH setup enabled includes `connections` in `GET /api/machines`. Each record has a connection `id`, alias `machine`, address, user, folder, worker choice, login method, fingerprint and an optional generated public key. Only the host can manage connections. Enrollment expires after ten minutes or one successful login. Choose worker `auto`, `node` or `native`. In `authentication` specify `kind` as `system` for existing keys, `generate` after requesting an identity, `password` with a `password` field, or `identity` with `privateKey` and optionally `passphrase`. Credentials stay out of responses. Newly enrolled machines start with `agents: []`.

The `work` map contains `{agents, revision, projects?, access?}` for each configured alias with a saved rule. Omitted aliases start at revision zero with `agents: "all"`. Submit `"all"` for all workspaces with the required tools, up to 256 distinct agent or project IDs for a selection, or `[]` for none. To include linked children, include the optional `projects` map on every write, for example `{"machine":"studio","agents":[],"projects":{"agent-tome":"allow","agent-private":"block"},"revision":1}`. Up to 256 IDs may be allowed or blocked. Blocks override direct and inherited selection. Omit `projects` to clear project rules. Read the latest revision before updating. This rule applies to built-in remote tools.

The optional SSH `access` object has four required fields, `read`, `upload`, `write` and `terminal`. Each accepts `{all, adminsOnly, projects?, members?}` with two booleans and the same project rules. A project block takes precedence over `all`. The administrator restriction applies even to allowed projects. Omit `access` to keep the current permissions. The default permits browsing, downloads, create-only uploads and terminal use. Saving an existing file requires both `read` and `write`. See [SSH access](machines.md#choose-file-and-terminal-access).

On the host, `GET /api/machines` also lists eligible `members` when a machine is configured. For each operation, omit `members` to allow every otherwise eligible device, use `[]` for this computer alone, or pass up to 256 distinct IDs from this list. An `owner:` ID covers every session of one shared workspace owner. A `device:` ID covers a single pairing. A stale or unknown ID returns 409. Only the host can add or change rules on a machine with a member list. An administrator on a paired device receives 403 for such changes.

Each project records `projectMachine` as a machine alias or an empty string for a local folder. Profiles omit this field. The built-in profile cannot be deleted. Remove dependent project chats and inheritance links before deleting a custom profile. Use `PATCH /api/agents/:id` to change settings.

### Named terminal sessions

For an existing session, connect to `/ws/computers/:agentId/terminal?channelId=...&session=main` using the normal terminal socket credentials. Omit `session` for the owner's interactive shell. The host checks the chat, agent and permissions before attaching. After a folder change, earlier shells can keep running. New connections use the current folder.

A missing local session returns HTTP 404 before upgrade. For an authorized client requesting `stream=bytes`, the host instead sends `{ "type": "ended" }` and closes with code 1000. Stop reconnecting on `ended` or `revoked`. A refused request cannot start a replacement shell.

Add `stream=bytes` to enable a byte cursor. Before the first binary packet the server sends a `scrollback` message with the shell `id`, first byte `offset`, current output `end`, count of `skipped` bytes and terminal size (`cols` and `rows`). It sends any retained bytes, then `ready`. Count received binary bytes from `offset` and reconnect with `stream=bytes&instance=<id>&offset=<next-byte>`. Keep the same UTF-8 decoder across an uninterrupted replay. Reset it if the ID changes or the offset differs. A slow reader can receive close code 1013 and resume. The shell retains up to 128 KiB. When a cursor falls behind, the server resumes at the next retained character boundary.

## Local repository and file edits

Append `?history=1` to the Git status URL for up to 20 recent commit IDs and subjects. Append `?commit=<hash>` to inspect one of those patches. This single-commit view accepts only revisions from that list. For other revisions use [file reviews](#file-reviews).

`?history=branch` lists up to 256 commits, including merged branches, newest first. It returns `{branch, base, commits, more}` or `null` before the first commit. Each row includes `hash`, `parent` and `subject`. For a merge, `parent` is the first parent. For a root commit it is Git’s empty tree ID, which the review endpoint accepts as a base. A range runs from the oldest selected row’s parent to the newest selected row’s hash, or to the working tree. For the whole branch, `base` identifies the unique merge base with `branch`. If Git finds no unique base or you request all commits, `branch` is `null` and `base` is the oldest displayed parent.

The host looks for the remote default branch at `origin/HEAD`, then `origin/main`, `origin/master`, `main` and `master`. It skips the current local branch and candidates without a unique shared base. The list stops at shared history. With `all=1` or no base branch, it continues towards the first commit. When `more` is true, the list is truncated. A detected branch still uses the shared base for the entire range. Pass `tip=HEAD_HASH` on history or commit requests to reject a moved HEAD with 409.

For local and SSH folders, `GET /api/computers/:agentId/files?channelId=…&path=…&page=1` returns `path` and up to 300 `entries` with directories first. `page` defaults to 1. A positive integer past the end returns the last page. Larger listings and requests past the end include `page` and `pages` in the response. Treat missing page fields as a single page. SSH results also identify the `machine` and whether the caller can `upload`. A file preview includes an opaque `version` only when the worker and grants support edits. A denied operation returns 403.

Git requests require workspace administration. Paired owners can browse files and edit local text files. Use [the Git contract](../plugins/git/contract.ts) for action types.

| Request                                                 | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects/:id/git`                             | Local repository root, branch, HEAD, files and a snapshot, `reviewed` and an optional `check`. Returns `null` outside a repository.                                                                                                                                                                                                                                                                                                                                       |
| `GET /api/projects/:id/git?file=…`                      | Change for one listed path. Append `&staged=1` to read the index diff.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POST /api/projects/:id/git`                            | Send `snapshot` and `kind`. Supply `path` for `stage` or `unstage`, `message` for `commit` or `branch` for `worktree`. Use `review` with just the snapshot. A worktree returns a new project ID. A stale snapshot returns 409.                                                                                                                                                                                                                                            |
| `GET /api/projects/:id/git?channel=…&worktree=…`        | Supply the parent conversation and subagent run IDs. Returns `snapshot`, `branch` (parent), `head` (child), tracked `patch`, dirty `files`, `integration` (`linear`, `diverged`, `conflict` or `included`), `canResolve` and optional `integrateBlocked` or `discardBlocked` reasons.                                                                                                                                                                                     |
| `POST /api/projects/:id/git?channel=…&worktree=…`       | Workspace administration required. Send the combined `snapshot` and `kind` set to `integrate`, `resolve` or `discard`. Integration accepts `strategy` (`ff-only` by default, `merge`, `squash` or `rebase`). Resolve requests work in the child only. Discard can return 409 after closing the child’s terminals if the checkout changes during shutdown. Success returns `{"ok":true}`. Reinspect after a 409. [Rules and recovery](tasks.md#review-a-finished-worktree) |
| `PATCH /api/computers/:agentId/file?channelId=…&path=…` | Supply `version` from the file preview and a complete UTF-8 `content` string. Save local or authorized SSH text up to 256 KiB. A stale version returns 409. Refresh after saving. If the remote outcome is uncertain, check the destination before retrying.                                                                                                                                                                                                              |

Append `channel=<chat-id>` to select a project conversation’s working folder. A channel owned by a different project returns 404. A file request accepts `snapshot` to reject a stale diff. Untracked text files appear as additions before staging. Binary files show a change marker. Viewing a diff leaves the index untouched. The status snapshot hashes the Git status, HEAD, all pending merge parents, index changes, dirty file bytes, link targets and untracked files. Ignored files are outside its scope. No lock prevents external edits. The optional `check` contains `label`, `at`, `exitCode` and `stale`. [Interpret a result](tasks.md#check-the-exact-revision)

While a merge awaits a commit, `merging` is true. An unresolved file carries Git’s two-letter `conflict` code. Its `index` is `.` and `worktree` is `U` for a file on disk or `D` for a deletion. The working patch compares the file with HEAD. The host runs `git diff --check HEAD` for that path before staging a resolution. An unresolved path prevents a commit. After every resolution is staged, the pending merge can finish even when the resulting tree matches HEAD.

Repository actions are unavailable for remote, paused, hidden or private per-chat projects. The file editor rejects stale content, linked paths and Git metadata. A host write replaces the file in its own directory.

Set `instructionFiles` on `PATCH /api/agents/:id` to `"off"`, `"root"`, `"workspace"` (default) or `"parents"`. This setting controls [automatic file guidance](chat.md#workspace-instructions) independently of saved instruction text. Setting `"parents"` without a containing linked local project, or in isolated mode, returns 400. Off and root-only settings on the selected profile limit the project setting. An omitted field leaves the existing choice intact.

Use `PATCH /api/agents/:id` with `{"resumeDefaults":"model"}` or `{"resumeDefaults":"instructions"}` to follow the parent again on a linked project. Only parent projects can supply project instructions. A profile contributes its instructions at chat time. The other field and tool restrictions stay unchanged.

### File reviews

The host route `/api/projects/:id/git/reviews?channel=:channel` requires a conversation in that project and a shared local repository folder. The [review contract](../plugins/git/review-contract.ts) defines request and response types. URL-encode paths and revisions.

| GET parameters in addition to `channel`     | Result                                                                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| None                                        | Saved reviews for the conversation, project and repository folder, newest first                     |
| `base` and `head`                           | Two full commit IDs and the changed files. Use a branch, tag or commit revision such as `HEAD~1`.   |
| `base`, `head` and `file`                   | Patch and threads. Pass the resolved commit IDs to keep the comparison fixed.                       |
| `base` and `worktree=1`                     | Resolved base, working snapshot and changed files, including untracked files.                       |
| `base`, `worktree=1`, `snapshot` and `file` | Patch against that base. A changed snapshot returns 409. Omit the snapshot to refresh.              |
| `snapshot` and `file`                       | Working copy patch and threads. Add `staged=1` to read the index. Use the snapshot from Git status. |
| `id`                                        | Saved patch, original lines and current threads, even when the working copy has moved on            |

A working-tree comparison returns `{kind: "worktree", base, snapshot}`. Pass the full returned base ID to keep it fixed across refreshes. Combining `worktree` with `head` or `staged` returns 400.

POST to the same route with a fresh `requestId` such as a UUID for each action. Reuse it for an identical retry. The host returns the current review without duplicating a post. Changing an accepted request under the same ID returns `409`.

- `kind: "comment"` takes `selection` from the comparison or `{kind: "working", snapshot, staged}` for a working revision. Include `path`, `anchor` and `body`. Use `side` (`old` or `new`) and a one-based `line` in the anchor. Add `endLine` for an inclusive range. The host quotes consecutive visible lines from one side of a single hunk. The host returns 409 for an inverted range, a gap between hunks, a missing line or a patch it cannot parse as a single file.
- `kind: "move"` takes the source `review`, `thread` and `version` from a file response’s `suggestions`. Pass that file’s destination `selection` and `path`, plus an explicit `anchor` from the suggestion’s `choices`. The host checks the patch, context and thread version again. A stale working snapshot or a mismatched anchor returns 409. Success returns the destination review with the same thread ID, its next version and its first location under `origin`. Earlier patches list the destination under `moved`. Share the thread again to grant agent access at the new location.
- `kind: "reply"` takes `review` and `thread` IDs and `body`.
- `kind: "resolve"` takes the same IDs, the current thread `version` and a boolean `resolved`. Use `false` to reopen. Refresh after a version conflict.
- `kind: "send"` takes `review` and `threads`, an array of 1–32 unique `{id, version}` selections from the same review. The host validates the current versions, limits the serialized selection to 64 KiB and admits one owner message to an idle private chat. The `git_review` tool can list selected posts, create threads on the same patch with `side`, `line` and optional `endLine`, reply, resolve and reopen. Agent posts include `author: "agent"`. A new private owner reply removes the thread from this tool until resubmission.

The `markers` array contains `{ review, thread, body, side, line }` for earlier comments on the same file. Open the named review for the full thread. A marker follows the last line at its original number if its text is unchanged, otherwise the end of the first exact quotation. It confers no permission to move the thread. Use `suggestions[].choices` for moves.

Posts accept 1–8,000 characters after trimming. The viewer supports comments in single-file text patches of up to 524,288 UTF-16 code units and 6,000 hunk lines. The Git command output limit is 2 MiB. The first accepted comment or move saves that file’s patch. File reads can suggest matching ranges for open threads on the same side of an earlier patch. Comparisons must share a base commit. Working and staged reviews have separate suggestions. A change of path requires a new file in the destination diff or index. Opening a file never moves a thread. The `outdated` flag compares the saved snapshot or comparison head with the current working state or checked-out commit.

## Host interface extensions

`GET /api/optional-apps` lists configurable built-ins on the host. Each item has a `name`, `title`, `active` (running) and `enabled` (saved). Send `POST /api/optional-apps` with `{"name":"notes","enabled":false}` to apply the choice and return the list. After success both fields match. Invalid or fixed choices return 400. Paired devices receive 403. A conflict with active work or another tool update returns 409. [Switching host features](app-extensions.md#turn-host-features-on-or-off)

`GET /api/app-services` lists service names, source, declared dependencies, access, reload policy, API version and revision for the host owner. A service created with `definePlugin` also reports its author-supplied `version`. The API version identifies the contract and `revision` counts activations in this process. On `services.updated`, refresh this list and the optional services. The event contains no plugin details. Reload is an embedded [Node API](app-extensions.md#version-and-test-a-host-service).

[Register an app service](app-extensions.md#add-an-app-in-typescript) with `appExtensions` or [offer a trusted file](app-extensions.md#try-a-host-tool) with `offeredExtensions`. The browser reads `disabledApps` and `disabledExtensions` from bootstrap. Services that are absent have no registered request handler.

### Device work

On the local host, `GET /api/channels/:id/device-work` returns `available`, `granted` and `changes` in newest-first order. The [session grant](security.md#managing-plugins-in-chat) starts off. A paired device cannot read or change it.

Send JSON to `POST /api/channels/:id/device-work` and read the updated status.

| Body                           | Effect                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `{"action":"grant"}`           | Allow the agent in this private chat to inspect the installation and apply plugins. |
| `{"action":"revoke"}`          | End access and discard all queued changes for this chat.                            |
| `{"action":"cancel","id":"…"}` | Cancel one queued change using its change ID. Keep the grant.                       |

A change includes `id`, `plugin`, `action`, optional `revision` or `moduleId` and `state`. Chat package requests also list newly staged prerequisites in `required` as `{ name, version }` entries. Use the change `id` for cancellation. If offers share a filename, the `plugin` label includes an abbreviated module ID, or the full ID if the first eight characters match. States are `queued`, `applying`, `applied`, `cancelled` or `failed`. A failure includes `reason` of `changed` or `rejected` and can include a repair hint in `detail`. A failed live change marks the tool result as an error and preserves its change record for inspection. Refetch on `device-work.updated` with the matching `channelId`. A restart keeps the grant and clears recent changes. Use [module history](#host-module-updates) for completed updates.

Ineligible grants return HTTP 403. Granting access to a busy chat or cancelling a change that has left the queue returns HTTP 409. [Agent tools](app-extensions.md#write-a-plugin-in-chat) use the same host checks even when running in a separate process. Changes to chat-created plugins normally finish during the turn. Set `whenIdle: true` to queue one instead. A queued result does not confirm activation.

The local desktop sends `POST /api/host-modules/workspace` after loading a workspace contribution. The body includes `name`, the current view `revision` and `state` of `loaded` or `failed`. A failure includes its phase and error category and may include line and column numbers. [Report fields](../plugins/extension-manager/contract.ts) exclude exception text, stacks and chat data. A valid report returns `{"ok":true}`. A paired device cannot report (403). A stale revision or unknown workspace returns 409. A failure stays visible for that view revision. `inspect_tome` returns `workspaceCheck` for a workspace. It stays `pending` until the desktop reports.

### Host module updates

`POST /api/plugin-packages` accepts a [package request](../plugins/extension-manager/contract.ts). Send `{"action":"stage","source":{"kind":"npm","name":"reading-list","version":"1.0.0"}}` to review an exact npm version. For Git, send the repository and exactly one of `commit` (full 40-character hash), `branch` or `tag`. Include `plugin` when selecting a member of a collection. For example, use `{"kind":"git","repository":"/path/to/repo","branch":"main","plugin":"reading"}` as the source.

The host returns `review`, `code` and `lastChange`. For Git, `review.source.commit` identifies the fetched commit and `review.ref` records the branch or tag when supplied. Check the executable and pinned dependencies before sending `action: "install"` with `stage` and `revision` from the review and the original `lastChange`. If the review declares `requiredPlugins`, the response also contains a `group` digest and a `required` array of new or updated packages in dependency order. Each entry contains `review` and `code`. Inspect all of them and send the original `group` with the root decision even when `required` is empty. An omitted or stale group, a changed prerequisite or an outdated revision returns 409. Send `action: "discard"` and the root `stage` to cancel the whole group. The host retains up to four pending reviews until it closes. Install and discard return `{"ok":true}`. See [Install from Git or npm](app-extensions.md#install-from-git-or-npm).

The local owner manages files supplied through `offeredExtensions` or `--offer-extension` and plugins [created in chat](app-extensions.md#manage-plugins-in-a-chat). Paired devices get HTTP 403. The server takes an offer ID from the list. Clients cannot supply a filesystem path.

`GET /api/host-modules` returns an array of [host offers](../plugins/extension-manager/contract.ts). Each has `id`, `name`, `installed`, `enabled`, `available` and `update`. Chat-created offers include `authored` with the plugin name. Available offers include `sourceRevision`, the lowercase SHA-256 digest of the executable ES module. A failed TypeScript build can provide `buildError`. Optional fields include the selected `revision`, installed `version`, `previous` with `hash` and optional `version`, and `lastChange` with the latest change number.

Send JSON to `POST /api/host-modules`. Use the `id` from the list. For every action, the workspace also sends the `lastChange` number it reviewed, using `0` for a new offer. If another client changed that module in the meantime the host returns HTTP 409. Send this optional field even when the source digest is unchanged, since another person could have enabled or disabled that same build.

| `action`              | Required state and revision                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `install`             | Uninstalled offer. Pass `sourceRevision` from the list.                                                             |
| `update`              | Enabled offer. Pass `sourceRevision` from the list.                                                                 |
| `rollback`            | Pass `previous.hash` as `sourceRevision`. This swaps the active and previous copies and preserves the enabled flag. |
| `disable` or `enable` | Installed offer. Both copies stay on disk.                                                                          |
| `remove`              | Deletes the installed copies. Keeps the source and numbered history.                                                |

For a prebuilt `.mjs` install or update, `sourceRevision` is optional. Send it to detect changes since review. TypeScript installs and updates require it. A stale selection, concurrent change or private chat folder restriction returns HTTP 409. The same status applies if the host detects a changed input while rebuilding a reviewed offer. Fetch the list and review the revision again. Unknown IDs return 404. Compilation, import and validation errors return 400. A failed change never selects the candidate.

`GET /api/host-modules/status` returns a [status row](../plugins/extension-manager/contract.ts) for each offer. Only the local owner can read it. Each row has `id`, `lastChange`, the saved `selected` revision and the host’s `active` revision. A missing revision is `null`. A disabled plugin retains its selection. The `decision.state` is `pending`, `settled` or `rejected`. A pending or rejected change can include its target `revision`. The status read never inspects or builds the offered file.

The `workers` array identifies each process by its session ID. A worker that reports an `active` revision has state `running`, `inactive`, `pending` or `rejected`. An inactive module has a null revision. A worker still applying a saved change reports the previous revision. A starting, retired or unreported worker has no `active` field. A worker that exits during a change stays visible until replacement or the next change. Restarting the host clears process reports.

`GET /api/host-modules/<id>/history` returns an array of records. Each has `number`, `at` in Unix milliseconds, `action` and `outcome` of `applied` or `failed`. A record can include `revision`, `version` and a short `reason`. Rejected decisions and history entries can include a `failure` stage of `source`, `stale`, `validation`, `activation` or `save`. Numbers increase per offer across restarts. Read-only checks, unchanged selections and requests rejected before a change starts do not create entries. If storage is unavailable, the host can also fail to record the error.

### Optional host plugins

Reports (`saved-reports`) and Discord (`discord`) start disabled. Enable each explicitly on this host through `POST /api/optional-apps`. Both sets of routes below return 404 while disabled. Local clients use the [host session](security.md#localhost-access-control) for all calls. Paired devices need workspace administration. Share links have no access. Disabling a plugin closes its connections and workers, and keeps its local records.

### Saved reports

Use the [report guide](reports.md) for fields, example code and result limits. Send a complete definition for preview and creation. For example, this one counts conversations in the built-in profile.

```json
{
	"profileId": "agent-tome",
	"name": "Chat count",
	"days": 7,
	"contains": "",
	"automatic": false,
	"code": "return { columns: ['Chats'], rows: [[chats.length]] }"
}
```

| Request                              | Result                                                                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/reports?profile=ID`        | Summaries sorted by most recent successful update.                                                                         |
| `POST /api/reports/preview`          | Evaluate a definition. Return a snapshot without saving.                                                                   |
| `POST /api/reports`                  | Evaluate a definition and save it on success. Return 201 and the report.                                                   |
| `GET /api/reports/:id`               | Get a report, its definition, revision, last error and up to 12 snapshots, newest first.                                   |
| `PUT /api/reports/:id`               | Send `{revision, definition}`. Evaluate, then update the definition and increment the revision. The profile cannot change. |
| `POST /api/reports/:id/run`          | Send `{revision}`. Append a successful result without changing the definition revision.                                    |
| `DELETE /api/reports/:id?revision=N` | Delete the report and its history. Return `{"ok":true}`.                                                                   |

A snapshot has `{at, chats, table: {columns, rows}}` with Unix milliseconds and a count of matching chats. New saved results also include the definition `revision` and `filters: {days, contains}` used for that run. Previews and older snapshots can omit both fields. Do not infer missing filters from the current definition. The host validates input, output and script limits. Stale edits and name conflicts return 409. Three busy report workers cause a 429. A failed run retains the last successful results. See [the report contracts](../plugins/reports/contract.ts).

### Discord bots

The [Discord guide](discord.md) explains allowlists, delivery states and access. Use decimal strings for all Discord IDs to avoid losing precision. Successful changes return the current bot list, including each bot's ID, name, state and links. Tokens are write-only. The server verifies each token with Discord. No webhook URL is needed.

| Request                                        | Behavior                                                                                                                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/discord`                             | List connected bots and their channel settings.                                                                                                                   |
| `POST /api/discord`                            | Send `{token}` to add a bot. Return 201.                                                                                                                          |
| `PUT /api/discord/:bot`                        | Send `{paused}` to pause or reconnect, or `{token}` to rotate the token for the same identity.                                                                    |
| `DELETE /api/discord/:bot`                     | Stop and remove the bot, token, links and local exchanges.                                                                                                        |
| `GET /api/discord/:bot/guilds`                 | List servers the bot has joined.                                                                                                                                  |
| `GET /api/discord/:bot/guilds/:guild/channels` | List server text and announcement channels. Discord still enforces channel permissions at delivery.                                                               |
| `PUT /api/discord/:bot/links/:channel`         | Send `{guild, users, roles, threads, provider, model}`. Both ID arrays are required. Include at least one user or role. The provider and model must be connected. |
| `GET /api/discord/:bot/links/:channel`         | Read the newest 100 local exchanges, including thread IDs and delivery states.                                                                                    |
| `DELETE /api/discord/:bot/links/:channel`      | Cancel work for the link and remove its local exchanges.                                                                                                          |

For a link `PUT`, send `If-None-Match: *` to create only or `If-Match: *` to update only. A failed condition returns 412. These headers check existence only. Concurrent edits to an existing link can overwrite each other. Without either header, `PUT` creates or replaces the link.

A concurrent change, a channel already claimed by another bot, or an unavailable model returns 409. A failed delivery can remain unconfirmed. Check Discord before trying again. See [the Discord contracts](../plugins/discord/contract.ts).

## Extension views

Authenticated `GET /api/extension-views` returns one snapshot of `ui`, `tools`, `bundles`, optional `workspaces` and `revision`. Each active bundle has a `name` and `version`. The revision is the SHA-256 of the serialized snapshot contents. Use it for equality checks. Refresh after `ui.updated`, `tools.updated` and reconnection. Apply the complete response together.

`workspaces` contains one entry per contributing host plugin. Fields are `name` (the plugin ID), `apiVersion: 1`, `source` (a JavaScript module up to 262,144 characters) and optional `projectId`. The field is absent when there are no contributions. Load these [trusted modules](ui-extensions.md#change-the-interface-from-chat) only when enabled on this device and in scope for the active project. A downloaded file or sandboxed `ui` definition cannot register a workspace module through this endpoint.

Routes declared through `http.routes` and WebSockets declared through `http.sockets` use `/api/plugins/<name>` plus the declared path. A socket upgrade checks the owner session before the plugin can approve the connection. Replacing the service disconnects its sockets. The root path `/` maps to the exact plugin prefix. Every request requires a local owner session. Caller credentials and guest links cannot turn one of these routes into an external webhook. See [trusted service routes](app-extensions.md#use-declarative-service-routes).

A [versioned bundle](app-extensions.md#publish-a-versioned-bundle) can handle requests under `/api/extensions/<name>`. Each bundle defines its methods and response format. Host authentication is required. Paired devices can load the view list and cannot call these service routes. An absent handler returns HTTP 404.

Authenticated `GET /api/ui-extensions` returns the host list of [UI definitions](ui-extensions.md#offer-a-panel-from-a-host). Each entry contains `id`, `name`, `views` and `html`. The server emits `ui.updated` after a successful replacement so clients can request the list again. Device installations and their Home widget data stay on the client. The host stores wallpaper for devices with [sync enabled](desktop-and-cli.md#sync-across-devices). [Chat widgets](#widget-history) save on the host.

Authenticated `GET /api/tool-views` returns [tool view definitions](ui-extensions.md#add-views-to-a-trusted-tool) with `id`, `name`, `tool` and optional `card` and `pane` HTML. It returns definitions only. A successful tool reload emits `tools.updated`. Use the combined snapshot when you display both lists. An invalid registration keeps both lists unchanged.

## Workspace and backup

Use the filenames returned by `GET /api/backups`. Downloads and deletions require a regular snapshot. Invalid names and symbolic links return 400. Missing files return 404.

`POST /api/import` accepts the export object or an `archive` field containing JSON or a JSONL string. The host checks the conversation checksum by default. It resolves chat assignments and project owners before saving imported records. The importer skips empty IDs and directory markers (`.` and `..`). Other profile and project IDs must be unique regardless of case. Use 1–64 ASCII letters, digits, underscores, hyphens or periods. The last character cannot be a period.

Each chat assignment must refer to an archived conversation. Conversation creation times and entry timestamps must be valid JavaScript dates. Invalid dates, duplicate or unmatched assignments, missing owners and incompatible existing assignments stop the import with HTTP 400. Older project chats without a profile use the default profile.

| Route                         | Methods            |
| ----------------------------- | ------------------ |
| `/api/diagnostics`            | GET, PATCH, DELETE |
| `/api/diagnostics/traces`     | GET                |
| `/api/diagnostics/workers`    | GET                |
| `/api/diagnostics/tasks`      | GET                |
| `/api/backup`                 | POST               |
| `/api/backups/key-storage`    | GET, POST          |
| `/api/backups/continuous`     | GET, POST          |
| `/api/backups/restore`        | POST               |
| `/api/backups/remote`         | GET, POST          |
| `/api/backups/restore/remote` | POST               |
| `/api/backups`                | GET                |
| `/api/backups/:filename`      | GET, DELETE        |
| `/api/bootstrap`              | GET                |
| `/api/appearance.css`         | GET                |
| `/api/extension-views`        | GET                |
| `/api/ui-extensions`          | GET                |
| `/api/tool-views`             | GET                |
| `/api/export`                 | GET                |
| `/api/health`                 | GET                |
| `/api/import`                 | POST               |
| `/api/search`                 | GET                |
| `/api/session`                | GET                |
| `/api/settings`               | GET, PATCH         |
| `/api/managed-policy`         | GET                |
| `/api/managed-policy/reload`  | POST               |
| `/api/plugin-settings/:name`  | PATCH              |
| `/api/workspace-folders`      | GET                |

### Credential storage

`GET /api/backups/key-storage` returns `{"storage":"file"}` or `{"storage":"keychain"}`. Send one of these objects to `POST /api/backups/key-storage` to move the existing workspace key and return the resulting mode. Both operations require a local host session. An unavailable store or a concurrent move returns 409. The API never returns the key or a native account ID. Use the [stopped-host commands](credential-storage.md#manage-a-stopped-host) for offline export and recovery.

### Automatic recovery backups

Workspace administration is required for `/api/backups/continuous` and `/api/backups/remote`. Guests have no route here. The host needs an existing private directory outside the data directory and project folders.

| Request                                                       | Effect                                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `GET`                                                         | Read the current backup status.                                          |
| `POST` with `{"action":"enable","directory":"/media/backup"}` | Save a first revision and remember the location after it succeeds.       |
| `POST` with `{"action":"save"}`                               | Save changes now. An unchanged snapshot can reuse the previous revision. |
| `POST` with `{"action":"verify","revision":1}`                | Check the displayed revision with the host key.                          |
| `POST` with `{"action":"disable"}`                            | Stop future saves. Files on the backup drive stay in place.              |

A successful request returns the [status](../plugins/backups/contract.ts) with `enabled` and `running`. When available, `directory` identifies the drive folder, `revision` identifies the saved snapshot, `createdAt` is its Unix time in milliseconds and `bytesSent` counts the input bytes written as new blocks. `projectFolders` lists external paths that require a separate copy. After a save, local and remote status include the [work counts for that revision](#restore-a-workspace). During verification, `running` and `checking` are true. `verifiedAt` records a successful check in Unix milliseconds for the current revision. A failed verification, a new revision or a host restart clears it. A scheduled save failure sets `error`. An invalid action, a stale revision, an unreadable backup or a failed manual save returns `400`. See [recovery on another computer](recovery.md).

### Remote backup destinations

Workspace administrators can manage remote backups. Only the local host can list, review or restore revisions through `/api/backups/restore/remote`. Use the [remote backup requests](../plugins/backups/contract.ts). Keep passwords and passphrases out of URLs, logs and status records.

- `GET /api/backups/remote` returns schedule, destination, running state and the last result. `POST` takes one action. Use `enable` with `connection`, `passphrase` and `schedule`. Use `schedule` with `{intervalMinutes, keep}` under the `schedule` key to adjust retention. Use `save`, `verify` with `revision`, or `disable`.
- A connection uses `{destination: {kind: "ssh", machine, directory}}` or `{destination: {kind: "webdav", url, username}, password}`. The SSH name must be configured locally. WebDAV requires HTTPS.
- `POST /api/backups/restore/remote` uses `list` with `connection`. For `review` also send `revision` and `passphrase`. For `restore` add `receipt`, `parent`, `sourceStopped: true`, project mappings under `projects` and `credentials`. Choose `{mode: "original", keyDirectory}` or `{mode: "reset"}`. Reset [removes saved credentials](recovery.md#restore-a-remote-revision) in the copy. The same responses and single recovery limit apply as for local restore.

### Restore a workspace

Only the local host can send [restore requests](../plugins/backups/contract.ts) to `POST /api/backups/restore`. Use absolute paths on the host. Never send key contents. A paired device receives `403`, a concurrent request receives `409` and an invalid selection receives `400`.

1. Send `action: "list"` with `directory`, the parent of `tome-recovery`. The response contains candidate `revisions` in descending order. Listing names does not authenticate them.
2. Send `action: "review"` with `directory`, the selected `revision` number and a separate `keyDirectory` containing the original `master.key`. The host checks the file list, authenticates and reads the saved database, then removes its temporary copy. It returns `createdAt` in milliseconds, external `projectFolders`, saved `work` and a `receipt` identifying the exact encrypted index. A replaced index requires a fresh review even if the revision and date match.
3. Send `action: "restore"` with those same paths and revision, the `receipt`, an existing destination `parent`, `projects` mapping original folders to their restored copies (or `{}`), and `sourceStopped: true` only after stopping the original host. Set `resetSignIns: true` to discard saved credentials and create a fresh key in the restored copy. The original key still decrypts the backup. Success returns `201` and the new `directory`. No process starts there. See [how to finish the handoff](recovery.md#from-the-desktop).

A review reports `work.kind` as `"execution"` when the snapshot has the required execution records. `unfinishedRuns` counts queued, running, suspended and completing runs. `pendingApprovals` counts separate requests. For a host review, `pendingTools` can name the three most recent pending tools. Backup status omits those names. Neither response includes tool arguments.

Treat `work.kind: "unknown"` or an absent `work` field on older hosts as insufficient evidence. A missing key, a missing required project or attachment in the index, or an unreadable database prevents review. Local review authenticates the database blocks only. Restore checks all files. A review starts no recovered workers and cannot verify the outcome of an external action.

### Live worker activity

On the host, `GET /api/diagnostics/workers` returns a [worker report](../plugins/workspace/diagnostics.ts). The `workspace.workers` object uses the key `"local"` and the same read operation. Request a new sample for each refresh. There are no write methods. These reads require workspace administration.

The response contains `at` in Unix milliseconds, a `host` sample, and `pool`. A null pool means the host runs sessions in process. Otherwise the pool reports `capacity`, `updating`, and `workers`. A row contains the session `id`, its `phase`, a `since` timestamp, and an optional `sample`. The [process schema](../../../packages/kit/src/transport/protocol.ts) gives `pid`, `rss` and `heap` in bytes, and `cpuMs` and `uptimeMs` in milliseconds. CPU time is cumulative. `?objectVersion=2` requests additional fields for each process when available. `heapTotal` measures allocated JavaScript heap bytes and `external` tracks native memory associated with JavaScript objects. `node`, `platform` and `arch` identify the runtime. Omitting the version preserves the original report.

`GET /api/diagnostics/tasks` returns a [live chat task report](../plugins/workspace/pending-work.ts) with `at` in Unix milliseconds, `tasks` and `truncated`. The host returns up to 100 active tasks with known owners **per page**. The `summary` field gives counts by status across all active chats and file sizes `databaseBytes` and `walBytes` when available. Each task has a status, profile, workspace and chat IDs, update time, optional parent, up to 20 children, up to 20 dependencies and up to eight wait reasons per page. A wait may include a step ID and time, such as the next retry or a signal deadline. `lastStep` identifies the latest saved step if available. Run and step IDs are opaque. A task can finish between refreshes. Check `truncated` before treating an empty list as complete.

Pass `nextAfter` as `?after=<id>` for the next page, even if a task has since completed. `?focus=<id>` looks up a single task. `?related=<id>` returns a paged union of children and dependencies for a task with `hasMoreLinks`. It also accepts `after`. An expired focus or parent returns an empty list. Use opaque IDs exactly as returned. If a task has `nextWait`, pass it as `?focus=<id>&waitFrom=<nextWait>` to see more wait reasons. The offset counts current waits. Return to the first page if the list changes. Invalid or repeated parameters, `waitFrom` without `focus` and combining `focus` with `after` or `related` return `400`.

For one task, `?focus=<id>` includes `journal.entries` with up to 20 saved steps in reverse insertion order. Entries show an opaque step ID, a category, an outcome and a timestamp. Use `?focus=<id>&stepBefore=<journal.nextBefore>` to read the next page. Do not combine this with `waitFrom`. Overview and wait pages omit the journal.

A task records `steps` and `reclaims`. Where known, `startedAt` and `leaseUntil` use Unix milliseconds and `lastActivity` names a category from the [timing schema](../plugins/workspace/diagnostics.ts). No raw activity name, workflow input or scheduler key is returned.

A running task can include `checkpointWarning` with inclusive, zero-based `firstStep` and `lastStep` numbers. The warning means the last four phase results saved the same checkpoint without reporting progress. The host skips checks during waits and for results larger than 64 KiB. The response omits phase names and checkpoint values.

Task inspection requires workspace administration. Unauthenticated and guest requests receive `401`, phones without the grant receive `403` and writes receive `405`. This read starts no workers and requires no saved timings.

### Local diagnostics

Workspace administration is required to use `/api/diagnostics`. Guests have no route here. All three operations return the same [report](../plugins/workspace/diagnostics.ts).

| Method   | Result                                                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | Read `enabled`, retained `count` and the latest 50 `entries` in descending insertion order.                                            |
| `PATCH`  | Send `{"enabled":true}` to record or `{"enabled":false}` to stop and erase. Repeating the current setting preserves the current state. |
| `DELETE` | Clear the retained and queued timings and leave the switch in its current state.                                                       |

Each entry contains `run` and `step` (16 hexadecimal characters each), `activity` (a fixed label), `attempt`, `elapsedMs`, `at` (completion time in Unix milliseconds) and `outcome` (`ok` or `error`). A successful step may return a tool result that reports a command failure. Use the conversation to check what the tool returned.

A timing may also include `trace`, `span` and `parent` identifiers. `GET /api/diagnostics/traces` groups retained entries by trace, falling back to the run identifier for older records. Each row includes the trace identifier, latest completion time `at`, total `steps`, `failures`, `retries` and `elapsedMs`. The duration sums individual timings, which can overlap. Retries count attempts after the first.

To read the steps for a group, pass its 16 lowercase hexadecimal digits as `?trace=0123456789abcdef`. The response lists matching timings in reverse insertion order. Unknown or expired groups return an empty array. Malformed identifiers return `400`. Both reads require workspace administration.

Add the optional `channelId` query parameter to either trace read to filter by conversation. The host checks the conversation before selecting timings for its latest 1,000 submissions with a run ID. An unknown conversation returns `404`. A trace from a different chat returns an empty list. The host matches the existing run identifiers at read time. No conversation name or channel ID is added to the diagnostic log.

A malformed setting returns `400`. Unavailable storage returns `503`. If clearing fails, check the data folder and retry after restarting the host. [Retention and visibility](desktop.md#local-diagnostics)

### Workspace settings

`GET /api/appearance.css` serves the shared stylesheet with caching disabled. A missing stylesheet returns `200` with empty CSS. If the host data directory is missing or has become a regular file, the request returns `500`. [Configure shared styles](desktop-and-cli.md#make-your-own-appearance)

`GET /api/settings` and `PATCH /api/settings` return the same [public settings](../plugins/workspace/contract.ts) as `GET /api/bootstrap` under `settings`. Send only the fields you want to change. Omitted values stay as they were. If two devices change the same field, the last accepted write wins.

The fields are `userName`, `defaultWorkspaceDir`, `askFirst`, `theme`, `conversationView`, `codeSeconds`, `codeMemoryMiB` and `onboardingCompleted`. The host trims names and paths, rejects empty values and validates the workspace path before saving any part of the request. To change just the display name, send `{"userName":"Jamie"}`.

Only the host or a paired administrator may set `codeSeconds` (1–600, default 30) and `codeMemoryMiB` (8–256, default 64). Both accept integers. The built-in Code Mode tool reads them at the start of a new script. An unauthorized change rejects the entire patch with `403`.

`GET /api/managed-policy` lists setting sources, locks, shortcut layers and reload status, without local configuration paths. When a file is configured or a host plugin declares settings, bootstrap includes the same `managedPolicy`. Its optional `plugins` object maps each plugin name to fields containing `definition`, effective `value`, `source` and `locked`. `POST /api/managed-policy/reload` requires workspace administration and rereads the administrator files on the host. See [managed settings](desktop-and-cli.md#manage-several-installations).

`PATCH /api/plugin-settings/:name` requires workspace administration. Send one or more fields, for example `{"maxAuditRows":100}` to `/api/plugin-settings/approvals`. Use `null` to clear a personal preference. On success the response has the same shape as `GET /api/managed-policy`. An unknown plugin scope returns 404. Invalid values and unknown field names return 400. A conflicting lock returns 403 before any part is saved. Sending the effective locked value leaves personal preferences unchanged.

The `theme` setting on `/api/settings` selects the initial color mode (`dark`, `light` or `system`). A device can override an unlocked theme. The [interface preferences](#interface-preferences) hold the wallpaper, motion and optional theme override. Do not send wallpaper names as a color mode. [Theme files and appearance proposals](../plugins/appearance/contract.ts) use `wallpaper` for `Plain`, `Nocturne` or `Gradient`.

The folder picker accepts `root=home` (default) or `root=workspaces` and an optional slash-separated relative `path`. It returns `directory` and the immediate visible child folder names in `folders`. Local owners and paired owners can browse. Guest links and hosts using private chat folders cannot. Selecting a folder changes the form only. Save the setting or create a project to apply it.

### Interface preferences

Local and paired owners use `GET /api/preferences` to read `{ revision, preferences, photoId }` for their account. An empty record has revision 0 and a null photo ID. Guests have no access. A `preferences.updated` event tells clients to fetch a fresh snapshot. Reconnect also refreshes it.

`PATCH /api/preferences` accepts up to 512 KiB. For example, send `{"changes":{"motion":"Still","textSize":"Large"}}`. Omitted fields stay unchanged. Set `initialize: true` beside `changes` to seed a missing record without replacing existing settings. The [schema](../plugins/appearance/contract.ts) lists the accepted fields. A shortcut map replaces the previous overrides. A `projects` map changes only the named projects. Use a null value to remove one project’s display settings. Workspace code and access grants are outside this API.

`PUT /api/preferences/photo` accepts raw JPEG, PNG or WebP bytes with a matching content type, up to 12 MiB and 64 million pixels. It selects `Photo`. Use `GET /api/preferences/photo?id=<photoId>` for the current owner’s image. An unknown, replaced or deleted ID returns 404. `DELETE /api/preferences/photo` removes the image and resets an active photo wallpaper to `Plain`. Responses are private and uncached. Writes return a snapshot. Repeating the same update leaves the revision unchanged.

## Models

The model catalog and connection routes use the authenticated workspace owner's settings. Paired owner sessions can change these settings. A guest invitation grants no access to these routes.

For a provider that accepts account keys, send `provider` and `apiKey` to `POST /api/ai/api-key`. For a custom server, send `id`, `name`, `baseUrl`, `defaultModel` and the optional `apiKey` and `models` to `POST /api/ai/endpoint`. Send the endpoint key with its server address each time you save it. Omitting the key clears the saved endpoint key. The account-key route returns HTTP 400 for a custom endpoint.

`POST /api/ai/endpoint/discover` takes `baseUrl`, an optional `apiKey` and an optional `api`. It returns `{ models: string[] }` without saving the connection. An empty list lets the user enter a model ID manually. Both discovery and connection setup accept the [five API formats](providers-and-auth.md#3-local-and-custom-endpoints) listed by [`ENDPOINT_APIS`](../plugins/providers/contract.ts). The default is `openai-completions`.

For setup, `models` can contain ID strings and full [model definitions](../plugins/providers/contract.ts). The connection’s `api` applies to ID strings. A full definition sets `id`, optional `name`, `api`, positive integer `contextWindow` and `maxTokens`, boolean `reasoning` and `vision`, and `cost` with nonnegative `input`, `output`, `cacheRead` and `cacheWrite` rates in USD per million tokens.

To change just one model, send `POST /api/ai/endpoint/model` with the connection `id`, its `endpointVersion` as `version` and one full `model`. Copy the version from the latest model catalog. A new model ID adds a model. An existing ID replaces just that definition. The response is the updated catalog. Removing the endpoint gives `404`. A stale version gives `409`. Reload the saved settings before retrying. This operation preserves the key and default model.

An endpoint ID that belongs to a built-in provider returns `400`. If a catalog update reserves an ID that an older endpoint used, the built-in provider keeps the ID. Configure the endpoint again with a unique ID.

For a saved OpenRouter account, `POST /api/ai/connections/openrouter/models` checks the account's chat models and `DELETE` restores the bundled list. Both take no parameters and return the model catalog. The connection includes `accountModels: true` while the filter is active. A check leaves the previous selection in place on HTTP 403 (access unconfirmed), 409 (missing or changed connection, or a check in progress), 422 (no matching models) or 502 (upstream failure).

For a connection with `promptCache`, send `provider`, `retention` (`none`, `short` or `long`) and `warm` (boolean) to `POST /api/ai/prompt-cache`. The response is the updated catalog. Choose `long` only when `promptCache.long` is true. Enabling `warm` authorizes [additional provider charges](providers-and-auth.md#control-prompt-cost) and requires both `short` and `promptCache.canWarm`. Unsupported combinations return `400`. An unavailable connection or one without cache controls returns `409`.

| Route                                   | Methods      |
| --------------------------------------- | ------------ |
| `/api/ai/api-key`                       | POST         |
| `/api/ai/api-key/start`                 | POST         |
| `/api/ai/connections/:id`               | DELETE       |
| `/api/ai/connections/openrouter/models` | POST, DELETE |
| `/api/ai/default`                       | POST         |
| `/api/ai/endpoint`                      | POST         |
| `/api/ai/endpoint/discover`             | POST         |
| `/api/ai/endpoint/model`                | POST         |
| `/api/ai/oauth/:id`                     | GET          |
| `/api/ai/oauth/:id/cancel`              | POST         |
| `/api/ai/oauth/:id/submit`              | POST         |
| `/api/ai/oauth/start`                   | POST         |
| `/api/ai/prompt-cache`                  | POST         |
| `/api/models/catalogue`                 | GET          |

Send `{ "provider": "<id>" }` to `POST /api/ai/oauth/start` for browser sign-in or `POST /api/ai/api-key/start` for a plugin with `interactiveKey: true`. Both return a session. An unknown provider or unsupported sign-in method returns `400`. Use the same `/api/ai/oauth/:id` routes to read, answer or cancel it. Built-in keys still use `POST /api/ai/api-key`.

A session moves from `starting` through any provider prompts (`waiting_browser`, `waiting_code` or `waiting_device`). While `saving`, hide the cancel action. Cancellation cannot undo a write once it starts. Conflicting sign-ins and disconnections return 409 until the write finishes. Read the terminal status (`completed`, `failed` or `cancelled`) before reporting the result. Finished attempts remain available for one minute.

Model-provider sign-in states carry a numeric `revision`. Ignore older snapshots for the same attempt when combining HTTP and event updates. An active input question also has a `promptId`. Send that identifier with the answer as `{ "promptId": "…", "code": "…" }` to `POST /api/ai/oauth/:id/submit`. A missing identifier returns `400`. A previous or already answered question returns `409` without consuming the current question. An unknown or discarded attempt returns `404`. Link updates can increase the revision while keeping the same question identifier.

An empty answer is accepted only for a text question with `promptOptional: true`. Text, secret and manual-code questions otherwise require a nonempty answer. Select questions require one of their listed option IDs. Older snapshots without question metadata default to `promptId: null` and `promptOptional: false`; refresh the sign-in state before submitting them.

## Agents and conversations

| Route                                         | Methods            |
| --------------------------------------------- | ------------------ |
| `/api/attachments`                            | GET, POST          |
| `/api/channels/:id/preview`                   | GET                |
| `/api/channels/:id/preview/:revision`         | GET                |
| `/api/attachments/:id`                        | GET                |
| `/api/attachments/:id/preview`                | GET                |
| `/api/agents`                                 | GET, POST          |
| `/api/agents/:id`                             | GET, PATCH, DELETE |
| `/api/agents/:id/tools`                       | PATCH              |
| `/api/agents/:id/tools/:name`                 | DELETE             |
| `/api/channels`                               | GET, POST          |
| `/api/channels/:id`                           | GET, PATCH, DELETE |
| `/api/channels/:id/context`                   | GET                |
| `/api/channels/:id/instructions`              | GET                |
| `/api/channels/:id/usage`                     | GET                |
| `/api/channels/:id/handoff`                   | GET                |
| `/api/channels/:id/compact`                   | POST, DELETE       |
| `/api/channels/:id/fork`                      | POST               |
| `/api/channels/:id/messages`                  | POST               |
| `/api/channels/:id/submissions/:submissionId` | GET, DELETE        |
| `/api/channels/:id/read`                      | POST               |
| `/api/channels/:id/stop`                      | POST               |
| `/api/subagents`                              | GET                |

The `GET /api/channels/:id` response includes conversation `usage`. Add `inputTokens`, `cacheReadTokens` and `cacheWriteTokens` to get all prompt tokens. The first field counts only uncached input. Each assistant message with usage reports `input`, `cacheRead`, `cacheWrite` and `output`. Both levels include `totalTokens` and `cost`. A provider may omit a cache breakdown or have no price in the model registry.

`GET /api/channels/:id/instructions` returns [RecordedInstructions](../plugins/chat/contract.ts) for the host owner and paired owner devices. Select a saved request with `?request=<id>`. Use `?before=<next>` to page through up to 50 requests at a time. Both accept positive safe integers. The default selects the newest attempt on the page. Unknown, expired or cross-chat IDs return 404. `prompt` is the active system text and `toolMenu` the tool section. The response also lists the sections, masked declarations as JSON strings, nested flags and extension contributions. Bytes and token estimates describe the original text before masking. The host reconstructs the current prompt from context when no records are available, with `request: null`. This endpoint sends `Cache-Control: no-store`. Guest access to the discussion or transcript does not grant access. See [Agent instructions](chat.md#inspect-agent-instructions) before copying a response.

`GET /api/channels/:id/usage` returns [UsageReport](../plugins/chat/contract.ts). The `context` object contains estimated tokens used, the model window, background and blocking thresholds, and estimated parts. The thresholds apply the conversation's saved compaction settings and selected model's overrides. Unknown limits and unavailable thresholds are null. Disabled compaction makes both thresholds null; a zero background budget makes `background` null. The `workspace` array aggregates saved replies by UTC day, project, model, machine and scope (`chat`, `helper` or `other`). Each row includes tokens, estimated USD cost and the number of replies with unavailable prices. The response excludes prompt bodies.

For a completed direct `bash` call, `messages[].toolCalls[].details.exitCode` contains the shell’s numeric exit status when available. If the command was blocked, interrupted or recorded by an earlier host, the field can be absent. Use `status` and `result` to interpret the call. A missing code does not mean success.

A completed direct `edit` or `write` call can include a unified patch in `messages[].toolCalls[].details.patch`. When this field is absent, use the ordinary result. In particular, a missing patch does not mean the file was unchanged. Patches can include deleted text and local paths. [File change behavior](spec.md#file-changes-in-chat)

Use `PATCH /api/agents/:id/tools` with a nonempty map of tool names to booleans, for example `{"write":false,"read":true}`. The host applies only those changes in one transaction. This preserves independent edits from another device and retains the project’s own selection while parent restrictions are in force. Fetch the settings record to read effective permissions. The existing `PATCH /api/agents/:id` with `enabledTools` replaces the whole list.

The bootstrap response lists agent-authored tool definitions in `savedTools`. Each record has a name, owner agent ID, description and JavaScript body. Use the owning agent’s `enabledTools` field to change availability with `PATCH /api/agents/:id`. Deleting the definition returns 404 if the agent does not own the name. [Tool authoring](connections-and-skills.md#create-a-tool-from-chat)

When marking a reply read, send `POST /api/channels/:id/read?at=<lastMessageAt>` with the timestamp of the displayed answer. The host ignores a stale or repeated timestamp. With no `at` parameter, it marks the latest assistant answer read. This action leaves the chat’s activity time unchanged.

## Skills and tools

| Route                            | Methods            |
| -------------------------------- | ------------------ |
| `/api/tools`                     | GET                |
| `/api/skills`                    | GET, POST          |
| `/api/skills/:slug`              | GET, PATCH, DELETE |
| `/api/skills/project/:agentId`   | GET, PUT           |
| `/api/skills/templates/:agentId` | GET                |

`POST /api/skills` creates a saved skill and returns 201. An existing `slug` returns 409 and leaves that skill unchanged. Use `PATCH /api/skills/:slug` to edit it.

`GET /api/skills/project/:agentId` lists eligible files in a local workspace or configured SSH project with `slug`, `revision`, `summary`, `frontmatter`, `instructions`, `enabled` and optional `manual`. The review includes the YAML header without the delimiter lines. PUT sends `slug`, `revision` and a boolean `enabled` and returns `{"ok":true}`. Repeat GET to refresh the list. When enabling, a stale revision or a saved skill with the same slug returns 409. SSH machine read permissions are checked before and after listing. A denied read returns 403. A machine without a configured folder or a project without work access lists no files. [Project skills](connections-and-skills.md#project-skills)

`GET /api/skills/templates/:agentId` lists readable [prompt templates](connections-and-skills.md#prompt-templates) and approved project skill commands. Pass `profileId` when choosing a profile for a new project chat. For an existing chat, pass `channelId`. A mismatched conversation or profile returns 403. To use a template, send its `slug` as `skillSlug` and its `template.revision` as `templateRevision` with the message. An outdated revision returns 409.

When `template.arguments` is `"positional"`, the host expands dollar parameters, treats assignments as words and adds unused values on a new line. Omit `templateExtras`. The host reads the syntax from the reviewed file. For a project skill, `template.arguments` is `"skill"`. The host checks the enabled file revision again on send, keeps the instructions literal and appends the user’s text.

If a double-brace template leaves positional or named arguments unused, pass `templateExtras` with the reviewed choice. Use `"include"` to append them in input order or `"omit"` to leave them out. The host returns 400 if the choice is missing or invalid, or the template omits selected context. This applies to the opening `message` and subsequent `content`, including steering and follow-ups. The transcript records the accepted `renderedPrompt` and the choice when supplied.

The two project lists return empty arrays for absent or excluded directories. A directory read failure returns 503 with a retry message.

Skill creation and updates accept independent optional booleans `discoverable` and `shareWithPeers`. New skills default to `false` for both. PATCH preserves omitted fields. An empty `agentIds` list targets all workspaces. Discovery offers the slug and summary or title to eligible user chats with `load_skill` enabled. Only `shareWithPeers` permits listing a skill on an exposed agent's public card or requesting it through A2A. [Skill visibility](connections-and-skills.md#choose-who-can-use-a-skill)

## Approvals and audit

`GET /api/approvals?status=pending` lists up to 200 requests. Add `channelId` for all pending requests in one chat. Use the request’s `id` for `POST /api/approvals/:id/decide`. A later response in the same run can reuse `toolCallId`. Retrying an earlier decision leaves the later request pending. After a workspace copy or recovery, fetch pending requests again. A relocated file request gets a new ID.

A request that requires individual confirmation accepts only `allow_once` or `deny`. This includes an action awaiting review when an administrator locks `askFirst` to true. A broader decision returns 409, leaves the request pending and saves no rule.

`POST /api/approval-rules` accepts `toolName`, a `decision` of `allow`, `ask` or `deny`, and optional `agentId` and `scopePattern`. Both optional fields default to `*`. An explicit blank pattern returns 400. For local `bash` rules, the host also rejects uppercase letters, embedded whitespace, slashes and [program names that require the exact command](../plugins/approvals/command-scope.ts). For `git status`, use the request’s `scope` as the pattern. `git*` can match `git-lfs` but misses the command digest.

In `GET /api/approval-rules`, an optional `legacyMcp: true` on a saved rule means it matches the former name of each connected tool, including names embedded in remote scopes. Migration changes marked allows to requests for confirmation. New rules always match current names. See [connected tool permissions](connections-and-skills.md).

`GET /api/activity/tasks` returns one [active row](../plugins/approvals/contract.ts) per unfinished chat on this host. Local owners and paired owner devices can read it. Each row includes `channelId`, `agentId`, `profileId`, `parentChannelId`, a positive `tasks` count and a `state` of `approval`, `queued`, `running`, `waiting`, `worker`, `capacity`, `timer`, `children` or `finishing`. A `worker` row needs an operation missing on the current worker. A `capacity` row shares a concurrency key with work that must finish first. The host omits operation names and keys.

A `running` row can include `runningTools`, the number of calls the host sees executing. It excludes parked calls and avoids counting a parent alongside its child. The engine’s `tasks` count can differ. When `runningTools` is absent, `phase` can show `thinking`, `replying`, `retrying`, `compacting` or `waiting_tool` on a `running`, `timer`, `children` or `waiting` row. Both fields can be absent after a restart.

`steering` and `followUps` count pending messages for this chat alone. A `timer` row may include `wakeAt`, the earliest known wake time in Unix milliseconds. Use `?agentId=ID` to select a project or profile. A parent outside the result appears as `null`. The response omits prompts, workflow inputs, tool arguments and signal payloads. Settled work leaves this list.

`GET /api/audit` lists recent events, newest first. Events with the same timestamp appear in reverse insertion order, including in CSV exports. It accepts an optional `agentId` and numeric `limit`. The filter matches the event’s recorded agent or the profile used by its project chat. After chat deletion, only the recorded agent ID can match. The host defaults to 200 rows, rounds finite limits down and clamps them to 1–1,000. An empty or nonnumeric limit uses the default. `GET /api/audit/export.csv` returns up to 1,000 recent events across all workspaces, independently of the filters in the app. The `approvals` plugin’s effective `maxAuditRows` caps both responses. When `allowAuditExport` is false the CSV endpoint returns 403.

| Route                       | Methods                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/activity/tasks`       | GET                                                                                                                                           |
| `/api/approval-rules`       | GET, POST                                                                                                                                     |
| `/api/approval-rules/:id`   | DELETE                                                                                                                                        |
| `/api/approvals`            | GET                                                                                                                                           |
| `/api/approvals/:id/decide` | POST. Send `decision`. For one-time [policy](app-extensions.md#add-an-approval-policy) and service confirmations, use `allow_once` or `deny`. |
| `/api/audit`                | GET                                                                                                                                           |
| `/api/audit/export.csv`     | GET                                                                                                                                           |

## Connected tools and agents

`GET /api/apps` and `GET /api/bootstrap` list each connection separately. If tome cannot read one connection’s saved credentials, that connection reports `status: "error"`, a recovery message in `lastError` and no tools. Other connections stay visible. Restore the original key or reconnect the affected app.

| Route                          | Methods       |
| ------------------------------ | ------------- |
| `/.well-known/agent-card.json` | GET           |
| `/.well-known/agent.json`      | GET           |
| `/api/a2a`                     | POST          |
| `/api/a2a/peers`               | GET, POST     |
| `/api/a2a/peers/:id`           | PATCH, DELETE |
| `/api/a2a/peers/:id/refresh`   | POST          |
| `/api/a2a/peers/:id/tasks`     | POST          |
| `/api/apps`                    | GET, POST     |
| `/api/apps/search`             | POST          |
| `/api/apps/:id`                | PATCH, DELETE |
| `/api/apps/:id/google-sign-in` | POST          |
| `/api/apps/:id/sign-in`        | POST          |
| `/api/apps/:id/configuration`  | POST          |
| `/api/apps/:id/authentication` | POST          |
| `/api/apps/:id/context`        | POST          |
| `/api/apps/:id/sign-out`       | POST          |
| `/api/apps/:id/cancel-sign-in` | POST          |
| `/api/apps/:id/reconnect`      | POST          |
| `/google-workspace-callback`   | GET           |
| `/app-sign-in-callback`        | GET           |

A connected app can include `context: { resources, prompts }` with booleans for the two catalogs. Call `POST /api/apps/:id/context` with a private owner chat’s `channelId` and an `action`. The host checks the connection and workspace grants before returning data.

| Action     | Other fields                                                          | Reply                                                                                                                         |
| ---------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `list`     | None                                                                  | `{ resources, resourceTemplates, prompts }` with names, fixed URIs, parameterized addresses (`uriTemplate`) and prompt inputs |
| `resource` | `uri` from a resource or a filled-in template, up to 8,192 characters | `{ text }`                                                                                                                    |
| `prompt`   | `name` and optional string map `arguments`                            | `{ text }`                                                                                                                    |

A server that reports resource or prompt changes triggers an `app.catalog` event with `appId`. Refetch the open list for that app. No content or arguments travel with the event.

These requests never post a message. A lost grant returns 403. A changed or disconnected app returns 409. Partial or non-text results return 422 and text over 65,536 UTF-16 code units returns 413. Closing the request cancels the read.

## Computer

For a remote folder, `files` supplies the `machine` value. Include that exact value, `channelId` and a workspace-relative `path` when calling `transfer`. GET downloads up to 8 MiB as bytes. POST accepts `{ "dataBase64": "AA==" }` and returns 201 for a new file, or 409 if the destination exists or the machine changed.

Read `isolateWorkspaces` from `GET /api/bootstrap`. When true, include `channelId` in the query for `file`, `files`, `terminal/reset` and the terminal WebSocket. For example, use `/api/computers/agent-tome/file?path=notes.txt&channelId=<chat-id>`. Missing, unknown or mismatched channel IDs return 404. Use the chat ID from the channel response. The agent ID alone selects the browser and activity log. For shared projects, send the chat ID too. Helpers can have a separate machine. A mismatched chat ID returns 404. Files, file previews, terminal reset and the default terminal socket use the assigned remote folder when configured. A disabled or missing machine or a command-only alias returns 409 on the workspace HTTP routes and rejects the terminal socket. Named local terminal sessions cannot attach to a remote workspace.

| Route                                      | Methods    |
| ------------------------------------------ | ---------- |
| `/api/computers/:agentId/activity`         | GET        |
| `/api/computers/:agentId/browser/navigate` | POST       |
| `/api/computers/:agentId/control`          | POST       |
| `/api/computers/:agentId/file`             | GET, PATCH |
| `/api/computers/:agentId/files`            | GET        |
| `/api/computers/:agentId/transfer`         | GET, POST  |
| `/api/computers/:agentId/screenshot`       | GET        |
| `/api/computers/:agentId/status`           | GET        |
| `/api/computers/:agentId/terminal/reset`   | POST       |

## Event streams and host APIs

| Endpoint                          | Use                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/ws/objects`                     | Live host and paired-device objects. Each session has separate handles. Use the [object client](../../../packages/kit/docs/live-application.md#connect-a-second-process) after authentication.                                                                                                           |
| `/ws/events`                      | Live text, approvals, model sign-in, tool registration, conversations and computer activity. The browser validates each frame against the [shared event schema](../src/contracts/workspace-events.ts) before updating chat. Unknown event types and incomplete frames are ignored.                       |
| `/ws/events?sequence=1`           | Same authorization and events, wrapped as `{ "sequence": 1, "event": … }`. Numbers restart at 1 on each connection. Ignore duplicates and refresh the current view on a gap or reconnect. Slow clients with at least 4 MiB queued are disconnected. Never retry a write to repair a missed notification. |
| `/ws/computers/:agentId/terminal` | Interactive shell input, terminal output, resize and reset.                                                                                                                                                                                                                                              |
| `/ws/computers/:agentId/screen`   | Browser frames and input for the current control holder.                                                                                                                                                                                                                                                 |

For a browser, use `/ws/events?sequence=1&heartbeat=1` for chat activity and `/ws/objects?heartbeat=1` for live objects. The host pings these connections every 25 seconds and drops any that miss a pong by the next ping. It sends `{"heartbeat":1}` immediately and after each WebSocket pong. Ignore these frames when counting events. After the first heartbeat, the web app replaces the connection if 50 seconds pass without another heartbeat. It refreshes the current view and leaves unsent input in place. Clients that omit `heartbeat=1` receive no heartbeat messages. An object connection never subscribes to chat events.

On `stream.retry_scheduled`, clear the failed attempt’s live text, thinking and tool rows. The event’s `retry` object includes `attempt` starting at 1 and `retryAt` in Unix milliseconds. The host retries automatically. A channel refresh can show the same schedule in `streaming.retry`. Clear it when the turn resumes or ends.

Use `stream.thinking_start` to show an indicator before a summary is available. Append `delta` on `stream.thinking_delta` or `stream.text_delta`. On `stream.thinking_end` or `stream.text_end`, replace that field with `content`, the complete visible summary or text for this turn. The host can omit an unchanged text end. Clear the indicator on thinking end, turn start or stream end. An empty summary means there is nothing to display. Channel snapshots include `streaming.thinkingActive` while a reasoning block is in progress.

On `compaction.updated`, refresh `GET /api/channels/:id` for the event’s `channelId`. Clear the indicator when the snapshot omits `compaction`. The message stream has its own lifecycle.

On `queue.updated`, refresh the owner’s `GET /api/channels/:id` for the event’s `channelId` and any open parent displaying that helper. Refresh again on `stream.turn_start` and `stream.end`. The queue event carries no message content.

The response can include `messageQueue`, ordered by submission ID. Each item has `channelId`, `submissionId`, `delivery` (`followUp` or `steer`), `status` and display `content`. Optional fields are `guestName`, `skillSlug`, `attachments` (file summaries), `fromOwner` and the owner's `requestId`. Only owner messages with `status: "queued"` support the owner withdrawal route. Group by channel. Treat an absent array as empty.

- `queued` indicates a waiting message in this chat or one of its direct helpers. Once the message appears in history, remove it from the queue.
- `unanswered` in this array identifies an input that never reached the transcript before the run ended. Only the affected thread includes it. Offer the text for copying until a new input reaches the transcript. The sender can return an owner message to the draft. Cancelled items stay hidden. Never resend an interrupted message automatically.

On `stream.end`, refresh `GET /api/channels/:id`. The desktop client keeps the last successful text in view until the refreshed transcript replaces it. Discard a failed draft and start each new turn with an empty buffer. The client controls how fast text appears. A single event can contain several sentences.

Match tool frames by `channelId`, `runId` and call ID within the current turn. Keep one row per call, in first-seen order.

- `stream.tool_preparing` can repeat. Replace the previous proposal. The arguments may be empty. Early frames can include a path, a read range or a command. For `write` and `edit` the optional `toolCall.draft` carries `before`, `after` and, for edits, the one-based `change` number. Each text excerpt retains at most 1,024 UTF-16 code units plus a leading ellipsis for a truncated excerpt. A draft is provisional. Never execute or apply it.
- Approval may intervene. `stream.tool_start` marks execution. Ignore late preparation frames once execution begins.
- `stream.tool_parked` sets `toolCall.parked` to `sleep` or `wait`. Keep the row open. A new start, progress or end for this call clears the wait.
- `stream.tool_progress` supplies `callId`, `name` and `output`. Replace the previous output snapshot. When an output limit drops text, the optional `omitted` object reports `bytes` and `lines` for this snapshot. These counts can include part of a line. Clear a previous omission notice if a newer snapshot omits this object. A reconnect can return the same counts on a streaming tool call. Some tools finish without emitting progress.
- `stream.tool_end` settles the call. A rejected call can finish without starting. Ignore later progress for a settled row and reload the channel for the saved result. Clear live rows at the next turn boundary.

A WebSocket client can pass `tome-token.<token>` as its subprotocol. Choose the page origin for web requests. The [security model](security.md) documents host and origin checks.

`createTomeServer({ appExtensions, disabledApps, extensions, offeredExtensions, disabledExtensions, extensionFiles, watchExtensions, sessionWorkers, isolateWorkspaces, maxSubagentDepth, dataDir, port })` returns the server and its runtime, computer and connection managers. `runtime.reloadExtensions(fullHostSet)` updates trusted host extensions. Runtime application code and public interfaces are exported from the [server entry point](../src/index.ts). [Host extension example](connections-and-skills.md#extend-an-agent-in-node)

To add an MCP connection, send `POST /api/apps` with a name and one endpoint.

| Transport     | Example request                                                              |
| ------------- | ---------------------------------------------------------------------------- |
| Local process | `{"name":"Files","transport":"stdio","command":"node","args":["server.js"]}` |
| HTTP service  | `{"name":"Issues","transport":"http","url":"https://example.org/mcp"}`       |

The host trims the name and active endpoint. Omit the unused endpoint field or set it to `null`. Both returned records include `command` and `url`, with the unused one set to `null`. A blank command, an invalid HTTP or HTTPS URL, or two active endpoints returns HTTP 400 before the connection is saved. The local command runs on the host. Only configure a program you trust.

Remote browser sign-in and bearer tokens require HTTPS. An HTTP server on `localhost`, `127.0.0.1` or `[::1]` can use these methods for development. Fragments, embedded credentials and token parameters in the URL are rejected. When an old address contains them, the server returns `reenterAddress: true`, the origin in `url` and an error status. Ask for the full replacement endpoint before using `POST /api/apps/:id/configuration`.

Only a local command accepts `cwd`, nonempty `args` or `env`. Set `cwd` to an existing absolute folder on the host to start the command there on every connection. If omitted, the process inherits the host’s working directory. Variable names use letters, digits and underscores, cannot start with a digit and exclude `__proto__`. Command, argument and environment values cannot contain NUL. Only HTTP accepts `bearerToken` (1–8,192 printable ASCII characters without whitespace). Invalid combinations return 400 without launching or persisting the app. [File import](connections-and-skills.md#use-an-existing-mcpjson-file) sends the same request after client-side review.

To search, send `{ "q": "notes" }` with 2 to 80 characters to `POST /api/apps/search`. Each result contains `name`, `description` and `url`. Empty results return an empty array. A registry failure returns 502. Search leaves stored connections unchanged.

Pass `gmailCompose: true` when creating a Gmail connection through `POST /api/apps` to request permission to draft and send. Omitting it requests read-only access. The `agentIds` array holds workspace IDs. The desktop form sends the active profile ID by default. API clients should send an explicit list. On creation, an omitted list defaults to `[]`, which grants access to all current and future profiles and projects. An assigned project chat needs both IDs when the list is restricted. With `PATCH /api/apps/:id`, omitting the field preserves access and sending `[]` expands it to all workspaces. Google confirmation requests appear among the usual approvals and accept `allow_once` or `deny`. [App setup](connections-and-skills.md#connect-an-app)

For automatic HTTP setup, omit `bearerToken` and `browserSignIn`. When the server requires authorization, the app record reports `signInRequired: true`. To register for browser sign-in without the initial connection attempt, send `browserSignIn: true` and optionally `clientId` for an existing public client. To use a token, send `bearerToken` alone.

Use Google sign-in when adding or configuring a Google preset. Sending `bearerToken` for a preset to `POST /api/apps` or `POST /api/apps/:id/configuration` returns 400 and leaves stored credentials unchanged.

`GET /api/apps` reports connection progress and tools. During a temporary HTTP failure, `retryAt` gives the next planned discovery attempt in UTC. A record can have `signedIn: true` while the grant needs renewal or tool discovery has failed. A manually supplied token sets `usesAccessToken: true`. No credential value is returned. Before invoking a tool, check `status: "connected"` and the current `tools` list.

- `POST /api/apps/:id/configuration` edits a connection on the host. Send its current `updatedAt` and a `connection` object in the `POST /api/apps` format, including the existing `agentIds`. Use the exact `updatedAt` returned by the host, including after a token renewal. A stale revision or a different workspace selection returns 409. Fetch the current record and review the changes before trying again. A name change keeps the connection, ID and credentials. Use the authentication route to change credentials on the same endpoint. A new address, transport, command, argument list or working folder replaces the connection. Only newly supplied credentials apply. Use the returned ID for future requests. The tool prefix and the enabled state stay the same.
- `POST /api/apps/:id/authentication` changes an enabled HTTP connection in place. Send `{"method":"automatic"}`, `{"method":"browser"}` with an optional `clientId`, or `{"method":"token","bearerToken":"..."}`. This replaces the previous credentials and cancels pending tool requests for the connection. Tool-specific allow rules return to `ask`. Automatic token renewal preserves the rules. Send this request from the host.
- For a built-in Google Workspace or GitHub endpoint, `{"method":"registration","client":{"clientId":"...","clientSecret":"..."}}` saves an encrypted registration per connection. Omit `clientSecret` if none was issued. A browser request without a client ID clears the local override. Google Workspace accepts only registration or resetting the browser method. The response carries `clientSetup: "required"` when setup is needed or `clientSetup: "saved"` for a saved override. It never returns registration secrets.
- `POST /api/apps/:id/sign-in` or `POST /api/apps/:id/google-sign-in` returns `{ "url": "..." }` on the host computer. Open the link there. For an MCP app with a saved registration, a changed sign-in service returns 409. Review the service and update the registration with `POST /api/apps/:id/authentication`. The provider returns to `/app-sign-in-callback` or `/google-workspace-callback`. Send one `code` and the matching `state`. Duplicate values, an error mixed with a code, tokens in the query or a conflicting issuer invalidate the attempt. The HTML response disables caching. A 200 response can mean the grant was accepted while discovery still needs attention. A rejected sign-in returns 400.
- `POST /api/apps/:id/cancel-sign-in` invalidates an unfinished sign-in and returns `{"ok":true}`. `POST /api/apps/:id/sign-out` discards the saved local grant for an enabled HTTP app and returns its updated record. The app ID, registration and workspace assignments survive. Only the host can cancel or sign out. [Sign-in results](providers-and-auth.md#remote-mcp-sign-in)

A private chat may receive an `app_access` approval with scope `app:sign-in`. Always display the reason. The approval contains a host-assigned `args.appId`.

- For a new service, show `args.suggest` (the canonical endpoint), `args.profileId` and, when different, `agentId` (the project). On explicit acceptance on the host, send `POST /api/apps/requests/:approvalId` without a body. The host reads the original request and returns the saved connection. A retry while pending returns the same record. The route rejects a paired device (403), an unknown request (404) and a changed or completed request (409).
- For a saved app, skip the add step. Use the returned app ID to start sign-in when required.
- Use the approval endpoint with `deny` to decline or `allow_once` to resume. The host checks that the service is still assigned and offers tools, prompts or resources. Declining leaves any saved app in place. The agent cannot complete OAuth.

A configured `TOME_A2A_TOKEN` grants access to the A2A RPC endpoint. `POST /api/a2a` accepts one JSON-RPC request or an array of 1 to 20 requests. The host processes a batch in order. An empty or oversized batch returns HTTP 200 with a single JSON-RPC error (`code: -32600`, `id: null`) before any request runs.

The A2A endpoint accepts `SendMessage`, `GetTask` and `CancelTask` over JSON-RPC 2.0. Set `A2A-Version: 1.0`. [Request format and errors](subagents-and-a2a.md#receive-a-task-from-another-agent). Older clients can use `agents/list`, `tasks/send`, `message/send`, `tasks/get` and `tasks/cancel`. tome peers can request tool activity via `metadata.tomeActivity` on a task lookup. The authenticated `tome/threads/targets` and `tome/threads/copy` methods handle destination discovery and reviewed text copies. These are tome extensions. The tool protocol uses a distinct MCP connection registered under Apps. [A2A guide](subagents-and-a2a.md)

## Widget history

An eligible HTML preview adds `widget: true` to the text response. Use the [`chat.widget` contract](../plugins/attachments/contract.ts) with an attachment ID on `/ws/objects`. The HTTP fallback uses `/api/attachments/:id/widget`. Host sessions and paired owners may access the file. These history and restore operations require owner access. A separate widget grant enables [live widget sync](#live-widget-sync).

- `GET` returns the file `version`, connection count `viewers`, up to 30 `files`, current `json`, state `revision`, and `history` metadata. For a file without saved data, `copyFrom` identifies the closest older version with data in the same chat and widget. Otherwise it is `null`. A new file starts at revision zero with `"{}"`. The initial file page contains the newest versions in the same chat and widget ID.
- `POST` takes `{ "method": "save", "input": { "expected": 0, "json": "{\"count\":1}" } }`. Send the last observed state revision in `expected`. The host accepts up to 1 MiB of UTF-8 JSON for each saved value. Success returns the new revision. Allow 4 MiB plus 64 KiB for the request envelope with two escaped values, metadata and presence. Use the same limit on the object socket.
- A plain `save` requires the current revision. To reconcile changes from another window, include `previous`, the JSON string the frame last loaded or successfully submitted. The host applies changes to independent object fields in the current state. Lists count as one field. Overlapping edits, a gap of 32 or more revisions, an intervening restore or an oversized merge return HTTP 409. Read the latest value after a merge.
- `restore` takes `{ expected, from }`. It appends the value at `from` to the current file. Both restore and plain save refuse a stale revision with HTTP 409.
- `copyState` takes the `{ id, version, revision }` from `copyFrom` after an owner chooses to copy. The host checks the source again and appends revision 1 only if the destination still has no state. A mismatch returns HTTP 409. The two files stay independent.
- `earlier` takes `{ before }` and returns up to 30 older files. Use the smallest file version on the current page.

### Live widget sync

Use `/api/attachments/:id/widget/live` as an owner or append `/resources/attachments/:id/widget` to the authorized guest discussion route. A `GET` returns the checked HTML and filename. The `attachments` resource grant covers a single widget. Use the [packet schemas](../plugins/attachments/contract.ts) for `POST`.

1. Open with `{tab}` using a fresh UUID v4. The host replies with `self`, `people`, `token`, `revision` and current `json`.
2. Send `{tab, token, revision}` to refresh. The host returns `json` when the revision changes. Attach `presence` with an optional normalized `cursor`, `selection` and `json` value. The serialized presence value can use up to 4 KiB of UTF-8 JSON. Each live room accepts 32 participants. Presence expires after six seconds without a refresh. Send `leave: true` when leaving.
3. Editors may include `save: {expected, previous, json}` with the base revision, last known serialized value and proposed replacement. The host merges independent changes. Use the returned revision and value for the next edit.

An exact retry can confirm a change already in the current state. If another editor changed the same field and returned it to the earlier value, the host rejects a stale save. HTTP 409 means the audience or data changed. Stop and review the new state before writing again.

### Widget action requests

Use `POST /api/attachments/:id/widget/actions` from the host browser only. Paired devices and guests cannot serve action requests. A [packet](../plugins/attachments/contract.ts) holds at most 16 KiB. The browser keeps a private UUID v4 in `session` for this run. The agent sees a separate temporary handle. Keep the private ID outside the frame.

1. After the owner enables actions, send `{session, action: "enable", actions}`. Send an empty `actions` array to allow reviewed inspection and edits only. Each entry in `actions` has a unique `name`, `input` type and `output` type. One tab can serve each file with at most 32 enabled files per host.
2. Send `{session, action: "poll"}` every second. A reply is `{}` or includes a `request`. Named actions have `{id, name, value, running}`. For `{id, review, text, running}` follow the review flow below. A file can have one outstanding request. It expires after 60 seconds.
3. Show the action and input to the owner. Send `{session, action: "run", id}` or `{session, action: "decline", id}` for that decision. Dispatch to the [registered handler](ui-extensions.md#register-an-action-for-the-agent) only after a successful run reply with a matching ID and `running: true`. A poll cannot authorize dispatch.
4. Send `{session, action: "result", id, value}` or `{session, action: "failed", id}`. If access changes, the request expires or a reply is lost, stop and check the widget before starting a new request. Replaying a decision or result returns HTTP 409.
5. Send `{session, action: "stop"}` when closing, changing handlers or disabling actions. The session also expires after ten seconds of inactivity. Download offers stay in the browser.

For [inspection and edits](ui-extensions.md#inspect-or-edit-an-enabled-chat-widget), present the exact `text` outside the frame. For `review` values `source`, `state` and `changes`, the owner’s `run` approves that text or applies the edit against its original revision. No handler or result packet is involved. For `display`, request a report from the frame and freeze its JSON before showing it. If approved, send `{session, action: "display", id, text}` with that exact JSON string. It contains integer `width` and `height`, boolean `visible` and the `errors` list. A `decline` ends any unapproved request.

## Attachment previews

`GET /api/attachments/:id/preview` uses the same authentication as downloading the attachment. It returns a JSON object with a `text` field. [Text and source file extensions](../plugins/chat/contract.ts) accept at most 256 KiB and reject zero bytes. A missing attachment returns 404. A rejected preview returns 422. The response contains data for the reader and source viewer.

## Notes

The owner uses `/api/channels/:channelId/notes` on a user-started chat. The guest uses `/api/share/:id/notes` with the discussion cookie and the configured origin for writes. Both routes require the notes service. See [request schemas](../plugins/notes/contract.ts) and [access rules](sharing.md#share-notes).

The server checks access on each request inside the database transaction. A group operation accepts a `POST` body of up to 65,536 bytes. Malformed UTF-8, invalid JSON, nonfinite numbers and invalid operations return 400. Oversized bodies return 413. If a concurrent edit wins, the server returns 409. Reload the group before revising your change.

Add `?live=` to GET for a snapshot with `kind`, `token` and `value`. Send `?live=TOKEN` to request a delta. Include `&textEdits=1` if your client can apply string splices using UTF-16 offsets. Omitting it keeps whole-string replacements. A delta includes `kind`, `base`, `token` and `edits`. Apply the [JSON edits](../../../packages/kit/README.md#connect-a-live-view) only when `base` matches your last token. Otherwise request a snapshot. Access checks apply even to empty updates.

Owner reads include an `audience` string. For an owner `add` or `edit`, send that string with the revision to reject a change in effective sharing with HTTP 409. The browser sends it when it syncs offline drafts. An owner `add` can include a lowercase UUID v4 in `localId`. Duplicate IDs return 409. Guests cannot set either field.

`GET` lists visible note groups with `id`, `title`, `access`, `revision`, ordered `notes` and optional `documents`. A document summary contains `id`, `title` and `agent`. Use [document sync](#live-document-sync) for the text.

`POST` accepts one JSON object per operation. Include `action`. Group creation and deletion return the group ID. Document creation returns `{id, document}`. Other changes return the updated group. Fetch the list again for the latest summaries and access details. Include the last observed integer `revision` and group `id` on every change except creation.

| Action             | Additional fields                                                                                         | Who    |
| ------------------ | --------------------------------------------------------------------------------------------------------- | ------ |
| `create`, `rename` | `title`                                                                                                   | Owner  |
| `access`           | `access` as `private`, `read`, `edit` or `selected`                                                       | Owner  |
| `grant`            | `member` invitation ID and `access` as `none`, `blocked`, `read` or `edit` for a non-private group        | Owner  |
| `delete`           | None                                                                                                      | Owner  |
| `add`              | `text`                                                                                                    | Editor |
| `edit`             | `note` ID and `text`                                                                                      | Editor |
| `move`             | `note` ID and zero-based `index`                                                                          | Editor |
| `new-document`     | `title`, optional `kind: "board"` and optional `group: {id, revision}`. Omit `group` for a private group. | Owner  |
| `rename-document`  | `document` ID and `title`                                                                                 | Owner  |
| `document-access`  | `document` ID and `agent` set to `none`, `read`, `edit`, `helpers-read` or `helpers-edit`                 | Owner  |
| `remove-document`  | `document` ID and its current `version`                                                                   | Owner  |
| `remove`           | `note` ID                                                                                                 | Editor |

A stale revision returns HTTP 409. Fetch the current notes and resolve the conflict before submitting another edit. A permission change can turn a shared group read-only or remove it from the next response.

On a non-private group only the owner sees `members` with each invitation's `id`, `name` and grant. Guest responses contain only visible groups with effective `read` or `edit` access. A hidden group returns 404 on direct edits. A visible read-only group returns 403. Changing grants requires the current revision. A block overrides group access. `none` clears the individual rule.

### Live document sync

Send `POST` to the [Notes route](#notes) with `?document=ID`. Use the same authentication and origin as for the group. The [wire schema](../plugins/notes/document-contract.ts) accepts up to 12 MiB plus 64 KiB per request to accommodate JSON escaping. Each intermediate and final document must fit within 2,097,152 UTF-16 units, including after rebasing. Use one outstanding request per editor.

1. Open with `{"tab":"<lowercase UUID v4>"}`. Generate a fresh ID per editor. The reply includes `text`, `id`, `title`, `version`, `token`, `clientID`, `agent`, `access`, `author` and `people`.
2. Poll with `{tab, version, token}` from the last confirmation. Optionally include `cursor: {anchor, head}`. Positions count UTF-16 units in text with LF line breaks. The response replaces `text` with ordered `updates` since that version. An update contains `clientID` and `changes`.
3. To write, add `updates` to the request. Send 1 to 32 arrays. Each array contains at most 128 ordered, nonoverlapping `{from, to, insert}` edits against the same base. Each edit replaces the half-open range `[from, to)`. Apply the next array to the preceding result. Both offsets must fall between Unicode code points in the text that array edits. Splitting a UTF-16 surrogate pair rejects the entire batch with HTTP 400.
4. Reconcile local edits with the returned updates, including your own confirmations. Use the new token and version together. If a reply is lost, retry the same batch at its original version. Keep newer edits separate until the host confirms the first batch.

After a host upgrade, keep a copy of unsent text and open a fresh snapshot. Older edit logs lack the offsets of deleted surrogate pairs, so the host cannot always check those boundaries for a stale edit.

A change to the sharing rules or a gap in retained history can invalidate the token. HTTP 409 requires a fresh read. Keep a copy of unsaved edits for review. Never resend them under a new audience without checking. A read-only writer receives 403. An unavailable document returns 404. An expired guest session returns 401. A malformed range returns 400. Size limits return 413.

See the [client session](../plugins/notes/web/live-session.ts), [host protocol](../plugins/notes/server/document-sync.ts) and [recovery tests](../plugins/notes/test/documents.test.ts).

### Board sync

Send `POST` to the [Notes route](#notes) with `?board=ID`. Use one request at a time per tab. The [request and response schemas](../plugins/notes/board-contract.ts) distinguish the board version from each mark’s last changed version. A request can contain up to 8 MiB.

1. Open with `{tab}`, using a fresh lowercase UUID v4. A frame includes `id`, `title`, `agent`, `access`, `clientID`, `token`, `version`, `reset`, `items` and `people`. When `reset` is true, replace your local marks with `items`. Otherwise merge items by ID, removing entries without a `shape`. Draw in ascending `order`.
2. Poll with `{tab, token, version}` from the last confirmed frame. Add `pointer: {x, y}` or `camera: {x, y, width, height}` to share your position or view. An editor can send a temporary `draft` shape. These fields do not save marks.
3. An editor can add `batch: {id, changes}`. Use a new UUID v4 for the batch. Send 1 to 500 distinct marks. For a new mark use `{id, version: 0, shape}` with a fresh UUID v4. To replace a mark, use its ID and last changed version. To erase it, omit `shape`. Only the owner can send `batch: {id, clear: true}` against the latest board version.
4. A successful write returns `committed` with the accepted version. After a lost reply retry the identical batch with the same tab, version and token. A retained receipt prevents a second write. On 409, fetch a fresh frame and review changes before resubmitting. Never replay a draft into a different audience.
5. Close with `{tab, leave: true}` after saving. Combining leave with a batch returns 400.

See the [limits and agent tools](spec.md#drawing-boards), [host implementation](../plugins/notes/server/board-sync.ts) and [recovery tests](../plugins/notes/test/board.test.ts).

## Installation

When `GET /api/bootstrap` includes `sourceUpdates: true`, the local owner can use [desktop source updates](desktop-and-cli.md#restart-update-or-remove). This capability is separate from terminal maintenance. On a host offering updates, paired devices get 403 on both routes below.

| Request                                                   | Behavior                                                                                                                   |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/installation/updates`                           | Read the current status without contacting GitHub.                                                                         |
| `POST /api/installation/updates` with `{"action":"poll"}` | Read status and start a check if due. The host shares the result across windows for six hours.                             |
| `POST` with `{"action":"check"}`                          | Check the original repository's `refs/heads/main` now.                                                                     |
| `POST` with `{"action":"install","commit":"<latest>"}`    | Approve the exact 40-character commit from an available update. The host verifies the downloaded revision before building. |
| `POST` with `{"action":"cancel"}`                         | Stop a pending installation before activation, clean up and return to the offer.                                           |

All requests return the [update status](../plugins/installation/contract.ts). HTTP 202 means that work is still running. HTTP 409 indicates a competing operation, stale selection or invalid transition. The client cannot provide a source URL or local path.

Checks go from `idle` through `checking` to `current` or `available`. These last two states include `repository`, `installed` and `latest`. Installation keeps those fields while `fetching`, `building`, `waiting` for idle agents or `restarting`. A restart can close the connection before the last response. Reconnect and check the installed revision. The `failed` state reports a `reason` of `check`, `changed`, `install` or `restart` and may include a local build log path. A restart failure means the new build has already been selected.

On a managed Linux desktop, local bootstrap includes `backgroundHost` with the value `desktop` or `service`. Only the local owner can send `POST /api/installation/background` with one field, `action`. Use `enable` from the desktop to start the login service, `disable` from the service to stop it and cancel automatic startup, or `stop` from either to stop without changing the preference. A 202 response acknowledges the request before shutdown. If `restarting` is true, wait for reconnection and check bootstrap again. A paired device gets 403. A conflicting change gets 409.

When the host advertises `managedInstallation` in bootstrap, `POST /api/installation` accepts an `action` of `restart`, `update`, `rollback`, `remove`, `backup` or `erase`. Only the interactive local host can approve in the terminal. A competing request receives 409. Cancellation returns 200 and approval returns 202 before shutdown. The response includes `restarting: true` for a restart, update or rollback. It acknowledges the request before the result is known. Wait for the event socket to reconnect before reloading the page. Check the host terminal for the final result. No caller can specify a filesystem path or update URL.
