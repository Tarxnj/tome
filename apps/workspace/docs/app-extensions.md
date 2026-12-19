# Choose and build extensions

Open **Settings → Plugins** to manage the workspace. Use `defineExtension` for agent behavior alone. Use `definePlugin` from `@tome/server/v1` for a service that can also give the agent tools and views. The workspace binds its types to the [reusable host](../../../packages/spine/README.md).

Each conversation uses one [profile](desktop.md#switch-profiles) and, optionally, a project. The host runs the agent and stores its conversations. An extension contributes a feature to the host, the agent or one device. Start with the narrowest option that does the job.

| I want to…                                                     | Where to start                                                                      |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Give the agent a repeatable procedure                          | Save a [skill](connections-and-skills.md) and type its slash command                |
| Transform JSON without access to the computer                  | Ask the agent to [create a tool](connections-and-skills.md#create-a-tool-from-chat) |
| Connect a service                                              | Search **Apps** for an MCP server and enable the tools you want                     |
| Change my layout or navigation                                 | Choose a [device workspace](ui-extensions.md#install-a-workspace-module)            |
| Require a one-time decision or block a tool                    | Install an [approval policy](#add-an-approval-policy) on the host                   |
| Run trusted JavaScript on the host                             | Offer a standalone module in **Settings → Plugins**                                 |
| Serve a new API, start a service or replace a built-in feature | Register an `AppExtension` when starting the server                                 |

[Scheduled work](background-tasks.md) is the bundled `inbox` app service. It uses chat submission, storage and approvals. Run with `--without-apps inbox` to omit its worker, API and chat command.

## How the workspace runs plugins

Import `definePlugin` from [`@tome/server/v1`](../src/extensions/v1.ts). Supply `start` for a service, `agent` for tools and hooks, or both. For a standalone agent, register [extensions](../../../docs/layout.md#choose-an-extension-point) directly with `@tome/agent`. The runtime owner chooses the execution engine at startup.

The [workspace registry](../src/extensions/app-registry.ts) selects features. The [plugin host](../../../packages/spine/src/host.ts) checks names, versions and dependencies before starting services. Declare dependencies in `requires`. A missing dependency or a cycle prevents startup. Once all services start, the host publishes their status and shared resources together. If startup fails, it closes the services that started in reverse order.

For a service that supports live replacement, the [current revision](../../../packages/spine/src/plugin-service.ts) keeps handling requests until its replacement is ready. A failed start or save leaves the previous selection active. A successful change sends new requests to the replacement while existing requests and tracked reads finish on the old revision. The [session pool](../../../packages/spine/src/workers.ts) stages coordinated changes on active workers before saving the selection. If the save fails, workers roll back. A worker that fails to activate after the save retires so its replacement can load the saved selection.

Run `node apps/workspace/examples/plugin-host.ts` from a built checkout to [try both paths](../examples/plugin-host.ts) with a temporary workspace and a scripted model.

## Try a host tool

Build the project with `npm run build`. From the project root, run the following command in a new terminal. A temporary data directory keeps this trial separate from your chats.

```sh
npm exec --no -- tome --port 4195 --data-dir "$(mktemp -d)" \
  --offer-extension "$PWD/apps/workspace/examples/word-count.mjs"
```

1. Open the local address printed by the host. In **Settings → Plugins → Trusted host plugins** choose **Install** next to `word-count.mjs`.
2. Open **Panels → Word counter** and paste a paragraph. This panel works without a model. To let an agent call the tool, enable `count_words` for that agent in **Tool access**. [Try the result card and history pane](ui-extensions.md#try-the-word-count-extension).
3. Choose **Disable** to withdraw the module. Choose **Enable** to reuse the installed copy. After reviewing changes to the source file, return to Settings and choose **Update** while it is active. A failed registry validation leaves the previous version installed.
4. Choose **Remove** to delete both executable copies. The change history stays on this host. The original file stays on disk. Omit the offer at the next launch to withdraw it from the list.

Offers are a local catalog. Each offer accepts a self-contained `.mjs` file or a TypeScript entry point ending in `.ts`, `.mts` or `.tsx`. Use the same file path and data directory on subsequent launches. The host looks up its installed copy by source path, then checks its content hash. It can use the installed copy while the source is unavailable. The host account must control who can change an offered file. A module executes as that account, including during import. Registry rollback cannot undo effects from module code. Only offer files you trust. Paired phones cannot manage these modules. Live changes are unavailable with private chat folders.

Use [configured modules](desktop-and-cli.md#load-a-trusted-module) if edits should take effect automatically without a review in Settings. A managed offer and a configured module must use separate entry files. Installing a [device panel](ui-extensions.md) never loads host code.

## Add an approval policy

The [document review example](../examples/review-documents.mjs) asks once for each Markdown file an agent writes or edits. It applies even in a chat with automatic approval.

1. Build the app, then run `npm exec --no -- tome --data-dir "$(mktemp -d)" --port 4195 --offer-extension "$PWD/apps/workspace/examples/review-documents.mjs"`.
2. Open **Settings → Plugins → Trusted host plugins** on the host. Install `review-documents.mjs`.
3. Connect a model and start a chat. Ask the agent to use `write` to save a Markdown file. Review the proposed path and content. Choose **Allow once** or **Decline**.
4. Disable the module to stop applying this extra check to new calls.

This example covers the file tools. A shell, terminal or another integration can also change files. Switch off those tools when you need to prevent edits.

For a fixed installation, pass `--extension ./apps/workspace/examples/review-documents.mjs` at startup. The host loads the policy in session workers too. An embedded host can supply an [`AgentExtension`](../src/extensions/agent-extension.ts) in `extensions` when running in a single process.

A policy gets the tool name, a copy of the final arguments, the agent and channel IDs, and the target machine when available. It can return a decision directly or through a promise.

| Return value                                    | Effect                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| `undefined`                                     | Continue with the remaining policies and ordinary approval settings |
| `{ kind: "ask", reason: "Review the edit" }`    | Require one decision for this call, even with a saved grant         |
| `{ kind: "deny", reason: "Project is frozen" }` | Block the call and record the reason                                |

A denial wins. The first request for confirmation supplies the prompt. A policy cannot grant access. Invalid responses or thrown errors stop the action. Checks can run again after a restart or reload. Keep the policy free of side effects and avoid putting secrets in reasons. Only install trusted code. A host module has the privileges of the server process.

The approval service handles HTTP requests. Disabling its routes leaves the policy in effect. An embedded replacement must still give the owner a way to decide pending requests. See the [approval contract](../plugins/approvals/server/approval-extension.ts) and [behavior tests](../plugins/approvals/test/tool-approval.test.ts).

## Select features at startup

```sh
npm exec --no -- tome --without-apps voice,execution --without shell,browser
```

`--without-apps` omits application features. `--without` removes [tool groups](desktop-and-cli.md#choose-built-in-extensions) from the model registry. Both preserve saved choices. Omit the flags and restart to restore the features. Disabling model tools alone leaves the owner's controls available.

The standard host starts 19 services. You can [switch five of them on or off](#turn-host-features-on-or-off) in Settings. For a single agent, use **/tools** to change its tool access without changing the whole host.

| App                                                     | What it owns                                                                                             | Tool groups omitted with it                  |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `inbox`                                                 | Scheduled requests, recurring work and optional delivery                                                 | None                                         |
| `notes`                                                 | Shared notes and permission to read or edit them                                                         | None                                         |
| `git`                                                   | Local status, review, staging, commits and linked worktrees                                              | None                                         |
| `preview`                                               | [Live local drafts and apps](chat-and-voice.md#live-preview) in the workspace pane. Requires `computer`. | `preview_app` also requires `shell`          |
| `voice`                                                 | Voice input and playback                                                                                 | None                                         |
| `execution`, `projects`                                 | Terminal and machine controls, project creation                                                          | `execution` omits `terminals` and `machines` |
| `computer`                                              | Computer routes and terminal socket access                                                               | `browser`                                    |
| `connections`                                           | MCP and A2A management                                                                                   | `connections`                                |
| `skills`, `tools`                                       | Reusable instructions and agent-created tools                                                            | Matching group                               |
| `backups`, `attachments`, `modules`                     | Data transfer, files and trusted module management                                                       | None                                         |
| `workspace`, `chat`, `providers`, `agents`, `approvals` | Settings, conversations, model setup, permissions and decisions                                          | None                                         |

The last row supports the standard client. Keep these services enabled for normal use. An embedded host that replaces one must implement the routes its client calls. Disabling the module manager alone leaves configured code active. Authentication, account storage, approval enforcement, event delivery, device access and durable work stay with the host.

## Local files and connected services

Use a connection for an online service with an MCP server. A connection supplies tool definitions and runs the remote action. The local host still checks the workspace, approval policy and any required service confirmation. A disconnected service cannot open a missing local application.

`attachments` owns uploads, downloads, file history, working copies and text previews. The browser displays PDFs. To produce a document, use an installed program or connected tool and share the result with `send_file`.

Use the optional `notes` service for [collaborative notes](sharing.md#share-notes). Omitting it hides the editor and withdraws guest access to the stored notes.

## Updating a running host

The [module loader](../../../packages/agent/src/extensions/watch-node.ts) uses Node imports for configured files. When watching, local relative imports get the same revision as the entry file. Exports may be an extension, a list or a factory. The [registry](../../../packages/agent/src/extensions/extension-registry.ts) publishes a validated set of tools and hooks. Disabling a module withdraws its registrations for future lookups. It does not cancel existing actions, clear Node’s module cache or stop timers created when the file was imported.

## Publish a versioned bundle

Use `definePlugin` from [`@tome/server/v1`](../src/extensions/v1.ts) to ship a tool, its views and a host route together. The [plugin definition](../../../packages/spine/src/plugins.ts) describes the service and its optional agent contribution. Put tools, hooks, instructions and views in `agent`. The plugin gives that contribution its name. An embedded app can pass the result in `appExtensions` at startup. Use one offered TypeScript file when the owner needs to update it while workers are running.

Plain tool modules and existing `bundle` exports continue to load. A managed file cannot change startup dependencies, the session launcher or the host's built-in tool groups. Choose these when embedding the server.

1. From a built checkout, save this example as `counter.ts` in the project root. It adds a host route to the [word counter](../examples/word-count.mjs).
2. Review `counter.ts` and its imports. Keep them outside folders that agents or guests can edit.
3. Start the host with the command below. Open **Settings → Plugins → Trusted host plugins**. Choose **Install** and open **Panels → Word counter**.
4. In `counter.ts`, change the version to `"2"`. Return to Settings. tome builds the updated module automatically.
5. Choose **Update**. Check the new version, then [restore version 1](#restore-an-extension) while the panel is open.

```ts
import counter from "./apps/workspace/examples/word-count.mjs";
import { definePlugin } from "@tome/server/v1";

const version = "1";
export default definePlugin({
	name: counter.name,
	version,
	agent: counter,
	start() {
		return {
			handle({ method, url, res }) {
				if (method !== "GET" || url.pathname !== "/api/extensions/word-count/version") return false;
				res.end(version);
				return true;
			},
		};
	},
});
```

Start a test host with separate storage and chat workers.

```sh
npm exec --no -- tome --port 4195 --data-dir "$(mktemp -d)" --session-workers --offer-extension "$PWD/counter.ts"
```

Opening the extension list checks each TypeScript offer. The host uses esbuild to turn the entry and its static imports into one Node ES module. It does not run the candidate during this check. An offer with a build error shows **Check again**. Fix the source and choose that action. Use your own type checker before installation. The compiler strips TypeScript types.

The host reuses unchanged builds. Editing a shared helper rebuilds only the offers that import it. The host verifies saved input hashes when you first inspect an installed build after a restart. Starting the host loads the selected output without compiling the source. A self-contained `.mjs` offer bypasses compilation.

Use explicit imports and keep runtime files available. Native add-ons and dynamically computed file paths need separate handling. For custom compiler settings, build your own self-contained `.mjs` file and offer that file.

tome checks the installed bytes before it loads a file. Node can reuse the same module when you enable the same revision again. Export a factory function if each activation needs fresh tool state. Allocate service resources in `start` and release them in `close`. Node can retain distinct imported versions until you restart the host.

Keep the extension name, file path and view IDs stable. Use a lowercase name that starts with a letter and contains only letters, digits or hyphens. Pick a version that begins with a letter or digit. Subsequent characters may include `.`, `_`, `+` and `-`. Both fields allow up to 64 characters. Change the version whenever you change the installed bytes. To change identity, remove the old offer first.

### Restore an extension

1. On the host, open **Settings → Plugins → Trusted host plugins**.
2. Expand **Update history**. Each entry has a number, time, action and outcome. A failed change shows the stage that failed. The host keeps the latest 50 entries per offer.
3. Choose **Restore** beside the previous version or hash. tome checks that copy and switches the tool, service and views back together. The original source can be missing. A disabled extension stays disabled.

A successful restore swaps the two saved revisions. You can switch back again. The next successful update replaces the older fallback. A failed update preserves both copies. **Remove** clears both copies, so it also removes the restore option. Restoring code cannot undo changes the extension already made to files, accounts or data.

### What happens during an update

The host checks the selected file and starts the optional service. Each active chat worker compares its bundle declarations with the host, including the version, tools, views, prompt sections, workflows and presence of callbacks such as approval policies. This checks which callbacks exist. Their implementation and captured values stay local to each process. tome pauses new worker launches during these checks. If a check or the save fails, the previous selection stays active. Reopen Settings if the source changed during review.

After the host saves the selection, each worker switches to the new registrations. If a worker cannot apply the saved change, tome stops that worker. A later launch reads the selected files. Clients refresh [one view list](http-api.md#extension-views) on change or reconnect. A disconnected client can display an older view until it reconnects.

Only the host calls `start(context)` on a managed plugin. Return a service with `handle(request)`, `resources` or both. Supply `close()` to release resources. Keep the import and startup safe to repeat. Release partially acquired resources yourself if startup throws. Return a promise for the full duration of each request or tool. tome waits for active host calls before it calls `close()`. A worker tool runs in a separate process and must manage its own resources.

[App services](#version-and-test-a-host-service) and bundles can replace shared resources live. Restart the host to change service dependencies, the worker launcher or the list of offers. Private chat folders have fixed mounts and require a restart for module changes. Native window changes require a desktop build.

A custom worker needs `changeModules` for live changes. For versioned bundles, wrap [the local launcher](#choose-how-session-workers-start) or implement its [worker protocol](../src/workers/session-workers.ts). Set `supportsBundles: true` only if the worker checks the contract during `stage`, keeps old tools available until `activate` and discards an unpublished candidate on `rollback`.

## Add an app in TypeScript

This example uses the server workspace after a build. The application registers an authenticated endpoint and a panel as one feature.

```ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTomeServer, type AppExtension } from "@tome/server";

const handbook: AppExtension = {
	name: "handbook",
	agent: {
		name: "handbook",
		ui: {
			id: "handbook",
			name: "Handbook",
			views: ["panel"],
			html: "<p>Save the delivery receipt with every order.</p>",
		},
	},
	start() {
		return {
			handle({ method, url, res }) {
				if (method !== "GET" || url.pathname !== "/api/handbook") return false;
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify({ revision: 1 }));
				return true;
			},
		};
	},
};

const dataDir = await mkdtemp(join(tmpdir(), "handbook-"));
const server = await createTomeServer({ dataDir, port: 0, appExtensions: [handbook] });
try {
	const response = await fetch(server.url + "/api/handbook", {
		headers: { "x-tome-token": server.token },
	});
	console.log(await response.json());
} finally {
	await server.close();
	await rm(dataDir, { recursive: true, force: true });
}
```

A feature can provide `agent` with tools, hooks or views, and `start` with request handlers and cleanup. In [session-worker mode](desktop-and-cli.md#run-chats-in-separate-processes), keep the service on the host and supply agent code as an extension file. Functions in memory cannot cross the process boundary.

Use a unique lowercase name. In an embedded host a matching built-in name replaces its service. Repeating a name in the supplied list fails startup. `start` gets the host services. Return `false` for requests you do not handle, and `true` after writing a response. A `device` identifier means a paired phone made the request. Reject those requests for host-only operations. The host closes started services in reverse order, including after a later startup failure. See the [contract](../src/extensions/app-registry.ts) and [tests](../test/host/extensions/app-extensions.test.ts).

## Turn host features on or off

On the computer running tome, open **Settings → Plugins → Host plugins**. Choose Git controls, Notes, Live preview, Skills or Voice. A successful switch changes the running host and saves the choice for future starts. Your chats and files stay in place.

Git controls, Live preview and Skills change the tools available to agents. Finish active tasks and resolve pending decisions first. If a session worker is still running, give it time to exit and try again. A rejected switch leaves the previous choice in effect.

The host remembers each disabled feature in a `disabled-app-<name>` file in its data directory. Command-line exclusions, replacements and dependencies declared by installed services take precedence. These services have no switch. **Application services** describes the running host. To limit what an agent can run, use **/tools**. Turning off Git controls, for example, leaves shell permissions unchanged.

On a paired phone, use [device settings](ui-extensions.md) to change panels. To update trusted tools without a restart, see [updating a running host](#updating-a-running-host).

## Version and test a host service

Use [`definePlugin`](../src/extensions/v1.ts) for a versioned plugin. To embed a service directly, pass an object typed as `AppExtension` to `createTomeServer`. Use that form for a custom session launcher. The host starts dependencies first and stops them last. Duplicate names, missing dependencies, cycles and unsupported versions fail startup. Use **Settings → Plugins → Application services** on the host to inspect dependencies, trusted access, the active revision and restart requirements.

This test uses the [host fixture](../src/extensions/testing.ts). It binds a temporary loopback port, creates a separate database and sends an authenticated request without exposing the token.

```ts
import assert from "node:assert/strict";
import { definePlugin, sendJson } from "@tome/server/v1";
import { createTestHost } from "@tome/server/v1/testing";

const greeting = (value: string) =>
	definePlugin({
		name: "greeting",
		version: "1",
		requires: ["chat"],
		reload: "live",
		start: () => ({
			handle({ url, method, res, device }) {
				if (device || method !== "GET" || url.pathname !== "/api/greeting") return false;
				sendJson(res, 200, { value });
				return true;
			},
		}),
	});
const fixture = await createTestHost({ appExtensions: [greeting("hello")] });
try {
	await fixture.host.reloadApp(greeting("welcome"));
	assert.deepEqual(await (await fixture.request("/api/greeting")).json(), { value: "welcome" });
} finally {
	await fixture.dispose();
}
```

For a browser check, pass the absolute path to the built `apps/workspace/web/dist` in `webDistDir`. Call `await fixture.open(page, "/settings/extensions")` with a browser page and close the page before disposing the fixture. [Working example](../test/browser/chat-browser.mjs)

Live replacement applies to trusted v1 services with the same name and dependencies, including services that only publish shared resources. The host starts the candidate before sending it new requests. If startup fails, the previous service remains active. A successful swap waits for the old handlers’ promises before cleanup. Handlers must return a promise covering their work. Agent registrations, tool groups and worker launchers in app services still require a restart. Configured tool modules have a [separate update path](#updating-a-running-host).

Implement `list` and `read` on `resources`. Supply `write` only for editable items. The host validates the new service before switching. Each discussion request uses the same service instances until it finishes. After a replacement or restart, a stale edit returns 409 even when the text is identical. Reload the item before retrying. Grants follow the extension name and item ID. Use a new ID if an item changes meaning.

## Choose how session workers start

The default host runs turns in its own process. `--session-workers` starts local workers on demand. A trusted embedded application can supply one `launchSession` function instead. Here is a launcher that records starts and uses the standard worker.

```ts
import { launchLocalSession, type AppExtension } from "@tome/server";

const runner: AppExtension = {
	name: "metered-runner",
	launchSession(id, host) {
		console.info("Starting conversation", id);
		return launchLocalSession(id, host);
	},
};
```

Pass `appExtensions: [runner]` to `createTomeServer`. A launcher selects worker mode on its own. It runs independently of `start` and must return a process handle immediately. The scheduler tracks activity and calls `syncProviders`, `reload` and `close`. The `done` promise resolves to `false` for a clean stop and `true` for an unexpected exit. The host can retry eligible work after the process has exited. Keep `close` safe to call more than once. The [launcher test](../test/host/session-workers.test.ts) exercises separate chats, live messages and recovery.

Private folders require the standard launcher. A replacement cannot opt out of that restriction. A worker launcher is privileged application code. It cannot be installed by a chat tool or device module.

## Work on a project

Use **Agent settings** for defaults and **Projects** for conversations that share a folder. Type `/agent` or `/projects` from chat. Select an existing project to return to its conversations or start another. On a phone, the connected host runs the tools even when the screen is closed.

In **Projects → New project**, choose a folder or enter its full path. tome suggests the folder name until you edit it. Open **Advanced** to choose a different base if more than one is available. A project starts with a copy of the model, thinking level, instructions, tools and delegation switches. Local actions follow **Ask before acting** in Settings. Each chat keeps its own messages. App grants and saved tools stay with their original owners. Private chat folders disable shared projects.

Leave **Follow changes to the model, instructions and tool restrictions** selected to link the project to its base. On the project page, expand **Project defaults** to inspect or restore inherited values. In **Project settings**, edit the project name and instructions. **Profile details** and **Delegation and sharing** hold the less common options. You can use another project as the base. The nearest local change to instructions or model settings wins. New chats use the resolved model. An existing chat keeps its selected model. A parent can restrict its descendants’ tools. Enabling another tool on the parent does not add it to an existing project. The folder, machine, approval mode and external access stay local to each project. Keep the parent while linked projects use it.

For a long-running build, install tmux on the host and enable `terminal` in **Tool access**. Ask the agent to open a named terminal, run the build and read the output. In that chat select **Computer → More panels → Terminal** and choose its name. **Your shell** is separate. The named process continues across an app restart while its tmux server lives. Ask the agent to close it before deleting the chat or changing folders. A reboot ends the process. Check the build outputs before rerunning a command.

## Run a command on another machine

Configure a trusted OpenSSH alias with key authentication and a verified host key. From a terminal that can already reach it, launch the host with the aliases you want to offer.

```sh
TOME_MACHINES=studio,buildbox npm exec --no -- tome
```

Set `TOME_SSH_CONFIG` to an absolute client configuration path to use a separate file. Choose **Projects → New project → Machine** on the host. The project selects one alias. With only an alias, the project can run `remote_command`. File tools, local shells and named terminals stay off. A local project cannot call `remote_command`. A regular agent with this tool enabled may use any configured alias.

To run the coding tools in a remote folder, create that folder first. Install a [supported Node.js version](../../../docs/install.md#nodejs-versions) on the trusted POSIX machine. Confirm `node` works from a noninteractive SSH session. Supply a map of aliases to absolute paths when starting the host.

```sh
TOME_MACHINES=studio TOME_MACHINE_ROOTS='{"studio":"/srv/project"}' npm exec --no -- tome
```

Create a project on **studio**. Ask the assistant to list the files and print the working directory. tome can use its approved `read`, `write`, `edit`, `ls`, `find`, `grep` and `bash` tools in that folder. [Helpers can use a machine](subagents-and-a2a.md#give-a-helper-a-machine) too. No separate tome installation is needed there.

Open **Computer → More panels → Files** to browse or preview that folder. Check the remote alias above the files before uploading. A fork retains the assigned machine and tool restrictions. The browser screen stays on the host. **Terminal** connects to the same machine and starts in that folder. By default, Reset opens a new remote shell. To reconnect after a host restart or dropped link, install tmux on the remote host and start tome with `TOME_REMOTE_TMUX=1`. tome gives each remote chat and folder its own tmux server. Reopen Terminal in the same chat. Reset then reconnects to that chat’s session. Exit the remote shell to end it. Remote reboot ends its processes. If the machine or folder is unavailable, the panels cannot switch to host files or a local shell. The interactive terminal is for the owner. The agent’s named terminal tool remains local.

Each agent command starts a new shell. The remote account defines its privileges. A workspace sets the starting folder. A shell can reach other locations available to that account. File tools reject paths outside the configured folder and symbolic links in the requested path. The host keeps the agent, browser, connected apps and credentials. When reads are permitted, project instructions and file mentions come from the assigned machine. They never fall back to a matching local path.

Use **Upload** in a remote folder or **Download** on a remote preview to transfer one file up to 8 MiB. Upload requires a new name in an existing directory and filesystem support for hard links. To move a file between projects, download it from the source and upload it to the destination. A lost connection can leave a command’s outcome unknown. Check before retrying.

To view a development server, open **Settings → Plugins → Remote machines**, choose the alias and enter the remote port. Optionally give the connection a name, then choose **Forward port**. Select the local address and open it on the host. For a web app, prefix the address with the scheme the service uses. Opening the same machine and remote port again reuses its local address. **Rename** changes the label without interrupting connections. Each incoming connection uses SSH to reach the remote loopback port. Close the forward when done. Forwards end with the host. These controls and named terminals are unavailable with private chat folders.

[HTTP routes](http-api.md#projects-and-execution) · [Source layout](source-layout.md) · [Verification](local-verification.md)

## Share a resource

A trusted app can return `resources` from `start`. The [extension contract](../src/extensions/app-registry.ts) describes each item with a stable `id` and `title`. Use 1 to 96 ASCII letters, digits, underscores or hyphens for the ID. Never reuse one for unrelated data. The name `file` belongs to chat attachments. A resource extension needs a name of at most 64 characters.

- `list(tx, channel)` returns the items available to that conversation. The owner grants access separately. The guest receives only items they can read.
- `read(tx, channel, id)` returns a string for text or JSON. For a download, return a `Uint8Array` with the file contents. The host sends an attachment and does not accept a path from the guest.
- `write(tx, channel, id, text)` saves a new revision. Omit this method for an entirely read-only extension. Set `readOnly: true` on any individual text or JSON item that must stay read-only.

To offer a specific change, add `actions` to a writable text or JSON item. For example, define this list and add `actions` alongside `schema` on the count item below.

```ts
const actions = [
	{
		id: "increment",
		label: "Add one",
		apply(text: string) {
			return JSON.stringify({ count: JSON.parse(text).count + 1 });
		},
	},
];
```

Use unique action IDs with the same character set as item IDs and labels of 1 to 96 characters. The host passes `apply` the current text and a second argument containing `member` (the original invitation ID), `channel` and `id`. Keep it synchronous and free of side effects. Return at most 65,536 characters. The host checks the revision and schema inside the transaction and only then calls `write`. An owner can [limit a collaborator to selected action IDs](sharing.md#share-extension-content). The guest receives only the allowed actions. Keep IDs stable across updates. A grant for one action does not extend to a new ID. They cannot replace the whole value. [HTTP details](http-api.md#extension-resources)

For example, the following service exposes a structured count and a downloadable copy of that count. It starts private. Register it on a test host with invitations enabled.

```ts
import { definePlugin } from "@tome/server/v1";
import { Type } from "typebox";

const count = Type.Object({ count: Type.Integer({ minimum: 0 }) }, { additionalProperties: false });

export const inventory = definePlugin({
	name: "inventory",
	version: "1",
	async start({ db }) {
		await db.sqlite.exec("CREATE TABLE IF NOT EXISTS inventory(channel TEXT PRIMARY KEY, value TEXT)");
		return {
			resources: {
				async list() {
					return [
						{ id: "count", title: "Stock", kind: "json", schema: count },
						{ id: "export", title: "Stock report", kind: "download", filename: "stock.json" },
					];
				},
				async read(tx, channel, id) {
					const row = await tx.get<{ value: string }>("SELECT value FROM inventory WHERE channel=?", channel);
					const text = row?.value ?? '{"count":0}';
					return id === "export" ? new TextEncoder().encode(text) : text;
				},
				async write(tx, channel, _id, text) {
					await tx.run("INSERT OR REPLACE INTO inventory VALUES(?,?)", channel, text);
				},
			},
		};
	},
});
```

The host validates JSON on reads and writes. It keeps the TypeBox schema on the server. Omit `kind` for a plain text item. Keep the callbacks local to the supplied transaction. Avoid network calls or a second transaction.

Try [granting one person access](sharing.md#share-extension-content). Change their role, block the item and retry a saved URL. The [permission tests](../plugins/sharing/test/shared-resource-grants.test.ts) exercise each case. The service runs with host privileges. For unrelated owners, [use dedicated hosts](hosting.md#prepare-a-host-for-each-owner).
