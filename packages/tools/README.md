# `@tome/tools`

`@tome/tools` provides optional built-in agent extensions for `@tome/agent`. Install it when your agent needs workspace file and shell tools, BM25 deferred tool search, QuickJS codemode scripting, or automatic tool-output image fitting.

Use a tome workspace or local release tarballs with Node.js `>=22.19.0 <26 || >=26.15.1`. These extensions are optional for an agent, but this package's declared dependencies install together. A subpath narrows the code you import; it does not omit npm dependencies. File and shell tools need an `ExecutionEnv`, codemode uses QuickJS WASM, and image fitting needs an `ImageProcessor`.

## Exports

| Entry point            | Contents                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tome/tools`          | Re-exports all symbols from `./coding`, `./search`, `./codemode`, and `./images`                                                                                                                                                |
| `@tome/tools/coding`   | `CodingTools`, `createCodingTools`, `ReadOnlyTools`, `createReadOnlyTools`, `createFindTool`, `createGrepTool`, `createLsTool`, `createReadTool`, `createWriteTool`, `createEditTool`, `createBashTool`, `createPowerShellTool` |
| `@tome/tools/search`   | `createToolSearchExtension`, `createToolSearchTool`, `rankDocuments`, `TOOL_SEARCH_TOOL_NAME`, `DEFAULT_TOOL_SEARCH_LIMIT`, `ToolSearchToolDetails`                                                                             |
| `@tome/tools/codemode` | `createCodemodeExtension`, `createCodemodeTool`, `CODEMODE_TOOL_NAME`, `CODEMODE_STORE_STATE_NS`, `DEFAULT_CODEMODE_INLINE_BUDGET`, `namespacesOf`                                                                              |
| `@tome/tools/images`   | `createFitImagesExtension`, plus `fitImage` and `fitImages` re-exported from `@tome/images`                                                                                                                                     |

## Inspect files without editing

Use `extensions: [ReadOnlyTools]` for a file review. The agent gets `read`, `ls`, `find` and `grep`. It has no shell, edit or write tool unless you register one separately. [Run the example](../../examples/read-only-agent.ts) to see an allowed search and two denied actions.

- `ls` examines up to 5,000 directory entries and shows up to 200, with directories first. Paths denied by a host policy count toward the traversal limit.
- `find` accepts a name fragment or wildcard. Paths in a pattern start at the selected directory. Results use paths relative to the working directory.
- `grep` matches a case-insensitive regular expression by default. Use `literal: true` to match punctuation literally or `caseSensitive: true` to require the same capitalization. Invalid expressions, suspected nested repetitions and patterns longer than 200 characters become literal searches. Set `glob: "**/*.ts"` to filter paths. Set `contextLines` from 0 to 10 to include nearby lines. Matching lines use `file:line:` and nearby lines use `file-line-`. Only matches count toward `maxResults`. A matching worker stops after one second on a single file. A direct search of a file larger than 1 MiB fails. Folder searches skip large files and report an incomplete search.
- Set `maxResults` to limit returned paths or matching lines. The caps are 250 paths and 200 lines. A search checks up to 5,000 entries or 1,000 text files. A recursive filter such as `**/*.md` also matches a directly selected Markdown file. It skips symbolic links during traversal.

Use `createReadOnlyTools({ resolvePath })` for a host path policy. The callback receives an absolute path, the execution environment and the request context. Return an authorized path or throw to refuse it. The tools check requested paths, alternative spellings and discovered entries. A refused direct request fails. A denied child makes a listing or search incomplete. With a path policy the tools walk directories to a depth of eight. Otherwise they can use a bulk listing when the environment provides one.

`find` and `grep` match ignore patterns using the environment’s path case rules. The `caseSensitive` option on `grep` controls the text search separately. During a scoped walk, both tools honor nested `.gitignore` files and a readable `.git/info/exclude` in the working directory. Starting in a subfolder inherits the rules from the working directory. The walker checks rule files against the same path policy. It skips redirected or unavailable rules and reports an incomplete search if it cannot read them. It rechecks aliases against the resolved filename and reports a partial result if a redirected directory entry leaves the folder being searched. Ignore patterns filter discovery. They do not restrict explicitly requested files. To restrict access, reject those paths in `resolvePath`.

The preset limits which tools the agent can call. Use a restricted execution environment when you need filesystem isolation. A working directory alone allows traversal outside it.

## Usage

Bash and PowerShell return the command’s exit code. If a background process holds an output pipe open, the Node environment can end capture with an `output_detached` warning and `outputDetached: true`. Check the task before rerunning it. The separate `truncated` flag means the displayed output omits its beginning.

Cancellation stops a pending shell launch, including a retry with a different executable. Once the command starts, the execution environment handles cancellation.

Both shell tools request a temporary log when raw output exceeds one third of the byte limit or passes the line limit. One invalid byte can expand to three bytes of UTF-8 text. A log failure can stop the command even when its entire output fits on screen. [Command cancellation and cleanup](../environments/README.md#resource-ownership)

The `read` tool checks the literal filename first. If the file is missing, it tries alternate spellings of the supplied path without changing the working directory. For instance, it can read `README.md` when given `@README.md`. In a path with directories, `@` stays part of the directory name. For example, a missing `@types/global.d.ts` never resolves to `types/global.d.ts`.

If the file size or modification time changes during a read, `read` retries once on the same open file. A second change returns an error. When the first selected line exceeds the 50 KiB preview limit, use the suggested shell command to resume at the next source byte. This works even when the preview replaces invalid UTF-8 with U+FFFD.

The edit tool requires valid UTF-8. It preserves a leading byte order mark and treats a leading `\n` in a match as the entire line break on Windows files. Deleting `b` from `a\rb\nc` preserves both line breaks as `a\r\n\nc`. Both `write` and `edit` use the exact path and reject unpaired Unicode surrogates before writing. The edit tool prepares its display diff and applicable unified patch before writing. If decoding, replacement validation or preparing those details fails, the original bytes stay intact.

Concurrent writes and edits to the same canonical path wait for the earlier operation to settle. This includes differently cased names of a missing file when the environment reports case-insensitive paths. Configure the environment's [path case rules](../environments/README.md#path-case-rules) to match the target filesystem.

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

`CodingTools` registers `read`, `write`, `edit`, and `bash`. When the environment starts with a relative working directory, shell commands and file tools use that same folder. Pass a different `cwd` in the shell’s `prepare` hook to run in another folder. Use `createCodingTools({ images })` to add an image processor to reads, or register individual factories. PowerShell is a separate `createPowerShellTool()` factory. It uses `-NoProfile -NonInteractive -Command`, respects the host execution policy and tries `pwsh` before `powershell`. Set `programs` to an ordered list of executable paths to control which binaries can run. It sets `POWERSHELL_TELEMETRY_OPTOUT=1` before the host’s `prepare` hook. The hook can override that setting. The host must supply the chosen shell. `NodeExecutionEnv` operates with the Node process's permissions; these tools do not create path confinement or a process sandbox.

Set `maxLines` and `maxBytes` on `createReadTool`, `createBashTool` or `createPowerShellTool` to change the preview size. For example, `createCodingTools({ maxLines: 100, maxBytes: 8192 })` returns the beginning of a text file and the end of a command’s output. Both limits must be positive safe integers. The defaults are 2,000 lines and 50 KiB. `createReadOnlyTools` applies these limits to `read`.

`createToolSearchExtension()` exposes deferred tool discovery through `tool_search`. Mark a tool `deferred: true` to make search load it when needed. Tools without that flag remain declared normally. Search the tools available to the current agent by name, purpose or parameter. An exact tool name ranks ahead of a match in another namespace, even for short names such as `it`. Search makes matches available to the next model call. It does not run them.

`createCodemodeExtension()` exposes `codemode`. Removing it from a conversation’s `activeTools` also removes the script instructions from the next model request. Its options include `timeoutMs`, `memoryLimitBytes`, `maxOutputTokens`, `inlineBudget`, custom `globals`, and a `sandbox` instance or factory. Set `inlineBudget: 0` to keep namespace guidance and skip rendering signatures. Scripts can discover tools with `await searchTools("calendar")` and inspect arguments with `await describeTool(name)`. For the built-in sandbox, `getLimits(context)` can return a promise of `{ timeoutMs, memoryLimitBytes }` for each new call. Both must be positive safe integers. The host applies any tighter static limits and saves the resulting deadline and finite heap limit with the script start. Raising a static heap limit leaves interrupted runs at their saved limit. Lowering it can prevent a replay if the VM configuration no longer matches. Supply either `getLimits` or a custom `sandbox`. The built-in defaults are 30 seconds and a 64 MiB heap. Set `timeoutMs: Infinity` for no deadline. A script can request a shorter deadline with `timeout_ms`. Host tool calls still use the agent's gates, cancellation, memos, and tool results. A custom sandbox must implement the codemode contract. tome closes a sandbox created by a factory after each execution. If closing fails, the tool reports a warning and preserves the script result. The caller closes a shared sandbox instance. If you close it during a script, tome cancels pending calls. When the host supplies an abort signal, abort it during shutdown so the script can exit without saving an interrupted result. See [codemode execution and limits](../codemode/README.md).

Use `createCodemodeExtension({ includeDetails: ["publish"] })` to keep a selected tool’s JSON result details in the host transcript under `details.calls[].details`. This lets a UI display a file card after a script finishes. Include `write` and `edit` to retain the successful file path in `details.calls[].details.path` even when the argument preview ends mid-value. Paths inside the execution folder are relative to that folder. The default keeps no nested details. Choose only tools whose metadata is safe to store and display. Script return values are unchanged.

For a short target label, set [`subject` on the tool](../../docs/runtime-contract.md#nested-call-targets). Code Mode records it under `details.calls[].subject` even when `includeDetails` is empty. The built-in write and edit tools identify the requested path. A successful operation’s reported path takes precedence for display. A subject alone never proves that a write succeeded.

`createFitImagesExtension(processor)` fits top-level tool-result images to the selected model. It passes the current tool’s abort signal to the processor so a cancelled batch stops before preparing another image. Nested tool results are handled by their outer tool's result. Construct one processor for reuse; it has no close operation.

## Diagnose a missing tool or failed command

Register the extension when creating the runtime and keep its registration available after a restart. A deferred tool needs search or explicit loading before the model can call it. Tool search includes fields in dictionary values defined by `patternProperties` or `additionalProperties`. It visits each schema object once, even when fields share definitions or form cycles. Check a blocked result for a `beforeTool` gate decision. For shell failures, inspect the tool result, command exit code, and configured environment. Close the runtime before calling `env.cleanup()` so active activities can finish their cleanup.

The tarball includes exact declarations for [coding factories](dist/coding/index.d.ts), [search](dist/search/index.d.ts), [codemode options](dist/codemode/execute-code.d.ts), and [image fitting](dist/images/index.d.ts). The [agent guide](../agent/README.md) describes replay safety and extension registration.

See the [public API by import path](../../docs/api/tools/README.md) for all supported entries and signatures.

## Discover callable tools

A tool can set `namespace: { name, description }` to select its own code-mode namespace. Other tools inherit the extension’s namespace. In a script, `await api("records")` looks up an exact tool name first. Use `await api({ namespace: "records" })` to list the namespace even if a tool has the same name. `await api({ query: "search", namespace: "records", limit: 3 })` returns up to three matching signatures. It uses the same ranking as `searchTools()`. Searches across namespaces include group descriptions and instructions. Within a namespace only tool declarations contribute to the ranking. Both searches default to eight results. An application can use `describeApi(discoveryCatalog(await conversation.agent()), "records")` from `@tome/tools/codemode` to pass these same declarations to a subagent. Discovery prefers an exact namespace. Use the original name when two groups share a script identifier. Ambiguous spellings return no match.

Declare a loading app in the extension’s `namespaces` list with `pending: true`. The script can inspect `await api("mcp__docs")` while it connects and call `await tools.mcp.docs.findReport({})`. A registered `mcp__docs__find_report` also remains available by its flat name. [Registration example](../../docs/building-an-agent.md#call-a-tool-while-an-app-connects)

## Waiting in Code Mode

Await a tool before ending the script if you need its result. A `cancelled` call in `details.calls` can mean the script ended before the nested tool started.

The host checks the call order before dispatch. If the worker loses its lease during startup, it leaves the script available for recovery. A script that supplies its own deadline can shorten the configured timeout. An invalid base64 image leaves a warning in the output and the script can still return other images.

A script can call a tool that waits for a human decision. When all outstanding calls are durably waiting, the journal is saved and the VM reports it has no other work, the runtime can [hand the wait to the engine](../../docs/engines.md#hand-off-a-nested-wait). A sandbox factory lets tome release that VM and start a fresh one after a signal. The script uses the declarations saved on its first run, replays committed results and reattaches to the same nested calls. New calls still go through the active tool registry. The original timeout keeps counting while the VM is closed. Active calls, unresolved host operations and unsupported engines can keep the VM running.

The script can execute again from its first line. Put external effects behind tools with appropriate replay and idempotency controls. The [runtime contract](../../docs/runtime-contract.md#activities-tools-and-replay) describes interrupted tool calls.
