# HTTP and Node API

`GET /api/agents` lists profiles and projects. Each record carries `kind`. `POST /api/agents` creates a profile and returns it with status 201. Send `name` (1–80 characters) and optionally `instructions` (up to 12,000), `avatarSeed` and `enabledTools`. New profiles start with delegation, subagents and A2A publication off. Use `PATCH /api/agents/:id` for model and tool policy changes.

Use `POST /api/projects` with `base` and optional `profileId` to choose the project’s starting settings and owner. To create a chat, send `{"profileId":"agent-tome","projectId":null}` to `POST /api/channels`. Replace `null` with a project ID for a project chat. A returned channel has `profileId` and a nullable `projectId`. The existing `agentId` field identifies the project or, in a personal chat, the profile. Callers using `agentId` instead of `projectId` can supply `profileId` for a project. Omitting it on a project selects the built-in profile.

`GET /api/search?q=invoice&limit=15&profile=agent-tome` returns `messages` and optional `skills`. The owner may omit `profile` to search across profiles. The query is literal and limited to 512 characters. The server clamps the result limit to 1–50 per list. A message hit includes its channel, workspace, timestamp, snippet and role (`user`, `assistant`, `note` or `tool`). Skills expose the slug, title and summary. [Model recall](model-context.md#history-search) has a narrower scope.

The default server listens on `http://127.0.0.1:4188`. A normal browser session receives its token from the served page. Programmatic clients can use the authenticated Node instance's `token` in the `x-tome-token` header or as a bearer credential. Web clients can use the session cookie. Health and the agent card are public on the allowed local host. `GET /api/health` returns `ok`, `service` (`tome`), `version`, `browserAvailable` and `browserStatus`. The launcher uses this service label to detect a port conflict. Authentication still uses the local session. The session-token route is available in development mode. A host restart rotates the local session token. The event stream, Screen and Terminal reconnect automatically after a dropped connection or a failed socket opening. The first retry waits 400 ms. Further failures double the delay up to eight seconds. The desktop client requests a fresh session token from the same-origin app page. Closing a view cancels its pending retries. A paired phone reconnects with its own device cookie. The Workspace OAuth callback accepts the pending sign-in state.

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

Send JSON with `Content-Type: application/json`. Speech transcription takes audio bytes and speech playback takes plain text. Backup files, attachments and screenshots return binary data. Invalid input normally returns 400, missing resources 404 and missing credentials 401. For precise request and return types, use the [web client](../web/src/lib/workspace-api.ts), [shared schemas](../src/contracts/index.ts), [HTTP handlers](../src/http/http-server.ts) and [computer routes](../plugins/computer/server/requests.ts).

## Submit a message

In a trusted Node host, start the server and obtain the address and token from its return value. Configure a model connection before submitting work.

```ts
import { createTomeServer } from "./server/dist/index.js";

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

Each accepted message returns a numeric `submissionId`. Poll `GET /api/channels/:id/submissions/:submissionId` with owner credentials to follow that message. Status is `running`, `approval` with pending `approvals` and `waiting` helper IDs, or `done` or `error` with `content`. A receipt from another channel returns HTTP 404. A request ID prevents duplicate submissions. External actions still depend on the receiving service for safe retries.

Poll `GET /api/channels/:id` to recover the current transcript and live state after reconnecting. Subsequent messages use `POST /api/channels/:id/messages` with `content`, optional `attachmentIds`, `skillSlug`, `provider`, `modelId`, `thinkingLevel` and a `delivery` of `followUp`, `steer` or `reject`. The last returns HTTP 409 when the conversation is busy. The submission receipt identifies the run. A queued message can have a null run ID. If a sidebar refresh fails after acceptance, the receipt can contain the previous channel summary. Refresh the channel instead of sending the message again. Keep the server running for active work, then call `await app.close()` when the host shuts down.

By default, `GET /api/channels/:id` targets the latest 500 stored entries. The desktop and phone use `GET /api/channels/:id?history=page` to request a smaller first page of 80 entries. A stored entry can represent a tool result or an internal event, so the number of visible messages varies. When `earlierThrough` is present, request `GET /api/channels/:id/history?through=<earlierThrough>` with the same owner credentials. Use the positive integer exactly as returned, including when IDs skip numbers. Prepend the returned `messages` in their existing order. Repeat with the new `earlierThrough` until it is absent. An invalid position returns 400. Each page targets 80 stored entries. Page boundaries can move to keep a tool call and its results together. Incoming messages do not shift the cursor. Guest discussion links do not grant this endpoint.

Send `POST /api/channels/:id/fork` with `{}` to branch at the latest stored entry, including when the source chat is empty. To choose an earlier entry, send a positive integer in `atEntryId`. The host looks it up across the visible history, including entries older than the recent transcript. A branch at an assistant tool call includes its immediately following matching results. An entry outside the chat returns HTTP 400 without creating a branch.

Use `readOnly: true` when posting a new chat to `/api/channels`. Chat details include `readOnly` and a fork inherits it. The terminal uses this option for inspection. Unknown, disabled or out-of-scope skills return HTTP 400. Use `skillSlug` and `content` to invoke a saved skill. The web message input resolves slash actions locally.

`GET /api/tools` returns `disabledExtensions`, `extensionTools` and an `agents` list with each visible agent’s `id`, saved `selected` tools and currently `available` tools for a regular chat. A paused agent returns an empty available list. Individual chat restrictions and approval rules still apply.

### Find a chat

`GET /api/channels?q=50%25` finds the literal text `50%` in a chat name, summary, opening or latest message. An underscore also matches literally. The `waitingApproval` flag includes every pending request, even when the request is older than the latest 200 in the workspace list. Fetch the chat by ID for its full pending list.

### Change chat settings

`PATCH /api/channels/:id` saves model and thinking preferences before applying them to the session. A 503 from this step means the settings were saved but could not be applied immediately. Retry the same patch. A new message also applies the saved configuration.

### Stop a displayed run

Use the `streaming.runId` from the channel detail that the user saw. URL-encode it before sending `POST /api/channels/:id/stop?runId=<id>`. A guest with stop permission uses `work.runId` from the discussion response and appends the same query to its `/stop` route. A status-only guest receives no run ID.

A stale ID is a successful no-op. Omitting `runId` selects the current run when the host handles the request. Refresh the channel or discussion afterward. A successful HTTP response alone cannot tell you whether another turn has started.

A failed stop blocks deletion of the chat or its agent. The host still attempts to stop the other helpers and their parent. Refresh the chat before retrying deletion.

## Devices

The desktop uses `GET /api/devices` for the phone origin, active `pairingExpiresAt` and device list with notification flags. When tome Tunnel is configured, `relayConnected` reports whether the host has an active control connection to the gateway. Other setups omit that field. Device pairing, public DNS and listener health are separate checks. The response omits pairing and tunnel secrets. `POST /api/devices/pair` returns an eight-digit code and its expiry when phone access is configured. Pass that URL-encoded timestamp in `DELETE /api/devices/pair?expiresAt=…` to cancel it. `DELETE /api/devices/:id` revokes a device even when the phone listener is disabled. The device listener accepts a same-origin form at `POST /pair`. On success it sets a secure HTTP-only device cookie. A paired device uses `GET /api/device-session` for notification settings, `POST` or `DELETE /api/device-session/notifications` for its browser subscription, and `DELETE /api/device-session` to unpair. The phone uses the same conversation and approval routes as the desktop. [Private HTTPS setup](phone.md)

When there is no explicit phone route, `GET /api/devices` includes `tailscale.status` (`off`, `connecting`, `connected` or `unavailable`), an optional setup `message` and the `sharing` flag when connected. If Serve needs authorization, the host may return `tailscale.approvalUrl` for the network owner. The host accepts only a Tailscale Serve approval link at `https://login.tailscale.com/f/serve` with a single node ID.

The local host accepts `POST /api/devices/tailscale` with exactly one boolean field. Send `{"enabled":true}` to connect, retry or recheck an existing connection, `{"enabled":false}` to disconnect, or `{"sharing":true}` and `{"sharing":false}` to enable or pause guest access. Inspect the returned status. Setup failures return `unavailable` with a message. The host returns 409 for a conflicting configured route or a sharing change while disconnected. A paired client receives 403. On a paired phone use a fresh `GET /api/device-session` to verify reachability.

For a configured gateway, `GET /api/devices` also returns `tunnel.gateway`, `tunnel.status` (`invitation`, `connecting`, `connected` or `reconnecting`) and the host TLS `certificateExpiresAt` when available. On the local desktop, `POST /api/devices/tunnel` accepts `{"action":"enroll","invitation":"<private link>"}` or `{"action":"reconnect"}`. It returns the current tunnel settings. A request with a wrong origin or expired invitation fails with 400. Missing configuration, duplicate enrollment or another setup in progress returns 409. The phone listener rejects management requests with 403. Never log invitation bodies.

## Owner machines

The local owner session can use `GET /api/devices/network` when `GET /api/devices` reports `tunnel.machines`. The response lists `machines` and `pending` transfers. Each entry identifies a peer by hostname (`id`) and current enrollment (`accessId`). Its `online`, `read`, `reply`, `available`, `imports` and `busy` describe the remote host’s current response to this computer. Without task access, `available` is false and `busy` is zero. The local `grants` and `revision` describe what that peer may do here. The phone session cannot use these management routes.

Send a JSON object with `action` and `machine` to `POST /api/devices/network`. Use the hostname returned by the directory. For a named target, pass its current `accessId` with `browse`, `read`, `reply`, `run` or `move` to prevent delivery to a replacement enrollment. Automatic placement checks the enrollment it selected. A resumed move always checks the saved destination.

| Action   | Other fields                                   | Result                                                                              |
| -------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| `access` | `accessId`, `revision`, `grants`               | Replace local permissions for the peer. Returns `{"ok":true}`.                      |
| `browse` | None                                           | Permitted user thread IDs, titles and activity                                      |
| `read`   | `id`, optional `before` from the previous page | Up to 100 text messages, stream excerpt, status and an optional earlier cursor      |
| `run`    | `content`, up to 16,000 characters             | Machine and new thread ID. Only this action accepts `auto`.                         |
| `reply`  | `id` and `content`                             | Machine and existing thread ID                                                      |
| `review` | Local `id`                                     | Chat text, branch, commit, new paths, upload names and sizes, total size and digest |
| `move`   | Local `id` and reviewed `digest`               | Destination ID. Retry the same pending transfer after a lost receipt.               |

For `access`, echo the latest `accessId` and `revision`. Start with revision zero for an unsaved rule. A stale edit or changed enrollment returns 409. Fetch again before retrying. Supply all four fields of `grants`, for example `{"chats":["chat-id"],"reply":false,"run":false,"imports":false}`. Use an empty list to clear selected chats, up to 256 distinct user chat IDs or `"all"` for every user chat. Task and import permissions include reading chats the peer created that way. Replies require a source of readable chats. The optional `grants.projects` field maps up to 256 agent or project IDs to `"allow"` or `"block"`. Include the whole map on each save. A parent grant can supply read access without a chat list. A block anywhere on the path overrides all sources of read and reply access. Project rules do not change `run` or `imports`. Clear the four permissions and omit the map to revoke access.

The trusted gateway alone uses `POST /api/network/incoming` on the phone listener with proof of the calling enrollment. The receiving host looks up its permissions on each request. Browser origins, regular grants, job tokens and device cookies do not grant machine access. See [linking and transfer limits](machines.md).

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
| `PUT /workspace`                                                                    | Set all four guest limits across current and future discussions. Use the same body as `PUT /project`.                                                                                          |
| `PUT /project`                                                                      | Set the complete policy for the chat's project with `{"posting":true,"history":true,"downloads":false,"stop":false}`. Returns `{"ok":true}`.                                                   |
| `PATCH /members/:id`                                                                | Send a `role` of `collaborator` or `viewer`. Optional `control` is `none`, `status` or `stop`. Optional `history` is `none`, `answers` or `conversation`. Omission resets each grant to `none` |
| `PUT /members/:id/files/:attachmentId` or `DELETE /members/:id/files/:attachmentId` | PUT accepts `{"access":"read"}`, an empty body for read access, or `{"access":"blocked"}`. DELETE clears the override. The owner sees individual IDs under `members` and `blocked`.            |
| `PUT /members/:id/session`                                                          | Set steering or live preview access for one joined member of this chat. [Request bodies](#steering-and-live-preview)                                                                           |
| `DELETE /members/:id`                                                               | Revoke this invitation or session                                                                                                                                                              |
| `POST /messages`                                                                    | Append a plain-text post as the owner                                                                                                                                                          |

Use `PUT /conversation` under the same route with the same four booleans to limit one chat. `GET` includes `workspace`, `project` and `conversation` for editable local settings, `effective` for the intersection with inherited limits, and each member’s grants. A guest sees only what both the effective limits and their individual grants allow. See [Project limits](sharing.md#project-limits).

Guest URLs use `/share/:id#token` on the configured HTTPS origin. The guest page removes the fragment and asks the browser user to accept. Guest mutations require the configured origin.

| Guest route under `/api/share/:id` | Action                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /join`                       | Send `{"token":"<fragment>"}` to exchange an invitation for an HTTP-only cookie                                                                                                      |
| `GET`                              | Receive `name`, `role` and `posts`. A history grant adds `history` and `messages` with a session-specific `id`, `role` and `content`. A control grant adds `work: {active, canStop}` |
| `GET /files/:attachmentId`         | Download a granted file. The guest feed lists only permitted IDs and filenames.                                                                                                      |
| `POST /agent`                      | Submit a named message with a steering grant                                                                                                                                         |
| `GET /preview/:previewId`          | Read the current preview frame. Pass `?version=N` to skip the image if it is unchanged                                                                                               |
| `POST /preview/:previewId`         | Interact with the shared preview when access is `edit`                                                                                                                               |
| `POST /stop?runId=<id>`            | With a `stop` grant, cancel only the observed turn. An absent or stale ID during active work returns 409                                                                             |
| `POST /messages`                   | Append a post with a collaborator session                                                                                                                                            |

Both discussion `POST /messages` routes accept `{"nonce":"91add23d-203e-4b96-9533-fe17ec61eb52","body":"Check the tax."}`. Generate a fresh nonce for each new message and reuse it for retries. Limits are 16–64 URL-safe nonce characters and 6,000 characters of text. A missing parent or a cycle in the project chain suspends access to the affected discussion. Invalid grants return 401, a role violation returns 403 and a reused nonce with different text returns 409. Once a guest has posted 1,000 times in a discussion, new posts return 429. An exact retry of a previous post still succeeds while the guest has permission to post. [Invitation lifecycle](sharing.md)

### Steering and live preview

Owner `GET /api/channels/:channelId/sharing` includes a local `previewId` while an app is running. The optional `lastGuestRequest` field identifies the most recent accepted guest input by `name` and `delivery`. Direct members have `joined`, `online`, `blocked`, `steer` and optional `preview` fields. The saved `role` stays separate from `effectiveRole`, which accounts for viewer rules and posting limits. A `blocked` member cannot participate. Use `effectiveRole` and the returned `effective` limits when displaying saved grants. The response lists inherited members separately as `inheritedMembers`. They cannot receive these session grants.

Send one change per `PUT /api/channels/:channelId/sharing/members/:id/session`. Success returns `{"ok":true}`.

- `{"steer":true}` allows sending, steering and queueing. Use `false` to revoke. Granting requires a joined collaborator, history set to `answers` or `conversation`, and effective posting and history access. Changing the member to a viewer or clearing their history grant clears steering.
- `{"previewId":"<current launch UUID>","preview":"read"}` allows watching. Use `edit` for interaction or `none` to revoke it. The history limit must allow sharing. Interaction also requires effective collaborator access. A changed launch ID or unclaimed invitation returns 409. An ineligible grant returns 403.

Guest `GET /api/share/:id` includes `canSteer: true` and task activity when the member can send requests. It includes `preview: {id, access}` for the current shared app. These fields disappear when access ends. A stop grant remains separate. These grants work only under the original invitation, never on `/in/:channelId`.

- `POST /api/share/:id/agent` accepts `{"nonce":"team-request-0001","body":"Use the new title.","delivery":"steer"}`. Choose `steer` to interrupt at the next opportunity or `followUp` to queue when busy. Either can start an idle conversation. The text and nonce limits match a post. Use the same nonce only to retry the same submission. A successful response acknowledges admission, not completion. The host supplies the name. Where user messages are shared, the entry includes `guest: {name, delivery}`.
- `GET /api/share/:id/preview/:previewId` returns `title`, `version`, `width`, `height`, an empty `error` and a base64 JPEG in `image` or an empty string for an unchanged frame. `POST` accepts the [pointer and keyboard inputs](../plugins/preview/contract.ts) `click`, `scroll`, `key` and `text`. The guest has no server, port, reload or resize controls. A stopped preview cannot be reopened with its earlier grant.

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

An owner sends `POST /api/a2a/peers/:id/tasks` with `{"action":"send","task":"Read the project brief."}`, `{"action":"status","taskId":"…"}` or `{"action":"cancel","taskId":"…"}`. Results contain `peerName`, `state`, `output` and an optional `taskId`. The text limit is 8,000 characters. A disabled or disconnected peer returns 409. Add `"watch":true` to a send request to return the first available state. Use status requests for follow-up. With a compatible peer, `activity` lists up to 40 tool names and states. It omits arguments and results.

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

`GET /api/attachments/:id/preview` returns `{"text":"…"}` for supported text files. Use `GET /api/attachments/:id` for original bytes.

`GET /api/attachments?q=budget` returns up to 100 recent matching chat files. Add `origin=artifact` or `origin=upload` to filter before the limit. Entries without a recorded source use `unknown` and appear in the unfiltered list. Omit `q` for recent files across all conversations. Each result includes the chat ID and title, file ID, filename, type, size, modality, creation time and authenticated download URL. Unlinked uploads and local disk paths stay out of the list. `POST /api/attachments` accepts a base64 upload and an optional chat ID. Downloads provide a UTF-8 filename and an ASCII fallback.

### Running app previews

Use `/api/channels/:id/preview/app` with the Preview and Computer services enabled. A manifest is a launch target. The revision endpoint does not serve its contents. In a writable local owner chat the `preview_app` tool opens the same session. It accepts `{"entry":"site/package.json"}` or an HTML path and requires shell access. Repeating the entry returns the current page title or reported error. A different entry requires stopping the viewer first. The tool cannot forward a port.

- `POST` accepts a [preview action](../plugins/preview/contract.ts). On the host send `{"action":"start","entry":"site/index.html"}` or use the path to a trusted package manifest. For remote projects send `{"action":"forward","port":4192}` with an active local forward for the assigned machine. A second start on the same chat returns 409.
- `GET ?active=1` checks for a session. `GET` returns an image frame with a title, error, dimensions and version. Pass `?version=N` to omit unchanged JPEG data. Keep the previous image when `image` is empty. Check `error` even if the version is unchanged. A failed automatic reload can leave the previous image on screen.
- Use `click`, `scroll`, `text`, `key`, `phone`, `desktop`, `reload` and `stop` on an existing session. A stopped or expired session returns 404 on a frame read. Guests have no session access.

## Projects and execution

Use the host token. For project selection and prerequisites see [Work on a project](app-extensions.md#work-on-a-project).

| Request                                        | Input and result                                                                                                                                                                                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/projects`                           | Supply `name`, `base` (source agent ID) and an absolute `directory` or a configured `machine` alias. An optional `instructions` string replaces the source instructions. Set `inherit: true` for linked defaults. Returns the project with status 201. Private mode returns 409. |
| `GET /api/terminals?agentId=...&channelId=...` | Lists named sessions for that chat. An unavailable tool or mismatched agent returns an empty list.                                                                                                                                                                               |
| `GET /api/machines`                            | Host only. Returns SSH aliases in `machines`, aliases with roots in `workspaces`, saved rules in `work` keyed by alias, and `forwards` with local `port`, `machine`, remote port `remote` and `name` (empty when unnamed).                                                       |
| `PUT /api/machines/work`                       | Host only. Send `{"machine":"studio","agents":["agent-id"],"revision":0}`. Returns `{"ok":true}`, 404 for an unknown alias or 409 for a stale revision.                                                                                                                          |
| `POST /api/machines`                           | Host only. Send `{"machine":"studio","port":3000,"name":"Preview"}`. The name is optional. Returns the local `port` with status 201 for a new listener or 200 for an existing one. The first connection tests remote reachability.                                               |
| `PATCH /api/machines?port=...`                 | Host only. Send `{"name":"Preview"}` for a label of up to 40 characters, or an empty string to clear it.                                                                                                                                                                         |
| `DELETE /api/machines?port=...`                | Host only. Closes the forward and current connections on the local port.                                                                                                                                                                                                         |
| `GET /api/host-modules`                        | Host only. [Inspect trusted offers](#host-module-updates). Checks TypeScript builds without activating them.                                                                                                                                                                     |
| `POST /api/host-modules`                       | Host only. Apply a [module action](#host-module-updates) and return the refreshed list.                                                                                                                                                                                          |
| `GET /api/host-modules/<id>/history`           | Host only. Read up to 50 changes for one offer, oldest first.                                                                                                                                                                                                                    |

The `work` map contains `{agents, revision, projects?}` for each configured alias with a saved rule. Omitted aliases start at revision zero with `agents: "all"`. Submit `"all"` for all workspaces with the required tools, up to 256 distinct agent or project IDs for a selection, or `[]` for none. To include linked children, include the optional `projects` map on every write, for example `{"machine":"studio","agents":[],"projects":{"agent-tome":"allow","agent-private":"block"},"revision":1}`. Up to 256 IDs may be allowed or blocked. Blocks override direct and inherited selection. Omit `projects` to clear project rules. Read the latest revision before updating. This rule applies to built-in remote tools. Owner terminal and file access are independent.

Each project records `projectMachine` as a machine alias or an empty string for a local folder. Profiles omit this field. The built-in profile cannot be deleted. Remove dependent project chats and inheritance links before deleting a custom profile. Use `PATCH /api/agents/:id` to change settings.

For an existing session, connect to `/ws/computers/:agentId/terminal?channelId=...&session=main` using the normal terminal socket credentials. Omit `session` for the owner's interactive shell. The host checks the chat, agent and permissions before attaching.

## Agent memory

`GET /api/agents/:id/memory` returns `{"text":"","revision":null}` when no preferences are saved. Send `PUT` to the same URL with the new `text` (up to 2,048 characters) and the `revision` that the edit started from. Keep that revision with the draft across reconnects. A successful save returns trimmed text and its opaque revision. A stale revision returns 409. Read the current value before retrying. To clear saved preferences, send empty text with the current revision.

Memory is available to the owner for each profile. Projects, hidden or missing agents and isolated workspaces return 404. [How preferences are used](spec.md#agent-memory)

## Local repository and file edits

Append `?history=1` to the Git status URL for up to 20 recent commit IDs and subjects. Append `?commit=<hash>` to inspect one of those patches. Revisions must come from that list.

These controls are host-only. Use [the Git contract](../plugins/git/contract.ts) for action types.

| Request                                                 | Behavior                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects/:id/git`                             | Local repository root, branch, HEAD, files and a snapshot, `reviewed` and an optional `check`. Returns `null` outside a repository.                                                                                                                                                                                                           |
| `GET /api/projects/:id/git?file=…`                      | Change for one listed path. Append `&staged=1` to read the index diff.                                                                                                                                                                                                                                                                        |
| `POST /api/projects/:id/git`                            | Send `snapshot` and `kind`. Supply `path` for `stage` or `unstage`, `message` for `commit` or `branch` for `worktree`. Use `review` with just the snapshot. A worktree returns a new project ID. A stale snapshot returns 409.                                                                                                                |
| `GET /api/projects/:id/git?channel=…&worktree=…`        | Supply the parent conversation and subagent run IDs. Returns `snapshot`, `branch` (parent), `head` (child), tracked `patch`, dirty `files`, `integration` (`linear`, `diverged`, `conflict` or `included`), `canResolve` and optional `integrateBlocked` or `discardBlocked` reasons.                                                         |
| `POST /api/projects/:id/git?channel=…&worktree=…`       | Host only. Send the combined `snapshot` and `kind` set to `integrate`, `resolve` or `discard`. Integration accepts `strategy` (`ff-only` by default, `merge`, `squash` or `rebase`). Resolve requests work in the child only. Success returns `{"ok":true}`. Reinspect after a 409. [Rules and recovery](tasks.md#review-a-finished-worktree) |
| `PATCH /api/computers/:agentId/file?channelId=…&path=…` | Supply `version` from the file preview and a complete UTF-8 `content` string. Host and paired owners can save local text up to 256 KiB. A stale version returns 409. Refresh after saving.                                                                                                                                                    |

Append `channel=<chat-id>` to select a project conversation’s working folder. A channel owned by a different project returns 404. A file request accepts `snapshot` to reject a stale diff. The status snapshot hashes the Git status, HEAD, index changes, dirty file bytes, link targets and untracked files. Ignored files are outside its scope. No lock prevents external edits. The optional `check` contains `label`, `at`, `exitCode` and `stale`. [Interpret a result](tasks.md#check-the-exact-revision)

Repository actions are unavailable for remote, paused, hidden or private per-chat projects. The file editor rejects stale content, linked paths and Git metadata. A host write replaces the file in its own directory.

Use `PATCH /api/agents/:id` with `{"resumeDefaults":"model"}` or `{"resumeDefaults":"instructions"}` to follow the parent again on a linked project. Only parent projects can supply project instructions. A profile contributes its instructions at chat time. The other field and tool restrictions stay unchanged.

## Host interface extensions

`GET /api/optional-apps` lists configurable built-ins on the host. Each item has a `name`, `title`, `active` (running) and `enabled` (saved). Send `POST /api/optional-apps` with `{"name":"voice","enabled":false}` to apply the choice and return the list. After success both fields match. Invalid or fixed choices return 400. Paired devices receive 403. A conflict with active work or another tool update returns 409. [Switching host features](app-extensions.md#turn-host-features-on-or-off)

`GET /api/app-services` lists service names, source, declared dependencies, access, reload policy, API version and revision for the host owner. A service created with `definePlugin` also reports its author-supplied `version`. The API version identifies the contract and `revision` counts activations in this process. Reload is an embedded [Node API](app-extensions.md#version-and-test-a-host-service).

[Register an app service](app-extensions.md#add-an-app-in-typescript) with `appExtensions` or [offer a trusted file](app-extensions.md#try-a-host-tool) with `offeredExtensions`. The browser reads `disabledApps` and `disabledExtensions` from bootstrap. Services that are absent have no registered request handler.

### Host module updates

The local owner manages paths supplied through `offeredExtensions` or `--offer-extension`. Paired devices get HTTP 403. The server takes an offer ID from the list. Clients cannot supply a filesystem path.

`GET /api/host-modules` returns an array of [host offers](../plugins/extension-manager/contract.ts). Each has `id`, `name`, `installed`, `enabled`, `available` and `update`. Available offers include `sourceRevision`, the lowercase SHA-256 digest of the executable ES module. A failed TypeScript build can provide `buildError`. Optional fields include the installed `version`, `previous` with `hash` and optional `version`, and `lastChange` with the latest change number.

Send JSON to `POST /api/host-modules`. Use the `id` from the list.

| `action`              | Required state and revision                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `install`             | Uninstalled offer. Pass `sourceRevision` from the list.                                                             |
| `update`              | Enabled offer. Pass `sourceRevision` from the list.                                                                 |
| `rollback`            | Pass `previous.hash` as `sourceRevision`. This swaps the active and previous copies and preserves the enabled flag. |
| `disable` or `enable` | Installed offer. Both copies stay on disk.                                                                          |
| `remove`              | Deletes the installed copies. Keeps the source and numbered history.                                                |

For a prebuilt `.mjs` install or update, `sourceRevision` is optional. Send it to detect changes since review. TypeScript installs and updates require it. A stale selection, concurrent change or private chat folder restriction returns HTTP 409. Fetch the list and review the revision again. Unknown IDs return 404. Build, import and validation errors return 400. A failed change never selects the candidate.

`GET /api/host-modules/<id>/history` returns an array of records. Each has `number`, `at` in Unix milliseconds, `action` and `outcome` of `applied` or `failed`. A record can include `revision`, `version` and a short `reason`. Numbers increase per offer across restarts. Read-only checks, unchanged selections and requests rejected before a change starts do not create entries. If storage is unavailable, the host can also fail to record the error.

## Extension views

Authenticated `GET /api/extension-views` returns one snapshot of `ui`, `tools`, `bundles` and `revision`. Each active bundle has a `name` and `version`. The revision is the SHA-256 of the serialized snapshot contents. Use it for equality checks. Refresh after `ui.updated`, `tools.updated` and reconnection. Apply the complete response together.

A [versioned bundle](app-extensions.md#publish-a-versioned-bundle) can handle requests under `/api/extensions/<name>`. Each bundle defines its methods and response format. Host authentication is required. Paired devices can load the view list and cannot call these service routes. An absent handler returns HTTP 404.

Authenticated `GET /api/ui-extensions` returns the host list of [UI definitions](ui-extensions.md#offer-a-panel-from-a-host). Each entry contains `id`, `name`, `views` and `html`. The server emits `ui.updated` after a successful replacement so clients can request the list again. Device installations, saved widget data and wallpaper stay on the client.

Authenticated `GET /api/tool-views` returns [tool view definitions](ui-extensions.md#add-views-to-a-trusted-tool) with `id`, `name`, `tool` and optional `card` and `pane` HTML. It returns definitions only. A successful tool reload emits `tools.updated`. Use the combined snapshot when you display both lists. An invalid registration keeps both lists unchanged.

## Workspace and backup

| Route                    | Methods            |
| ------------------------ | ------------------ |
| `/api/diagnostics`       | GET, PATCH, DELETE |
| `/api/backup`            | POST               |
| `/api/backups`           | GET                |
| `/api/backups/:filename` | GET, DELETE        |
| `/api/bootstrap`         | GET                |
| `/api/appearance.css`    | GET                |
| `/api/extension-views`   | GET                |
| `/api/ui-extensions`     | GET                |
| `/api/tool-views`        | GET                |
| `/api/export`            | GET                |
| `/api/health`            | GET                |
| `/api/import`            | POST               |
| `/api/search`            | GET                |
| `/api/session`           | GET                |
| `/api/settings`          | GET, PATCH         |
| `/api/workspace-folders` | GET                |

### Local diagnostics

The authenticated host session can use `/api/diagnostics`. Paired devices receive `403`. Guests have no route here. All three operations return the same [report](../plugins/workspace/diagnostics.ts).

| Method   | Result                                                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | Read `enabled`, retained `count` and the latest 50 `entries` in descending insertion order.                                            |
| `PATCH`  | Send `{"enabled":true}` to record or `{"enabled":false}` to stop and erase. Repeating the current setting preserves the current state. |
| `DELETE` | Clear the retained and queued timings and leave the switch in its current state.                                                       |

Each entry contains `run` and `step` (16 hexadecimal characters each), `activity` (a fixed label), `attempt`, `elapsedMs`, `at` (completion time in Unix milliseconds) and `outcome` (`ok` or `error`). A successful step may return a tool result that reports a command failure. Use the conversation to check what the tool returned.

A malformed setting returns `400`. Unavailable storage returns `503`. If clearing fails, check the data folder and retry after restarting the host. [Retention and visibility](desktop.md#local-diagnostics)

### Workspace settings

`GET /api/settings` and `PATCH /api/settings` return the same [public settings](../plugins/workspace/contract.ts) as `GET /api/bootstrap` under `settings`. Send only the fields you want to change. Omitted values stay as they were. If two devices change the same field, the last accepted write wins.

The fields are `userName`, `defaultWorkspaceDir`, `askFirst`, `theme`, `conversationView` and `onboardingCompleted`. The host trims names and paths, rejects empty values and validates the workspace path before saving any part of the request. To change just the display name, send `{"userName":"Jamie"}`.

The `theme` setting on `/api/settings` selects the initial color mode (`dark`, `light` or `system`). A device can override it. The [built-in theme, wallpaper and motion](desktop-and-cli.md#customize-the-desktop-theme) live in device preferences. Do not send wallpaper names as a color mode. [Theme files and appearance proposals](../plugins/appearance/contract.ts) use `wallpaper` for `Plain`, `Nocturne` or `Gradient`.

The folder picker accepts `root=home` (default) or `root=workspaces` and an optional slash-separated relative `path`. It returns `directory` and the immediate visible child folder names in `folders`. Local owners and paired owners can browse. Guest links and hosts using private chat folders cannot. Selecting a folder changes the form only. Save the setting or create a project to apply it.

## Models and speech

| Route                       | Methods |
| --------------------------- | ------- |
| `/api/ai/api-key`           | POST    |
| `/api/ai/connections/:id`   | DELETE  |
| `/api/ai/default`           | POST    |
| `/api/ai/endpoint`          | POST    |
| `/api/ai/endpoint/discover` | POST    |
| `/api/ai/oauth/:id`         | GET     |
| `/api/ai/oauth/:id/cancel`  | POST    |
| `/api/ai/oauth/:id/submit`  | POST    |
| `/api/ai/oauth/start`       | POST    |
| `/api/models/catalogue`     | GET     |
| `/api/voice`                | GET     |
| `/api/voice/transcribe`     | POST    |
| `/api/voice/speak`          | POST    |

The authenticated `GET /api/voice` returns `{ service: string | null, hostPlayback?: true }`. The label identifies the active host transcriber. A null service leaves input to the browser. `POST /api/voice/transcribe` accepts a nonempty audio body up to 8 MiB and returns `{ text: string }`. The local executable path accepts WAV. The HTTP adapter can also receive WebM, Ogg, MP4 or MPEG audio. An unconfigured service returns 409. An unsupported content type returns 415. A transcriber error returns 502. The host cancels a request when the client disconnects or it reaches the 60 second deadline. [Configuration and recording test](chat-and-voice.md#use-local-transcription)

When `hostPlayback` is true, send up to 3,000 characters and at most 12,000 bytes of UTF-8 text with `Content-Type: text/plain` to `POST /api/voice/speak`. The host returns non-cacheable `audio/wav`. An unconfigured host returns 409, a busy speaker returns 429 and a failed synthesizer returns 502. The authenticated endpoint handles one request at a time.

Model-provider sign-in states carry a numeric `revision`. Ignore older snapshots for the same attempt when combining HTTP and event updates.

## Agents and conversations

| Route                                 | Methods            |
| ------------------------------------- | ------------------ |
| `/api/attachments`                    | GET, POST          |
| `/api/channels/:id/preview`           | GET                |
| `/api/channels/:id/preview/:revision` | GET                |
| `/api/attachments/:id`                | GET                |
| `/api/attachments/:id/preview`        | GET                |
| `/api/agents`                         | GET, POST          |
| `/api/agents/:id`                     | GET, PATCH, DELETE |
| `/api/agents/:id/memory`              | GET, PUT           |
| `/api/agents/:id/tools`               | PATCH              |
| `/api/agents/:id/tools/:name`         | DELETE             |
| `/api/channels`                       | GET, POST          |
| `/api/channels/:id`                   | GET, PATCH, DELETE |
| `/api/channels/:id/usage`             | GET                |
| `/api/channels/:id/handoff`           | GET                |
| `/api/channels/:id/compact`           | POST               |
| `/api/channels/:id/fork`              | POST               |
| `/api/channels/:id/messages`          | POST               |
| `/api/channels/:id/read`              | POST               |
| `/api/channels/:id/stop`              | POST               |
| `/api/subagents`                      | GET                |

The `GET /api/channels/:id` response includes conversation `usage`. Add `inputTokens`, `cacheReadTokens` and `cacheWriteTokens` to get all prompt tokens. The first field counts only uncached input. Each assistant message with usage reports `input`, `cacheRead`, `cacheWrite` and `output`. Both levels include `totalTokens` and `cost`. A provider may omit a cache breakdown or have no price in the model registry.

`GET /api/channels/:id/usage` returns [UsageReport](../plugins/chat/contract.ts). The `context` object contains estimated tokens used, the model window, background and blocking thresholds, and estimated parts. Unknown limits and unavailable thresholds are null. The `workspace` array aggregates saved replies by UTC day, project, model, machine and scope (`chat`, `helper` or `other`). Each row includes tokens, estimated USD cost and the number of replies with unavailable prices. The response excludes prompt bodies.

For a completed direct `bash` call, `messages[].toolCalls[].details.exitCode` contains the shell’s numeric exit status when available. If the command was blocked, interrupted or recorded by an earlier host, the field can be absent. Use `status` and `result` to interpret the call. A missing code does not mean success.

A completed direct `edit` or `write` call can include a unified patch in `messages[].toolCalls[].details.patch`. When this field is absent, use the ordinary result. In particular, a missing patch does not mean the file was unchanged. Patches can include deleted text and local paths. [File change behavior](spec.md#file-changes-in-chat)

Use `PATCH /api/agents/:id/tools` with a nonempty map of tool names to booleans, for example `{"write":false,"read":true}`. The host applies only those changes in one transaction. This preserves independent edits from another device and retains the project’s own selection while parent restrictions are in force. Fetch the settings record to read effective permissions. The existing `PATCH /api/agents/:id` with `enabledTools` replaces the whole list.

The bootstrap response lists agent-authored tool definitions in `savedTools`. Each record has a name, owner agent ID, description and JavaScript body. Use the owning agent’s `enabledTools` field to change availability with `PATCH /api/agents/:id`. Deleting the definition returns 404 if the agent does not own the name. [Tool authoring](connections-and-skills.md#create-a-tool-from-chat)

When marking a reply read, send `POST /api/channels/:id/read?at=<lastMessageAt>` with the timestamp of the displayed answer. The host ignores a stale or repeated timestamp. With no `at` parameter, it marks the latest assistant answer read. This action leaves the chat’s activity time unchanged.

## Skills and tools

| Route                          | Methods            |
| ------------------------------ | ------------------ |
| `/api/tools`                   | GET                |
| `/api/skills`                  | GET, POST          |
| `/api/skills/:slug`            | GET, PATCH, DELETE |
| `/api/skills/project/:agentId` | GET, PUT           |

GET lists eligible local files with `slug`, `revision`, `summary`, `instructions` and `enabled`. PUT sends `slug`, `revision` and a boolean `enabled` and returns `{"ok":true}`. Repeat GET to refresh the list. When enabling, a stale revision or a saved skill with the same slug returns 409. [Project skills](connections-and-skills.md#project-skills)

Skill creation and updates accept independent optional booleans `discoverable` and `shareWithPeers`. New skills default to `false` for both. PATCH preserves omitted fields. An empty `agentIds` list targets all workspaces. Discovery offers the slug and summary or title to eligible user chats with `load_skill` enabled. Only `shareWithPeers` permits listing a skill on an exposed agent's public card or requesting it through A2A. [Skill visibility](connections-and-skills.md#choose-who-can-use-a-skill)

## Approvals and audit

In `GET /api/approval-rules`, an optional `legacyMcp: true` on a saved rule means it matches the former name of each connected tool, including names embedded in remote scopes. Migration changes marked allows to requests for confirmation. New rules always match current names. See [connected tool permissions](connections-and-skills.md).

`GET /api/audit` lists recent events, newest first. It accepts an optional `agentId` and numeric `limit`. The host defaults to 200 rows, rounds finite limits down and clamps them to 1–1,000. An empty or nonnumeric limit uses the default. `GET /api/audit/export.csv` returns up to 1,000 recent events across all workspaces, independently of the filters in the app.

| Route                       | Methods                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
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
| `/api/apps/:id/reconnect`      | POST          |
| `/google-workspace-callback`   | GET           |
| `/app-sign-in-callback`        | GET           |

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

| Endpoint                          | Use                                                                                                                                                                                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/ws/events`                      | Live text, approvals, model sign-in, tool registration, conversations and computer activity. The browser validates each frame against the [shared event schema](../src/contracts/workspace-events.ts) before updating chat. Unknown event types and incomplete frames are ignored. |
| `/ws/computers/:agentId/terminal` | Interactive shell input, terminal output, resize and reset.                                                                                                                                                                                                                        |
| `/ws/computers/:agentId/screen`   | Browser frames and input for the current control holder.                                                                                                                                                                                                                           |

Use `stream.thinking_start` to show an indicator before a summary is available. Append `delta` on `stream.thinking_delta` or `stream.text_delta`. On `stream.thinking_end` or `stream.text_end`, replace that field with `content`, the complete visible summary or text for this turn. The host can omit an unchanged text end. Clear the indicator on thinking end, turn start or stream end. An empty summary means there is nothing to display. Channel snapshots include `streaming.thinkingActive` while a reasoning block is in progress.

Match tool frames by `channelId`, `runId` and call ID within the current turn. Keep one row per call, in first-seen order.

- `stream.tool_preparing` can repeat. Replace the previous proposal. The arguments may be empty. Early frames can include a path, a read range or a command. For `write` and `edit` the optional `toolCall.draft` carries `before`, `after` and, for edits, the one-based `change` number. Each text excerpt retains at most 1,024 UTF-16 code units plus a leading ellipsis for a truncated excerpt. A draft is provisional. Never execute or apply it.
- Approval may intervene. `stream.tool_start` marks execution. Ignore late preparation frames once execution begins.
- `stream.tool_progress` supplies `callId`, `name` and `output`. Replace the previous output snapshot. When an output limit drops text, the optional `omitted` object reports `bytes` and `lines` for this snapshot. These counts can include part of a line. Clear a previous omission notice if a newer snapshot omits this object. A reconnect can return the same counts on a streaming tool call. Some tools finish without emitting progress.
- `stream.tool_end` settles the call. A rejected call can finish without starting. Ignore later progress for a settled row and reload the channel for the saved result. Clear live rows at the next turn boundary.

A WebSocket client can pass `tome-token.<token>` as its subprotocol. Choose the page origin for web requests. The [security model](security.md) documents host and origin checks.

`createTomeServer({ appExtensions, disabledApps, extensions, offeredExtensions, disabledExtensions, extensionFiles, watchExtensions, sessionWorkers, isolateWorkspaces, voice, maxSubagentDepth, dataDir, port })` returns the server and its runtime, computer and connection managers. `runtime.reloadExtensions(fullHostSet)` updates trusted host extensions. Runtime application code and public interfaces are exported from the [server entry point](../src/index.ts). [Host extension example](connections-and-skills.md#extend-an-agent-in-node)

To add an MCP connection, send `POST /api/apps` with a name and one endpoint.

| Transport     | Example request                                                              |
| ------------- | ---------------------------------------------------------------------------- |
| Local process | `{"name":"Files","transport":"stdio","command":"node","args":["server.js"]}` |
| HTTP service  | `{"name":"Issues","transport":"http","url":"https://example.org/mcp"}`       |

The host trims the name and active endpoint. Omit the unused endpoint field or set it to `null`. Both returned records include `command` and `url`, with the unused one set to `null`. A blank command, an invalid HTTP or HTTPS URL, or two active endpoints returns HTTP 400 before the connection is saved. The local command runs on the host. Only configure a program you trust.

To search, send `{ "q": "notes" }` with 2 to 80 characters to `POST /api/apps/search`. Each result contains `name`, `description` and `url`. Empty results return an empty array. A registry failure returns 502. Search leaves stored connections unchanged.

Pass `gmailCompose: true` when creating a Gmail connection through `POST /api/apps` to request permission to draft and send. Omitting it requests read-only access. The `agentIds` array holds workspace IDs. The desktop form sends the personal workspace ID by default. API clients should send an explicit list. On creation, an omitted list defaults to `[]`, which grants access to tome and all current and future projects. With `PATCH /api/apps/:id`, omitting the field preserves access and sending `[]` expands it to all workspaces. Google confirmation requests appear among the usual approvals and accept `allow_once` or `deny`. [App setup](connections-and-skills.md#connect-an-app)

For a compatible HTTP app use `browserSignIn: true` when creating the connection. The sign-in route returns the browser authorization URL. The provider returns to `/app-sign-in-callback`. Google Workspace uses `/google-workspace-callback`. These local callbacks serve a self-contained HTML page with caching disabled. A 200 response can mean the account was accepted but tool discovery still needs attention. Check the app’s `status` and `tools` in `GET /api/apps` before calling a tool. A rejected sign-in returns 400. [Sign-in results](providers-and-auth.md#remote-mcp-sign-in)

A configured `TOME_A2A_TOKEN` grants access to the A2A RPC endpoint.

The A2A endpoint accepts `SendMessage`, `GetTask` and `CancelTask` over JSON-RPC 2.0. Set `A2A-Version: 1.0`. [Request format and errors](subagents-and-a2a.md#receive-a-task-from-another-agent). Older clients can use `agents/list`, `tasks/send`, `message/send`, `tasks/get` and `tasks/cancel`. tome peers can request tool activity via `metadata.tomeActivity` on a task lookup. The authenticated `tome/threads/targets` and `tome/threads/copy` methods handle destination discovery and reviewed text copies. These are tome extensions. The tool protocol uses a distinct MCP connection registered under Apps. [A2A guide](subagents-and-a2a.md)

## Attachment previews

`GET /api/attachments/:id/preview` uses the same authentication as downloading the attachment. It returns a JSON object with a `text` field. [Text and source file extensions](../plugins/chat/contract.ts) accept at most 256 KiB and reject zero bytes. A missing attachment returns 404. A rejected preview returns 422. The response contains data for the reader and source viewer.

## Notes

The owner uses `/api/channels/:channelId/notes` on a user-started chat. The guest uses `/api/share/:id/notes` with the discussion cookie and the configured origin for writes. Both routes require the notes service. See [request schemas](../plugins/notes/contract.ts) and [access rules](sharing.md#share-notes).

`GET` lists visible note groups with `id`, `title`, `access`, `revision` and ordered `notes`. `POST` accepts one JSON object per operation. Create returns the new ID. Delete returns the removed ID. All other changes return the updated group. Include the last observed integer `revision` and group `id` on every change except creation.

| Action             | Additional fields                                                                                  | Who    |
| ------------------ | -------------------------------------------------------------------------------------------------- | ------ |
| `create`, `rename` | `title`                                                                                            | Owner  |
| `access`           | `access` as `private`, `read`, `edit` or `selected`                                                | Owner  |
| `grant`            | `member` invitation ID and `access` as `none`, `blocked`, `read` or `edit` for a non-private group | Owner  |
| `delete`           | None                                                                                               | Owner  |
| `add`              | `text`                                                                                             | Editor |
| `edit`             | `note` ID and `text`                                                                               | Editor |
| `move`             | `note` ID and zero-based `index`                                                                   | Editor |
| `remove`           | `note` ID                                                                                          | Editor |

A stale revision returns HTTP 409. Fetch the current notes and resolve the conflict before submitting another edit. A permission change can turn a shared group read-only or remove it from the next response.

On a non-private group only the owner sees `members` with each invitation's `id`, `name` and grant. Guest responses contain only visible groups with effective `read` or `edit` access. A hidden group returns 404 on direct edits. A visible read-only group returns 403. Changing grants requires the current revision. A block overrides group access. `none` clears the individual rule.

## Installation

On a managed Linux desktop, local bootstrap includes `backgroundHost` with the value `desktop` or `service`. Only the local owner can send `POST /api/installation/background` with one field, `action`. Use `enable` from the desktop to start the login service, `disable` from the service to stop it and cancel automatic startup, or `stop` from either to stop without changing the preference. A 202 response acknowledges the request before shutdown. If `restarting` is true, wait for reconnection and check bootstrap again. A paired device gets 403. A conflicting change gets 409.

When the host advertises `managedInstallation` in bootstrap, `POST /api/installation` accepts an `action` of `restart`, `update`, `remove`, `backup` or `erase`. Only the interactive local host can approve in the terminal. A competing request receives 409. Cancellation returns 200 and approval returns 202 before shutdown. The response includes `restarting: true` for a restart or update. It acknowledges the request before the result is known. Wait for the event socket to reconnect before reloading the page. Check the host terminal for the final result. No caller can specify a filesystem path or update URL.
