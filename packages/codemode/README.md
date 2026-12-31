# Code Mode

Run JavaScript in a fresh QuickJS WebAssembly VM. Scripts call registered host functions and produce JSON, text, or images. They cannot access the host filesystem, network, process, module loader, or timers directly.

## Install and choose an entry

Use a tome workspace or the local release tarball. The Node sandbox requires Node.js `>=22.19.0 <26 || >=26.15.1` and installs `quickjs-wasi` as a regular dependency. It has no optional npm dependencies. It does not require `@tome/agent`. To expose it as an agent tool, use `@tome/tools/codemode`.

| Entry point                   | Use                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| `@tome/codemode`              | Node worker sandbox and shared execution, source, and declaration APIs.                         |
| `@tome/codemode/portable`     | Inline and remote executors without the Node worker launcher. Supply WASM or a remote executor. |
| `@tome/codemode/source`       | Parse the optional first-line source options directive.                                         |
| `@tome/codemode/declarations` | Render tool signatures and schemas for model instructions.                                      |
| `@tome/codemode/cloudflare`   | Cloudflare Durable Object executor and bundled QuickJS WASM module.                             |
| `@tome/codemode/worker`       | Node worker entry module for bundled applications that provide `workerUrl`.                     |

`tools` and `console` are globals, so a script can declare a local `const tools` or `let console`. The original bindings remain available through `globalThis.tools` and `globalThis.console`.

## Run a script

```ts
import { CodemodeSandbox } from "@tome/codemode";

const sandbox = new CodemodeSandbox({
	tools: [{ name: "add", execute: (value) => Number(value) + 1 }],
});
try {
	const result = await sandbox.execute("text('ready'); return await tools.add(4)");
	if (!result.ok) throw new Error(result.error.message);
	console.log(result.value, result.output[0]);
} finally {
	await sandbox.close();
}
```

```text
5 { type: 'text', text: 'ready' }
```

Tool arguments and results cross the VM boundary as JSON. Validate arguments in your host functions. Script failures return `{ ok: false, error }`. After `close()`, `execute()` rejects and `start()` throws.

A tool named `mcp__team__get_file` can be called as `tools.mcp.team.getFile()`. The flat name still appears in `ALL_TOOLS`. Ambiguous spellings require an exact name. Standalone hosts can provide `pendingNamespaces` and `executePending` on `execute()` for tools that are still loading. The handler receives the member, arguments, namespace and abort signal. The host controls its own lookup and authorization.

The script environment contributes to the replay fingerprint. Finish interrupted scripts on their original worker build before upgrading the sandbox. A changed fingerprint can prevent an interrupted execution from resuming.

## Keep small values between runs

The caller owns persistence. Pass the current snapshot and apply writes only after success.

```ts
import { CodemodeSandbox } from "@tome/codemode";

let saved: Record<string, unknown> = { runs: 2 };
const sandbox = new CodemodeSandbox();
try {
	const result = await sandbox.execute('store("runs", load("runs") + 1)', { store: saved });
	if (!result.ok) throw new Error(result.error.message);
	for (const key of result.storeWrites.delete) delete saved[key];
	saved = { ...saved, ...result.storeWrites.set };
	console.log(saved.runs);
} finally {
	await sandbox.close();
}
```

```text
3
```

Scripts also have `ALL_TOOLS`, `console`, `image()` and `exit()`. Globals expose functions outside `tools`. Declaration helpers describe these functions to a model; they do not validate values.

## Choose an execution host

| Class                   | Import                    | Execution location                             |
| ----------------------- | ------------------------- | ---------------------------------------------- |
| `CodemodeSandbox`       | `@tome/codemode`          | One Node worker thread per run                 |
| `InlineCodemodeSandbox` | `@tome/codemode/portable` | Calling thread; provide a compiled WASM module |
| `RemoteCodemodeSandbox` | `@tome/codemode/portable` | Remote executor; tools stay in the caller      |

The [Cloudflare example](examples/cloudflare/README.md) runs the VM in a separate Worker. The `/cloudflare` entry supplies a deployable Durable Object and a compiled QuickJS module.

`execute()` and `start()` default to a 30-second deadline and a 64 MiB heap limit. Call `codemodeLimits(options)` to validate and resolve these defaults before starting a VM. A timeout must be positive and a heap limit must be a positive safe integer. Either accepts `Infinity` to disable that limit. A remote host can still impose its own limits. Cancellation settles the caller's result and requests shutdown. A worker may still be exiting. Use `acquireWorker()` and `onWorkerStarted(exited)` to track actual capacity. Inline computation blocks its thread until it yields or exhausts its interrupt budget.

Set constructor `tools`, `globals`, `timeoutMs`, and `memoryLimitBytes` for defaults. Per-call `execute(source, { signal, timeoutMs, store })` can set cancellation, deadline, and a store snapshot. Always await `close()` when the sandbox is no longer needed. On Node, pass `drainOnClose: true` to the constructor to make `close()` wait for every worker to exit. A new VM runs each script. Only supplied host functions and store snapshots connect executions.

The optional source directive is `// @options: {"timeout_ms": 1000, "max_output_tokens": 500}` on the first line. `parseCodemodeSource()` returns parsed options and code. The caller applies the options; the parser does not execute or limit a script. Malformed directives throw `CodemodeSourceError`.

A remote exchange accepts at most one tool or global call per batch. Send the final result or failure at the end of a separate batch, optionally after buffered output. The remote service delivers pending output in order. A rejected output exchange or a stop reply suppresses queued batches, unsent calls and the final result. The host checks the entire batch before dispatching a call. Invalid targets, malformed messages and duplicate pending calls end the run with a sandbox error.

## Replay a recorded execution

```ts
import { CodemodeSandbox, type CodemodeRun } from "@tome/codemode";

const sandbox = new CodemodeSandbox();
try {
	let run: CodemodeRun;
	run = sandbox.start("return [Date.now(), await tools.read()]", {
		startedAt: 1000,
		seed: 7,
		tools: [{ name: "read" }],
		onCall(call) {
			queueMicrotask(() => run.deliver(1, 1010, call.id, { ok: true, value: "saved" }));
		},
	});
	const result = await run.result;
	if (!result.ok) throw new Error(result.error.message);
	console.log(JSON.stringify(result.value));
} finally {
	await sandbox.close();
}
```

```text
[1000,"saved"]
```

`start()` reports tool and global calls to `onCall` in issue order, even if the script exits without awaiting the replies. Only tool calls appear in `result.calls`. Pending tools have status `cancelled` when the script ends. Cancellation cannot undo a host action that already ran.

`start()` fixes time, randomness, timezone and result order. Store the `onStarted` fingerprint with a recording and reject incompatible fingerprints before replay. The application persists calls and decides how to recover external actions.

See the [specification](docs/spec.md) for the full contract, limits, source directives and declaration helpers.

If execution fails, inspect `result.error.kind` for `script`, `timeout`, `aborted`, or `sandbox`. Host function arguments arrive as `unknown`; validate them before performing external effects. A VM deadline does not roll back a host function that already ran. If a bundler cannot locate a Node worker, pass `workerUrl`; if a Worker cannot import WASM, use the Cloudflare entry or provide a compiled module to the portable executor.

[API reference](docs/api.md)

See the [public API by import path](../../docs/api/codemode/README.md) for all supported entries and signatures.
