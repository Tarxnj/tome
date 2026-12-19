# Run the tome examples

These programs use tome's public package imports. Run them from a source checkout with Node.js `>=22.19.0 <26 || >=26.15.1` after installing dependencies and building the packages:

```sh
npm ci --ignore-scripts
npm run build
npm run examples
```

`npm run examples` discovers every top-level `.ts` example, gives each program a 30-second limit, and runs the HTTP example with `--smoke`. It clears the optional live-provider key for its child processes, so the full runner uses scripted providers even when the developer shell has credentials. A passing run prints one `PASS` line per program and a final count. Run an individual command below to see its output. The examples create and clean up temporary data unless described otherwise.

For direct `node` commands, unset `ANTHROPIC_API_KEY` to keep the model examples deterministic and credential-free. `local-coding-agent.ts` and `http-sse-server.ts` use a real Anthropic request when invoked directly with that variable present. Other examples use scripted providers or standalone workflows. Scripted responses demonstrate the runtime behavior; they do not measure a remote model's quality or availability.

## Choose a program

| Goal                                                  | Command                                                                          | Expected result                                                                                              |
| ----------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Read a workspace file through an agent tool           | [`node examples/local-coding-agent.ts`](local-coding-agent.ts)                   | A completed submission and an answer containing `Hello from tome.` in the scripted case.                     |
| Resume a parked agent with SQLite                     | [`node examples/durable-sqlite-agent.ts`](durable-sqlite-agent.ts)               | A completed run after close and reopen, with the already committed charge executed once.                     |
| Resume a draft after a process exits                  | [`node examples/checkpoint-task.ts`](checkpoint-task.ts)                         | The second process approves the draft saved by the first.                                                    |
| Host a plugin in a separate application               | [`node examples/plugin-application.ts`](plugin-application.ts)                   | A client checks a local route, then the host closes.                                                         |
| Run custom jobs alongside conversations               | [`node examples/background-workflow.ts`](background-workflow.ts)                 | A resumed approval workflow completes; reservation and shipping effects each run once.                       |
| Block a tool and approve another                      | [`node examples/hooks-and-approvals.ts`](hooks-and-approvals.ts)                 | Zero database deletions and one approved deployment, with wrapper and hook output.                           |
| Search deferred tools, execute code, and fit an image | [`node examples/tools-search-codemode.ts`](tools-search-codemode.ts)             | A codemode result with `totalCents: 3700` and an image resized from 20 by 10 to 10 by 5 pixels.              |
| Apply steering, follow-ups, state forks, and reset    | [`node examples/steer-and-fork.ts`](steer-and-fork.ts)                           | Three ordered model turns, distinct fork-policy values, and four messages after branch reset.                |
| Compact history and merge transcript pages            | [`node examples/compaction-and-usage.ts`](compaction-and-usage.ts)               | A committed compaction, no duplicate merged entries, and model usage totals.                                 |
| Run parallel agent children                           | [`node examples/parallel-subagents.ts`](parallel-subagents.ts)                   | A completed parent and a combined report with billing and authentication findings.                           |
| Build a custom engine factory                         | [`node examples/custom-engine-factory.ts`](custom-engine-factory.ts)             | The same agent runs in memory and through a SQLite wrapper. A new runtime opens the saved conversation.      |
| Reconcile a repeated external activity                | [`node examples/custom-activity-idempotency.ts`](custom-activity-idempotency.ts) | Assertions pass for durable idempotency keys and explicit interrupted outcomes across reopen.                |
| Create, read, and retire scoped documents             | [`node examples/scoped-documents.ts`](scoped-documents.ts)                       | Conversation document history is readable at an entry sequence and a task document retires after completion. |
| Admit a review document and workflow atomically       | [`node examples/document-review.ts`](document-review.ts)                         | `Release v1 completed after its approval was recorded.`                                                      |
| Drain owned children before completing a parent       | [`node examples/supervised-workflow.ts`](supervised-workflow.ts)                 | The parent remains active until its owned child finishes; its abandoned child stays independent.             |
| Observe committed documents and task trees            | [`node examples/committed-views.ts`](committed-views.ts)                         | Separate read-only viewers resume a continuous cursor and see task-document retirement.                      |
| Exercise HTTP, SSE, and snapshot reconnect            | [`node examples/http-sse-server.ts --smoke`](http-sse-server.ts)                 | A loopback server receives `run_end`, reads a snapshot, and exits.                                           |

The SQLite examples use the Node adapter and create their own temporary databases. The durable agent and background-workflow programs close and reopen components within one program. Dedicated crash tests and browser acceptance cover abrupt process or worker termination separately.

## Keep the HTTP server running

Run `node examples/http-sse-server.ts` without `--smoke` to listen on `127.0.0.1:3000`. Set `PORT` to change the port. The program exposes conversation creation, submission, snapshots, and SSE events. It is a development example with process-local memory by default. Add application authentication, persistence, and deployment ownership before using it as a service. The [agent guide](../docs/building-an-agent.md) describes the request flow.

## Run platform-specific acceptance

| Host                      | Command from the repository root       | Prerequisites and observed behavior                                                                                                                                                                                                                                                                                                         |
| ------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare Workers        | `npm run test:workers` after the build | Local workerd exercises the packaged codemode session and sandbox Worker binding, Durable Object SQLite reopen, Durable Object host alarm scheduling, and Photon resize. No Cloudflare account is required. The [Cloudflare example guide](../packages/codemode/examples/cloudflare/README.md) also gives Wrangler commands for manual use. |
| Browser worker with OPFS  | `npm run test:browser`                 | Chromium, ChromeDriver, and Python 3 must be available. The fixture packs and installs tome, then exercises worker ownership, transactions, cancellation, offline reopen, parked tools, documents, and task trees. See the [browser guide](../packages/browser/README.md) for the host requirements and limits.                             |
| Installed private release | `npm run verify:packages`              | Builds a local release when needed, installs its tarballs in a separate consumer, and checks exports, declarations, runtime execution, and Worker adapters. This command does not publish to npm.                                                                                                                                           |

## Use examples with an installed release

The complete extracted release bundle includes an `examples/` directory and its own `npm run examples` command. From that bundle, run `npm ci --ignore-scripts`, then `npm run examples`; no source build is required. Individual npm packages do not install the top-level runner as a command. The codemode tarball separately includes its `examples/cloudflare/` directory.

Each package README links to its installed declarations, package contracts where present, and [the public API reference](../docs/api/README.md). The [installation guide](../docs/install.md) explains source builds and local release bundles.

## Application tables and owned conversations

[Task-owned conversation](task-owned-conversation.ts) runs a support ticket with one transaction for its task, transcript and typed application row. It verifies the shared sequence and historical owner with SQLite.
