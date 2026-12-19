# `@tome/tools`

`@tome/tools` provides optional built-in agent extensions for `@tome/agent`. Install it when your agent needs workspace file and shell tools, BM25 deferred tool search, QuickJS codemode scripting, or automatic tool-output image fitting.

Use a tome workspace or local release tarballs with Node.js `>=22.19.0 <26 || >=26.15.1`. These extensions are optional for an agent, but this package's declared dependencies install together. A subpath narrows the code you import; it does not omit npm dependencies. File and shell tools need an `ExecutionEnv`, codemode uses QuickJS WASM, and image fitting needs an `ImageProcessor`.

## Exports

| Entry point            | Contents                                                                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tome/tools`          | Re-exports all symbols from `./coding`, `./search`, `./codemode`, and `./images`                                                                    |
| `@tome/tools/coding`   | `CodingTools`, `createCodingTools`, `createReadTool`, `createWriteTool`, `createEditTool`, `createBashTool`, `createPowerShellTool`                 |
| `@tome/tools/search`   | `createToolSearchExtension`, `createToolSearchTool`, `rankDocuments`, `TOOL_SEARCH_TOOL_NAME`, `DEFAULT_TOOL_SEARCH_LIMIT`, `ToolSearchToolDetails` |
| `@tome/tools/codemode` | `createCodemodeExtension`, `createCodemodeTool`, `CODEMODE_TOOL_NAME`, `CODEMODE_STORE_STATE_NS`, `DEFAULT_CODEMODE_INLINE_BUDGET`, `namespacesOf`  |
| `@tome/tools/images`   | `createFitImagesExtension`, plus `fitImage` and `fitImages` re-exported from `@tome/images`                                                         |

## Usage

The read tool checks the literal filename first. It can also read `README.md` when given `@README.md`. In a path with directories, `@` stays part of the directory name. For example, a missing `@types/global.d.ts` never resolves to `types/global.d.ts`.

```ts
import { createRuntime } from "@tome/agent";
import { builtinModels } from "@tome/ai/providers/all";
import { NodeExecutionEnv } from "@tome/environments";
import { createNodePhotonImages } from "@tome/images/node";
import { CodingTools, createCodemodeExtension, createFitImagesExtension, createToolSearchExtension } from "@tome/tools";

const env = new NodeExecutionEnv({ cwd: process.cwd() });
const images = await createNodePhotonImages();

const runtime = createRuntime({
	models: builtinModels(),
	env,
	extensions: [CodingTools, createToolSearchExtension(), createCodemodeExtension(), createFitImagesExtension(images)],
});
try {
	// Create conversations and run your registered agents here.
} finally {
	await runtime.close();
	await env.cleanup();
}
```

The model collection above needs provider credentials before a real request. For a credential-free runnable flow, use the [local coding example](../../examples/local-coding-agent.ts). The [example catalog](../../examples/README.md) also covers deferred search, codemode, tool gates, and image fitting.

## Choose and configure an extension

`CodingTools` registers `read`, `write`, `edit`, and `bash`. Use `createCodingTools({ images })` to add an image processor to reads, or register individual factories. PowerShell is a separate `createPowerShellTool()` factory. It sets `POWERSHELL_TELEMETRY_OPTOUT=1` before the host’s `prepare` hook. The hook can override that setting. The host must supply the chosen shell. `NodeExecutionEnv` operates with the Node process's permissions; these tools do not create path confinement or a process sandbox.

`createToolSearchExtension()` exposes deferred tool discovery through `tool_search`. Mark a tool `deferred: true` to make search load it when needed. Tools without that flag remain declared normally.

`createCodemodeExtension()` exposes `codemode`. Removing it from a conversation’s `activeTools` also removes the script instructions from the next model request. Its options include `timeoutMs`, `memoryLimitBytes`, `maxOutputTokens`, `inlineBudget`, custom `globals`, and a `sandbox` instance or factory. Host tool calls still use the agent's gates, cancellation, memos, and tool results. A custom sandbox must implement the codemode contract. tome closes a sandbox created by a factory after each execution. If closing fails, the tool reports a warning and preserves the script result. The caller closes a shared sandbox instance. See [codemode execution and limits](../codemode/README.md).

Use `createCodemodeExtension({ includeDetails: ["publish"] })` to keep a selected tool’s JSON result details in the host transcript under `details.calls[].details`. This lets a UI display a file card after a script finishes. Include `write` and `edit` to retain the successful file path in `details.calls[].details.path` even when the argument preview ends mid-value. Paths inside the execution folder are relative to that folder. The default keeps no nested details. Choose only tools whose metadata is safe to store and display. Script return values are unchanged.

For a short target label, set [`subject` on the tool](../../docs/runtime-contract.md#nested-call-targets). Code Mode records it under `details.calls[].subject` even when `includeDetails` is empty. The built-in write and edit tools identify the requested path. A successful operation’s reported path takes precedence for display. A subject alone never proves that a write succeeded.

`createFitImagesExtension(processor)` fits top-level tool-result images to the selected model. Nested tool results are handled by their outer tool's result. Construct one processor for reuse; it has no close operation.

## Diagnose a missing tool or failed command

Register the extension when creating the runtime and keep its registration available after a restart. A deferred tool needs search or explicit loading before the model can call it. Check a blocked result for a `beforeTool` gate decision. For shell failures, inspect the tool result, command exit code, and configured environment. Close the runtime before calling `env.cleanup()` so active activities can finish their cleanup.

The tarball includes exact declarations for [coding factories](dist/coding/index.d.ts), [search](dist/search/index.d.ts), [codemode options](dist/codemode/execute-code.d.ts), and [image fitting](dist/images/index.d.ts). The [agent guide](../agent/README.md) describes replay safety and extension registration.

See the [public API by import path](../../docs/api/tools/README.md) for all supported entries and signatures.

## Discover callable tools

A tool can set `namespace: { name, description }` to select its own code-mode namespace. Other tools inherit the extension’s namespace. In a script, `await api("records")` lists a namespace and `await api({ query: "search", namespace: "records" })` searches its declarations. An application can use `describeApi(discoveryCatalog(await conversation.agent()), "records")` from `@tome/tools/codemode` to pass these same declarations to a subagent. Every lookup uses the current agent’s callable tools.

Declare a loading app in the extension’s `namespaces` list with `pending: true`. The script can inspect `await api("mcp__docs")` while it connects and call `await tools.mcp.docs.findReport({})`. A registered `mcp__docs__find_report` also remains available by its flat name. [Registration example](../../docs/building-an-agent.md#call-a-tool-while-an-app-connects)

## Waiting in Code Mode

A script can call a tool that waits for a human decision. When all outstanding calls are durably waiting, the journal is saved and the VM reports it has no other work, the runtime can [hand the wait to the engine](../../docs/engines.md#hand-off-a-nested-wait). A sandbox factory lets tome release that VM and start a fresh one after a signal. The script replays committed results and reattaches to the same nested calls. The original timeout keeps counting while the VM is closed. Active calls, unresolved host operations and unsupported engines can keep the VM running.

The script can execute again from its first line. Put external effects behind tools with appropriate replay and idempotency controls. The [runtime contract](../../docs/runtime-contract.md#activities-tools-and-replay) describes interrupted tool calls.
