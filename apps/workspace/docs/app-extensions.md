# Choose and build extensions

Open **Settings → Plugins** to manage the workspace. Use `defineExtension` for agent behavior alone. Use `definePlugin` from `@tome/server/v1` for a service that can also give the agent tools and views. The workspace binds its types to the [reusable host](../../../packages/kit/README.md).

Each conversation uses one [profile](desktop.md#switch-profiles) and, optionally, a project. The host runs the agent and stores its conversations. An extension contributes a feature to the host, the agent or one device. Start with the narrowest option that does the job.

| I want to…                                                     | Where to start                                                                                                                                       |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Give the agent a repeatable procedure                          | Save a [skill](connections-and-skills.md) and type its slash command                                                                                 |
| Transform JSON without access to the computer                  | Ask the agent to [create a tool](connections-and-skills.md#create-a-tool-from-chat)                                                                  |
| Connect a service                                              | Search **Apps** for an MCP server and enable the tools you want                                                                                      |
| Change my layout or navigation                                 | Ask for a [live change](ui-extensions.md#change-the-interface-from-chat) or choose a [device workspace](ui-extensions.md#install-a-workspace-module) |
| Require a one-time decision or block a tool                    | Install an [approval policy](#add-an-approval-policy) on the host                                                                                    |
| Ask tome to create or change a plugin                          | [Manage plugins in a chat](#manage-plugins-in-a-chat)                                                                                                |
| Supply a model or a sign-in option                             | [Add a model provider](#add-a-model-provider) to the plugin’s agent contribution                                                                     |
| Install a plugin with dependencies                             | [Review a Git or npm package](#install-from-git-or-npm)                                                                                              |
| Run trusted JavaScript on the host                             | Offer a standalone module in **Settings → Plugins**                                                                                                  |
| Serve a new API, start a service or replace a built-in feature | Register an `AppExtension` when starting the server                                                                                                  |

[Scheduled work](background-tasks.md) is the bundled `inbox` app service. It uses chat submission, storage and approvals. Run with `--without-apps inbox` to omit its worker, API and chat command.

## Manage plugins in a chat

**Work on this device** lets one private chat create and change plugins without a second code review. Before downloading a Git or npm package in chat, tome asks you to approve the source and its required plugins. Plugins run with your computer account’s privileges and affect every device connected to this host. Grant access only to a chat you trust. Use a [device view](ui-extensions.md) for a panel that needs no host access.

1. In a private local chat on the computer running tome, wait for the current turn to finish.
2. Select **This computer** below the message box. Under **Work on this device**, choose **Allow access**.
3. Ask “Which version of tome is running? Is Preview enabled?” Compare the answer with **Settings → Plugins**.
4. Ask “Create a plugin called morning-brief with a panel that says Today’s priorities. Include a short guide.”
5. Open **This computer** to follow the change. Plugins written in chat can take effect in the same turn. For a queued change you can choose **Cancel change** while it waits.
6. When the status is **Applied**, open **Panels → Morning brief**. Ask for an edit in the same chat. The original grant covers the update.
7. Choose **This computer → Revoke access** when you finish. Installed plugins stay active.

If tome can’t check device access, choose **Try again** to refresh the queue. You can still use **Revoke access** if the last check showed an active grant.

The same chat keeps access after a host restart. Pending changes do not survive a restart. Sharing the chat cancels pending changes and ends access. The usual tool approval policy still applies. See [who can grant access](security.md#managing-plugins-in-chat).

If an update fails, check **Settings → Plugins → Trusted host plugins → Update history**. Ask tome to restore the previous version if needed.

To extend the interface directly, ask “Add a word count above my message box.” A [workspace contribution](ui-extensions.md#change-the-interface-from-chat) joins the same plugin update as the host service and tools. Open pages pick it up automatically. You can still request a preview. A plugin can include a sandboxed `ui` panel and a trusted `workspace` module together. Use the top-level fields on an agent extension or place them under `agent` in a versioned service.

### Write a plugin in chat

Use a single TypeScript file with a default export. Match the name in the request. Use up to 64 lowercase letters, digits and hyphens, starting with a letter. Only built-in Node modules are allowed as static imports. A [versioned bundle](#publish-a-versioned-bundle) needs a new version for each update.

```ts
export default {
	name: "morning-brief",
	documentation: "Open Morning brief in Panels to see today’s heading.",
	ui: {
		id: "morning-brief",
		name: "Morning brief",
		views: ["panel"],
		html: "<h2>Today’s priorities</h2>",
	},
};
```

This same permission enables [private chat archive actions](model-context.md) within the current profile and project. Removing an archived chat needs a separate decision.

Use `inspect_tome` to check the installation, active services, available tools and plugin revisions. The result includes `projectId` (`null` in a personal chat) and `workspaces`, the name, API version and optional project ID of each active host workspace contribution. A device can still hide its own controls. If `preview_app` is missing, check `unavailable` for a disabled service or a profile or project that excludes Bash. For a plugin created in chat, pass its module ID as `plugin` to read the installed JavaScript and check the current revision. If the reply includes `nextStart`, pass it as `start` for the next part. Use [local guides](model-context.md#ask-tome-to-look-up-a-guide) for instructions.

| Request to `manage_plugin`                         | What happens                                                                                                                                                         |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate` with a name and `source` or `workspace` | Builds the draft and checks for a default export without installing or running it.                                                                                   |
| `create` with a name and `source` or `workspace`   | Builds and applies the draft, then returns its state and `moduleId`.                                                                                                 |
| `install` with a package                           | Asks before downloading. Queues the pinned version and any required plugins together.                                                                                |
| `install` or `update` with a module ID             | Queues an offered file. To revise an enabled chat-created plugin immediately, send `update` with its `moduleId` as `plugin` and replacement `source` or `workspace`. |
| `enable` or `disable`                              | Switches an optional built-in by name or an installed module by ID.                                                                                                  |
| `rollback` or `remove` with a module ID            | Restores the previous installed revision or removes the installation. The local offer remains available.                                                             |

### Check a live control

For an interface-only plugin, use `workspace` instead of a complete host module. The source is a self-contained TSX module. Use the supplied React instance and omit imports. Set `workspace.projectId` to limit the control to one project.

```json
{
	"action": "create",
	"plugin": "draft-count",
	"workspace": {
		"source": "export default ({React}) => ({ AbovePrompt: ({draft}) => <small>{draft.length} characters</small> })"
	}
}
```

1. Check the result of `manage_plugin`. On a failed build or activation, correct the reported problem. If another revision has taken over, inspect it before editing again.
2. After `applied`, call `inspect_tome` with the returned `moduleId` as `plugin`. The desktop reports `workspaceCheck.state` for the current interface revision. A `loaded` result confirms loading. It cannot verify how the control looks or whether every interaction works.
3. For `failed`, use the phase, error type and available source position to correct the draft with `update`. A rendering failure can happen after the host accepted the plugin. For `pending`, open the matching project on the desktop and check again. A phone does not send these reports.

Use `whenIdle: true` to defer a chat-created change. A queued change waits for agents and workers to finish. Git and npm packages, local offers and built-in switches still follow their existing queue and approval rules.

For an npm package, set `plugin` to `{"kind":"npm","name":"reading-list","version":"1.0.0"}`. For Git, use `{"kind":"git","repository":"https://github.com/owner/repository","commit":"<40-character hash>"}`. You can also use the absolute path of a Git repository in this chat’s workspace. Add `"plugin":"daily"` inside that object to select a collection member.

A package request needs a one-time decision even with automatic workspace approvals. Check the source and version before you choose **Allow once**. The request includes required plugins. To inspect their code before it runs, decline and [review the package in Settings](#install-from-git-or-npm). Use Settings for other Git hosts, branches and tags. Installing another revision of an enabled package uses the same `install` request. If someone changes the selection while your request is queued, the host keeps the newer selection.

Wait for a pending change to finish or cancel it before requesting another change to the same plugin. Each chat tracks built-ins by name and offered files by module ID, so two files in different folders can share a filename. If names repeat, match the ID shown next to the filename in **Settings → Plugins** before you cancel a change.

A draft accepts up to 65,536 characters and 512 KiB of compiled JavaScript. Keep credentials out of code. For a plugin that adds tools, check **Tool access** separately. For the local HTTP contract, see [device work](http-api.md#device-work).

## How the workspace runs plugins

Import `definePlugin` from [`@tome/server/v1`](../src/extensions/v1.ts). Supply `start` for a service, `agent` for tools and hooks, or both. For a standalone agent, register [extensions](../../../docs/layout.md#choose-an-extension-point) directly with `@tome/agent`. The runtime owner chooses the execution engine at startup.

The [workspace registry](../src/extensions/app-registry.ts) selects features. The [plugin host](../../../packages/kit/src/host/index.ts) checks names, versions and dependencies before starting services. Declare dependencies in `requires`. A missing dependency or a cycle prevents startup. Once all services start, the host publishes their status and shared resources together. If startup fails, it closes the services that started in reverse order.

For a service that supports live replacement, the [current revision](../../../packages/kit/src/host/plugin-service.ts) keeps handling requests until its replacement is ready. A failed start or save leaves the previous selection active. A successful change sends new requests to the replacement while existing requests and tracked reads finish on the old revision. The [session pool](../../../packages/kit/src/host/workers.ts) stages coordinated changes on active workers before saving the selection. If the save fails, workers roll back. A worker that fails to activate after the save retires so its replacement can load the saved selection.

Run `node apps/workspace/examples/plugin-host.ts` from a built checkout to [try both paths](../examples/plugin-host.ts) with a temporary workspace and a scripted model.

## Install from Git or npm

On the host, open **Settings → Plugins → Install from Git or npm**. For **npm**, enter a package name and exact version. For **Git**, enter an HTTPS repository URL or an absolute path to a trusted local repository. Choose a full 40-character commit hash, a branch or a tag. If the package contains several plugins, enter the name from `tome.plugins` in **Plugin in collection (optional)**.

Closing the host cancels a download still in progress. If a package in the group fails to stage, tome tries to remove each staged copy and reports cleanup failures separately. The active versions stay in place.

Use a host with Git and npm installed. On Windows, add the Node.js installation folder containing `npm.cmd` to PATH and restart the host. The desktop's bundled Node.js can run the app by itself, but package review needs npm.

1. Choose **Review package**. tome prepares a private copy using Git and npm on this computer. Repository hooks and package lifecycle scripts stay off.
2. Check the source, selected plugin, pinned dependencies, skipped scripts and exact executable. Under **Review dependencies**, expand a package to see its installation path and integrity hash. A Git review shows the full commit. If a branch or tag moves, the review still refers to that commit. Choose **Discard** to remove the staged copy and start again.
3. If **Required plugins** appears, check each source, version and executable under it. **Trust and install all** approves every listed plugin in one decision. **Discard** rejects the whole group.
4. Choose **Trust and install** for a single package. Only install code you trust to run with your account’s privileges. An import can have effects even if validation later fails. The plugin appears under **Trusted host plugins**. Choose tools separately for each agent or project.

To update, review the same repository or package and plugin name again while the plugin is enabled. Reviewing and accepting the exact same installed package again leaves the running plugin and its history unchanged. Use **Restore** to return to the previous executable. **Remove** deletes both saved executables and withdraws the package offer. It keeps the change history. Removing a locally offered file leaves the original file intact.

If the copy kept for package review is damaged, the host still checks the separately installed executable. A verified installation keeps working. Stage and review the package again to update it. An invalid catalog identity or a changed active executable stops startup.

For a distributable package, set the following fields in `package.json` and export a [versioned plugin](#publish-a-versioned-bundle) from the indicated file.

```json
{
	"name": "reading-list",
	"version": "1.0.0",
	"tome": { "apiVersion": 1, "entry": "./plugin.ts" }
}
```

For a collection, put a manifest like that one in each plugin directory. Declare the directories by name in the root `package.json`. For example, selecting `reading` uses `plugins/reading/package.json` and resolves its entry inside `plugins/reading`. Each member gets its own switch and version history.

```json
{
	"name": "library-tools",
	"version": "2.0.0",
	"tome": {
		"apiVersion": 1,
		"plugins": { "reading": "plugins/reading", "notes": "plugins/notes" }
	}
}
```

If the reading plugin needs the notes plugin, add `requires` inside `tome` in `plugins/reading/package.json`.

```json
{
	"apiVersion": 1,
	"entry": "./plugin.ts",
	"requires": [{ "name": "notes", "minimumVersion": "1.0.0", "source": { "kind": "sibling", "plugin": "notes" } }]
}
```

Use the exported plugin name for `name`. The optional minimum refers to the dependency's package version. Use `sibling` for the same collection at the reviewed commit or version. For a separate package, use `{"kind":"npm","name":"@team/notes","version":"1.2.0"}` on the same registry, or a Git source with an HTTPS GitHub repository and full commit hash. Git parents use the public npm registry for npm dependencies.

tome reuses enabled plugins from the same source that meet the requirement. If a required plugin is disabled, enable it yourself first. An install can include up to 32 other plugins. A cycle, conflicting pin, missing export or rejected activation keeps the previous selection. Disable the dependent plugin before disabling or removing a requirement. After restoring an older version, tome checks that version's requirements.

Declare ordinary npm dependencies at the package root. Git packages must include a version 2 or 3 `package-lock.json` there. Use separate directories for collection members. npm workspaces and committed `node_modules` directories are unsupported. Each entry must bundle to a single ES module. Packages that require a native install step or reads of adjacent assets at runtime need a separate host integration. See [the test package](../plugins/extension-manager/test/package-repository.ts).

Use static imports such as `import { definePlugin } from "@tome/server/v1"`. The host supplies `@tome/server/v1` and `@tome/ai` when the approved module loads. These exact imports stay visible in the executable you review. Leave both out of the package’s runtime dependencies. Other dependencies must be Node built-ins or registry packages with integrity hashes.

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

## Offer context in chat

Add a [`ContextSource`](../src/extensions/agent-extension.ts) to a plugin that owns a tool for reading the same data. This example offers one public design note.

```ts
import { definePlugin, Type, type ContextSource } from "@tome/server/v1";

const note = { id: "nav", name: "Navigation colors", revision: "1", includesImage: false } as const;
const text = "Use teal for navigation and white for the page background.";
const contextSource: ContextSource = {
	tool: "read_palette",
	list: () => [note],
	read: (_scope, item) => (item.id === note.id ? { ...note, text } : undefined),
};

export default definePlugin({
	name: "palette",
	version: "1",
	agent: {
		contextSource,
		tools: [
			{
				name: contextSource.tool,
				description: "Read the public design note.",
				parameters: Type.Object({}),
				async execute() {
					return { output: [{ type: "text", text }] };
				},
			},
		],
	},
});
```

Save the example as `palette.mts` and [offer the versioned plugin](#publish-a-versioned-bundle) with `--offer-extension`. After reviewing and installing it, enable `read_palette` for the profile or project. In an existing private chat where that tool can run without a prompt, type `@navigation` and choose **Navigation colors**. The chip identifies the plugin and the kind of content. The host calls the source directly. It leaves the tool available for ordinary model calls.

Both callbacks receive `channelId`, `profileId`, `agentId` and an abort signal. Check any additional grants in both callbacks. Keep them read-only and safe to repeat. The host allows five seconds for discovery and a separate five seconds for all selected sources at send. It can call `list` more than once to verify access and identity. If a selected source times out during lookup, reading or the final check, the host rejects the send with HTTP 504. Stop work when the signal fires.

- Return up to 32 entries from `list`. Each needs a unique stable `id` and a `revision` of up to 128 characters each, a `name` of up to 512 characters and an `includesImage` boolean. Use public IDs and labels. A device can see up to 128 choices across all plugins. It filters the names locally.
- Change `revision` whenever the text, image or identity changes. In `read`, look up the selected ID again. Return the current entry with nonempty `text`, or `undefined` when unavailable. For an image, set `includesImage` to `true` in both responses and include `image: { mimeType, data }` in the read result. Supply the original PNG, JPEG, GIF or WebP bytes as a `Uint8Array` within 64 megapixels. See [limits in chat](chat.md#add-a-file-by-name).
- An [approval policy](#add-an-approval-policy) sees the tool name and `{ context: "list" }` or `{ context: "read", id }`. A denial or a request for confirmation hides that choice. A changed grant, item or loaded source invalidates a pending selection. After restarting the host or replacing the plugin, select the item again.

## Give your extension a guide

Set `documentation` on the agent extension, or `agent.documentation` inside a versioned plugin. See the [word count example](../examples/word-count.mjs). Use public Markdown. Never include tokens, private configuration or user data. The agent can send excerpts to a model.

Use 1 to 96 letters from the English alphabet, digits, underscores, periods, colons or hyphens in the extension name. The guide must contain text and fit within 65,536 UTF-16 units. Split long guides into sections with Markdown headings.

After loading the extension, ask the agent to use [`lookup_docs`](model-context.md#ask-tome-to-look-up-a-guide) to read `plugin/<name>`. An extension with tools contributes a guide only while the agent has access to at least one of those tools. Reloading the extension updates its guide.

## Add an approval policy

The [document review example](../examples/review-documents.mjs) asks for approval each time the agent calls `write` or `edit` on a path ending in `.md`, even in a chat with automatic approval.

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
npm exec --no -- tome --without-apps notes,execution --without shell,browser
```

`--without-apps` omits application features. `--without` removes [tool groups](desktop-and-cli.md#choose-built-in-extensions) from the model registry. Both preserve saved choices. Omit the flags and restart to restore the features. Disabling model tools alone leaves the owner's controls available.

The standard host starts 19 services. In Settings you can [switch five of those on or off](#turn-host-features-on-or-off) and opt into two more. For a single agent, use **/tools** to change its tool access without changing the whole host.

| App                                                     | What it owns                                                                                   | Tool groups omitted with it                  |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `saved-reports`, `discord`                              | [Reports across chats](reports.md) and [Discord mentions](discord.md), both off by default     |
| `inbox`                                                 | Scheduled requests, recurring work and optional delivery                                       | None                                         |
| `notes`                                                 | Shared notes and permission to read or edit them                                               | None                                         |
| `git`                                                   | Local status, review, staging, commits and linked worktrees                                    | None                                         |
| `preview`                                               | [Live local drafts and apps](chat.md#live-preview) in the workspace pane. Requires `computer`. | `preview_app` also requires `shell`          |
| `execution`, `projects`                                 | Terminal and machine controls, project creation                                                | `execution` omits `terminals` and `machines` |
| `computer`                                              | Computer routes and terminal socket access                                                     | `browser`                                    |
| `connections`                                           | MCP and A2A management                                                                         | `connections`                                |
| `skills`, `tools`                                       | Reusable instructions and agent-created tools                                                  | Matching group                               |
| `backups`, `attachments`, `modules`                     | Data transfer, files and trusted module management                                             | None                                         |
| `workspace`, `chat`, `providers`, `agents`, `approvals` | Settings, conversations, model setup, permissions and decisions                                | None                                         |

The last row supports the standard client. Keep these services enabled for normal use. An embedded host that replaces one must implement the routes its client calls. Disabling the module manager alone leaves configured code active. Authentication, account storage, approval enforcement, event delivery, device access and durable work stay with the host.

## Local files and connected services

Use a connection for an online service with an MCP server. A connection supplies tool definitions and runs the remote action. The local host still checks the workspace, approval policy and any required service confirmation. A disconnected service cannot open a missing local application.

`attachments` owns uploads, downloads, file history, working copies and text previews. The browser displays PDFs. To produce a document, use an installed program or connected tool and share the result with `send_file`.

Use the optional `notes` service for [collaborative notes](sharing.md#share-notes). Omitting it hides the editor and withdraws guest access to the stored notes.

## Updating a running host

The [module loader](../../../packages/agent/src/extensions/watch-node.ts) uses Node imports for configured files. When watching, local relative imports get the same revision as the entry file. Exports may be an extension, a list or a factory. The [registry](../../../packages/agent/src/extensions/extension-registry.ts) checks tools, sections, wrappers and hook callbacks before publishing an update. A failed check keeps the previous registrations active.

When you disable or replace an installed module, the host rejects calls that selected the old tool but have yet to start it. Calls already running can finish. Disabling a module leaves Node’s module cache and timers created during import intact.

## Publish a versioned bundle

Use `definePlugin` from [`@tome/server/v1`](../src/extensions/v1.ts) to ship a tool, its views and a host route together. The [plugin definition](../../../packages/kit/src/host/plugins.ts) describes the service and its optional agent contribution. Put tools, hooks, instructions and views in `agent`. The plugin gives that contribution its name. An embedded app can pass the result in `appExtensions` at startup. Use one offered TypeScript file when the owner needs to update it while workers are running.

Plain tool modules and existing `bundle` exports continue to load. For a versioned file, `definePlugin` sets `apiVersion: 1`. Supply a `version` and put agent contributions under `agent`. The host rejects incomplete version headers, mismatched names and misplaced top-level tools. To change a bundle’s name, remove its installed copy first. A managed file cannot change startup dependencies, the session launcher or the host's built-in tool groups. Choose these when embedding the server.

1. From a built checkout, save this example as `counter.ts` in the project root. It adds a host route to the [word counter](../examples/word-count.mjs).
2. Review `counter.ts` and its imports. Keep them outside folders that agents or guests can edit.
3. Start the host with the command below. Open **Settings → Plugins → Trusted host plugins**. Choose **Install** and open **Panels → Word counter**.
4. In `counter.ts`, change the version to `"2"`. Return to Settings. tome builds the updated module automatically.
5. Choose **Update**. Check the new version, then [restore version 1](#restore-an-extension) while the panel is open.

```ts
import counter from "./apps/workspace/examples/word-count.mjs";
import { definePlugin } from "@tome/server/v1";

const version = "1";
const { name, ...agent } = counter;
export default definePlugin({
	name,
	version,
	agent,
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

The plugin assigns its own name to the agent. The example takes that name out of the imported tool module before passing the remaining contributions to `agent`.

Check the TypeScript entry and its JavaScript import, then start a test host with separate storage and chat workers.

```sh
npm exec --no -- tsc --ignoreConfig --module NodeNext --types node --strict --allowJs --checkJs --noEmit counter.ts
npm exec --no -- tome --port 4195 --data-dir "$(mktemp -d)" --session-workers --offer-extension "$PWD/counter.ts"
```

Opening the extension list checks each TypeScript offer. The host uses esbuild to turn the entry and its static imports into one Node ES module. It does not run the candidate during this check. An offer with a build error shows **Check again**. Fix the source and choose that action. Use your own type checker before installation. The compiler strips TypeScript types.

On restart the host loads the installed build. Before reusing a TypeScript build with exact file imports, it checks the source files, surrounding package manifests, compiler settings and versions of Node and esbuild. Adding or removing a `package.json` can change the output. If the build changes after review, refresh the extension list and review it again. The host rebuilds offers with package lookups, aliases, symlinks, extension lookup or unresolved optional imports before review and installation because the selected files can change. A self-contained `.mjs` offer bypasses compilation.

Use explicit imports and keep runtime files available. Native add-ons and dynamically computed file paths need separate handling. For custom compiler settings, build your own self-contained `.mjs` file and offer that file.

tome checks the installed bytes before it loads a file. Node can reuse the same module when you enable the same revision again. Export a factory function if each activation needs fresh tool state. Allocate service resources in `start` and release them in `close`. Node can retain distinct imported versions until you restart the host.

Keep the extension name, file path and view IDs stable. Use a lowercase name that starts with a letter and contains only letters, digits or hyphens. Pick a version that begins with a letter or digit. Subsequent characters may include `.`, `_`, `+` and `-`. Both fields allow up to 64 characters. Change the version whenever you change the installed bytes. To change identity, remove the old offer first.

### Add a model provider

Use this when your model needs its own protocol or sign-in flow. For an ordinary compatible server, [enter its address in Settings](providers-and-auth.md). A provider plugin runs as trusted code and receives the requests sent to its models. Review the plugin and the destination of those requests before connecting an account.

Save this local demonstration as `sample.ts`. It needs no network access. Offer it with `--offer-extension /absolute/path/sample.ts`, choose **Install** in **Settings → Plugins** and select **Sample reply** in a new chat. Send a short message. The example has a single scripted reply per process.

```ts
import { definePlugin } from "@tome/server/v1";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";

const sample = fauxProvider({
	provider: "plugin.sample",
	api: "sample-chat",
	models: [{ id: "hello", name: "Sample reply" }],
});
sample.setResponses([fauxAssistantMessage("Your model plugin is connected.")]);

export default definePlugin({
	name: "sample",
	version: "1",
	agent: { providers: [sample.provider] },
});
```

For a live model, supply a [provider](../../../packages/ai/README.md) with its own streams, catalog and authentication. The host bundles imports from `@tome/ai` and `@tome/server/v1` when it builds an offered TypeScript file. For an [installed package](#install-from-git-or-npm), the host provides those imports when the module loads. Use `plugin.<plugin-name>` for one provider or `plugin.<plugin-name>.<suffix>` for several. Each suffix follows the plugin naming rules. Give every model its provider’s exact ID and use stable model and API identifiers in every process.

The host derives the API key and OAuth choices from `provider.auth`. The API key form appears when `auth.apiKey.login` exists. Use `envApiKeyAuth` to read an owner-supplied key. For a custom login, call `interaction.prompt` for each choice, text field or secret in sequence. Return the credential only after collecting the required answers. The host stores the credential and runs the provider’s access check before choosing a chat default. Keep keys out of the plugin source, model names and descriptions. A provider that needs no login can return an empty `auth` object from its API key resolver. Review the [account lifecycle](providers-and-auth.md#plugin-providers) before changing a provider ID.

Declare providers on `agent.providers` so the host and chat workers load the same set. A provider can return [a recommendation with a catalog update](../../../packages/ai/docs/spec.md#provider-composition) in each process. A refresh affects only the collection that requested it. Keep the public model identifiers consistent between workers. A call to `context.auth.models.setProvider` in a startup callback changes only that process. An overdue task can resume before the callback runs. Declaring the provider on `agent.providers` makes it available for recovery, including a compaction retry that came due while the host was off. Bump the plugin version to update the provider. A duplicate ID, another plugin’s ID, a conflicting model list or a worker reporting a different catalog prevents activation. The host and worker compare model IDs, supported inputs, reasoning options, limits and token prices, including tiered rates. Keep rates finite and nonnegative. Headers and credentials stay outside this comparison. The previous revision remains available when staging fails. If no conversation worker is running, the built-in session launcher checks a versioned update in a short-lived worker before saving it. This check loads the declarations without a conversation or credential key. It does not sign in or send a request to a model.

### Publish live data with a file plugin

A trusted TypeScript file can import `Type`, `defineCatalog`, `defineObject`, `provideObject`, and `sqliteObject` from `@tome/server/v1`. An offered file can use these exports outside the source checkout. The following service exposes a read-only object on the host computer.

```ts
import { Type, defineObject, definePlugin, provideObject, type HostSession } from "@tome/server/v1";

const status = defineObject({
	name: "report.state",
	version: 1,
	key: Type.Null(),
	view: Type.String(),
	methods: {},
});

export default definePlugin({
	name: "report",
	version: "1",
	start() {
		const report = provideObject<typeof status, HostSession>(status, {
			allow: ({ principal }) => !principal.device,
			open: () => ({ read: () => "Ready", methods: {} }),
		});
		return { objects: [report] };
	},
});
```

Open `report.state` with key `null` on the authenticated [object connection](http-api.md#event-streams-and-host-apis). The initial value is `"Ready"`. A file plugin's routes and live objects are host-only. A sandboxed panel receives no host socket credentials.

Return `contributions` from `start` for entries that other services can read with `context.objects?.catalog(catalog)`. For independently versioned contributions, use `context.objects?.registryReport` with the [consumer name and required entries](../../../packages/kit/README.md#publish-live-plugin-contributions). A registry entry can set an integer `order`. The default is zero. Lower values come first. The plugin name and then its declaration order decide ties. Use `context.objects?.presence` for counts and `context.objects?.invalidate` to announce changes. A duplicate catalog entry or object service rejects the replacement. Keep the old object contract compatible when you change the plugin's version. The [file plugin test](../test/host/extensions/module-updates.test.ts) exercises a live catalog over a WebSocket.

### Restore an extension

1. On the host, open **Settings → Plugins → Trusted host plugins**.
2. Expand **Update history**. Each entry has a number, time, action and outcome. A failed change shows the stage that failed. The host keeps the latest 50 entries per offer.
3. Choose **Restore** beside the previous version or hash. tome checks that copy and switches the tool, service and views back together. The original source can be missing. A disabled extension stays disabled.

A successful restore swaps the two saved revisions. You can switch back again. The next successful update replaces the older fallback. A failed update preserves both copies. **Remove** clears both copies, so it also removes the restore option. Restoring code cannot undo changes the extension already made to files, accounts or data.

### Check which revision is running

In **Settings → Plugins → Trusted host plugins**, expand **Running versions**. Compare the selected revision with the host and each chat worker. The list stays open during updates and shows the new versions once the host confirms them. A disabled plugin keeps its saved revision. A worker can still run the previous revision after the host saves the new one.

**Pending reload** means a change is in progress or a worker still needs the selected revision. **Change rejected** identifies a failed attempt. Open **Update history** to check the failure. **Retired** marks a worker that stopped taking work. Its replacement reads the saved selection. **Not reported** means the launcher has not confirmed which modules the worker runs.

### What happens during an update

The host checks the selected file and starts the optional service. When the selection includes a versioned bundle, a provider or a context source, each active chat worker compares declarations for all loaded modules with the host. This covers versions, provider and model identifiers, sign-in methods, tools, required context tools, views, prompt sections, workflows and the presence of callbacks such as approval policies. Callback implementations and captured values stay local to each process. tome pauses new worker launches during these checks. If a check or the save fails, the previous selection stays active.

Settings sends the last change number with each action. The host returns HTTP 409 for a stale selection, a revision mismatch or an input change it detects during a rebuild. A file that no longer compiles returns HTTP 400. Refresh the list and review the current version before trying again. If the host cannot record a failed update, it reports that separately in the host log. The original failure still reaches the caller.

After the host saves the selection, each worker switches to the new registrations. If a worker cannot apply the saved change, tome stops that worker. A later launch reads the selected files. Clients refresh [one view list](http-api.md#extension-views) on change or reconnect. A disconnected client can display an older view until it reconnects.

Only the host calls `start(context)` on a managed plugin. Return a service with `handle(request)`, `resources` or both. Supply `close()` to release resources. Keep the import and startup safe to repeat. Release partially acquired resources yourself if startup throws. Return a promise for the full duration of each request or tool. tome waits for active host calls before it calls `close()`. A worker tool runs in a separate process and must manage its own resources.

[App services](#version-and-test-a-host-service) and bundles can replace shared resources live. Update service dependencies in one [coordinated reload](#reload-a-service). Replace a worker launcher while its session workers are idle. Restart the host when changing the list of local file offers or turning session workers on or off. Private chat folders have fixed mounts and require a restart for module changes. Native window changes require a desktop build.

A custom launcher can provide `moduleRevisions` on each process handle. Report verified module IDs and hashes after startup and successful activation. Keep the previous report while staging a change.

A custom worker needs `changeModules` for live changes. For bundles, providers and context sources, wrap [the local launcher](#choose-how-session-workers-start) or implement its [worker protocol](../src/workers/session-workers.ts). Set `supportsBundles: true` only if the worker checks the contract during `stage`, keeps old tools available until `activate` and discards an unpublished candidate on `rollback`.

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

### Declare managed settings

An active host plugin registered through `appExtensions` can declare public fields at startup. The host builds the controls in **Settings → Preferences → Plugin settings**. Read the effective values when the operation runs so a [policy change](desktop-and-cli.md#manage-several-installations) takes effect without restarting.

```ts
import { definePlugin, sendJson } from "@tome/server/v1";

export default definePlugin({
	name: "proofing",
	version: "1",
	managedSettings: {
		format: { type: "choice", label: "Review format", options: ["short", "full"], default: "short" },
	},
	start: ({ db }) => ({
		async handle({ url, res, method }) {
			if (method !== "GET" || url.pathname !== "/api/proofing") return false;
			const { format } = await db.pluginSettings("proofing");
			sendJson(res, 200, { format });
			return true;
		},
	}),
});
```

For this example the policy scope is `plugin:proofing`. Declare up to 64 fields with labels and defaults. Use `boolean`, `integer` with inclusive `minimum` and `maximum`, or `choice` with up to 64 distinct string `options`. Labels and choices accept up to 96 characters. Field names use up to 64 characters, start with a lowercase letter and can contain letters, digits, underscores and hyphens. Keep credentials, file paths and private data out of these fields. The authenticated bootstrap includes definitions and effective values.

The host accepts only declared fields of enabled plugins. Restart the host to change a declaration. Only host services use these fields. Agent-only files and separate workers do not receive plugin policy.

## Turn host features on or off

On the computer running tome, open **Settings → Plugins → Host plugins**. Choose Git controls, Notes, Live preview, Skills, [Reports](reports.md) or [Discord](discord.md). Reports and Discord start off. Choose **Open reports** or **Open Discord** after enabling the plugin. A successful switch changes the running host and saves the choice for future starts. Your chats and files stay in place.

Git controls, Notes, Live preview and Skills change the tools available to agents. Finish active tasks and resolve pending decisions first. If a session worker is still running, give it time to exit and try again. A rejected switch leaves the previous choice in effect.

Default-on features use a `disabled-app-<name>` marker in the data directory. The two opt-in plugins use `enabled-app-saved-reports` and `enabled-app-discord`. If you require one from another service, enable it first. A dependency cannot opt the owner in.

The host hides switches for command-line exclusions, replacements and dependencies of enabled services. A successful [reload](#reload-a-service) updates the switches. For example, if the last service that requires Notes drops that dependency, you can turn Notes off. **Application services** describes the running host. To limit what an agent can run, use **/tools**. Turning off Git controls, for example, leaves shell permissions unchanged.

On a paired phone, use [device settings](ui-extensions.md) to change panels. To update trusted tools without a restart, see [updating a running host](#updating-a-running-host).

## Version and test a host service

Use [`definePlugin`](../src/extensions/v1.ts) for a versioned plugin. To embed a service directly, pass an object typed as `AppExtension` to `createTomeServer`. Use that form for a custom session launcher. The host starts dependencies first and stops them last. Duplicate names, missing dependencies, cycles and unsupported versions fail startup. Use **Settings → Plugins → Application services** on the host to inspect dependencies, trusted access, the active revision and restart requirements.

**Application services** lists the code running on the host, including built-in features. Revision 1 is the first load. **Changes apply after restart** describes how a future change takes effect. You can keep working when that label appears. A service that can change while the host runs shows **Live reload**. Only services with declared dependencies list them.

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

For a file plugin, pass `offeredExtensions: [path]` to `createTestHost` and [install the reviewed revision](http-api.md#host-module-updates) through `fixture.request`. To test a fixed module, pass `extensionFiles: [path]` and optionally `watchExtensions: true`.

For a browser check, pass the absolute path to the built `apps/workspace/web/dist` in `webDistDir`. Call `await fixture.open(page, "/settings/extensions")` with a browser page and close the page before disposing the fixture. [Working example](../test/browser/chat-browser.mjs)

Live replacement applies to trusted v1 services with the same name, including services that only publish shared resources. The host starts the candidate before sending it new requests. If startup fails, the previous service remains active. A successful swap waits for the old handlers’ promises before cleanup. Handlers must return a promise covering their work.

### Use declarative service routes

Return `http: { routes: [...] }` from `start` to serve Web Requests. In a plugin named `reader`, a route with `id: "open"`, `path: "/open/:id"`, `method: "GET"` and `access: "authenticated"` receives `params.id` at `/api/plugins/reader/open/book`. Its `handle` callback returns a Web Response. The workspace checks the local owner session first, including for routes marked public. A separate listener is required for public webhooks. Use `handle` for existing Node request integrations.

Add `http.responseHeaders(call, status)` for headers on your service's HTTP replies. Declare WebSockets on the same prefix in `http.sockets`. Each socket supplies an `id`, a `path` and `open({ socket, params, principal, signal })`. The workspace checks local owner credentials itself and does not delegate authentication to plugins. Use `authorize` to restrict a socket further before upgrade. Return a cleanup function from `open` to release resources when the client disconnects or the service is replaced. See [the listener test](../test/host/extensions/live-services.test.ts).

A trusted service can also return `registries` and `archive`. Read a live contribution list with `context.objects?.registry(registry)` or use `context.objects?.pluginData(name, principal, scope)` for an authorized archive. Check permissions in the data transaction. See the [kit guide](../../../packages/kit/README.md#publish-live-plugin-contributions) and [service test](../test/host/extensions/live-services.test.ts).

### Reload a service

A trusted in-process plugin can replace its agent contribution with the service. Use `definePlugin({ name, version, reload: "live", start, agent })` for both revisions and pass the new definition to `host.reloadApp`. Keep the plugin name. Pass an array to `host.reloadApp([reader, editor])` to update multiple services. Changes linked by existing or new dependencies, inherited roles, a shared tool, view or worker launcher switch together. A missing dependency, cycle or failed start leaves that group on its old revisions. Unrelated groups can still update. For a partial failure, inspect `PluginReloadError.updated` and `failed` from `@tome/kit` and retry only the affected plugins. Use `host.reloadApp([reader, editor], { atomic: true })` if either change should block the other.

You can add or remove an agent contribution and change the declared tool groups in this switch. tome validates the new tools and views before publishing them alongside the routes. An open **Settings → Plugins → Application services** panel shows the new revision when it takes over. A failed validation closes the candidate. The previous tools, views and service keep working. An active tool can finish on the older revision before the service closes. The [integration test](../test/host/extensions/live-services.test.ts) switches during a running tool, then tries a rejected replacement.

Use a [managed file plugin](#updating-a-running-host) to distribute agent code across separate worker processes. A custom session launcher can switch to another custom launcher when the pool is idle. A busy pool keeps its current launcher. Starting or stopping the separate worker transport requires a host restart.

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

Pass `appExtensions: [runner]` to `createTomeServer`. A launcher selects worker mode on its own. Wrapping `launchLocalSession` keeps the 30-second startup deadline. A launcher that starts its own processes manages their startup deadlines. It runs independently of `start` and must return a process handle immediately. The scheduler tracks activity and calls `syncProviders`, `reload` and `close`. The `done` promise resolves to `false` for a clean stop and `true` for an unexpected exit. The host can retry eligible work after the process has exited. Keep `close` safe to call more than once. The local launcher gives a worker up to three seconds to close. If the shutdown and extension update deadlines both expire, the launcher sends one forced stop. The [launcher test](../test/host/session-workers.test.ts) exercises separate chats, live messages and recovery.

Private folders require the standard launcher. A replacement cannot opt out of that restriction. A worker launcher is privileged application code. It cannot be installed by a chat tool or device module.

## Work on a project

Use **Agent settings** for defaults and **Projects** for conversations that share a folder. Type `/agent` or `/projects` from chat. Select an existing project to return to its conversations or start another. On a phone, the connected host runs the tools even when the screen is closed.

In **Projects → New project**, choose a folder or enter its full path. tome suggests the folder name until you edit it. Open **Advanced** to choose a different base if more than one is available. The project starts with the base’s model, reasoning level, eligible tools and delegation choices. It can inherit project instructions. A profile keeps its own instructions. Local actions follow **Settings → Permissions → Ask before acting**. Each chat keeps its own messages. App grants and saved tools stay with their original owners. Private chat folders disable shared projects.

Leave **Follow model and tool restrictions** selected to link the project to its base. The link also follows instructions when the base is a project. Clear the checkbox to keep a one-time copy of the starting settings. On the project page, expand **Project defaults** to inspect or restore inherited values. In **Project settings**, edit the project name and instructions. **Profile details** and **Delegation and sharing** hold the less common options. You can use another project as the base. The nearest local change to instructions or model settings wins. New chats use the resolved model. An existing chat keeps its selected model. A parent can restrict its descendants’ tools. Enabling another tool on the parent does not add it to an existing project. The folder, machine, approval mode and external access stay local to each project. Keep the parent while linked projects use it.

### Named terminals

For a long-running local build, enable `terminal` in **Tool access**. Ask the agent to open a named terminal, run the build and read the output. In that chat select **Computer → Terminal** and choose its name. **Your shell** is separate. The named process continues across app restarts while its local terminal service runs. Hosts running Unix need Python 3 for named terminals. tome selects tmux when available. The built-in service uses a Python PTY on Unix or the system command shell on Windows. Once selected, this service keeps handling named terminals for that data directory. It stops after the last shell closes. Changing the folder leaves the original shell running. The terminal list and new connections use only the selected folder. Ask the agent to close the old shell before switching if you want the build to stop. Deleting the chat asks the host to close named shells in its recorded folders. A reboot ends the process. Check the build outputs before rerunning a command.

The `terminal` tool keeps a read position for each named shell in the chat. Use `open` or `send` with a `command` to submit a line, or supply `text` and an optional `key` for interactive input. Use `read` to collect new text. `capture` takes a snapshot of the visible tmux pane without advancing the read position. The built-in service returns recent text instead. A scroll or redraw can replace tmux history. The tool reports when it has to show retained text again.

Use `wait` to wait for output, or add a condition to `open`, `send` or `read`. Choose a literal `pattern`, `waitFor: "output"` or `waitFor: "shell"`. The default wait is five seconds. Set `timeoutMs` from 1 through 30000 to change it. A timeout or cancellation ends the wait and leaves the command running. Check `status` for the foreground process and use `interrupt` to send Ctrl+C on a Unix terminal.

When you submit a line with `waitFor: "shell"`, tome waits for a foreground program or output beyond the input echo. If the shell hides input, tome waits for a line break so a prompt alone cannot count as the result. It waits for the shell to return and the output to settle. If a command finishes silently between checks and the shell hides its prompt, the wait can time out. A built-in command can also run while the shell stays in the foreground. Use a literal `pattern` when you need a specific result, or `bash` when you need the exit code. Windows line input cannot report the foreground process.

## Run a command on another machine

For an interactive setup, [add an SSH machine](machines.md#add-an-ssh-machine) in Settings. To use your existing client configuration instead, configure a trusted OpenSSH alias with key authentication and a verified host key. From a terminal that can already reach it, launch the host with the aliases you want to offer.

```sh
TOME_MACHINES=studio,buildbox npm exec --no -- tome
```

Set `TOME_SSH_CONFIG` to an absolute client configuration path to use a separate file. Choose **Projects → New project → Machine** on the host. The project selects one alias. With only an alias, the project can run `remote_command`. File tools, local shells and named terminals stay off. A local project cannot call `remote_command`. A regular agent with this tool enabled may use any configured alias. The browser runs on the host. Its status checks and actions always use the local project folder, even with an SSH folder configured.

To run the coding tools in a remote folder, create that folder first. Map each alias to an absolute path on the remote machine, for example `/srv/project` or `C:/work/project`. Use a build with [native workers](../../../packages/environments/README.md) for Windows or when the remote POSIX account has no [supported Node.js version](../../../docs/install.md#nodejs-versions).

```sh
TOME_MACHINES=studio TOME_MACHINE_ROOTS='{"studio":"/srv/project"}' npm exec --no -- tome
```

Create a project on **studio**. Ask the assistant to list the files and print the working directory. tome can use its approved `read`, `write`, `edit`, `ls`, `find`, `grep` and `bash` tools in that folder. [Helpers can use a machine](subagents-and-a2a.md#give-a-helper-a-machine) too. No separate tome installation is needed there.

Open **Computer → Files** to browse or preview that folder. Check the remote alias above the files before uploading. A fork retains the assigned machine and tool restrictions. The browser screen stays on the host. **Computer → Terminal** connects to the selected machine and folder. If either is unavailable, the panels cannot switch to host files or a local shell.

For a project with a Unix SSH folder, grant `terminal` and `remote_command` to both the project and active profile. Also allow agent work and terminal access on this machine. New remote projects start with named terminals disabled. Choose a [named terminal in the same chat](machines.md#join-a-remote-terminal) to interact with the agent’s shell. **Your shell** opens a separate connection. With `TOME_REMOTE_TMUX=1`, Reset reconnects your shell through its dedicated tmux server. Otherwise Reset starts a fresh shell.

Each `bash` or `remote_command` call starts a new shell. The remote account defines its privileges. A workspace sets the starting folder. A shell can reach other locations available to that account. File tools reject paths outside the configured folder and symbolic links in the requested path. The host keeps the agent, browser, connected apps and credentials. When reads are permitted, project instructions and file mentions come from the assigned machine. They never fall back to a matching local path.

Use **Upload** in a remote folder or **Download** on a remote preview to transfer one file up to 8 MiB. The Files panel confirms a successful upload with the file and machine names. Upload requires a new name in an existing directory and filesystem support for hard links. To move a file between projects, download it from the source and upload it to the destination. A lost connection can leave a command’s outcome unknown. Check before retrying.

To view a development server, open **Settings → Plugins → Remote machines**, choose the alias and enter the remote port. Optionally give the connection a name, then choose **Forward port**. In a chat for that machine, open **Computer → Preview** and choose the forwarded app. Preview updates when a port opens, changes name or closes. A private project chat can also [manage its own forwards](machines.md#preview-a-remote-app) with the optional `remote_port` tool. To use a different browser, select the local address and open it on the host. For a web app, prefix the address with the scheme the service uses. Opening the same machine and remote port again keeps its local address and original name. **Rename** changes the label without interrupting connections. Each incoming connection uses SSH to reach the remote loopback port. Close the forward when done. Forwards end with the host. These controls and named terminals are unavailable with private chat folders.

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
