# Desktop app and CLI

[Desktop tour](desktop.md) · [Build the native window](#tauri-2-desktop-app) · [Run the browser workspace](#install-from-github) · [Keep the host running](#run-the-host-in-the-background)

Run `tome --version` or `tome -v` to check the local installation without starting a host. Use `tome status` to see the running host’s version.

Choose **tome → Agent settings → Manage tools**. In a conversation, `/tools` opens the same dialog. Read files, Write files, Edit files and Run commands are on for a new default agent. Each switch applies to that agent across chats. **Apps** controls access to connected services.

## Install from GitHub

Use a regular account with Git, npm and [Node.js 22.19 or later](../../../docs/install.md#nodejs-versions). Node 26 requires 26.15.1 or later. The installer builds the local host and browser workspace. For the desktop window, install Rust with Cargo and the build tools for your system. Allow several minutes for the first build. For the browser alone use `--web` on Linux and macOS or `-Web` on Windows.

### Install on Windows

For the desktop app, install the MSVC Rust toolchain, Visual Studio Build Tools with **Desktop development with C++** and the Windows SDK, and Microsoft Edge WebView2 Runtime. In a PowerShell terminal that allows local scripts, download and [review the installer](../../../scripts/install.ps1), then run it.

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Tarxnj/tome/main/scripts/install.ps1 -OutFile .\install-tome.ps1
Get-Content .\install-tome.ps1
.\install-tome.ps1
```

Use `.\install-tome.ps1 -Web` for the browser alone. Open **tome** from Start or use `& "$env:LOCALAPPDATA\tome\bin\tome.cmd" --open`. Add `%LOCALAPPDATA%\tome\bin` to your user PATH to use `tome` from another terminal. The installation stores its active version in `%LOCALAPPDATA%\tome\current.json` and its data in `%LOCALAPPDATA%\tome\data`. The workspace terminal uses Command Prompt with standard input and output. For interactive programs that require a resizable pseudoterminal, use Linux or macOS.

### Install on Linux or macOS

On Linux, install the [GTK and WebKitGTK prerequisites](#prerequisites-linux). On macOS, use `xcode-select --install` to add the Xcode Command Line Tools.

[Review the installer](../../../scripts/install.sh) and use curl to run it as your normal user. It downloads the current `main` branch into a temporary directory.

```sh
curl -fsSL https://raw.githubusercontent.com/Tarxnj/tome/main/scripts/install.sh | sh
```

Watch the current step and elapsed time in an interactive terminal. The desktop and workspace build in parallel. tome checks the command before creating the launchers. Redirecting output or setting `NO_COLOR=1` gives you plain progress lines.

If **Getting source** fails, check your connection to GitHub. If **Preparing source** or a build command fails, the installer prints the path to a private temporary log. Check the log before sharing any of it. Successful steps remove their logs. For the full output, run `curl -fsSL https://raw.githubusercontent.com/Tarxnj/tome/main/scripts/install.sh | TOME_INSTALL_VERBOSE=1 sh`. This prints build output directly without saving a separate log.

Open **tome** from the app menu on Linux or from `~/Applications` on macOS. Both also accept `~/.local/bin/tome-desktop`. [Connect a model](desktop.md#try-a-first-task) on first use. The installer leaves background startup off until you [turn it on](#run-the-host-in-the-background).

For a Linux server or a browser-only workspace, skip the Rust and GTK build with this command.

```sh
curl -fsSL https://raw.githubusercontent.com/Tarxnj/tome/main/scripts/install.sh | sh -s -- --web
"$HOME/.local/bin/tome" --open
```

To inspect the full source first, clone `https://github.com/Tarxnj/tome.git` and run `npm run install:app` from the checkout. Both paths use committed files and the dependency lockfile. After building, the installer removes development dependencies and keeps the committed lockfile unchanged. Only the one-line installer removes its temporary checkout. On Linux and macOS the launcher at `~/.local/bin/tome` follows the active release in `~/.local/share/tome`. Add `~/.local/bin` to your PATH to use the short commands. Managed app data lives in `~/.local/share/tome/data`. A standalone source checkout defaults to `~/.tome-workspace`. Neither mode moves the other's files.

If another program uses the `tome` command, run `type -a tome` to see which executable your shell selects. Use `"$HOME/.local/bin/tome" status` for a managed installation or `npm exec --no -- tome status` from a built checkout. The installer refuses to overwrite an existing command or app shortcut. On Linux and macOS, the first installation creates the active release link only if its path is free. Updates switch the link atomically and keep the previous version for rollback. A managed Linux desktop install adds `~/.local/bin/tome-desktop` and `tome.desktop` under the user applications directory. Use `npm run install:app -- --web` from a checkout to skip these launchers.

### Choose a working folder

1. Open **Projects → New project → Choose folder**. If you have connected machines, select **This computer** for a folder on the current host.
2. Start in **Home folder** for folders such as Documents, or **Workspaces** for folders tome manages. Open a subfolder, then select **Use this folder**. **Cancel** keeps your previous choice. You can also type a full path to a trusted location.
3. Check the path and suggested name. Edit the name if you prefer, then select **Create project**. tome creates missing folders. If part of the path is a file, choose a different path. File tools and local commands run there. Choosing a folder does not upload, move or copy it.

To change the built-in profile’s default folder, use **Settings → Workspace defaults → Default workspace directory → Choose folder**, then **Save changes** or press Enter in either text field. tome saves only changed values. If you keep typing while a save finishes, select **Save changes** again to send the newer edits. Agent settings use the same picker. The list omits hidden folders, files and symbolic links. A host set up with private chat folders keeps each chat separate and disables browsing.

A paired phone chooses folders on the host. A guest invitation does not grant access to this picker. See [working from several devices](machines.md#one-project-on-several-devices).

### Restart, update or remove

Before updating, [keep a pre-update copy](#roll-back-a-managed-update) in case the new host migrates the database. Save terminal work and copy unsent drafts. A restart closes the desktop window and briefly disconnects phones and other clients.

**Update from the desktop**

1. On the computer that runs tome, select **Update available** above Settings or open **Settings → Workspace defaults → Software update**. The managed desktop checks the original GitHub repository’s `main` branch when you open it and about every six hours while active. Choose **Check for updates** to refresh sooner.
2. Follow the link between the installed and offered commits to review the changes. Checking alone never installs anything. Select **Update and restart** to download and build that commit. If this window has unsent message drafts, tome asks before continuing. Cancel to copy or send them first.
3. Keep tome open. It waits for busy agents and pending approvals before building and checks again before switching. You can choose **Cancel update** while waiting, downloading or building. A cancelled or failed build leaves the running version in place. If the branch changes before download, check again and review the new commit.
4. The desktop reopens and uses the same data directory. On Linux you can leave **Keep running in background** enabled. Reconnect interrupted terminals after the update. The computer still needs the [build prerequisites](#install-from-github).

This control is for a desktop installed from GitHub with the managed installer. It stays off paired devices. For a development checkout, update and rebuild the source. A distribution with a signed feed uses [signed desktop updates](#signed-desktop-updates).

**Use the terminal or upgrade an older installation**

Finish active work. If the background service is enabled, disable it and close the desktop window. Run `tome update` in a system terminal, then type `UPDATE tome` at the confirmation prompt. On Linux and macOS you can use `~/.local/bin/tome update` to select the managed copy. Reopen tome and turn background startup back on if needed.

Let active Code Mode scripts finish before you update or roll back. If the JavaScript engine changes, tome stops an interrupted script before it can issue more calls. Check the actions that already ran before starting a new script.

Updates build the host, interface and any installed desktop window together. To switch between web-only and desktop installs, run `tome uninstall` to keep the data, then reinstall with the desired command.

In a managed session started in an interactive terminal, open **Settings → Data & Backup → Manage installation** on the host. Choose an action, then select **Review in terminal**. Check the operation and data path in the original terminal. Type the displayed phrase within 60 seconds to confirm or press Enter alone to cancel. Approval closes the host and disconnects other devices. To check the running host, run `tome status`. Run `tome restart` in a second terminal to request a restart. Both commands accept `--port <number>`. Confirm the restart in the original host terminal.

Restarting reuses the active port, data directory, extension list and worker options. Even if the original launch used `--port 0`, the browser reconnects to the same address. The Settings tab reloads without opening another window. Live terminal sessions disconnect. Saved conversations and eligible unfinished tasks resume according to their recovery policies. A restart does not start a background service or power on a stopped computer.

The installer checks the new CLI with `--help` before switching releases. If you cancel during source preparation or a build, let it stop its subprocesses and remove the unfinished release. The previous release stays selected. **Review in terminal** tries to restart that version if the checkout or build fails. Check the terminal for the result. A standalone `tome update` leaves the host stopped.

| Action                      | Terminal command          | Result                                                                                                                                             |
| --------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Restart tome                | `tome restart`            | Requests a restart of a running managed host.                                                                                                      |
| Restart to update           | `tome update`             | Settings restarts after building the original repository's default branch. Use the standalone command with a stopped host, then run `tome --open`. |
| Roll back update            | `tome rollback`           | Returns to the previous verified build if the database schema still matches.                                                                       |
| Remove app only             | `tome uninstall`          | Removes both managed builds and the launcher. Reinstall to use the same data.                                                                      |
| Remove and keep a backup    | `tome uninstall --backup` | Moves the complete managed data directory to a private local folder under `saved-…/data` in the installation folder. The terminal prints the path. |
| Remove and erase local data | `tome uninstall --erase`  | Permanently removes the active managed data folder, including keys, local snapshots, attachments and managed workspaces.                           |

When the key is in the system keychain, unlock that store before choosing backup or erase. Keeping the data in place also keeps its keychain entry. A saved folder includes the key. Anyone who can read it may be able to use saved credentials. Move a protected copy off the computer for disaster recovery. To use a saved folder again, reinstall, stop tome, keep the new data directory separately and move the saved `data` folder back into the installation folder before starting tome. Keep the hidden files. Never merge two active database directories.

The managed Linux launcher keeps its WebKit cookies, site data and cache in `data/desktop-webview`. Removing only the app preserves this folder. Saving the installation moves it with your other private data. Erasing the installation deletes it. Workspace copies omit it.

These commands leave external projects, custom data directories, previous saved folders, other browsers and remote accounts alone. Earlier launchers and standalone builds may keep a separate WebKit profile under `$XDG_DATA_HOME/run.tome.desktop` (normally `~/.local/share/run.tome.desktop`). The managed launcher leaves that profile and any unsent drafts there untouched. Disconnect remote services separately if needed. **Manage installation** stays hidden on paired devices, development checkouts and hosts without an interactive terminal.

### Roll back a managed update

With the host stopped, run `tome rollback` and confirm in the terminal. Reopen tome. A rollback switches the two builds and keeps your current data. A later successful upgrade replaces the saved build.

Check `tome --help` before updating. If it omits `rollback`, that installer removes the previous build on success. Keep a copy of the original checkout with your backup. Updates made with an installer that supports rollback retain one previous build.

Before upgrading, save a complete private copy of the stopped installation’s `data` folder. Include hidden files such as `.tome-data` and preserve file permissions. [Export the workspace key](credential-storage.md#before-switching) separately if you use a system keychain. Keep an independent copy of any external project folders.

The installer checks the previous build’s recorded files, tests its CLI and compares database schemas and migration records for the host and additional owners. It refuses a rollback if any of these checks fail. The inventory detects local changes. It cannot authenticate the original source or prove that changed data is readable by older code.

If the new version migrated a database, stop all writers, save the current data separately and restore the complete pre-update `data` folder before trying again. If its key file contains a keychain reference, [recover the exported key](credential-storage.md#if-the-host-cannot-unlock-the-key) before starting the host. A fresh installation has no rollback target.

## Data and backup

For encrypted revisions of the workspace, follow [Set up automatic backups](recovery.md). Use [Verify backup](recovery.md#check-the-saved-copy) to check your saved content and `tome recover --check` to test a separately stored key. To recover from an encrypted drive in the app, follow [Restore a workspace](recovery.md#from-the-desktop). Use the instructions below for a single database snapshot or a JSON export.

The host reads and writes one data directory at a time. The project folder only controls where the agent works.

| How you start tome                  | Default data directory     |
| ----------------------------------- | -------------------------- |
| Managed Linux or macOS installation | `~/.local/share/tome/data` |
| Managed Windows installation        | `%LOCALAPPDATA%\tome\data` |
| Directly from a source checkout     | `~/.tome-workspace`        |

`--data-dir` overrides `TOME_DATA_DIR`. Either takes precedence over the default. An empty chat list after switching launchers can mean the host opened another folder. Check the directory and port before importing anything. For a move, use [Copy a stopped workspace](#copy-a-stopped-workspace). In system keychain mode the file beside the database is only a reference. See [credential storage and key export](credential-storage.md).

From the gear on desktop or **Open navigation → Settings** on a phone, open **Data & Backup**. Choose **Create backup** to save a verified SQLite copy on the host. **Download** copies the selected snapshot to this device. **Delete** asks for confirmation and removes just that snapshot. Protect downloaded copies as private data. Save the master key, attachments, browser profiles and workspace files separately for a full move.

**Export JSON** downloads a portable workspace archive. Review its contents before sharing. Both export and import require valid history links and readable conversation and message dates. Each chat assignment must point to a conversation in the archive. If these checks fail, the host stops the export before download. Use **Create backup** to preserve the database instead.

Only import trusted archives. They may contain tools that can run scripts. Choose a JSON file and review its name before selecting **Import archive**. The app checks the conversation checksum and rejects invalid history or chat assignments before adding agents, tools or skills. If a chat references a missing agent or an invalid profile, export the project together with its profiles and retry. A successful import reports how many conversations and agents it added. Use the host CLI for JSONL or archives close to the 28 MiB request limit. A SQLite database copy cannot be imported through this JSON form.

After importing a portable workspace archive, check **Project settings → Instruction files**. Projects that allowed parent guidance return to **Workspace and subfolders**. Check the new folder paths and the linked parent project before you enable parent guidance again.

If a database write fails, no part of the merge is saved. You can retry the same archive after correcting the error. A power interruption can leave an empty project folder. Keep it in place for the retry.

## CLI Server

After building (`npm run build`), run the local server from the repo root:

```bash
npm exec --no -- tome [options]
```

### Options

Use a dedicated folder for `--data-dir`, such as `~/.tome-workspace`. tome keeps private keys there and restricts access on Unix. It refuses the home folder itself, a filesystem root and the current temporary directory, including links to those locations.

| Flag                       | Env var                     | Default                         | Description                                                                                                                            |
| -------------------------- | --------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `--policy-file <path>`     | `TOME_POLICY_FILE`          | unset                           | Absolute path to shared settings and locks                                                                                             |
| `--shortcuts-file <path>`  | `TOME_SHORTCUTS_FILE`       | unset                           | Absolute path to installation shortcut defaults                                                                                        |
| `--port <n>`               | `TOME_PORT`                 | `4188`                          | Loopback HTTP/WebSocket port                                                                                                           |
| `--data-dir <path>`        | `TOME_DATA_DIR`             | [By launcher](#data-and-backup) | SQLite, master key, attachments and managed workspaces                                                                                 |
| `--open`                   | -                           | `false`                         | Open the host in your browser. If launch fails, the host stays running. Open the address printed in the terminal.                      |
| `--no-lock`                | -                           | `false`                         | Skip the workspace ownership lock (only for isolated tests)                                                                            |
| `--dev`                    | `TOME_DEV=1`                | `false`                         | Allow Vite dev server origin (`http://localhost:5173`) and `/api/session`                                                              |
| `--extension <path>`       | `TOME_EXTENSIONS`           | empty                           | Trusted ESM entry file. Repeat the flag for additional modules. Separate environment paths with the operating system's path delimiter. |
| `--offer-extension <file>` | -                           | empty                           | Offer a local TypeScript entry point or standalone `.mjs` file for review. Repeat for each offer.                                      |
| `--without <groups>`       | -                           | empty                           | Omit comma-separated built-in extension groups from the model registry.                                                                |
| `--session-workers`        | `TOME_SESSION_WORKERS=1`    | off                             | Run each active chat in a dedicated Node process. Keep the single-instance lock enabled.                                               |
| `--isolate-workspaces`     | `TOME_ISOLATE_WORKSPACES=1` | off for new hosts               | On Linux, enable workers with separate chat folders and terminals. The choice persists for this data directory.                        |
| `--watch-extensions`       | `TOME_WATCH_EXTENSIONS=1`   | off                             | Reload configured entries and their relative ESM imports on file changes.                                                              |

### Manage several installations

An administrator can distribute one read-only JSON file to multiple hosts. Use UTF-8 and keep each policy or shortcuts file at or below 128 KiB. Set `TOME_POLICY_FILE` or pass `--policy-file /etc/tome/policy.json` on each host. Set the same environment for any service that starts the host. Keep write access outside the workspace and the host account. An optional `--shortcuts-file` supplies [installation defaults](desktop.md#share-shortcut-choices).

```json
{
	"version": 1,
	"label": "Studio",
	"scopes": {
		"workspace": {
			"defaults": { "conversationView": "compact" },
			"locks": { "askFirst": true }
		},
		"plugin:approvals": {
			"defaults": { "maxAuditRows": 100 },
			"locks": { "allowAuditExport": false }
		},
		"shortcuts": {
			"locks": { "palette": "Alt+G" }
		}
	}
}
```

Available workspace fields are `userName`, `theme`, `conversationView`, `askFirst`, `codeSeconds` and `codeMemoryMiB`. See the [Code Mode limits](connections-and-skills.md#code-mode) for allowed values. Workspace paths and provider credentials stay local. Locks take priority over personal settings, policy defaults, installation defaults and built-in values, in that order. Existing preferences count as personal when upgrading. Settings introduced by the upgrade follow policy defaults until you choose a value. Locking `askFirst` to true requires an individual decision for tools outside the read-only set, including in chats set to auto-approve. Ordinary denials still apply. These settings govern this host. They do not restrict programs run directly under the same OS account.

Use `plugin:<name>` for [declared host plugin settings](app-extensions.md#declare-managed-settings). In this example, **Activity** shows up to 100 rows unless the user sets another limit. The host refuses CSV exports while the lock is active. The built-in `approvals` plugin accepts `maxAuditRows` from 1 to 1,000 and a boolean `allowAuditExport`. These settings affect activity responses and exports. Stored events remain intact.

**Settings → Preferences → Plugin settings** shows the current values. The local owner or a phone with workspace administration can change unlocked fields. Choose **Use default** to clear a personal choice. Removing a lock restores an earlier personal choice if one exists.

Replace files atomically. The host checks for updates every second. In **Settings → Preferences** or **Keyboard shortcuts**, choose **Reload managed settings** to check immediately. A malformed replacement keeps the last valid settings and displays a warning. A missing or invalid file at startup stops the host. To remove locks, supply a valid document with an empty `scopes` object.

The host sends the workspace rules from its last accepted policy to each local session worker and forwards updates to running workers. The host supplies managed shortcuts to the interface. Session workers do not need those bindings. Private workspace folders need no access to the policy or shortcut files.

## Use the terminal

Start the host once. Use another terminal for messages. If a desktop host is already listening, use its port. These commands also work from a built checkout without installing a launcher.

Run `tome tui` in an interactive terminal to follow a conversation on this host. Use `tome tui --chat ID` to open an existing chat. Use `--agent ID` or `--read-only` to start a new one. The screen refreshes about once a second and shows recent messages, active tools, subagents and requests for approval. Review approvals in the workspace.

Start a command with `/` and press Tab to see matching commands. For `/open ID`, type `/op` and press Tab. Type part of the ID and press Tab again to extend it to the common prefix of matching chat IDs. Enter opens the selected chat. In a terminal reporting `TERM=xterm-kitty`, Shift+Enter inserts a line and holding Enter down sends the message once. Releasing a key leaves the draft alone. Type `/help` for the full list.

- Type `/chats` and start typing to filter recent conversations. Use ↑ and ↓ to move, Enter to open or Esc to return. Use `/tasks` to see active work and each conversation’s full ID, even in a narrow terminal. Use `/back` to return or `/new` to start another chat.
- Press Page Up and Page Down to scroll. Hold Shift while pressing an arrow key to select text. Type or paste to replace it. Ctrl+O adds a line, Ctrl+U clears the input and Ctrl+Z undoes an edit.
- Type `/stop` to stop the displayed turn. If it has finished, a newer turn keeps running. Use `/quit` or Ctrl+C to leave work running.

After a connection error, check the conversation. Resubmitting the same line immediately in the same terminal reuses its request ID. Closing the terminal drops this retry information.

`run` and `chat` follow the message you sent, even if another device adds a later turn. Use `wait <channelId>` to wait for the whole conversation to become idle and read its latest reply. All three commands return the same text that `show <channelId>` displays for that reply. If the model returns no text, the JSON `content` field is an empty string.

If a tool ends the run successfully, the reply is the assistant text from that tool call. A cancelled run or a turn limit leaves the request unanswered.

```sh
npm exec --no -- tome tools --json
npm exec --no -- tome tui
npm exec --no -- tome chat
npm exec --no -- tome run --read-only "Explain @src/main.ts#L4-L18" --json
npm exec --no -- tome chats
```

With the launcher installed, replace `npm exec --no -- tome` with `tome`. A command connects to the running loopback host on port 4188. Use `--port` or `TOME_PORT` to select another instance. All clients share its conversations and permissions.

| Command                              | What happens                                                                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`                             | Report the running host’s health, port, version and browser availability.                                                                           |
| `chat`                               | Send each nonempty line to one conversation. Use `/help` to list shortcuts and `/quit` to exit.                                                     |
| `run "message"`                      | Send one request. Add `--json` for machine-readable output.                                                                                         |
| `agents`, `skills`, `tools`, `chats` | Inspect the host. Tools lists the saved selection and the tools currently available in each workspace in an ordinary new chat.                      |
| `show ID`, `wait ID`, `stop ID`      | Read a chat, wait for its result or request a stop.                                                                                                 |
| `fork ID`, `compact ID`              | Branch the conversation or ask the host to summarize older context. Branches share files by default. Private mode gives each branch its own folder. |
| `approvals`, `approve ID`, `deny ID` | List pending approvals or decide one request by **approval ID**. Inspect its arguments before approving.                                            |

In `chat`, type `/help` for the command list. Use `/agents` to list profiles and projects, `/tools` and `/skills` to see available actions, and `/status` to inspect the current conversation. `/fork` switches to a new branch and `/quit` leaves the chat.

Use `/compact` to summarize older messages. You can include a focus, such as `/compact Keep the release date and open issues.` Both `/compact` and `tome compact ID` wait up to 300 seconds by default. Set `--timeout` in seconds to change the wait. The one-shot command exits with code 1 if compaction fails or is cancelled. Exit code 3 means the client stopped waiting. The summary can still finish on the host. Check `/status` or follow [compaction progress](chat.md#compact-a-conversation) in the chat on desktop or phone.

Other slash names invoke saved skills, for example `/outline release notes`. The one-shot `run` command takes literal message text. UI controls such as `/model` are in the [web message input](chat.md#commands-in-chat).

For `run` or `chat`, choose a new chat with `--agent ID` or resume with `--chat ID`. Add `--skill slug` to apply a saved skill to the first request. Use `--read-only` when starting a chat to limit the model to the agent’s available inspection tools. That restriction follows a fork. A read-only chat still saves messages and can send permitted file contents to the model. For a plan, simply describe what you want the agent to investigate.

For `run`, `chat` and `wait`, exit 0 means a reply completed, 1 means an error or interrupted response, 2 means a decision is needed, and 3 means the wait expired. The default wait is 300 seconds per reply. The clock starts when the host accepts the message, or when `wait` starts checking a chat. The deadline includes the last status request. Set `--timeout 60` to wait one minute. Work continues on the host after the client exits. Use `approvals`, decide if needed, then `wait CHAT_ID`. A successful reply can still describe a failed command.

Use [`tome inbox`](background-tasks.md#use-the-terminal) for scheduled requests, local integrations and delivery status.

## Choose built-in extensions

Omit whole services with `--without-apps preview,execution`. Use `--without-apps notes` to turn off notes, documents and boards for everyone while preserving saved data. Use `--without documents` to keep the editor available to people and disable the agent tools. `--offer-extension /absolute/path/tool.mjs` makes a reviewed file available in **Settings → Plugins**. For TypeScript, pass the `.ts`, `.mts` or `.tsx` entry directly. tome builds it on review. Repeat the option for each offer. Use a [versioned bundle](app-extensions.md#publish-a-versioned-bundle) to update a service and its tools together. Use `--without-apps modules` to skip all offers and their installed copies at startup. Configured `--extension` files still load. [Service names, examples and trust boundaries](app-extensions.md#select-features-at-startup)

To keep shell and browser tools out of this host’s model registry, start it with `--without shell,browser`. The same selection in a program is `createTomeServer({ disabledExtensions: ["shell", "browser"] })`. The host registers groups when their prerequisites are present. Named terminals and remote commands require separate permission on the agent. The agent’s own permissions still decide which tools it receives.

| Group             | What the model gets                                                                                                                                                                             |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manuals`         | [Guide and API lookup](model-context.md#ask-tome-to-look-up-a-guide) with `lookup_docs`                                                                                                         |
| `models`          | [Specialist models](providers-and-auth.md#generate-images-and-classify-information) with `list_models`, `generate_image` and `classify`                                                         |
| `documents`       | [Documents](sharing.md#edit-a-document-together) and [boards](sharing.md#draw-together) with `read_document`, `create_document`, `edit_document`, `read_board`, `create_board` and `edit_board` |
| `widgets`         | [Owner-reviewed actions](ui-extensions.md#register-an-action-for-the-agent) in running chat widgets with `widget_action`                                                                        |
| `history`         | Private conversation search with `search_history`                                                                                                                                               |
| `files`           | Workspace reads, searches, edits, file sharing, project instructions and file mentions                                                                                                          |
| `shell`           | Single workspace commands                                                                                                                                                                       |
| `terminals`       | [Named terminal sessions](app-extensions.md#work-on-a-project) scoped to one chat                                                                                                               |
| `machines`        | [Commands over OpenSSH](app-extensions.md#run-a-command-on-another-machine) on configured aliases                                                                                               |
| `connections`     | MCP tools and remote A2A calls. Calling an agent also requires delegation                                                                                                                       |
| `browser`, `web`  | Interactive browser control and URL fetching, respectively                                                                                                                                      |
| `delegation`      | Local subagents, helper messages, work in other projects and remote agent calls                                                                                                                 |
| `skills`, `tools` | Saved skills and agent-authored JavaScript tools, respectively                                                                                                                                  |
| `codemode`        | QuickJS scripts that can combine permitted tool calls                                                                                                                                           |
| `appearance`      | A [device preview](ui-extensions.md#customize-by-chat) for colors, wallpaper, chat text and navigation                                                                                          |

Use **Tool access** to change an individual agent’s selection. A launch exclusion preserves its saved choices, including after reloading a trusted module. Restart without the exclusion to restore the group. These options control model access. The host still serves user settings, connected services and saved data. Keep trusted modules, local servers and terminal access within the host account’s trust boundary.

## Load a trusted module

Save this file as `project.ts` outside any directory the agent can write. Supported Node.js versions can load erasable TypeScript directly. Compile any TypeScript that requires transformation to ESM first.

```ts
const label: string = "Research";
export default {
	name: "project",
	tools: [
		{
			name: "project_label",
			description: "Read the project label",
			parameters: { type: "object", properties: {} },
			async execute() {
				return { output: [{ type: "text", text: label }] };
			},
		},
	],
};
```

```sh
npm exec --no -- tome --extension /absolute/path/project.ts --watch-extensions
```

Enable **project_label** in the agent's tools. Edit the label and ask again. Without watching, restart the host to load edits. Remove the startup path and restart to unload it. A bad initial import prevents startup. A bad edit leaves the last accepted definitions running. Use a restart for package dependency updates and long-running development sessions.

Only load code you trust with the host's files, processes and accounts. Editing a watched file grants that same access. tome never discovers host modules by scanning a chat workspace. To let a chat create and install a host plugin, grant [Work on this device](app-extensions.md#manage-plugins-in-a-chat). Use a [saved tool](connections-and-skills.md) for a limited function or an [HTML view](ui-extensions.md) for a device panel.

## Run chats in separate processes

The default host runs chats together. This uses less memory and starts a chat faster. If a busy extension delays other chats, stop your existing host and start the compiled server with the same data directory.

```sh
npm exec --no -- tome --session-workers
```

If you normally load modules, keep the same `--extension` arguments. Desktop, CLI clients and paired phones connect as usual. For a shared project, restart without the flag and unset `TOME_SESSION_WORKERS`. Both modes read the same conversations.

A session worker handles one tome conversation, including its tool steps and compaction. A subagent has a separate conversation and can run in a different process. Up to four workers run concurrently to bound memory use. Additional chats stay in SQLite until a slot opens. A worker that has no runnable work for about three seconds can exit. An approval, timer or child completion can wake the chat later. The host keeps the browser and connected apps open and handles account renewal. It also runs jobs with no conversation ID.

Each local worker has 30 seconds to load extensions and initialize the runtime. After startup, the host checks the worker every 30 seconds. The host stops a worker that misses startup or leaves two consecutive checks unanswered. Waiting chats get a turn before the host retries that conversation. A long model request can continue while the worker answers these checks.

If a worker dies, the host starts a replacement for pending work. A previous lease can take about five seconds to expire. tome retries eligible work and reports an interrupted unsafe tool as uncertain. Check the external result before trying that action again. [Recovery after a host restart](#resume-work-after-a-power-outage) still requires the host to start.

For embedded servers, set `createTomeServer({ sessionWorkers: true, extensionFiles: [...] })`. Use configured providers and trusted entry files. A worker cannot inherit an in-memory function, a programmatically registered model or a live JavaScript object. The host rejects `extensions` with entries, an in-memory `appExtensions[].agent` or `useLock: false` in this mode. Keep module initialization repeatable and put persistent state in a store. A module may load once in each process. Ordinary session workers share the same OS account, data directory and files. Use separate hosts for users who do not trust one another.

## Give each chat its own files

Use a separate data directory for your first trial. This leaves your usual host and projects unchanged. Stop the other host first if both use the same port.

```sh
npm exec --no -- tome --isolate-workspaces --data-dir "$HOME/.tome-private"
```

Use a real data directory outside system and application folders. tome rejects redirected private folders. This mode requires Linux with Bubblewrap at `/usr/bin/bwrap` and support for nested user namespaces. The host tests this at startup. An unsupported host stops with an error. Embedded hosts can set `createTomeServer({ dataDir, isolateWorkspaces: true })`. This enables [session workers](#run-chats-in-separate-processes) automatically.

Start two chats with the same agent. In **Computer → Terminal**, write `echo first > note.txt` in one and `echo second > note.txt` in the other. Open **Files** in each chat. You should see that chat's copy, even after restarting the host. Files live under `workspaces/.sessions/<conversation-id>` inside the data directory. Forks and delegated chats get their own folders. Shared project files are never copied into them. Attach a document or check out a project inside the chat to supply working files.

The host saves an `isolated-workspaces` marker so an ordinary restart keeps this mode. Use a different data directory for shared projects. To change an existing host back, finish all pending work, stop the host, back up its files, remove only that marker and restart without either isolation option. The private files stay on disk. Future turns use the agent's shared project. A database snapshot alone omits workspace files and the marker.

For a trusted host extension with helper files, put its entry file directly inside `<data-dir>/extensions/<name>/`. Pass the entry with `--extension`. Workers see that bundle folder read-only, including its helpers. Keep unrelated files out of it. Use this layout for `--watch-extensions` so workers see files replaced by an editor. Outside this layout, provide a standalone entry and restart the host to pick up replacements.

Shell commands and terminals see the chat folder, temporary space and system tools. They keep network access. The browser, connected apps, accounts and database still belong to the same owner. See [the trust boundary](security.md#trusted-workspaces-and-session-workers) before adding host code.

## Host access choices

On first launch the desktop is private. Choose **Settings → Devices → Connect Tailscale** to [pair a phone](phone.md) without a separate gateway. Your choice survives host restarts. **Enable invitations** lets you share individual discussions on that network. For a short demo, [start temporary guest links](sharing.md#invite-a-guest-without-a-vpn) independently.

For a manually configured route, set `TOME_PHONE_ORIGIN` to use HTTPS through a proxy. Enable `TOME_SHARING=1` for [guest discussion links](sharing.md). Set `TOME_REMOTE_TASKS=1` together with `TOME_A2A_TOKEN` for [trusted computers](subagents-and-a2a.md#send-a-task-from-the-app). Restart the host to change these options. A [dedicated Linux service](hosting.md) can run independently of the launcher.

[Run tome Tunnel or enroll a host](relay.md) for access away from home. The standalone `tome-tunnel` command accepts the same arguments as `tome relay`. Set `TOME_RELAY_GATEWAY` for [guided enrollment](relay.md#connect-from-settings), or `TOME_RELAY_FILE` for a private grant created with `tome relay enroll`. A trusted gateway can also use a private grant file.

## Pair a phone

The optional phone listener uses a separate loopback port and an HTTPS address. Scan the address under **Settings → Devices** and enter the one-time code on your phone. Keep the page open until the host shows **Phone paired**. If it stays on **Waiting for device**, [check the phone browser and retry](phone.md#if-setup-stops). Notifications are optional.

## Run the host in the background

### From the Linux desktop

Install the [managed host](#install-from-github) and open the [desktop app](#tauri-2-desktop-app). If you started the host in a terminal, stop it first. The window must start the managed host or connect to its login service. Use the same port for the window and service. The default is 4188.

1. Finish active work. Changing modes disconnects devices and terminal sessions.
2. Open **Settings → Workspace defaults → Background activity**. Turn on **Keep running in background** and confirm **Start background host**. If you’re pairing a phone, the same switch is on **Settings → Devices**.
3. Keep the window open until it reconnects and shows **Running in the background**. You can now close it. The host runs at login and restarts after a process failure.

| What you want                           | Action                                                                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Keep working while the window is closed | Leave the switch on and quit the window.                                                                         |
| Stop now and keep automatic startup     | Select **Stop host**, confirm, then close the window. Reopen the app or sign in again to resume.                 |
| Stop now and cancel automatic startup   | Turn the switch off and confirm **Turn off and stop host**. On the next launch, quitting the app stops the host. |

The switch controls the local Linux host. A paired phone cannot change this setting. If the window says **Still offline**, close and reopen tome. If it still cannot reconnect, check `tome background status`. A login service requires an awake computer. For startup before sign-in, see [unattended startup](#resume-work-after-a-power-outage).

### From a terminal

On Linux and macOS, close any foreground host first. Use one service per data directory.

```sh
tome background enable --port 4188
tome background status
tome status
tome background restart
tome background disable
```

On Linux, use `tome background stop` to stop the service until the next login and `tome background start` to resume immediately. These commands keep the startup preference.

The `tome background disable` command stops and removes the service. It keeps your data. Disable the service before a standalone terminal update or uninstall. Re-enable it after updating. **Update and restart** in the managed desktop handles a running background service for you. The desktop can attach to the service and close independently.

Linux uses a systemd user unit named `run.tome.host.service`. macOS uses the `run.tome.host` login agent. Login services need a user session. For unattended Linux startup, configure lingering for the service account or use the [dedicated host guide](hosting.md). Windows requires a separately managed host.

The service saves the Node executable, PATH, the SQLite sync setting, selected phone and relay paths, the optional named tunnel token file path, phone origin and port, sharing and worker flags. Use absolute paths and keep certificate keys private. It excludes account credentials. Disable and enable again to change settings. For extra startup options use the manual unit below. A service cannot resume work on a powered-off machine.

For [managed settings](#manage-several-installations), set `TOME_POLICY_FILE` and `TOME_SHORTCUTS_FILE` as needed before running `tome background enable`. Enabling background startup in Settings saves the active paths, including any command-line overrides.

The login service also saves `TOME_OUTBOX_FILE` for [delivery](background-tasks.md#optional-delivery-to-another-service), `TOME_BACKUP_DIR` for [daily backups](hosting.md), and `TOME_MACHINE_GATEWAY` for [machine enrollment](machines.md). Use a separate private backup directory that is available at login.

## Resume work after a power outage

Reopen tome with the same data directory and the same host extensions. The server registers the tools and reclaims its previous worker lease. Work resumes from the last state on disk. If the database has the completed tool result, tome reuses it. If it records only that a tool started, tome can retry a replay-safe tool. For other tools it reports an interruption with any saved output. Check the external service before repeating a purchase, mail send or upload. Pending approvals still require a decision. A model connection and any other services the work uses must be available.

The desktop uses SQLite WAL with `synchronous=NORMAL`. Transactions stay atomic. A host process crash preserves committed changes, but an OS crash or sudden power loss can undo recent saves, including tool results. If that matters for your work, start the host with `TOME_SQLITE_SYNCHRONOUS=FULL` to sync each commit to disk. This can increase write latency. Both settings apply to the host and its session workers. For an installed background host, set the variable when you run `tome background enable`. The service saves it for subsequent starts.

The database, the master key and the workspace belong on persistent storage. A machine that is powered off cannot execute a task. Opening the desktop starts the server again. On an unattended mini PC, configure the operating system to launch the CLI on boot. For example, a Linux systemd user service can use the following settings. Substitute the absolute paths returned by `command -v node` and the path to your built checkout.

```ini
[Unit]
Description=tome host

[Service]
WorkingDirectory=/absolute/path/to/tome
EnvironmentFile=-%h/.config/tome/host.env
ExecStart=/absolute/path/to/node /absolute/path/to/tome/apps/workspace/server/dist/cli.js --port 4188 --data-dir %h/.tome-workspace
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
```

Save this as `~/.config/systemd/user/tome.service`. If pairing a phone, put `TOME_PHONE_ORIGIN=https://agent.example.com` in `~/.config/tome/host.env`, using your own private address. Close any tome process that owns the workspace, run `systemctl --user daemon-reload` and `systemctl --user enable --now tome.service`, then reopen the desktop window. It connects to the running host. To start before login on a system that allows user lingering, enable it with `loginctl enable-linger "$USER"`. Use one server process per data directory.

## Customize the desktop theme

Open **Settings → Appearance** or type `/theme` in a conversation. Under **Built-in themes**, choose **Black** for the default static background or **Nocturne** for a moving 3D surface. Picking either theme selects Dark mode. You can adjust the mode, accent colors and text separately. **System** follows changes to your device’s light or dark setting. If the host cannot save your mode, it still changes locally. Select the mode again when the host is available.

**Background motion** controls Nocturne. **Drift** moves the folds and reflections. **Glow** moves the light over still folds. **Still** freezes the scene. Reduced motion on your device overrides both animations. The app pauses drawing while the page is hidden.

Home blends custom gradients and photos with the selected mode to keep labels readable. **Workspace visibility** and **Workspace blur** change the background behind conversations, files, panels and settings. The app keeps text sharp. At zero visibility, the background appears only on Home. If an installed workspace module supplies a backdrop, that backdrop takes priority.

### Sync across devices

Use **Settings → Appearance → Sync across my devices** to share appearance, language, chat activity, reply sounds, keyboard shortcuts, named layouts and project display settings with your paired devices. The computer running tome stores these settings for your account. A connected phone picks up applied changes without a reload. After a disconnect it checks again on reconnect.

- **Upgrading with a personal photo** — On the desktop that already has the picture, turn on sync once. This moves the active photo to the host. Sync starts on for other installations. Only upload a picture you want available on your own paired devices.
- **Separate choices** — Turn off sync on your phone before making changes there. It keeps the current look. Turn sync back on to adopt the shared settings. Changes made while sync was off stay local.
- **What stays private** — Guests cannot fetch your wallpaper or preferences. Each device keeps its open chat, open panels, unsent drafts, installed local modules and access decisions. Switching projects on the desktop leaves the phone where it was.

If saving fails, check your connection and select **Try again**. Device accessibility settings and managed host policies still apply.

### Make your own appearance

1. Under **Theme colors**, set **Light accent** and **Dark accent**. Enter a name and press Enter.
2. For a color blend, choose **Gradient** under **Custom background**. Adjust **Sky color** and **Horizon color**. For an image, choose **Upload photo**. Use a JPG, PNG or WebP up to 12 MiB.
3. Set the font, message bubbles and text size. The standard reading width is 48 rem. **Wide** allows up to 60 rem. Both fit the available space on a phone. [Chat activity](chat.md#choose-how-much-activity-to-show) controls which tools and reasoning summaries open automatically.
4. Select **Export theme** to save `tome-theme.json`. Use **Import theme** to apply a file independently of sync. A theme file excludes the photo.

When sync is on, the host stores the image. **Remove photo** clears it for your synced devices. A device with sync off uses browser storage on localhost or HTTPS. Removing a local photo affects that browser only. Closing a private browsing session can clear a local photo. Choosing a different background keeps your photo available. You can also [describe a design in chat](ui-extensions.md#customize-by-chat) and preview it privately before saving.

A theme file must fit in 4 KiB. It needs a name and six-digit hex colors for `light` and `dark`. The export includes display preferences only. The export uses `Plain` in place of a private photo. Save [navigation and widget layouts](ui-extensions.md#arrange-the-workspace) separately.

[Theme files](../plugins/appearance/contract.ts) accept these optional fields. Omit an option to leave that preference alone. Accent colors are adjusted for contrast when displayed.

| Key              | Accepted values                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `sky`, `horizon` | Six-digit hex colors such as `#162657` for Gradient                                                                                    |
| `theme`          | `system`, `light`, `dark`                                                                                                              |
| `wallpaper`      | `Plain` for Black, `Nocturne` for the 3D scene, or `Gradient` for a custom background                                                  |
| `chatVisibility` | Whole number from 0 to 100. The default is 65.                                                                                         |
| `chatBlur`       | Whole number from 0 to 16 in pixels. The default is 1.                                                                                 |
| `motion`         | `Still`, `Drift`, `Glow`                                                                                                               |
| `font`           | `Sans`, `Serif`, `Mono`                                                                                                                |
| `bubbles`        | `Classic`, `Both`, `None`                                                                                                              |
| `sound`          | `Off`, `Chime`. A completed reply in the open chat can play a short tone after you interact with the page if the browser allows sound. |
| `textSize`       | `Regular`, `Medium`, `Large`                                                                                                           |
| `readingWidth`   | `Standard`, `Wide`                                                                                                                     |

To use large text on your phone and regular text on your computer, disable [sync](#sync-across-devices) on the phone. The host supplies an initial theme for devices without a saved choice. **Reset appearance** selects **Black**, clears the active wallpaper and restores the default reading and motion preferences. It turns off the chime. Your saved photo remains available until you remove it.

For a shared theme, save a regular file named `appearance.css` in the host data directory and reload the desktop window or served web app. The app loads the stylesheet after its built-in styles. Keep the file at or below 128 KiB. Larger files are ignored. This example changes the primary color.

```css
:root,
.dark {
	--primary: oklch(0.64 0.14 186);
}
```

Removing the file restores the built-in styles on reload. Saved tools and trusted Node extensions can add capabilities. [Tool and host extensions](connections-and-skills.md#create-a-tool-from-chat)

## Move or back up a workspace

Choose a new filename for `export --out`. The CLI requests owner-only access on POSIX and refuses to overwrite an existing export. Run these commands from the built checkout. JSON exports include conversations and agent configuration. JSONL exports contain the conversation store. A SQLite backup captures the database. Keep the workspace master key separately if you need to restore encrypted credentials. Even with `--overwrite`, tome refuses backup destinations that would replace the workspace key, host lock, or other protected files.

```sh
npm exec --no -- tome export --data-dir ./workspace --out ./workspace.json
npm exec --no -- tome import ./workspace.json --data-dir ./restored
npm exec --no -- tome backup ./workspace.sqlite --data-dir ./workspace
```

JSON workspace exports also include the JavaScript definitions for tools tome created. The import summary counts newly added definitions as `savedToolsImported`. [Tool authoring](connections-and-skills.md#create-a-tool-from-chat)

## Copy a stopped workspace

tome resolves the data directory before recording paths for a new workspace, including when you give the CLI a relative path or reach the directory through a symbolic link. Keep the files you want to copy inside the workspace. The copy command rejects links and special files inside the folders it copies.

Use `tome copy-workspace` to move your own self-contained workspace to another computer or to make a private offline copy. The copy contains **the master key and saved account credentials**. Unlock the system keychain first if you use it. A copy writes a portable private key file, starts with Reports and Discord disabled and pauses saved bots. Enable optional features deliberately at the destination. Use an encrypted volume and keep it away from other users. A chat link or a shared folder is unsuitable.

1. Finish or stop work. Stop the background service and all writers, including external editors. Avoid `--no-lock`. Leave the original stopped throughout recovery.
2. Select a new destination on the private volume. Its parent directory must exist. The command refuses to overwrite any directory.
3. On the other computer, use the same release and copy again from the mounted volume into a new local data directory. This second step adjusts stored paths for the new computer. Keep hidden files. A writable mount allows the normal host lock. The read-only exception below applies to unopened copies.

```sh
# Source computer
tome copy-workspace /media/private/snapshot --data-dir "$HOME/.tome-workspace"

# Receiving computer, even if the volume has a different mount point
tome copy-workspace "$HOME/tome-restored" --data-dir /mnt/private/snapshot
tome --data-dir "$HOME/tome-restored"
```

Omit `--data-dir` on the source to use your normal data directory. Check a chat, a project file, an attachment and a connected account before resuming work. Pair devices again, reissue guest invitations and enroll the new host if needed. Running both copies can repeat external actions.

The receiving computer can read a read-only volume if the snapshot is an unopened `copy-workspace` export. Keep its hidden `.tome-copy-root` file. The command refuses an offline copy with an owner database, server lock or SQLite sidecar. Stop the original host and make a fresh export if this happens. Never remove a lock to force the restore.

The command verifies the database and references to local projects and attachments. It carries conversations, notes, managed files, local extension folders, appearance CSS and the isolation setting. Browser profiles, gateway registration, old backups, external programs and service configuration stay on the original computer. Restore trusted extension launch options separately. Absolute paths inside scripts, pending tool inputs and third-party settings retain their original values. Managed Git worktrees travel with their internal main repository, including the index, draft edits and untracked files. The copy validates both Git links, rewrites them for the new root and resets previous check results. Repeat the copy command from a remounted backup to restore it before starting the host. External projects, external or incomplete worktrees, symbolic links and missing files block the copy. Move or back up those separately. A live process or terminal session cannot move with the copy.

## Tauri 2 Desktop App

tome Desktop opens the workspace in a native window. The [source installer](#install-from-github) builds it automatically. Follow the manual build steps below only for a standalone checkout.

### Prerequisites (Linux)

Use Git, a [supported Node.js version](../../../docs/install.md#nodejs-versions), npm, Rust and Cargo. The window uses GTK 3 and WebKitGTK 4.1. On Ubuntu or Debian, install `build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev`. On Arch Linux, install `base-devel webkit2gtk-4.1 gtk3 librsvg`.

### Build

From the repository root, install dependencies, build the host and interface, then compile and start the window.

```sh
npm ci --ignore-scripts
npm run build
cargo build --release --locked --manifest-path apps/workspace/desktop/src-tauri/Cargo.toml
./apps/workspace/desktop/src-tauri/target/release/tome-desktop
```

The last command opens **tome**. [Connect a model and try a task](desktop.md#try-a-first-task). For a menu shortcut, follow the [Linux launcher instructions](#installing-desktop-and-cli-launchers-linux).

If you moved the binary or use a custom Cargo target directory, point it at a built host. Replace `/path/to/tome-desktop` with the actual executable.

```sh
TOME_SERVER_ENTRY="$PWD/apps/workspace/server/dist/cli.js" /path/to/tome-desktop
```

To keep work running when you quit the window, enable the [background host](#run-the-host-in-the-background) in Settings on Linux or from the terminal. For a different port, set `TOME_PORT` to the host port before you launch the window.

For a [local updater rehearsal](local-verification.md#phone-and-desktop), run `npm run test:desktop:update` from the repository root after the web build. It uses disposable keys and AppImages and checks tamper rejection, installation and manual rollback.

### Signed desktop updates

Ordinary builds never poll a release server. For a packaged distribution, use a protected signing key and a release feed that you operate. Set `TOME_UPDATE_FEED` to the HTTPS manifest URL and `TOME_UPDATE_PUBKEY` to the public key contents at compile time. Supply `TAURI_SIGNING_PRIVATE_KEY` and the signing password through the release environment only. Never place them in the app, the feed or Git.

Build the workspace first. On each target OS, use a Tauri 2 CLI that supports signing the release version. Put `tauri` on PATH on Linux or macOS. On Windows use `cargo tauri`, or specify the absolute path to the JavaScript CLI in `TOME_TAURI_CLI`. Include the license from the bundled Node.js distribution. Set `TOME_NODE_LICENSE_FILE` if the script cannot find it. Use a clean build directory and an HTTPS feed ending in `/latest.json`. Run from the repository root with the signing environment already set.

```sh
node apps/workspace/scripts/desktop-release.mjs 1.0.1
```

The [packaging script](../scripts/desktop-release.mjs) stages a copy of Node.js, production dependencies, built host, workspace interface, icon and notices. It starts the staged host, fetches the health endpoint and web client and checks shutdown before packaging. The build directory under `release/bundle` contains an AppImage in `appimage` on Linux, an app archive in `macos` on macOS or an NSIS installer in `nsis` on Windows. Each build produces a signature and a single-platform `latest.json` for one architecture. Sign and notarize the macOS app and sign Windows installers with the appropriate platform identities before distribution. The updater key verifies updates separately.

Publish the platform artifacts first. Use their HTTPS URLs and signature file contents in the [updater manifest](https://v2.tauri.app/plugin/updater/). Publish the manifest last. Test from an older installed build on each platform. Keep the previous installer available for manual recovery. A raw Cargo binary has no packaged installer.

The native window checks at startup and every six hours. It downloads a newer release, verifies the signature and the signed version and offers **Install and restart** or **Later**. Later skips that version for the current process. The update replaces the window, bundled runtime, workspace host and web client together. Separately installed hosts follow the [managed update procedure](#restart-update-or-remove).

### Runtime Behavior

- The window connects to `127.0.0.1` on `TOME_PORT` (default `4188`). When the port is free a signed bundle starts its own host. A locally built launcher looks for `TOME_SERVER_ENTRY`, the managed host under `~/.local/share/tome/current`, then a built host near its executable. Debug builds also look in the working directory.
- When you quit, the launcher stops its foreground host. On Unix it requests termination. On Windows it closes the control pipe. It allows up to five seconds for a clean shutdown before forcing the host to exit. The launcher also releases a host process that exits while the window is open, including after switching to background mode. A background service or a separately started host keeps running.
- The launcher waits up to 12 seconds for `/api/health` before opening the window. An existing tome host must return `ok` set to `true` and `service` set to `tome`. If startup times out, the launcher stops any host it started. Check `tome status` on the same port. If a different program uses that port, choose another `TOME_PORT`. After upgrading an older checkout, restart the host to load the new health response.
- Clicking external `http://` or `https://` links (including OAuth sign-in pages) opens them in your default system browser while keeping local tome navigation inside the app window.

## Customize your desktop workspace

Resize or collapse the thread list on the left. Select **Thread sidebar** on the right to [work in a repository](chat.md#work-with-a-local-repository). Use the [appearance controls](#customize-the-desktop-theme) for styling. Under **Agent settings**, edit the agent's instructions, workspace, tools and delegation settings. Use the message input to choose the model, thinking level and approvals for a conversation.

The desktop window uses the same local server and chat interface as the browser. Skills, sandboxed tools created in chat, connected MCP apps and A2A peers work in both. To add trusted Node tools, hooks or background jobs, [configure a module](#load-a-trusted-module) or start a host with `createTomeServer({ extensions })` and open the desktop app on its port. Call `server.runtime.reloadExtensions()` with the new extension list to update it. [Host extension example](connections-and-skills.md#extend-an-agent-in-node)

Use [Settings → Plugins](ui-extensions.md) for custom panels, Home widgets and extension settings. You can also [install a trusted chat workspace](ui-extensions.md#install-a-workspace-module) without recompiling. Assign it to one project when installing, or [select a workspace in Layout](ui-extensions.md#choose-a-workspace-per-project). Changes to built-in screens in `web` and native menus in `desktop/src-tauri` still need a rebuild.

## Installing Desktop and CLI Launchers (Linux)

To add a shortcut for a source build, use absolute paths to your checkout and executable. Keep an existing managed CLI launcher intact.

1. Copy the release binary to `~/.local/bin/tome-desktop-bin`.
2. Create a wrapper script at `~/.local/bin/tome-desktop` that sets `TOME_SERVER_ENTRY=/path/to/tome/apps/workspace/server/dist/cli.js` and `exec`s `~/.local/bin/tome-desktop-bin`.
3. If you also want a terminal shortcut and the name is free, create a CLI wrapper at `~/.local/bin/tome` that runs `exec node /path/to/tome/apps/workspace/bin/tome.mjs "$@"`.
4. Create `~/.local/share/applications/tome.desktop` using the example below. Replace both sample paths with absolute paths. The desktop launcher does not expand `~` in `Exec` or `Icon`.

```ini
[Desktop Entry]
Type=Application
Name=tome
Exec=/home/alex/.local/bin/tome-desktop
Icon=/home/alex/projects/tome/apps/workspace/desktop/src-tauri/icons/icon.png
Terminal=false
Categories=Development;
```

A full workspace database backup includes application tables used by trusted integrations, supervised run records and the conversations they own. A portable transcript import starts independent threads in the destination workspace.
