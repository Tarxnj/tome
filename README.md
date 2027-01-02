# <img src="docs/assets/tome.svg" width="36" height="36" align="absmiddle" alt=""> tome

**tome is a local-first AI agent that works on your computer.** Ask it to build a site, fix a failing test or turn a folder of receipts into a report. Follow the edits as they happen, try the result beside the chat and ask for the next change. With the host running, you can pick up the same conversation on your phone.

[Install](#install-the-workspace) · [First task](#start-a-conversation) · [Desktop tour](apps/workspace/docs/desktop.md) · [Find a setting](apps/workspace/docs/desktop.md#find-a-setting) · [Documentation](#documentation) · [TypeScript framework](#tome-framework)

![tome editing a concert page in chat. Live Preview shows the updated ticket price, doors and set times.](docs/assets/hero.png)

_A scripted model wrote this concert page, then added the price and door time. The desktop workspace uses the Nocturne theme._

## What makes tome different

- **Guide a running task.** [Pick a file with `@`](apps/workspace/docs/chat.md#add-a-file-by-name) or type a path with a line range. Read the [reply as it arrives](apps/workspace/docs/chat.md#read-a-live-reply). By default Enter [steers the current task](apps/workspace/docs/chat.md#queue-or-steer) and Alt+Enter queues a follow-up. [Change the keys](apps/workspace/docs/desktop.md#keyboard-shortcuts) and sync them with your phone. Edit or cancel waiting messages, even in a subagent’s thread. When a [saved prompt](apps/workspace/docs/connections-and-skills.md#prompt-templates) leaves words unused, review the outgoing text and choose whether to include them. Switch chats and [return to your draft](apps/workspace/docs/chat.md#return-to-a-draft) in the same tab.
- **Review the work.** Open [Steps](apps/workspace/docs/chat.md#review-steps-for-a-reply) to follow a task live or revisit the actions behind an earlier reply. Expand a [tool call](apps/workspace/docs/chat.md#follow-a-tool-call) to see its input and progress. Inspect a file diff in **Changes**, open a terminal or try a running app in [Preview](apps/workspace/docs/chat.md#live-preview). Use **Screen** to take control of the agent’s browser.
- **Explore an answer.** Ask for an [interactive estimate or chart](apps/workspace/docs/chat.md#interactive-answers). Adjust a slider, enter a number or compare options in a table without another model call. Choose **Add to draft** to use those values in a follow-up.
- **Try two approaches in parallel.** In a local Git project, use **Run in parallel** to send the same prompt to two or more connected models. Each gets its own branch and chat. [Background subagents](apps/workspace/docs/tasks.md#work-in-a-separate-folder) with write access can also work in separate Git worktrees. Inspect the results and choose what to merge.
- **Come back to work in progress.** The host saves conversations, decisions and completed steps in SQLite. After a restart the runtime uses those records to [recover interrupted work](docs/durable-workflows.md). If an external service acted before tome saved the result, a retry can repeat that action. For actions that must happen only once, use a service that deduplicates requests with the same ID.
- **Recover on another computer.** Turn on [automatic backups](apps/workspace/docs/recovery.md) to save encrypted revisions on a separate drive, [SSH machine or WebDAV account](apps/workspace/docs/recovery.md#back-up-to-a-remote-folder). [Review the saved copy](apps/workspace/docs/recovery.md#check-the-saved-copy) to see whether it includes pending work and which folders you need to bring along. Keep the original key and external projects separately. Stop the old host before you [restore from the desktop](apps/workspace/docs/recovery.md#from-the-desktop).
- **Review a change.** [Select a commit range](apps/workspace/docs/chat.md#compare-revisions-and-comment-on-a-line) or review your whole branch, including local edits. If a line moves, check the suggested location and move the discussion with it. The original patch stays available.
- **Continue from a terminal.** Open [`tome tui`](apps/workspace/docs/desktop-and-cli.md#use-the-terminal) to find a conversation with `/chats` or review active work with `/tasks`. Exit without interrupting the agent.
- **Choose where work runs.** Pair your phone with your host. On an [SSH machine](apps/workspace/docs/machines.md#choose-file-and-terminal-access), choose who can browse files, save edits or use a terminal. On two linked computers, [sync an idle chat](apps/workspace/docs/machines.md#sync-idle-chats) to continue the conversation or [move a Git conversation](apps/workspace/docs/machines.md#move-one-conversation) to take its project with you.
- **Invite someone into one conversation.** A new [guest invitation](apps/workspace/docs/sharing.md) starts with the discussion. You can separately allow replies, history, notes, agent steering and access to a running preview. Check [effective access](apps/workspace/docs/sharing.md#review-one-persons-access) before saving a change. You can limit one person to reading this chat without changing their access elsewhere. The owner handles tool approvals.
- **Draw together.** [Open a shared board](apps/workspace/docs/sharing.md#draw-together) in Notes. Sketch a flow with a collaborator, follow their view and ask tome to change a specific part of the diagram.
- **Write together.** Open [a live document](apps/workspace/docs/sharing.md#edit-a-document-together) in Notes. Watch a teammate type and ask tome to revise one passage while you work on another. You choose which documents the agent can read or change. For short notes, you can [save a draft offline](apps/workspace/docs/sharing.md#share-notes).
- **Choose the model.** [Connect a provider](apps/workspace/docs/providers-and-auth.md) using a supported sign-in or API key, or point tome at Ollama, LM Studio or a [custom server](apps/workspace/docs/providers-and-auth.md#3-local-and-custom-endpoints). Set each model’s protocol, token limits, capabilities and prices. A trusted [provider plugin](apps/workspace/docs/app-extensions.md#add-a-model-provider) can supply a new protocol and sign-in option. Ask a connected [specialist model](apps/workspace/docs/providers-and-auth.md#generate-images-and-classify-information) to illustrate a brief or sort a support request without switching the chat model.
- **Connect an app.** Add a [remote MCP service](apps/workspace/docs/connections-and-skills.md#connect-an-app) or [review a server from an existing configuration](apps/workspace/docs/connections-and-skills.md#use-an-existing-mcpjson-file). Choose which chats can use it. Sign in with your browser when the service supports it. Set up a [GitHub or Google client](apps/workspace/docs/providers-and-auth.md#connect-github) in Settings. A private chat can [suggest a new app or ask you to sign in](apps/workspace/docs/connections-and-skills.md#sign-in-during-a-chat). Review the server address and who gets access before you connect. Use [`/context`](apps/workspace/docs/connections-and-skills.md#add-from-an-app) to preview a prompt or resource before adding it to your draft.
- **Ask how tome works.** Ask "How do I share one document with a reviewer? Check the guide first." The agent can [search the installed manuals](apps/workspace/docs/model-context.md#ask-tome-to-look-up-a-guide), API reference and enabled extension guides.

Choose from nine [interface languages](apps/workspace/docs/desktop.md#change-the-interface-language) and [adjust how much chat activity you see](apps/workspace/docs/chat.md#choose-how-much-activity-to-show). **Settings → Appearance → [Sync across my devices](apps/workspace/docs/desktop-and-cli.md#sync-across-devices)** keeps your wallpaper, reading preferences, layouts and shortcuts in step. Your phone keeps its own open chat and drafts.

Save a private slash command or [keep a skill with your project](apps/workspace/docs/connections-and-skills.md#project-skills). A `SKILL.md` file can travel in Git alongside its scripts, reference material and assets.

## Install the workspace

Use Git, npm and [Node.js 22.19 or later](docs/install.md#nodejs-versions). **Node 26 requires 26.15.1 or later.** The [desktop installer](apps/workspace/docs/desktop-and-cli.md#install-from-github) builds the latest `main` locally. Install Rust and the [native prerequisites](apps/workspace/docs/desktop-and-cli.md#prerequisites-linux) first, or choose a browser-only installation.

On Linux or macOS, run this as your normal user.

```sh
curl -fsSL https://raw.githubusercontent.com/Tarxnj/tome/main/scripts/install.sh | sh
```

On Windows, use [the PowerShell installer](apps/workspace/docs/desktop-and-cli.md#install-on-windows).

| Platform     | Launch                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux        | Open **tome** in the app menu or run `~/.local/bin/tome-desktop`.                                                                                                         |
| macOS        | Open **tome** in your user Applications folder or run `~/.local/bin/tome-desktop`.                                                                                        |
| Windows      | Open **tome** from Start or run `%LOCALAPPDATA%\tome\bin\tome-desktop.cmd`.                                                                                               |
| Browser only | Choose [`--web` or `-Web`](apps/workspace/docs/desktop-and-cli.md#install-from-github) to skip the native build. Run `tome --open` from your installed command directory. |

The managed desktop checks GitHub for new commits on `main`. When **Update available** appears above Settings, review the changes and choose **Update and restart** on the host computer. You can also check from **Settings → Workspace defaults → Software update**.

[Update or uninstall](apps/workspace/docs/desktop-and-cli.md#restart-update-or-remove) · [Back up your data](apps/workspace/docs/desktop-and-cli.md#data-and-backup) · [Use the CLI](apps/workspace/docs/desktop-and-cli.md#use-the-terminal)

## Start a conversation

1. Choose [Connect AI](apps/workspace/docs/desktop.md#try-a-first-task) and connect a model. Start with the default tome profile. For a walkthrough that includes saving a file, choose [Guided session](apps/workspace/docs/desktop.md#try-a-guided-session) in Settings.
2. Select **Choose project** below the message box to [use an existing folder](apps/workspace/docs/desktop-and-cli.md#choose-a-working-folder). For a first experiment, leave the project blank.
3. Try **“Make a one-page poster for a jazz show in Winnipeg. Use a single HTML file and show me the preview.”** When the page appears, ask **“Add a $24 ticket price and show that doors open at 8.”**
4. Select a finished edit’s filename in chat to open the current file. Compare the running page in **Preview** with the diff in **Changes**. Look in **Activity** for commands and **Chat files → Artifacts** for results the agent shared. Type `/` to find commands and skills.

**Before opening a sensitive project**, review `/tools`. New workspaces allow enabled local tools to run without routine prompts, including file edits and shell commands. Turn on **Settings → Permissions → Ask before acting** or use `/permissions` in one chat. Your chosen model provider receives the context sent with each request. Ask [“What can you do in this chat?”](apps/workspace/docs/model-context.md#ask-about-this-workspace) to check the current setup.

### Pick up a chat on your phone

1. Leave the computer awake and online. On a managed Linux desktop, turn on **Settings → Devices → Keep running in background** so you can close the window.
2. Connect the computer and phone to the same Tailscale network. Choose **Settings → Devices → Connect Tailscale** on the computer. Follow any [Linux or HTTPS approval steps](apps/workspace/docs/phone.md#if-setup-stops).
3. Scan the QR code. For an iPhone Home Screen app, add it in Safari and open the icon first. Choose **Get pairing code** on the computer and enter the eight digits on the phone. Look for **Phone paired**.

A browser on your private network can also [pair with a one-time link](apps/workspace/docs/phone.md#pair-with-a-link). Pair only your own devices. Pairing gives access to your chats, files and tools. For a teammate, [share a chat](apps/workspace/docs/sharing.md) and open their name to see which roles and groups allow access.

[Check cellular access](apps/workspace/docs/phone.md#access-over-cellular-data) before you leave. If you pair the same phone on two computers in a machine group, you can [link their sign-outs](apps/workspace/docs/phone.md#link-sign-outs).

## Work in tome

| I want to…                               | Where to go                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep different projects and instructions | Open the tome menu to [create a profile](apps/workspace/docs/desktop.md#switch-profiles). Each profile has its own chats, model preferences and tools. A project can be used with more than one profile.                                                                                                                                                                                                                                             |
| Check model availability                 | Open [AI Providers](apps/workspace/docs/providers-and-auth.md#check-which-chat-models-your-openrouter-account-can-use) to check an OpenRouter account or discover models at your own endpoint.                                                                                                                                                                                                                                                       |
| Try a website or inspect a document      | [Start a development server](apps/workspace/docs/chat.md#run-a-project) or open a saved HTML page or PDF in Preview.                                                                                                                                                                                                                                                                                                                                 |
| Run a widget from chat                   | Open an agent-created widget in **Preview**. Choose **Run widget** to interact, or [restore a saved state](apps/workspace/docs/chat.md#use-a-widget-from-chat).                                                                                                                                                                                                                                                                                      |
| Review a change                          | Select the edit totals in the header or **Changes** for unified or split diffs. Use [Subagents](apps/workspace/docs/tasks.md) to inspect work, resolve conflicts and integrate a branch.                                                                                                                                                                                                                                                             |
| Keep working with the window closed      | On a managed Linux desktop, turn on [Keep running in background](apps/workspace/docs/desktop-and-cli.md#run-the-host-in-the-background). Open **⋯ → [Scheduled work](apps/workspace/docs/background-tasks.md)** in a chat. The computer must stay awake.                                                                                                                                                                                             |
| Review a request from my phone           | [Pair an owner device](apps/workspace/docs/phone.md) through Tailscale Serve or your protected HTTPS gateway. Enable Web Push on a supported phone for approval alerts.                                                                                                                                                                                                                                                                              |
| Connect another service                  | [Add an MCP app or a skill](apps/workspace/docs/connections-and-skills.md), [call an A2A peer](apps/workspace/docs/subagents-and-a2a.md) or [run commands on an SSH machine](apps/workspace/docs/app-extensions.md#run-a-command-on-another-machine).                                                                                                                                                                                                |
| Open each project your way               | Choose [a workspace per project](apps/workspace/docs/ui-extensions.md#choose-a-workspace-per-project). Start a site with Preview, a report with Notes or a review with Files. Phones open the chat first.                                                                                                                                                                                                                                            |
| Customize the workspace                  | Choose **Black** or **Nocturne** in [Settings → Appearance](apps/workspace/docs/desktop-and-cli.md#customize-the-desktop-theme). Add [tools](apps/workspace/docs/app-extensions.md) or [combine controls](apps/workspace/docs/ui-extensions.md#combine-workspace-controls) in one layout.                                                                                                                                                            |
| Check what guided a reply                | Open **Conversation details → [Agent instructions](apps/workspace/docs/chat.md#inspect-agent-instructions)** to inspect the saved prompt and tool list.                                                                                                                                                                                                                                                                                              |
| Find a chat that needs you               | Open [Activity](apps/workspace/docs/desktop.md#find-an-action) and select a running or waiting chat under **Work in progress**.                                                                                                                                                                                                                                                                                                                      |
| Ask tome to build a plugin               | In a private chat, choose **This computer → [Work on this device](apps/workspace/docs/app-extensions.md#manage-plugins-in-a-chat) → Allow access**. The chat can run code as you and [change the interface](apps/workspace/docs/ui-extensions.md#change-the-interface-from-chat) live. It can [check and repair a control](apps/workspace/docs/app-extensions.md#check-a-live-control) in the same turn. Git and npm downloads require confirmation. |
| Review work across chats                 | Enable [Reports](apps/workspace/docs/reports.md) in **Settings → Plugins**. Ask tome for a report, review the draft, save it and export results as CSV.                                                                                                                                                                                                                                                                                              |
| Answer a Discord mention                 | Connect a [Discord bot](apps/workspace/docs/discord.md). Choose a channel, people and a model. The bot runs without access to personal chats or tools.                                                                                                                                                                                                                                                                                               |
| Protect saved sign-ins                   | Choose a [system keychain or private file](apps/workspace/docs/credential-storage.md) in **Settings → Data & Backup**. Export a recovery key before moving the workspace.                                                                                                                                                                                                                                                                            |
| Investigate a slow turn                  | Open **Settings → Data & Backup → [Local diagnostics](apps/workspace/docs/desktop.md#local-diagnostics)** on the host. Timing collection is off by default.                                                                                                                                                                                                                                                                                          |

### Where work and permissions live

The desktop window, browser and paired phone all talk to the host. The host binds to loopback by default, checks client access, encrypts saved credentials with AES-256-GCM and applies file tool restrictions. Pair only your own devices. For a collaborator, use a guest invitation and grant steering only to someone you trust with the chat’s tools and context.

[Code Mode](packages/codemode/README.md) runs JavaScript in QuickJS WebAssembly with a 30-second deadline and a 64 MiB memory limit by default. Scripts can call the tools exposed to them under the current permission rules. Shell commands have the permissions of their execution environment. A Git worktree separates edits and shares those permissions. For stronger separation on Linux, see [private chat folders](apps/workspace/docs/desktop-and-cli.md#give-each-chat-its-own-files) and the [security model](apps/workspace/docs/security.md).

## Run this checkout

Use [Node.js 26.15.1 and npm 12](docs/install.md#set-up-a-source-checkout) for development. From a terminal, run the following.

```sh
git clone https://github.com/Tarxnj/tome.git
cd tome
npm ci --ignore-scripts
npm run build
npm start
```

Open [the local workspace](http://127.0.0.1:4188). To check the checkout, run `npm run verify`. It runs lint, builds the workspace, checks types, package boundaries and documentation, then runs the framework and application tests. The [verification guide](docs/install.md#run-the-source-checks) covers additional browser, recovery and package tests.

## tome framework

The [desktop app](apps/workspace/README.md) in [apps/workspace](apps/workspace) uses the same TypeScript packages you can use to build your own agent, service or interface. The [workspace host](apps/workspace/docs/architecture.md#application-boundaries) runs inside the app. The [shared state, plugin host and client](packages/kit/README.md) can run in another app. A standalone agent needs no running host. [Share a view](examples/shared-state.ts) or [run a checkpoint task](examples/checkpoint-task.ts) without starting an agent.

```mermaid
flowchart LR
    desktop["Desktop, browser or paired phone"] --> client["@tome/kit/client"]
    client --> host["Workspace host"]
    desktop --> objects["Live objects over WebSocket or HTTP"]
    objects --> host
    host --> plugins["@tome/kit plugin host"]
    plugins --> registry["Agent extensions"]
    registry --> agent
    host --> agent["Agent runtime"]
    host --> data["Workspace data and credentials"]
    agent --> engine["Execution engine via @tome/core/engine"]
    engine --> store["SQLite via @tome/kit/sqlite"]
    agent --> models["Local or cloud model"]
    agent --> tools["Allowed tools"]
    tools --> project["Files, terminals and connected apps"]
```

### Build a service without an agent

Run [`node examples/live-application.ts`](examples/live-application.ts) after the build. It submits a chapter, queues a word count, and sends the result to a read-only client. The [application guide](packages/kit/docs/live-application.md) shows how to connect a browser, terminal, or another process. You can use the same host with your own application and database.

### Run an agent without an API key

After building the checkout, save this example as `hello.ts` in the repository root and run `node hello.ts`. It uses the real agent loop with a scripted model and prints `Hello from tome.`

```ts
import { createRuntime, defineAgent } from "@tome/agent";
import { contentText, createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";

const provider = fauxProvider();
provider.setResponses([fauxAssistantMessage("Hello from tome.")]);
const models = createModels();
models.setProvider(provider.provider);

const model = provider.getModel();
const agent = defineAgent({
	name: "assistant",
	model: { provider: model.provider, modelId: model.id },
});

const runtime = createRuntime({ models });
try {
	const { answer } = await runtime.run(agent, "Say hello.");
	console.log(contentText(answer?.content ?? []));
} finally {
	await runtime.close();
}
```

This example runs in memory. Choose [an execution engine](docs/engines.md) at runtime creation to save work across restarts. A [durable job](docs/durable-workflows.md) can also run without a model. Use `defineExtension` to [add agent tools and hooks](docs/layout.md#choose-an-extension-point). To add both a service and agent tools to the workspace, use [a workspace plugin](apps/workspace/docs/app-extensions.md#how-the-workspace-runs-plugins).

For a custom job, start with [named checkpoints](docs/durable-workflows.md). Run `node examples/checkpoint-task.ts` to prepare a draft in one process and approve it in another. Run `node examples/plugin-application.ts` to try a standalone app with a plugin and a client.

### Packages

The repository links these packages locally. To use them elsewhere, [install selected packages](docs/install.md#use-packages-in-another-application) from the packed archives. [Choose packages by task](docs/layout.md#choose-the-pieces-for-your-application) or open the [package guide](docs/framework.md#packages) and [runnable examples](examples/README.md).

| Package                                                           | Responsibility                                                                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [`@tome/agent`](packages/agent/README.md)                         | Agent loop, conversations, context compaction, tools, subagents and CLI.                                                             |
| [`@tome/ai`](packages/ai/README.md)                               | Model registry, authentication, streaming, images and classification.                                                                |
| [`@tome/core`](packages/core/README.md)                           | Engine factories, workflows, checkpoints and schedules.                                                                              |
| [`@tome/engine-sqlite`](packages/engine-sqlite/README.md)         | Local durable tasks, signals, timers, leases and recovery.                                                                           |
| [`@tome/engine-postgres`](packages/engine-postgres/README.md)     | PostgreSQL storage, work claims and notifications across hosts.                                                                      |
| [`@tome/engine-cloudflare`](packages/engine-cloudflare/README.md) | Cloudflare Workflows adapter and Durable Object storage helpers.                                                                     |
| [`@tome/browser`](packages/browser/README.md)                     | Worker SQLite with OPFS or IndexedDB.                                                                                                |
| [`@tome/tools`](packages/tools/README.md)                         | File and shell tools, tool search and Code Mode integration.                                                                         |
| [`@tome/evals`](packages/evals/README.md)                         | Graded agent trials, provider comparisons and opt-in live evaluations.                                                               |
| [`@tome/codemode`](packages/codemode/README.md)                   | QuickJS sandbox with registered host functions.                                                                                      |
| [`@tome/images`](packages/images/README.md)                       | Image inspection and resizing for model limits.                                                                                      |
| [`@tome/environments`](packages/environments/README.md)           | Local and SSH file operations, commands and terminal sessions.                                                                       |
| [`@tome/mcp`](packages/mcp/README.md)                             | MCP client over standard I/O or streaming HTTP.                                                                                      |
| [`@tome/kit`](packages/kit/README.md)                             | Live objects, jobs, SQLite, backups, permissions, plugins, and [terminal controls](packages/kit/README.md#run-a-terminal-interface). |
| [`@tome/tables`](packages/tables/README.md)                       | [Typed rows that commit with a conversation](docs/framework.md#save-a-ticket-and-open-a-chat).                                       |
| [`@tome/tunnel`](packages/tunnel/README.md)                       | Optional self-hosted gateway and outbound client.                                                                                    |
| [`@tome/telemetry`](packages/telemetry/README.md)                 | Opt-in spans, metrics and trace propagation.                                                                                         |

## Documentation

| Topic               | Guides and contracts                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Desktop and phone   | [App guide](apps/workspace/docs/README.md) · [Chat, preview and Git](apps/workspace/docs/chat.md) · [Phone](apps/workspace/docs/phone.md)                                |
| Working together    | [Guest sharing](apps/workspace/docs/sharing.md) · [Linked machines](apps/workspace/docs/machines.md) · [Plugins](apps/workspace/docs/app-extensions.md)                  |
| Workspace internals | [HTTP and Node API](apps/workspace/docs/http-api.md) · [App specification](apps/workspace/docs/spec.md) · [Security](apps/workspace/docs/security.md)                    |
| Agent development   | [Framework guide](docs/README.md) · [Run an agent](docs/framework.md#run-an-agent) · [Runtime contract](docs/runtime-contract.md) · [Architecture](docs/architecture.md) |
| Framework contracts | [API reference](docs/api/README.md) · [Framework specification](docs/spec.md) · [Engines](docs/engines.md)                                                               |

## Find your way around the code

| What you want to change                       | Where to start                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Chat, desktop, devices or another app feature | [App code map and feature index](apps/workspace/docs/source-layout.md#feature-index)                                   |
| Agent behavior, tools or durable storage      | [Framework code map](docs/layout.md) · [Imports and package boundaries](docs/layout.md#imports-and-package-boundaries) |
| A new plugin or a running service             | [Choose an extension point](docs/layout.md#choose-an-extension-point)                                                  |
| A fix spanning the app and framework          | [Contributor guide for people and agents](AGENTS.md)                                                                   |

## License

MIT · Version 0.0.1 · [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt)
