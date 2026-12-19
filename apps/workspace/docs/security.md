# Security Model

tome runs local code, shell commands, and a real browser on your machine. Only grant tools and workspace access you trust the agent to use.

## Trusted workspaces and session workers

A [workspace module](ui-extensions.md#install-a-workspace-module) runs with all of the signed-in client's permissions, whether bundled or installed on this device. Treat it like a change to the app. Check the entire source before selecting **Trust and install**. A malicious module could read messages, approve tools, act as the owner or hide controls. Sandboxed HTML panels use a separate installation flow and cannot replace React components.

[Dedicated workers](desktop-and-cli.md#run-chats-in-separate-processes) limit the impact of a chat process crash. By default these processes share a system account, environment, workspace and database. Trusted extension files can access host resources. Never use a worker to run a hostile module or to separate unrelated customers. Use separate OS accounts and storage for those workloads. Account renewal, the browser and MCP connections stay coordinated by the host.

[Private chat folders](desktop-and-cli.md#give-each-chat-its-own-files) use Linux mount and process namespaces. Each worker sees its own writable project and outgoing attachment folders. Trusted runtime code still sees the shared SQLite database and its journal files, the master key, installed packages and configured extension entries. A configured entry in `<data-dir>/extensions/<name>/` exposes that one bundle folder read-only to workers. Keep other entries self-contained and all host code outside writable workspaces. The main host also loads them with its normal permissions.

Shell tools run inside a second namespace. The interactive terminal uses the same restricted mounts. Both see the current chat folder, temporary storage and system programs. Neither receives a mount for the database, key, other projects or personal home directory. The network, browser session, connected services and owner account remain shared. The host can open any chat. This mode separates project files for one owner. For mutually untrusted users, use separate hosts, storage, credentials and operating system accounts.

## Discussion invitations

[Temporary guest links](sharing.md#invite-a-guest-without-a-vpn) use a separate loopback listener. Only the local owner can start or stop it. It serves the guest page, static assets and guest requests for temporary invitations issued during this connection. The tunnel provider can inspect the shared data. Stop guest links to revoke those invitations. Stopping private access alone leaves the temporary route active.

A [relay](relay.md) can terminate HTTPS at the gateway or forward encrypted traffic to the workspace. A terminating gateway has full access to the traffic. With host TLS, keep the workspace certificate key and issuance under owner control. A host invitation and device pairing are separate grants. Keep both, private keys and backups outside the agent’s workspace.

[Workspace limits](sharing.md#project-limits) cap guest actions in every project. A viewer rule also limits a direct collaborator. Removing a restriction can reactivate saved grants. [Project rules for machines](machines.md#choose-what-a-linked-computer-can-do) include future linked descendants. Grant an exact ID instead when only one project needs access.

Status and cancellation are separate, optional [discussion permissions](sharing.md#change-or-end-access). A stop grant can interrupt ongoing work in the invited chat. Review it when you change the person's role. Sharing replies or both sides of a conversation also exposes earlier text. A reply can quote files and private prompts. A discussion post cannot start work. [Steering](sharing.md#steer-the-agent-together) is a separate grant after a collaborator joins. It lets them direct an agent using your tools, accounts, history and budget. Disable tools and review automatic approvals before granting it. A guest cannot approve tools. Removing steering does not stop previously accepted work. Individual grants or a discussion-wide grant can expose a selected attachment. A [broad access rule](sharing.md#give-a-person-access-to-more-discussions) also includes future discussions, so review shared files before adding people. Each request checks the active membership, chat and file. A personal block overrides a discussion grant for an attachment, a Notes group or an extension item. Removing a personal rule restores any broader access. Revocation cannot withdraw bytes already sent.

The optional guest page uses its own web entry point, separate from the workspace client. An invitation carries a random one-use secret in the fragment. The page clears the fragment and asks before redeeming it. The server stores hashes of invitations and browser credentials. Each membership uses its own Secure, HttpOnly, SameSite=Strict cookie. Requests to change guest state must carry the configured HTTPS origin. Guest sessions do not authenticate the owner APIs, device management or event socket.

A link grants access to whoever redeems it first. Send it to a trusted person, verify acceptance separately and revoke it if it went astray. An invited person can see earlier posts. Removing access cannot erase their copies. Treat suggestions as outside input. Adding a suggestion to a private draft takes a deliberate action. When the owner sends it, the ordinary model, tools, credentials, spending settings and chat approvals apply. Review the full prompt and turn off automatic approvals for sensitive work.

A full backup contains membership hashes. Restoring a backup can restore a grant that was later revoked if the original cookie or invitation still exists and has not expired. Restore privately, review memberships and remove obsolete grants before reopening access. [Invitation controls](sharing.md)

## Trusted peers

The optional HTTPS A2A endpoint requires both `TOME_REMOTE_TASKS=1` and a separate bearer credential. It only serves the current Agent Card and task RPC. Anyone holding this credential can submit tasks to exposed agents and access their A2A tasks on this host. Treat every holder as a trusted operator. It is unsuitable for guests and independent customers. Scope exposed agents and tools, keep the token outside the repository and rotate it if a peer leaves. A remote agent sees the prompt it receives. A sender cannot use a guest invitation to approve work at the receiver.

A trusted peer can request tool names and states on exposed tasks. It can also deliver [quoted chat text](subagents-and-a2a.md#copy-a-chat-to-another-host) to an exposed agent. Treat incoming text as untrusted. A copy waits for a local message and gives the sender no access to the resulting private chat. Inspect the preview before sending. A message can contain credentials, code or sensitive details even when attachments and tool payloads stay behind.

## Localhost Access Control

- **Loopback bind:** The HTTP and WebSocket server binds to `127.0.0.1` by default.
- **DNS rebinding and CSRF defense:** Every HTTP request and WebSocket upgrade enforces an exact `Host` allowlist (`127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>`), rejects `Sec-Fetch-Site: cross-site` (and cross-port `same-site` without an allowlisted `Origin`), sets `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`, checks `Origin`, and verifies a per-launch 256-bit random token via constant-time `timingSafeEqual` (`Authorization: Bearer <token>`, `x-tome-token` header, `HttpOnly; SameSite=Strict` cookie, or `tome-token.<token>` WebSocket subprotocol).

### Timing records

[Local diagnostics](desktop.md#local-diagnostics) cover all profiles on the host. Anyone holding a host session can see activity labels and timing patterns while recording is enabled. Even without message contents, these can reveal work patterns. Keep the data folder private. Backing up the whole folder manually can include the diagnostics database. Clear it before handing a copy to someone else.

## Paired phone access

By default the phone listener stays off. After **Connect Tailscale**, tome uses Tailscale Serve over private HTTPS to reach a separate, randomly assigned loopback port. It never starts Funnel. Network access still requires a device pairing or a guest invitation to open workspace content. Limit access to the host in your network policy.

If you use your own HTTPS proxy, restrict it to authorized users and forward to the configured phone port (4189 by default). Keep the local desktop port 4188 private. A paired phone has owner access. Five-minute, single-use codes have a shared five-attempt limit. The host stores a hash of each device credential, compares origins for browser writes and WebSockets, and closes that device’s sockets on revocation. Browser push credentials and the notification signing key use the workspace master key. Device management and the desktop session endpoint are available through the local listener. The QR image encodes only the address and is generated locally. An external sign-in redirect to `/` can display a static continuation page. It has no session data or workspace controls. [Device setup](phone.md)

## Workspace Path Jail

[Workspace instructions](chat-and-voice.md#workspace-instructions) can reach your selected model provider on any turn that allows file reads. Choose a workspace you trust and keep credentials out of its root instruction files. Use **Ask each time** or disable read access to prevent automatic inclusion.

A saved file patch can contain deleted text and surrounding lines. Treat chat history and backups like the affected files. tome checks automatic read permission before comparing a whole-file write with the original. **Copy patch** formats file headers for sharing, but the patch body can still include sensitive data.

Every file tool (`read`, `write`, `edit`, `grep`, `find`, `ls`, `send_file`) and the **Computer -> Files** explorer validates paths through `assertWithinWorkspace`:

- Normalizes `file://` URLs, `~/` home paths, and leading `@` path syntax, then resolves symlink chains step by step with `lstatSync` + `readlinkSync` and rewrites tool arguments to canonical workspace paths before execution.
- Blocks access to tome's entire internal data directory (outside `workspaces/`), including `master.key`, `owner.sqlite`, `tome.sqlite`, `server.lock`, `attachments/`, and `browsers/`, even if a workspace is configured as a parent directory of `~/.tome-workspace`.
- Rejects configuring an agent or default workspace directory inside the app's internal data directory.

## SSRF Defense

Both `web_fetch` and the Chromium CDP browser (`Page.navigate` and `Fetch.requestPaused` interception) enforce `assertPublicHttpUrl`:

- Permits only `http:` and `https:` URLs (blocking `file:`, `javascript:`, `chrome:`, and `data:`/`blob:` top-level documents).
- Normalizes trailing dots (`localhost.`) and blocks `localhost`, `*.localhost`, `*.local`, loopback, private RFC 1918, link-local (`169.254.0.0/16`), CGNAT, benchmark, multicast, reserved IPv4 ranges, ULA/link-local IPv6, IPv4-mapped IPv6 (`::ffff:...`), NAT64 (`64:ff9b::`), and 6to4 (`2002::`).
- Resolves DNS before connecting (failing closed on DNS errors) and validates redirect targets before following.

## Child Process Isolation

- `scrubbedChildEnv` passes only an explicit allowlist of non-sensitive shell/UI environment variables (`PATH`, `HOME`, `USER`, `SHELL`, `LANG`, `LC_*`, `TERM`, `XDG_*`, `DISPLAY`, `WAYLAND_DISPLAY`, `TMPDIR`, `TZ`) to `bash`, PTY terminals, Chromium, and stdio MCP processes so host API keys and secrets are never inherited.
- PTY shells and Chromium spawn in detached process groups and receive `SIGTERM` followed by `SIGKILL` cleanup on shutdown.

## Host policy extensions

[Approval policies](app-extensions.md#add-an-approval-policy) can ask for a one-time confirmation or block an action. A policy receives a copy of the final arguments. These arguments can contain private data. Only install trusted modules. A host module is executable code with access to the host account. Removing or replacing the approval routes does not grant tools permission to run.

## Durable Approvals and Audit Trail

- New workspaces start with **Ask before acting** off. Enabled local tools can edit files, run commands and control the browser without pausing. Existing workspaces keep their saved setting. Turn it on in **Settings → General** to review local actions.
- Under the default policy, connected apps, remote actions, saving skills or tools and delegating to an agent with broader access still require confirmation. A pending request stays in SQLite until you decide or cancel.
- Shell commands containing metacharacters or general interpreters (`bash`, `sh`, `python3`, `node`, `git`, `curl`, etc.) are scoped by exact SHA-256 command hash so approving one command never grants standing permission to arbitrary invocations.
- Every tool outcome and approval decision is recorded in `tome_app_audit_events`, and CSV export neutralizes formula prefixes (`=`, `+`, `-`, `@`, leading whitespace/newlines).

## Chat permissions and speech

A chat can explicitly auto-approve its enabled tools, including connected apps. When Google requests a provider-side confirmation, tome shows the provider's question and accepts the user's one-time decision even in an auto-approved chat. Per-agent tool access, read-only child scope and saved deny rules still apply. An automatically generated standing grant matches its literal scope. Only a manually authored rule can use a prefix pattern. Decisions survive a crash between the database commit and delivery to the waiting run. [Chat controls](chat-and-voice.md)

Microphone capture requires a user gesture and platform permission. Audio is sent to the speech service shown before recording. In-chat voice does not grant tool permission. For local Whisper, only the host selects the executable and model paths. Use trusted binaries and weights. The child receives the recording through standard input and the host PATH. A recording from a paired phone travels to its host. A transcript submitted to chat follows the configured model provider and chat history policy.

## Code Mode

[Code Mode](connections-and-skills.md#code-mode) runs JavaScript in QuickJS. Scripts can request the agent's enabled tools, including workspace changes and connected apps. The built-in sandbox runs under **Ask for actions**. Choose **Ask each time** to review the script in **Full arguments** before it runs. A chat or standing approval from the card applies to the exact script text. Each nested call still follows the agent's permissions and chat policy. Auto-approval can therefore let a script change files through an enabled tool. Disable **Run Code Mode** to remove that capability from the agent's next request.

## Tools created in chat

`save_tool` runs the supplied example before saving the definition. The chat's action policy governs that persistent change. Each invocation receives JSON input and runs in a new QuickJS VM. The host exposes no filesystem, network, process or other tool bindings to that VM. The result returns to the calling conversation. Other workspaces have separate tool selections, and execution checks the owner. Trusted Node extensions and locally launched MCP servers run with the permissions of the host account. [Author a tool](connections-and-skills.md#create-a-tool-from-chat)

## Terminal and project access

The [terminal client](desktop-and-cli.md#use-the-terminal) runs as a local user of the host. Keep the host port private. Avoid secrets in command arguments, shell history, approval output and captured JSON. For messages you want to keep out of shell history use interactive chat. Messages are stored in the conversation.

Permission to read files also controls automatic [file mentions and project guidance](chat-and-voice.md#workspace-instructions). Selected excerpts and guidance can reach the model. Treat project guidance as untrusted input. Read-only chat limits model tools. Host plugins and independent user actions still run with their own permissions. An omitted model tool group provides no OS-level sandbox for a shell or trusted extension.

## Trusted host modules

`--extension` and `TOME_EXTENSIONS` load code with the server process's privileges. Keep entry files and imported helpers outside writable agent workspaces. Enable watching only when all writers are trusted. Rejecting a registration preserves the old registry but cannot undo effects from executing a module. Use [sandboxed HTML views](ui-extensions.md) for presentation and saved tools for limited agent-authored logic.

## Running an application preview

The host owner can launch a project manually. In an owner chat the agent can also call `preview_app` with command access, the preview permission and the usual tool policy. Saving a file alone never executes a project script. A separate Chromium profile renders the project and sends images to the workspace. The browser restricts requests to the preview origin. Starting a development server executes the project’s `npm run dev` script on the host with the configured workspace restrictions. Review scripts and dependencies first. The browser profile cannot protect the host from an unsafe development script. Paired devices can interact with an active preview. A direct guest can [watch or interact with one shared preview](sharing.md#share-a-running-app) after the owner grants access. Anyone watching sees the same page, including typed data. A guest can cause changes in that app. A new launch gets a fresh ID and needs new grants. Forwarded ports, server lifecycle and owner browser controls stay private.

## Chat files

Attachment downloads use `Cache-Control: no-store`. Revoking a device blocks future downloads. It cannot erase a file someone has already saved. HTML preview isolates the file from chat, blocks scripts and requests for external assets, and allows inline styles and embedded images. Opening a downloaded file outside the app uses the viewer’s own permissions.

## Trusted extensions and command access

The [host module manager](app-extensions.md#try-a-host-tool) accepts a launch offer ID. Protect both the file and its directory from changes by untrusted users. Review the entry file and its dependencies before each install or update. A TypeScript build reads imported files with the host account’s permissions. Keep these files and the host data directory private. The latest build record can contain local dependency paths and hashes. An old version may still have access to the host when you restore it. A failed import may already have executed top-level code. A hash checks the installed copy against its saved revision. It gives no assurance about authorship.

Treat the browser running a trusted workspace as an owner client. HTML panels and sandboxed saved tools have different execution limits. The host account can access its tmux sessions. Names separate chats for routing and do not confer OS isolation. The host [checks access](machines.md#choose-what-a-linked-computer-can-do) for each linked computer. A task or reply can cause the receiving agent to run tools. The SSH agent list limits the built-in remote tools and leaves owner access unchanged. A remote command runs with the privileges of the configured SSH account. A project directory does not confine it. Local shell access or a custom extension may provide an independent way to reach another machine. Limit host aliases and protect the SSH configuration. A loopback forward may also be reachable by other users on that host. Close it after use. [Configure remote commands](app-extensions.md#run-a-command-on-another-machine)
