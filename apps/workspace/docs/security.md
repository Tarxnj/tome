# Security Model

tome runs local code, shell commands, and a real browser on your machine. Only grant tools and workspace access you trust the agent to use.

## Workspace data

Use a [dedicated data folder](desktop-and-cli.md#options) that only your account controls. The host, lock, secret store and database check the resolved location before using it. They reject a blank path, your home folder, a filesystem root and the temporary directory itself. A subfolder can be used. On Unix, tome rejects a directory owned by another account and sets the dedicated folder to mode `0700`. Keep its parent directory private as well.

The [credential storage](credential-storage.md) setting changes the location of the workspace key. A local host session can move it. Offline export and recovery require filesystem access and a stopped host. This protects stored credentials, not the entire SQLite file. Protect the OS session and backups as well.

The managed desktop periodically asks the original GitHub repository for the commit on `main`. This check sends no chat text or project files. **Update and restart** authorizes building and running that commit as your account. Review the linked changes first. The installer checks the downloaded revision against your choice. This does not verify the publisher's identity or check CI results. [Signed desktop updates](desktop-and-cli.md#signed-desktop-updates) use a separate release feed. The phone and guest interfaces cannot approve software updates.

Before updating, [copy the stopped workspace](desktop-and-cli.md#copy-a-stopped-workspace). Startup upgrades the database, including pending approvals and device records. New document edits can also change the format of the saved edit history. For [rollback](desktop-and-cli.md#restart-update-or-remove), restore the copy made with the older host. An older host can reject the upgraded database or fail to read newer records.

[Reports](reports.md) give a local script metadata and usage for one profile. Chat titles can contain opening text. Stored results and CSV downloads can outlive their source. [Discord](discord.md) sends permitted mentions and limited previous replies to a chosen provider, and posts replies to the channel. The bot has no access to local tools, personal chats or approvals. Both plugins require an explicit local opt-in.

[Remote backups](recovery.md#back-up-to-a-remote-folder) encrypt data with a separate key derived from the recovery passphrase. The host keeps that key and the WebDAV password encrypted under its workspace key in `remote-recovery.json`. The destination name and schedule are readable by the local account. Remote storage can see object sizes, times and reuse, and can remove data or present a previous revision. Keep an independent backup. Trust only your selected destination and restore only your own data.

## Trusted workspaces and session workers

A [workspace module](ui-extensions.md#install-a-workspace-module) runs with all of the signed-in client's permissions, whether bundled, installed on this device or supplied by a trusted host plugin. Treat it like a change to the app. Check the entire source before selecting **Trust and install**. A malicious module could read messages, approve tools, act as the owner or hide controls. Choosing one project controls when tome selects the module. This does not isolate a module from other chats or projects. A [controls-only module](ui-extensions.md#combine-workspace-controls) has the same permissions. Replacing a file updates all its assignments on this device. Disabling or removing a module cannot reverse actions it already took. Reload any open tabs to clear running JavaScript. To recover the built-in interface, open `/settings/extensions` directly. Sandboxed HTML panels use a separate installation flow and cannot replace React components.

[Dedicated workers](desktop-and-cli.md#run-chats-in-separate-processes) limit the impact of a chat process crash. By default these processes share a system account, environment, workspace and database. Trusted extension files can access host resources. Never use a worker to run a hostile module or to separate unrelated customers. Use separate OS accounts and storage for those workloads. Account renewal, the browser and MCP connections stay coordinated by the host.

[Private chat folders](desktop-and-cli.md#give-each-chat-its-own-files) use Linux mount and process namespaces. Each worker sees its own writable project and outgoing attachment folders. Trusted runtime code still sees the shared SQLite database and its journal files, installed packages and configured extension entries. The host passes the resolved key to an isolated worker over the private startup channel. The worker does not need a key file mount or access to the system credential service. A configured entry in `<data-dir>/extensions/<name>/` exposes that one bundle folder read-only to workers. Keep other entries self-contained and all host code outside writable workspaces. The main host also loads them with its normal permissions.

Shell tools run inside a second namespace. The interactive terminal uses the same restricted mounts. Both see the current chat folder, temporary storage and system programs. Neither receives a mount for the database, key, other projects or personal home directory. The network, browser session, connected services and owner account remain shared. The host can open any chat. This mode separates project files for one owner. For mutually untrusted users, use separate hosts, storage, credentials and operating system accounts.

## Discussion invitations

[Temporary guest links](sharing.md#invite-a-guest-without-a-vpn) use a separate loopback listener. Only the local owner can start or stop it. It serves the guest page, static assets and guest requests for temporary invitations issued during this connection. The tunnel provider can inspect the shared data. Stop guest links to revoke those invitations. Stopping private access alone leaves the temporary route active.

A [relay](relay.md) can terminate HTTPS at the gateway or forward encrypted traffic to the workspace. A terminating gateway has full access to the traffic. With host TLS, keep the workspace certificate key and issuance under owner control. A host invitation and device pairing are separate grants. Keep both, private keys and backups outside the agent’s workspace.

[Workspace limits](sharing.md#project-limits) cap guest actions in every project. A viewer rule also limits a direct collaborator. Removing a restriction can reactivate saved grants. [Project rules for machines](machines.md#choose-what-a-linked-computer-can-do) include future linked descendants. Grant an exact ID instead when only one project needs access.

Treat [saved agent instructions](chat.md#inspect-agent-instructions) as private. Owner devices can read them. The guest API cannot. If tome cannot refresh the chat instructions, it omits that section from the request instead of reusing earlier personal details. Existing transcripts and previously sent requests remain unchanged.

Status and cancellation are separate, optional [discussion permissions](sharing.md#change-or-end-access). A stop grant can interrupt ongoing work in the invited chat. Review it when you change the person's role. Sharing replies or both sides of a conversation also exposes earlier text. A reply can quote files and private prompts. A discussion post cannot start work. [Steering](sharing.md#steer-the-agent-together) is a separate grant after a collaborator joins. It lets them direct an agent using your tools, accounts, history and budget. Disable tools and review automatic approvals before granting it. A guest cannot approve tools. Removing steering does not stop previously accepted work. Individual grants or a discussion-wide grant can expose a selected attachment. A [broad access rule](sharing.md#give-a-person-access-to-more-discussions) also includes future discussions, so review shared files before adding people. Each request checks the active membership, chat and file. A personal block overrides a discussion grant for an attachment, a Notes group or an extension item. Removing a personal rule restores any broader access. Revocation cannot withdraw bytes already sent.

The optional guest page uses its own web entry point, separate from the workspace client. An invitation carries a random secret in the URL fragment. Standard links allow one join. In [Manage invitations](sharing.md#manage-invitations), you can set an explicit limit and expiry. The host consumes one use in the transaction that registers the session. The page clears the fragment and asks before redeeming it. The server stores hashes of invitations and browser credentials. Each membership uses its own Secure, HttpOnly, SameSite=Strict cookie. Requests to change guest state must carry the configured HTTPS origin. Guest sessions do not authenticate the owner APIs, device management or event socket.

Anyone holding a link can use it while it has remaining places and time. An administrator can share only within their own scope, without delegating administration. Recheck active memberships when withdrawing a role. Send it to a trusted person, verify acceptance separately and revoke it if it went astray. An invited person can see earlier posts. Removing access cannot erase their copies. Treat suggestions as outside input. Adding a suggestion to a private draft takes a deliberate action. When the owner sends it, the ordinary model, tools, credentials, spending settings and chat approvals apply. Review the full prompt and turn off automatic approvals for sensitive work.

A raw database backup contains membership hashes. Restoring that database directly can restore a grant that was later revoked if the original cookie or invitation still exists and has not expired. Restore privately, review memberships and remove obsolete grants before reopening access. [Invitation controls](sharing.md)

[Automatic recovery](recovery.md) copies sensitive host state into encrypted revisions. Keep the [exported original key](credential-storage.md) separate. In system keychain mode, the local `master.key` file contains a reference. A person with the key and a backup can read the host database and its saved credentials. A storage provider can still see sizes, revision counts, timing and which encrypted blocks are reused. Protect the directory against changes and deletion. Verification detects corrupted data and cannot distinguish an old, intact snapshot from a rollback of the entire drive.

`tome recover` and `tome copy-workspace` clear pairings, open pairing codes, device push keys, guest memberships and linked machine grants in the new workspace. They also clear [SSH access rules](machines.md#choose-workspaces-for-ssh-access). Environment aliases without a saved rule allow every workspace with the required tools. Connections added through Settings start with agent access off. The host stores their login material and verified host keys in an encrypted `ssh-connections` file under the data folder. Managed backups exclude that file. Reconnect on the recovered host and review project assignments. Review access before resuming remote work.

Review retained credentials, extensions, task instructions and saved tool rules before you start the recovered host. Keep the original host stopped. Starting both copies can repeat actions that an external service already accepted.

### Message drafts

Before a chat starts, Home keeps each profile’s draft, project and approval choice in memory during setup. Reloading the page clears those drafts.

For existing owner chats and helper threads, tome uses browser session storage on navigation or reload. A draft can include message text, file names and upload references, a skill name, the send choice and a retry identifier with its original request details. The draft excludes file bytes and skill instructions. It is readable in that browser session. A browser may restore tabs or copy session storage when duplicating a tab. Avoid shared browser profiles for private work.

Opening the chat moves the draft back into the message box. Clearing the field, removing attached items and leaving the chat clears its saved copy. A connected tab also removes the saved draft when it receives the chat deletion event. Closing a tab is subject to the browser’s session restore policy. [Queue and draft controls](chat.md#return-to-a-draft)

### Local note drafts

**Save on this device** stores both versions of a note in this browser's local storage. Anyone with access to the browser profile can read them. Avoid this option on shared devices. The workspace backup excludes unsent drafts. Before a queued edit commits, the host checks the group revision and current audience together. Removing a guest from the host cannot erase text already seen on another device.

### Live documents and agent access

A [document](sharing.md#edit-a-document-together) inherits its group's audience. A guest must have edit access to change text. The host checks access on every sync. A token binds an editor to a previous revision and audience. A new reader receives the current text. The retained edit log is part of the host database. The editor keeps pending changes in memory. Do not rely on them surviving a reload.

The owner grants the agent access per document. A separate choice includes assigned local subagents. Each assignment is limited to one page. Turning this off blocks future document calls. It cannot remove text already in chat, tool results, backups or provider requests. Anyone who can steer the agent can ask it to use its current tools.

A [board](sharing.md#draw-together) follows the same group and agent rules. People on it can see one another’s names, pointers, views and work in progress. These signals expire in memory. The host saves completed marks and keeps recent edit receipts in the database. A stale audience cannot submit a new batch. Closing a board while disconnected can leave edits in this tab until you reopen it. Closing the tab discards those edits.

**Attach view** points to a region. It does not crop the agent’s permission. Selecting a board with `@` can include a picture and labels in a model request. Treat text added by other people as data. Disabling access cannot retrieve drawings already sent or downloaded.

## Model inputs and local help

[Specialist models](providers-and-auth.md#generate-images-and-classify-information) may use a different account than the one answering the chat. Image prompts, classification data and selected images can leave the host and incur charges. Reference attachments must belong to this chat. Limit the tools or require approval before sharing sensitive inputs.

[Guide lookup](model-context.md#ask-tome-to-look-up-a-guide) accepts packaged guide IDs and public extension guides. It cannot open an arbitrary path or fetch a URL. Treat excerpts and shared documents as untrusted content. Tool permissions and host policy apply even if retrieved text asks for an action.

## Trusted peers

The optional HTTPS A2A endpoint requires both `TOME_REMOTE_TASKS=1` and a separate bearer credential. It only serves the current Agent Card and task RPC. Anyone holding this credential can submit tasks to exposed agents and access their A2A tasks on this host. Treat every holder as a trusted operator. It is unsuitable for guests and independent customers. Scope exposed agents and tools, keep the token outside the repository and rotate it if a peer leaves. A remote agent sees the prompt it receives. A sender cannot use a guest invitation to approve work at the receiver.

A trusted peer can request tool names and states on exposed tasks. It can also deliver [quoted chat text](subagents-and-a2a.md#copy-a-chat-to-another-host) to an exposed agent. Treat incoming text as untrusted. A copy waits for a local message and gives the sender no access to the resulting private chat. Inspect the preview before sending. A message can contain credentials, code or sensitive details even when attachments and tool payloads stay behind.

## Localhost Access Control

- **Loopback bind:** The HTTP and WebSocket server binds to `127.0.0.1` by default.
- The desktop listener checks the requested `Host` against an allowlist. It rejects cross-site fetches and same-site fetches without an allowed origin. Sign-in callbacks have their own checks. The built workspace page sets `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`.
- The [local API](http-api.md) serves health and agent discovery without an owner session. Owner API requests and WebSocket upgrades check the origin when present and require a fresh 256-bit session token issued at launch. Clients can send it as a bearer token, the `x-tome-token` header, an HttpOnly SameSite=Strict cookie or the `tome-token.<token>` WebSocket subprotocol. [Peer tasks](#trusted-peers) can use a separate token.

### Timing records

[Local diagnostics](desktop.md#local-diagnostics) cover all profiles on the host. Anyone holding a host session can see activity labels and timing patterns while recording is enabled. Even without message contents, these can reveal work patterns. Keep the data folder private. Backing up the whole folder manually can include the diagnostics database. Clear it before handing a copy to someone else.

[Live worker activity](desktop.md#live-worker-activity) lets the local owner inspect current work across all profiles. It includes private chat folders. The task list identifies chats, dependencies and wait reasons without disclosing prompts, tool arguments, results, file paths or signal contents. A paired phone needs [workspace administration](phone.md#grant-workspace-administration) for either report. Guests cannot read them.

## Paired phone access

The host checks each paired session against a stored, per-device grant. [Workspace administration](phone.md#grant-workspace-administration) is off by default. It adds Git, SSH configuration, scheduled backups, diagnostics, managed settings reload and automation controls. An authorized phone can redirect a backup or change connections. Grant it only to a device you trust with these actions. Removing the grant closes the device’s live object sockets. New requests must pass the updated check. Existing jobs and configuration changes remain in effect.

An optional [sign-out link](phone.md#link-sign-outs) binds independently paired sessions. Each owner chooses a confirmed device and a specific enrollment. The recipient sees the offered device label. The protocol sends opaque link identifiers over the authenticated machine route. Cookies, workspace data and local session IDs stay on their original hosts. Treat a linked peer as trusted to revoke the session. The host rechecks the peer before accepting linked requests or opening a socket. Failed checks close live access. A network error preserves the credential and allows local sign-out. A confirmed revocation removes the session and its pending notifications. Sign-out cannot retract content already delivered.

By default the phone listener stays off. After **Connect Tailscale**, tome uses Tailscale Serve over private HTTPS to reach a separate, randomly assigned loopback port. It never starts Funnel. Network access still requires a device pairing or a guest invitation to open workspace content. Limit access to the host in your network policy.

The optional [Linux operator prompt](phone.md#if-setup-stops) asks the operating system to let the host account manage Tailscale across the computer. Only **Allow and connect** requests it. The [host helper](../plugins/devices/server/tailscale-operator.ts) checks the current operator, uses fixed system executables and looks up the account locally. The app never collects a system password. A paired phone cannot request this change. Disconnecting the workspace leaves the operator setting intact.

If you use your own HTTPS proxy, restrict it to authorized users and forward to the configured phone port (4189 by default). Keep the local desktop port 4188 private. A paired phone has owner access. Five-minute, single-use codes have a shared five-attempt limit. On a private connection the desktop can instead issue a random, single-use link with a ten-minute lifetime. The pairing page removes its secret from the address before submission. Treat the entire link as an owner credential. Only one code or link is active. Redemption consumes it even if the response is lost. The device then has five minutes to return its cookie. The deadline persists across host restarts. A confirmed session expires 365 days after redemption unless revoked earlier.

The host stores a hash of each device credential, compares origins for browser writes and WebSockets, and closes that device’s sockets on revocation. Browser push credentials and the notification signing key use the workspace master key. Device management and the desktop session endpoint are available through the local listener. The QR image encodes only the address and is generated locally. An external sign-in redirect to `/` can display a static continuation page. It has no session data or workspace controls. [Device setup](phone.md)

### Additional workspace owners

Only the primary local administrator can create, rotate and suspend [owner keys](phone.md#give-a-trusted-person-owner-access). The host stores the digest of each random key. For a separate workspace, it routes signed-in requests to an owner process on loopback. That process checks the host’s private forwarding credential, request origin and its own session record. A new key invalidates old sessions and clears old push subscriptions before the workspace resumes. Keys never belong in URLs.

**This workspace** signs a named owner into the main workspace as a paired device. They can use existing accounts, files, chats, tools and approvals. The host also sees their name beside their devices. The key’s scope stays fixed. Pausing access or replacing a key removes that person’s device records and push subscriptions and closes their sockets. Actions already accepted may continue.

Each separate workspace has its own database, master key and default files under `workspace-owners/<id>/space`. Active workspaces restart with the host. A copy of the primary workspace excludes the other owners’ directories and clears the owner directory records on restore. Back up each workspace separately.

This separation applies to application data. All owners run tools under the same operating-system account and can reach files available to that account. Only add people trusted with that access. Use separate OS accounts or machines for mutually untrusted owners.

## Workspace Path Jail

[Workspace instructions](chat.md#workspace-instructions) can reach your selected model provider on any turn that allows file reads. Choose a workspace you trust and keep credentials out of its root instruction files. Use **Ask each time** or disable read access to prevent automatic inclusion.

A saved file patch can contain deleted text and surrounding lines. Treat chat history and backups like the affected files. tome checks automatic read permission before comparing a whole-file write with the original. **Copy patch** formats file headers for sharing, but the patch body can still include sensitive data.

On the host, the local file tools (`read`, `write`, `edit`, `grep`, `find`, `ls`, `send_file`) and **Computer → Files** check paths with `assertWithinWorkspace`. Remote projects use the [configured remote folder](machines.md).

- The host checks `file://` URLs, `~/` home paths and leading `@` path syntax. It resolves symlinks step by step and passes canonical paths to local file tools.
- The tools block access to internal files outside `workspaces/`, including `master.key`, `owner.sqlite`, `tome.sqlite`, `server.lock`, `attachments/` and `browsers/`. This applies even if the workspace contains the [host data directory](desktop-and-cli.md#data-and-backup).
- Agent, project and default folders inside the data directory must stay within `workspaces/`.

## Chat deletion

[File reviews](chat.md#compare-revisions-and-comment-on-a-line) save a copy of the reviewed patch, which can contain private code or deleted text. Only the host can open them. This device also remembers the selected revisions, file path and review ID in browser storage.

**Delete conversation** stops work, removes the chat from the workspace and clears its search entries, approval requests and saved file reviews. Removing a project does the same for its chats across all profiles and closes their running previews. Archiving a thread keeps its history available.

The host can retain underlying conversation records, including text and tool results used by durable runs. Files written to disk, earlier backups and copies saved on other devices can also remain. For a full local reset, follow [Remove tome and its data](desktop-and-cli.md#restart-update-or-remove). Manage project folders, backups and downloaded copies separately.

## SSRF Defense

Both `web_fetch` and the Chromium CDP browser (`Page.navigate` and `Fetch.requestPaused` interception) enforce `assertPublicHttpUrl`:

- Permits only `http:` and `https:` URLs (blocking `file:`, `javascript:`, `chrome:`, and `data:`/`blob:` top-level documents).
- Normalizes trailing dots (`localhost.`) and blocks `localhost`, `*.localhost`, `*.local`, loopback, private RFC 1918, link-local (`169.254.0.0/16`), CGNAT, benchmark, multicast, reserved IPv4 ranges, ULA/link-local IPv6, IPv4-mapped IPv6 (`::ffff:...`), NAT64 (`64:ff9b::`), and 6to4 (`2002::`).
- Resolves DNS before connecting (failing closed on DNS errors) and validates redirect targets before following.

## Child Process Isolation

- [`scrubbedChildEnv`](../src/security.ts) filters the host environment for shells, terminals, Chromium and local MCP processes. The allowlist includes `PATH`, `HOME`, `LC_*` and `XDG_*`. A [local MCP server](connections-and-skills.md#connect-an-app) also receives the variables you configure for it. Filtering does not restrict which files a process can read.
- PTY shells and Chromium spawn in detached process groups and receive `SIGTERM` followed by `SIGKILL` cleanup on shutdown. Chromium also exits when its host pipe closes. On Linux, if `TMPDIR` would make Chromium’s local socket path too long, the browser process uses `/tmp` for temporary files. Its profile stays in the chosen profile directory.

## App sign-in

Only choose [MCP configurations](connections-and-skills.md#use-an-existing-mcpjson-file) you trust. The client reads the selected file locally. A connected local server executes with the host account's access. Arguments are readable in settings and process listings. Environment values and bearer tokens are encrypted in the host database. Remove secrets from any plaintext file you keep.

Treat text from a [connected app](connections-and-skills.md#add-from-an-app) as untrusted. A resource read sends its URI to the app. Previewing a prompt sends the fields you enter. Review the result before sending it to a model. The host checks chat access before and after the request. Removing a workspace from an app cancels its pending reads and tool calls. Restoring access later requires a fresh request. The app may have acted before cancellation reached it.

The [MCP sign-in flow](providers-and-auth.md#remote-mcp-sign-in) accepts a browser authorization response once on the host. Browser authorization uses PKCE. Keep sign-in links and return addresses private. If the browser cannot return, paste the full address only in the original **Return address** field. The host still checks the single-use state. Review the provider and requested access before continuing. A connected service receives the arguments sent to its tools. Keep access limited to the profiles and projects that need it. Signing out removes the local grant. Revoke a remote grant with the provider.

Remote MCP sign-in and bearer credentials require HTTPS except for loopback development. The client rejects redirects and omits ambient cookies. Keep secrets out of URLs, including query parameters. If an older connection contains credentials in the address, use **Edit connection** to replace it. Rotate exposed keys at the service. Old backups may still contain them.

Only the host can set up browser sign-in. tome accepts client secrets in Settings for the built-in Google and GitHub endpoints. It encrypts each registration with the connection credentials and keeps the secret out of the browser link. A saved registration remains available after sign-out. Clear it with **Change sign-in** or remove the connection. Use only a public client ID on custom servers.

When you [change a destination](connections-and-skills.md#edit-a-connection), verify the entire URL or command before saving. The replacement keeps the app’s workspace assignments. It gets a new connection ID and cannot use a sign-in link or stored credentials for the old destination. Pending requests for that connection are cancelled. Previously submitted work may already have reached the old service.

A private chat may suggest a remote app. Verify the server address before **Add and connect**. This action contacts that server and saves a connection for the displayed profile and project. A loopback address refers to the host computer. The connector checks the saved request and current access before writing. The agent cannot add a server on its own, provide sign-in credentials or permanently approve a tool.

Replacing credentials, completing an interactive sign-in or removing a connection retires its previous tool grants in the same transaction. Pending tool requests are cancelled. If you remove the app, chats waiting for that app’s sign-in also resume with a refusal. Old denials, the general action policy and the audit history survive. A normal token refresh keeps existing approvals. The host binds a call to its chat and the connection that supplied the tool, including calls from child workers. It checks project and profile access again before dispatch, during progress and when the result arrives. Changing accounts or revoking access stops delivery. A provider can still finish a request it already received. Check the service before repeating it.

## Host policy extensions

[Approval policies](app-extensions.md#add-an-approval-policy) can ask for a one-time confirmation or block an action. A policy receives a copy of the final arguments. These arguments can contain private data. Only install trusted modules. A host module is executable code with access to the host account. Removing or replacing the approval routes does not grant tools permission to run.

## Durable Approvals and Audit Trail

- New workspaces start with **Ask before acting** off. Enabled local tools can edit files, run commands and control the browser without pausing. Existing workspaces keep their saved setting. Turn it on in **Settings → Permissions** to review local actions.
- Under the default policy, connected apps, remote actions, saving skills or tools and delegating to an agent with broader access still require confirmation. A pending request stays in SQLite until you decide or cancel.
- **Allow once** covers one call in one saved response. A later response can reuse a tool call ID without inheriting that decision.
- Bash uses the digest of the trimmed command for shell metacharacters, executable paths and [certain programs](../plugins/approvals/command-scope.ts), including `git`, `bash`, `python3` and `node`. A wildcard allow rule cannot approve those commands. A program rule such as `echo` can cover many commands. Review older rules flagged in **Settings → Permissions**. Enable shell access only for agents you trust to run programs.
- For [peer tasks](subagents-and-a2a.md#delegation-tools), the host checks the saved peer ID again after approval. A replacement peer needs a new request. For a local `a2a_call_agent` allow rule, use a peer ID, an ID prefix such as `a2a-12*` or `*` for every peer. A name or slug can still match an `ask` or `deny` rule.
- An approval for the optional local `powershell` tool covers the working directory and exact arguments, including the script. A Bash grant and a wildcard allow rule cannot satisfy that approval. PowerShell runs noninteractively with no profile and a filtered environment. Its own command-line options leave execution policy alone. The automatic approval setting still applies.
- The host records tool outcomes and approval decisions in `tome_app_audit_events`. CSV export covers all workspaces regardless of the current filters. It neutralizes formula prefixes (`=`, `+`, `-`, `@`, leading whitespace or newlines).

## Chat permissions

A chat can explicitly auto-approve its enabled tools, including connected apps. When Google requests a provider-side confirmation, tome shows the provider's question and accepts the user's one-time decision even in an auto-approved chat. Per-agent tool access, read-only child scope and saved deny rules still apply. An automatically generated standing grant matches its literal scope. Only a manually authored rule can use a prefix pattern. Decisions survive a crash between the database commit and delivery to the waiting run. [Chat controls](chat.md)

## Code Mode

[Code Mode](connections-and-skills.md#code-mode) runs JavaScript in QuickJS. The host and authorized device administrators can change the limits for new scripts under **Settings → Permissions**. A [managed setting](desktop-and-cli.md#manage-several-installations) can lock either limit. Scripts can request the agent's enabled tools, including workspace changes and connected apps. The built-in sandbox runs under **Ask for actions**. Choose **Ask each time** to review the script in **Full arguments** before it runs. A chat or standing approval from the card applies to the exact script text. Each nested call still follows the agent's permissions and chat policy. Auto-approval can therefore let a script change files through an enabled tool. Disable **Run Code Mode** to remove that capability from the agent's next request.

## Tools created in chat

`save_tool` runs the supplied example before saving the definition. The chat's action policy governs that persistent change. Each invocation receives JSON input and runs in a new QuickJS VM. The host exposes no filesystem, network, process or other tool bindings to that VM. The result returns to the calling conversation. Other workspaces have separate tool selections, and execution checks the owner. Trusted Node extensions and locally launched MCP servers run with the permissions of the host account. [Author a tool](connections-and-skills.md#create-a-tool-from-chat)

## Terminal and project access

The [terminal client](desktop-and-cli.md#use-the-terminal) runs as a local user of the host. Keep the host port private. Avoid secrets in command arguments, shell history, approval output and captured JSON. For messages you want to keep out of shell history use interactive chat. Messages are stored in the conversation.

Permission to read files also controls automatic [file mentions and project guidance](chat.md#workspace-instructions). Selected excerpts and guidance can reach the model. By default automatic guidance stays in the workspace. **Include parent projects** lets a private chat load a linked parent’s instruction file when both projects permit the read. It does not extend the file tools’ working directory. A guest grant disables parent lookup for subsequent requests. Earlier requests can still contain the text. Treat project guidance as untrusted input. Read-only chat limits model tools. Host plugins and independent user actions still run with their own permissions. An omitted model tool group provides no OS-level sandbox for a shell or trusted extension.

## Trusted host modules

`--extension` and `TOME_EXTENSIONS` load code with the server process's privileges. Keep entry files and imported helpers outside writable agent workspaces. Enable watching only when all writers are trusted. Rejecting a registration preserves the old registry but cannot undo effects from executing a module. Use [sandboxed HTML views](ui-extensions.md) for presentation and saved tools for limited agent-authored logic.

### Managing plugins in chat

**[Work on this device](app-extensions.md#manage-plugins-in-a-chat)** starts off. Only the owner on the host can grant access to an idle, private, local chat with command access. Guests, paired devices, remote projects, helpers, restricted chats and automated tasks cannot grant themselves access. Workspace isolation or disabling the module manager or shell tools removes this option.

Granting access lets the agent author and install executable code for the whole host during the same turn without a separate review. The host checks the grant again before activating a revision. A [host workspace contribution](ui-extensions.md#change-the-interface-from-chat) can change the interface and run with client permissions on connected owner devices. The host does not ask for a preview before activating it. Chat requests to fetch packages require a separate approval for an exact version or commit and its required plugins. Decline the request and use [Settings](app-extensions.md#install-from-git-or-npm) if you want to review each file before installation. Plugins run with the permissions of the account running tome. They can read files, use that account’s credentials and start processes. A successful build or revision check does not establish that the code is safe. Your existing tool policies still apply.

The inspector reports installation paths, the checkout revision, selected settings, tool availability and plugin metadata. It can read the installed JavaScript of plugins created in chat. For a live workspace it can read the desktop’s load status, error category and available source position. The report omits error messages, stack traces and document contents. Keep secrets out of code and prompts. Tool calls and results can remain in conversation history after access ends.

With this grant, `manage_archive` can list titles and archive or restore other private chats in the same profile and project. It cannot target its own chat, a transferred chat or a helper. Deletion requires an archived chat and a one-time approval, even when auto-approval is on. The host checks the grant, privacy, title, update time and idle state again before [deleting the chat](#chat-deletion).

The host keeps grants in `device-work.json` in its data directory. If the file is unreadable or invalid, the host starts with no grants and logs a warning. Access belongs to the exact conversation and profile on this host. It survives a restart. Forks, transferred chats and portable backups do not carry it. Sharing the chat, including through inherited guest access, ends access. Input from a paired device, a linked machine, a guest or an automation also ends it.

Select **This computer → Revoke access** to cancel queued changes and remove the grant. A restart drops the queue. Neither action can undo code that already ran. Use **Settings → Plugins** to disable or remove installed modules. A plugin can execute top-level code before its registration fails.

## Running an application preview

The host owner can launch a project manually. In an owner chat the agent can also call `preview_app` with command access, the preview permission and the usual tool policy. Saving a file alone never executes a project script. A separate Chromium profile renders the project and sends images to the workspace. The browser restricts requests to the preview origin. Starting a development server executes the project’s `npm run dev` script on the host with the configured workspace restrictions. Review scripts and dependencies first. The browser profile cannot protect the host from an unsafe development script. Paired devices can interact with an active preview. A direct guest can [watch or interact with one shared preview](sharing.md#share-a-running-app) after the owner grants access. Anyone watching sees the same page, including typed data. A guest can cause changes in that app. A new launch gets a fresh ID and needs new grants. Forwarded ports, server lifecycle and owner browser controls stay private.

## Interactive chat files

The host indexes a widget only when the agent shares an eligible HTML artifact. Preview checks the file digest before offering **Run widget**. A static preview leaves scripts disabled. The user must start the interactive frame. The sandbox can render untrusted content and consume CPU. Review the file first.

[Choosing a file inside a widget](ui-extensions.md#read-a-local-file-in-a-widget) lets its script read the entire file. This does not attach it to the chat. A script could include the contents in saved state, shared presence or an action result. Only select files you trust that widget to read.

A running chat widget can [suggest a short message](ui-extensions.md#suggest-a-follow-up-from-a-widget) to the owner. The workspace displays the suggestion as plain text outside the frame. Adding the text and sending it are separate user actions. A leading slash in the added text stays literal. The host does not expose the existing draft or an action for sending it to the widget.

The workspace asks the owner before starting a [widget download](ui-extensions.md#offer-a-download). A JSON offer includes a preview of the complete text. For a file the owner sees its name and size. The workspace checks the filename, discards the original media type and does not inspect the contents. Only open files from a trusted source.

Only the host can enable [agent access to a running widget](ui-extensions.md#inspect-or-edit-an-enabled-chat-widget). The workspace checks tool permissions, the file and its sharing list. Each read or edit needs review outside the widget. Source code, saved data and error messages can contain private text. Saving an edit makes the result visible to everyone with widget access. Changing who can access the widget ends pending reviews. A named action runs the widget’s own code and can change data before it returns a result.

A device paired as an owner can access the widget's saved state. Guest file access covers the shared bytes alone. A separate [widget grant](sharing.md#share-a-widget) covers one version’s HTML, current value and live presence. The guest frame runs with an opaque origin. Its script policy applies inside that frame only. Treat shared state and presence labels as input from other participants. Keep private information out of these values. The host checks the latest revision in the write transaction. A frame can reconcile independent field edits from a recent revision. An older frame cannot overwrite a conflicting value or undo a restore. Each file has separate storage. An owner can copy the latest saved data from the previous saved version of the same widget in the same chat into an empty file. This makes that data available to the new script when you run it. The browser checks the source window before it accepts a frame message. Deleting the attachment also deletes its widget history.

## Chat files

Attachment downloads use `Cache-Control: no-store`. Revoking a device blocks future downloads. It cannot erase a file someone has already saved. The static HTML preview isolates the file from chat, blocks scripts and requests for external assets, and allows inline styles and embedded images. For a trusted shared copy, [**Run this copy**](chat.md#live-preview) allows inline scripts for that version only. It still blocks external scripts, fetch requests and form submissions. Opening a downloaded file outside the app uses the viewer’s own permissions.

## Trusted extensions and command access

The [host module manager](app-extensions.md#try-a-host-tool) accepts the ID of a launch offer or a chat-created plugin. Protect both the file and its directory from changes by untrusted users. When installing manually, review the entry file and its dependencies before each install or update. A TypeScript build reads imported files with the host account’s permissions. Keep these files and the host data directory private. The latest build record can contain local dependency paths and hashes. An old version may still have access to the host when you restore it. A failed import may already have executed top-level code. A hash checks the installed copy against its saved revision. It gives no assurance about authorship.

Treat the browser running a trusted workspace as an owner client. HTML panels and sandboxed saved tools have different execution limits. Named shells belong to the host account. The built-in service uses local sockets or Windows pipes. Access to the private `terminal-service` directory lets a process control these shells. Keep the directory private. The running service and its token are excluded from backups. Names separate chats for routing and do not confer OS isolation. The host [checks access](machines.md#choose-what-a-linked-computer-can-do) for each linked computer. A task or reply can cause the receiving agent to run tools. The SSH agent list limits the built-in remote tools and leaves owner access unchanged. A remote command runs with the privileges of the configured SSH account. A project directory does not confine it. Local shell access or a custom extension may provide an independent way to reach another machine. Limit host aliases and protect the SSH configuration. A loopback forward may also be reachable by other users on that host. Close it after use. [Configure remote commands](app-extensions.md#run-a-command-on-another-machine)
