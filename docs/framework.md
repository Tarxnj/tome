# Build an application with tome

Choose the smallest set of packages your program needs. The desktop app is one consumer of this framework. You can run your own interface, service or background worker independently.

| Goal                              | Start with                               | Try it                                                             |
| --------------------------------- | ---------------------------------------- | ------------------------------------------------------------------ |
| Chat with a model and call tools  | `@tome/agent` and `@tome/ai`             | [Run an agent offline](#run-an-agent)                              |
| Host a service or connect a UI    | `@tome/kit`                              | [Run a standalone service](#build-an-application-with-plugins)     |
| Run durable jobs without a model  | `@tome/engine-sqlite`                    | [Restart a waiting job](durable-workflows.md)                      |
| Supply an execution engine        | `DurableEngine` from `@tome/core/engine` | [Use an instance or a factory](engines.md#verify-an-engine-change) |
| Save application rows with a chat | `@tome/tables` and a conversation store  | [Save a ticket and open a chat](#save-a-ticket-and-open-a-chat)    |
| Add tools and hooks to an agent   | `defineExtension` from `@tome/agent`     | [Choose an extension point](layout.md#choose-an-extension-point)   |

[Install selected packages](install.md#use-packages-in-another-application) · [Framework guide](README.md) · [API reference](api/README.md) · [Specification](spec.md)

## Save a ticket and open a chat

Take a support desk that turns a customer request into a conversation. [Run the ticket example](../examples/task-owned-conversation.ts) after building the packages.

```sh
node examples/task-owned-conversation.ts
```

1. [kit](../packages/kit/README.md) opens the SQLite connection. A service can also use kit to publish a live ticket list to its clients.
2. [agent](../packages/agent/README.md) opens the conversation store on that connection. [tables](../packages/tables/README.md) defines the ticket fields. The app saves the ticket, the first message and the start of a review task in one transaction. They succeed or roll back together.
3. [core](../packages/core/README.md) defines how a task waits for a signal. The [SQLite engine](../packages/engine-sqlite/README.md) runs the task and records the result after the app signals that the ticket is resolved.

The example uses an in-memory database for a single run. Use a file to keep the records across restarts. For a shared ticket list alone, see [shared state](../examples/shared-state.ts). For a plain agent, [start with a prompt](#run-an-agent).

## What your application supplies

Your application owns its interface, credentials and tool permissions. tome supplies the agent runtime, conversations and execution engine. A web assistant can submit a message to a conversation. A background service can submit a job to the engine directly.

A conversation keeps the messages. A task performs work. A parent task can start a child task for part of the job, such as checking one invoice in a batch. If another AI agent handles that invoice, it is a subagent and can have its own conversation. Most applications can start by sending a prompt. [How one request works](README.md#follow-one-request)

For a chat app, start with an agent, tools and a conversation. tome supplies the built-in workflow that decides which step comes next. An activity performs one step that touches the outside world. Write a custom workflow when your app needs its own sequence, waits or retries. [Follow a request through the code](layout.md#follow-one-request)

An app can use `@tome/agent` and `@tome/ai` directly. To add tools or hooks to an agent, include their extensions in `defineAgent` and pass the agent to `createRuntime({ models, agents: [agent] })`. The [workspace](../apps/workspace/docs/app-extensions.md) adds its own host for services and device connections. Choose the execution engine when creating the runtime. [Choose an extension point](layout.md#choose-an-extension-point) or [find a TypeScript contract](layout.md#where-a-type-is-defined).

## Start from a clone

Use Node.js 26.15.1 LTS for development. The minimum version is 22.19.0. If you use Node 26, install 26.15.1 or later. Run these commands from the repository root.

```sh
npm ci --ignore-scripts
npm run build
npm exec --no -- tome-ai --help
node examples/custom-engine-factory.ts
```

The [engine example](../examples/custom-engine-factory.ts) checks the same agent in memory and on a SQLite wrapper, then opens its saved conversation again. It uses a scripted model and a temporary database. [How to check your own engine](engines.md#verify-an-engine-change)

The workspace links the `@tome/*` packages locally. The build produces the JavaScript and declarations used by their public imports. These instructions do not require the packages to be published to npm. See [installation](install.md) for source, private bundle, and application setup.

## Run an agent

Save this as `hello.ts` in the repository root, then run `node hello.ts`. The scripted provider returns a fixed response, so this example makes no remote model request.

```ts
import { createRuntime, defineAgent } from "@tome/agent";
import { contentText, createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";

const provider = fauxProvider();
provider.setResponses([fauxAssistantMessage("Hello from tome.")]);
const models = createModels();
models.setProvider(provider.provider);

const model = provider.getModel();
const agent = defineAgent({ name: "assistant", model: { provider: model.provider, modelId: model.id } });
const runtime = createRuntime({ models });
try {
	const { answer } = await runtime.run(agent, "Say hello.");
	console.log(contentText(answer?.content ?? []));
} finally {
	await runtime.close();
}
```

The output is `Hello from tome.` The runtime prepares context, calls the model, checks tool permissions, executes the requested tools and records the outcome. [Build an agent with tools and approvals](building-an-agent.md) explains how to use a provider account and persist that loop.

## Keep model lists current

A model registry reads the installed provider data. Call `models.refresh()` for providers that implement live discovery. For bundled lists such as OpenAI and ChatGPT, follow the [catalog update guide](../packages/ai/docs/catalog.md#what-updates-at-runtime) and update the consuming application. An account can have a smaller set of accessible models.

## Check a form or structured reply

Use [`createInputValidator`](../packages/ai/docs/spec.md#read-structured-input-outside-a-tool-call) from `@tome/ai/utils/validation`. Call `check` to test the original value or `read` to get a validated copy. Both use strict checks by default. Enable conversion only for inputs such as forms that intentionally send numbers as text.

## Add a tool

A real provider can request a tool and use its result in the next turn. This example uses a provider account, so configure the provider credentials before running it. The tool returns a fixed forecast. See the [agent guide](building-an-agent.md) for approvals and persistence.

```ts
import { createRuntime, defineAgent, defineTool } from "@tome/agent";
import { Type } from "@tome/ai";
import { builtinModels } from "@tome/ai/providers/all";

const lookupWeather = defineTool({
	name: "lookup_weather",
	description: "Return the forecast for a city.",
	parameters: Type.Object({ city: Type.String() }),
	replay: "safe",
	async execute({ city }) {
		return { output: [{ type: "text", text: `${city}: 21 C and clear` }] };
	},
});
const assistant = defineAgent({
	name: "weather-assistant",
	model: { provider: "anthropic", modelId: "claude-sonnet-4-6" },
	instructions: "Answer concisely.",
	tools: [lookupWeather],
});
const runtime = createRuntime({ models: builtinModels() });
try {
	const result = await runtime.run(assistant, "What is the weather in Toronto?");
	console.log(result.answer);
} finally {
	await runtime.close();
}
```

If a connected app loads its tools after a turn starts, [declare its namespace while it connects](building-an-agent.md#call-a-tool-while-an-app-connects). A nested call can wait for registration and still pass through your approval hooks.

## Run a durable job without an agent

Start with [`defineCheckpointTask`](durable-workflows.md). The [draft example](../examples/checkpoint-task.ts) uses the core engine contract and SQLite. One process prepares the draft and waits for a decision. Another process opens the database and approves it. Use an ordinary workflow with `wf.step()` when you need direct control over replay.

## Share state with a client

Run [the document example](../examples/documents.ts) with `node examples/documents.ts` to save a draft and detect a conflicting edit. Use [resources](../packages/kit/README.md#serve-a-resource) when each read and write needs its own permission check. Both examples run without an agent or model.

Run [the shared state example](../examples/shared-state.ts) with `node examples/shared-state.ts`. It shows one SQLite write reaching a subscribed view and a [second database](../packages/kit/README.md#keep-a-local-copy-in-sqlite) that can catch up after a disconnect. Use [the same store](../packages/kit/README.md#share-state-between-views) from React or a terminal. For remote clients, authorize the view on the host before sending a snapshot or changes.

For an authenticated client on a second process, give it a [live reference](../packages/kit/README.md#share-a-live-object-across-processes) on its own connection. Handle [sign-in and one-time pairing](../packages/kit/README.md#authenticate-an-application) on the host. See [the terminal client](../examples/terminal-notes.ts) for an executable example with IPC and a sandboxed renderer.

## Run a service without an agent

Try [`node examples/live-application.ts`](../examples/live-application.ts) after the build. An editor sends a chapter. A background job saves the word count, and a read-only view updates. The exercise checks access, duplicate submissions, and revocation.

Use `@tome/kit/objects` for a named object with typed methods. Bind it to `PluginHost` when you need to replace or disable a service at runtime. Choose `@tome/kit/jobs` for application work with a request, progress, and a result. Use [durable workflows](durable-workflows.md) for execution that checkpoints individual steps. See [Build an application with live data](../packages/kit/docs/live-application.md).

## Build an application with plugins

Use [`@tome/kit`](../packages/kit/README.md) to run services with typed requests, worker updates and resource grants. A browser can use the same package's `/client` and `/protocol` imports. You supply authentication and choose what each request can do. The [standalone example](../examples/plugin-application.ts) starts a local service and checks its response.

For a [live view](../packages/kit/README.md#connect-a-live-view), choose `@tome/kit/live` and the optional `@tome/kit/react` bindings. Use `@tome/kit/offline` for [conditional drafts](../packages/kit/README.md#save-a-draft-offline). Use [offline conversation copies](../packages/agent/README.md#reconcile-offline-conversation-copies) to preserve independent branches across devices or [authorized live queries](../packages/tables/README.md#read-a-live-page-across-tables) to show joined results. A Node application can [launch a terminal](../packages/kit/README.md#run-a-terminal-interface) without loading React or the workspace.

Use [the terminal task board](../examples/terminal-dashboard.ts) to compose responsive columns, progress, tables, a searchable picker and a confirmation in a single Node process. These [terminal controls](../packages/kit/README.md#run-a-terminal-interface) are independent of the installed desktop app.

## Inspect a running application

Read `await runtime.taskGraph()` for all active tasks, parent links, known waits and agent conversation associations. Use [`watchTaskGraph()`](../packages/agent/docs/observation.md#all-active-tasks) for a live view. For local timings, select what to store with a [span reporter](../packages/telemetry/README.md#record-completed-spans-locally).

From a built checkout, replace `app.sqlite` with your application's SQLite database.

```sh
node packages/agent/bin/tome-store.mjs inspect app.sqlite --json
node packages/ai/bin/tome-ai.mjs list
```

The installed commands are `tome-store inspect` and `tome-ai list`. Inspection opens SQLite read-only and reports conversations, entries, active work, progress checkpoints, engine status counts and schedules. The AI command lists supported sign-in providers. Chat, slash commands and tool selection belong to the application that hosts the runtime. See [operations](operations.md#inspect-before-changing-a-run) for recovery and backup guidance.

## Choose the pieces your application needs

| Goal                                            | Start here                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Extend the tome workspace                       | [Connect an app service to an agent](../apps/workspace/docs/app-extensions.md#how-the-workspace-runs-plugins).                                               |
| Build a voice assistant                         | Use [browser voice calls and audio transcription](building-an-agent.md#accept-spoken-requests), then submit spoken and typed input to the same conversation. |
| Run a short-lived agent                         | `createRuntime({ models })`, which supplies an in-memory engine and conversation store.                                                                      |
| Recover an agent after a process restart        | [Persistent agent](building-an-agent.md), with a persistent conversation store and engine.                                                                   |
| Run durable jobs without agents                 | [Standalone workflow tutorial](durable-workflows.md).                                                                                                        |
| Use a custom or third-party engine              | [Engine contract and factories](engines.md). Every engine implements seven methods. Additional capabilities are explicit.                                    |
| Keep typed application data with jobs           | [Scoped documents](documents.md), [live progress](documents.md#save-progress-less-often) and [atomic job admission](atomic-workflow-admission.md).           |
| Reconnect a UI to committed state               | [Conversation views](runtime-contract.md#conversation-views-and-live-progress) and [document/task observations](../packages/agent/docs/observation.md).      |
| Recover application files on a second host      | Run [the encrypted backup example](../examples/incremental-backup.ts) and define your application's path and access checks.                                  |
| Run an agent in a native mobile app             | [Use a dedicated Expo SQLite connection](mobile.md) for local conversations and durable work.                                                                |
| Host an offline application in a browser worker | [Browser host](../packages/browser/README.md), with its storage, locking, and asset requirements.                                                            |
| Inspect, cancel, retry, or retain work          | [Operations](operations.md) and [troubleshooting](troubleshooting.md).                                                                                       |

For [task-owned conversations](task-owned-conversations.md), use a shared SQLite or PostgreSQL adapter when starting a run and saving application data must commit together. Managed Cloudflare Workflows can also coordinate ownership through a [shared registry](../packages/engine-cloudflare/README.md#own-a-conversation).

tome ships in-process memory, SQLite (`@tome/engine-sqlite`), multi-host PostgreSQL (`@tome/engine-postgres`), and Cloudflare Workflows (`@tome/engine-cloudflare`) execution adapters, plus native cron/interval schedules, durable batched streaming progress, agent-level subagents and parallel task graphs, hot-reloading extensions and blueprints, first-class MCP (`@tome/mcp`), and backup/export/import tooling. Pass an existing engine to the runtime or wrap its construction in `defineEngineFactory()`. [Architecture](architecture.md)

## Packages

| Package                                                            | Purpose                                                                                                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [@tome/kit](../packages/kit/README.md)                             | Shared state, SQLite, change feeds, plugin host, clients, workers and resource permissions.                                                                              |
| [@tome/tables](../packages/tables/README.md)                       | Typed application rows that share commits with conversations, transcripts and task admission. [Guide](task-owned-conversations.md)                                       |
| [@tome/agent](../packages/agent/README.md)                         | Agents, tools, subagents, task graphs, extension and blueprint reloads, conversations, documents, saved streaming progress, archive export/import, and `tome-store` CLI. |
| [@tome/ai](../packages/ai/README.md)                               | Model collections, provider adapters, streaming, authentication, images, and classifiers.                                                                                |
| [@tome/mcp](../packages/mcp/README.md)                             | Model Context Protocol (MCP) client, stdio/Streamable HTTP transports, `tool_search` deferred discovery, and hot-reloading registry manager.                             |
| [@tome/engine-sqlite](../packages/engine-sqlite/README.md)         | Persistent SQLite workflow scheduling, journals, signals, timers, cron schedules, ownership, and worker leases.                                                          |
| [@tome/engine-postgres](../packages/engine-postgres/README.md)     | Multi-host PostgreSQL engine (`FOR UPDATE SKIP LOCKED`, `LISTEN`/`NOTIFY`, cron schedules) and conversation store.                                                       |
| [@tome/engine-cloudflare](../packages/engine-cloudflare/README.md) | Cloudflare Workflows durable engine adapter, entrypoint handler, and Durable Object SQLite/alarm helpers.                                                                |
| [@tome/core](../packages/core/README.md)                           | Engine factories, workflows, activity deadlines, cron schedules and checkpoint tasks.                                                                                    |
| [@tome/tools](../packages/tools/README.md)                         | File, shell, tool-search, codemode, and image-fitting extensions for agents.                                                                                             |
| [@tome/evals](../packages/evals/README.md)                         | Run graded trials and compare agent configurations with paired cases and explicit budgets.                                                                               |
| [@tome/environments](../packages/environments/README.md)           | Host execution interface, local files and commands, named terminals, remote commands and adapter checks.                                                                 |
| [@tome/tunnel](../packages/tunnel/README.md)                       | tome Tunnel, an optional self-hosted gateway and Node.js client for reaching a local service from another device.                                                        |
| [@tome/codemode](../packages/codemode/README.md)                   | QuickJS sandbox with explicitly registered host functions.                                                                                                               |
| [@tome/images](../packages/images/README.md)                       | Image inspection and model-limit resizing with Node and Workers processors.                                                                                              |
| [@tome/browser](../packages/browser/README.md)                     | Browser workers, private SQLite storage, microphone capture and reply playback.                                                                                          |
| [@tome/telemetry](../packages/telemetry/README.md)                 | Explicit spans, metrics, propagation contracts, and in-memory recording.                                                                                                 |

## Verify and explore

```sh
npm run verify
npm run examples
```

Both development and CI use the pinned Biome binary. Run `npm run lint:fix` for safe fixes and `npm run format` to apply the repository format. Run `npm run test:coverage` for statement, branch, function and line coverage.

GitHub runs **Verify packages** on branch pushes, pull requests and manual requests. Pushing a tag alongside a branch starts one run. A tag pushed alone starts none.

Run `npm run review:models -- /tmp/tome-model-review` with a new directory to [review a fresh model catalog](../packages/ai/docs/catalog.md). Scheduled reviews test releases in an isolated checkout. Installed applications retain their pinned versions.

`verify` runs strict Biome linting and formatting (`npm run lint`), builds all packages, checks types, import boundaries, and API reference coverage, and runs the full Vitest suite. `examples` runs the included Node applications in their deterministic local mode, including restart, approval, documents, observations, and supervision. The runner works in a source checkout and in the extracted private bundle. [Example coverage](../examples/README.md) identifies what each program demonstrates.

[Install and verify](install.md) also describes the separate Workers, browser, packed-consumer, and benchmark (`npm run benchmark`) checks. [Source layout](layout.md#agent-source-by-domain) maps runtime behavior to its implementation. Use the [API reference](api/README.md) for exported symbols and the [specification index](spec.md) for behavior and limits.

## Delegate work across machines

[Start a helper with history](task-owned-conversations.md#start-a-helper-with-history) to share a specific part of a conversation. Supply an [SSH execution environment](../packages/environments/README.md#use-a-remote-workspace) when the files and shell live on another machine. The engine and model stay on the host you chose.
