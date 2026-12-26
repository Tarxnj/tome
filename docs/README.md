# tome framework guide

tome can run an agent loop, execute durable background work, and store the application data around that work. The [API reference](api/README.md) lists exports and signatures. The [behavioral specification](spec.md) explains their guarantees.

[First application](framework.md) · [How a turn works](layout.md#follow-one-request) · [Choose an engine](engines.md) · [Find the implementation](layout.md)

For the included app, start with the [desktop tour](../apps/workspace/docs/desktop.md), [build the native window](../apps/workspace/docs/desktop-and-cli.md#tauri-2-desktop-app) or [open the browser workspace](../README.md#install-the-workspace). The rest of this guide covers building applications with the framework.

## Start with a runnable application

1. [Install from a clean clone](install.md#set-up-a-source-checkout). Build the workspace before using `@tome/*` imports.
2. [Run the scripted agent](framework.md#run-an-agent). It needs no provider credentials.
3. [Build a checkpoint task](durable-workflows.md). Stop a Node process while a job waits, then resume it from another process.
4. [Build a persistent agent](building-an-agent.md). Add tools, gates, stable message identities, and UI views.

The scripted agent uses memory. The workflow tutorial uses a persistent engine without an agent or model. The agent guide pairs a persistent conversation store with an engine.

Try the [engine switch](engines.md#verify-an-engine-change) with the same agent on two backends. The [source map](layout.md#where-a-type-is-defined) points to the type that owns each part of the API.

To add a plugin to your own application, [run the standalone service](../examples/plugin-application.ts). For a standalone agent, [register tools and hooks](layout.md#choose-an-extension-point) directly with the runtime. For a workspace feature, the [ticket example](../apps/workspace/examples/plugin-host.ts) shows how the app shares one lookup between a service and an agent tool.

## Follow one request

Suppose you build an invoice review app. Your app accepts two invoices and submits the user's request to a tome **conversation**. An agent **turn** starts. The model can request a **tool** that reads an invoice. A **hook** can ask the user to approve the action. tome records the tool result and reply in the conversation.

If the review needs a specialist, the working **parent task** can start a **child task**. A child is simply a supervised piece of work. It might run ordinary code or use a **subagent**, a separate AI agent with its own conversation. The engine normally waits for owned children before finishing the parent. The record of the conversation survives the task. [Runnable ownership example](../examples/task-owned-conversation.ts)

| tome term             | Where it fits                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Agent and runtime     | The agent describes instructions, model and tools. The runtime brings them together and accepts prompts.                                 |
| Turn and run          | An agent run may include several turns. Each turn handles one model response and any tools it requests. All turns share the same run ID. |
| Fork and compaction   | A fork opens a new conversation from a point in history. Compaction saves a summary of older context so later model calls have room.     |
| Workflow and activity | A workflow decides which recorded step runs next. An activity performs the step’s I/O, such as calling a model.                          |
| Engine and store      | The engine schedules and resumes runs. The store saves conversations, transcripts and application state.                                 |
| Document and table    | A document keeps a typed value in a session, task or conversation. A table holds an application's keyed rows.                            |
| Plugin                | A service that runs in an application host and can also provide an agent extension.                                                      |
| Checkpoint            | The data the engine records for the next phase of a task.                                                                                |
| Extension             | Supplies tools, hooks, wrappers or background jobs that the agent registry can install.                                                  |

## Design an application

Choose an [execution environment](../packages/environments/README.md) to run commands and work with files. For an interactive process that stays open between turns, use [named terminals](../packages/environments/README.md#keep-a-terminal-running). To reach an approved machine from Node, use [remote commands and local forwarding](../packages/environments/README.md#run-a-remote-command).

| Question                                                       | Guide                                                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Which component owns scheduling, history, I/O, and streaming?  | [Architecture](architecture.md)                                                                                                                  |
| Which host, store, and engine fit my application?              | [Engine and host choices](engines.md#choose-a-host-and-storage-model)                                                                            |
| How do I package an engine adapter?                            | [Custom engine contract](engines.md#connect-a-different-durable-engine)                                                                          |
| How do tools, hooks, and the agent loop interact?              | [Agent guide](building-an-agent.md), [hook workflows](durable-hook-work.md), and [source layout](layout.md)                                      |
| Which IDs must remain stable during retries?                   | [Retry identities](runtime-contract.md#retry-identities)                                                                                         |
| How do I commit messages or jobs with application data?        | [Atomic message admission](runtime-contract.md#atomic-message-admission-and-host-state) and [atomic job admission](atomic-workflow-admission.md) |
| How do I save a ticket and its supervised chat together?       | [Task-owned conversations and application tables](task-owned-conversations.md)                                                                   |
| How do I keep typed documents across sessions, forks, or jobs? | [Scoped documents](documents.md)                                                                                                                 |
| How do I resume a read-only UI after disconnect?               | [Committed observations](../packages/agent/docs/observation.md)                                                                                  |
| How do I use JSONL-backed storage?                             | [JSONL database contract](../packages/spine/docs/sqlite-jsonl.md)                                                                                |
| How do I host the runtime in a browser worker?                 | [Browser runtime](../packages/browser/README.md)                                                                                                 |

## Operate and diagnose

[Operations](operations.md) covers inspection, worker ownership, shutdown, cancellation, requeue, backup, and retention. [Troubleshooting](troubleshooting.md) maps observable symptoms to checks and recovery actions. The [runtime contract](runtime-contract.md) distinguishes activity replay, tool replay, run cancellation, engine shutdown, and remote effects.

## Find the reference

- [Behavioral specification](spec.md) indexes the real component contracts and their tests.
- [API reference](api/README.md) indexes exported symbols by package and entry point.
- [Package guides](framework.md#packages) cover installation, subpaths, options, and component ownership.
- [Example coverage](../examples/README.md) links runnable applications to the behavior they exercise.
- [Source map](layout.md#agent-source-by-domain) identifies the implementation for agent turns, tools, compaction, execution, and storage.

Examples and source links refer to this repository. A private bundle contains built package documentation, the executable Node examples, and their runner. After `npm ci`, its README links to the installed framework guide, API index, and example source views. [Installation formats](install.md)
