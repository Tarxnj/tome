import { Worker } from "node:worker_threads";
import type { CodemodeSandboxOptions } from "./sandbox/sandbox-types.ts";
import { loadQuickJSWasm, type CodemodeWasmModule } from "./sandbox/load-wasm.ts";
import {
	CodemodeSandboxBase,
	ignoreShutdownError,
	cancelledChannel,
	observeWasm,
	type VmLauncher,
} from "./vm-execution.ts";
import { errorMessage } from "./errors.ts";
import type { WorkerData } from "./worker-messages.ts";
function launcher(options: CodemodeSandboxOptions, workers?: Set<Promise<void>>): VmLauncher {
	observeWasm(options.wasm);
	return async (data, events) => {
		let wasm: CodemodeWasmModule;
		try {
			wasm = await (options.wasm ?? loadQuickJSWasm());
		} catch (error) {
			throw new Error(`Failed to load QuickJS: ${errorMessage(error)}`);
		}
		if (events.signal?.aborted) return cancelledChannel;
		const interrupt = new SharedArrayBuffer(4),
			release = options.acquireWorker?.();
		const workerData: WorkerData = { ...data, wasm, interrupt };
		let worker: Worker;
		try {
			worker = new Worker(
				options.workerUrl ??
					new URL(
						import.meta.url.endsWith(".ts") ? "./executors/worker.ts" : "./executors/worker.js",
						import.meta.url,
					),
				{
					workerData,
					// An eval or stdin parent can specify an input format. The worker always loads a file.
					...(process.execArgv.some((arg) => arg === "--input-type" || arg.startsWith("--input-type=")) && {
						execArgv: [],
					}),
				},
			);
		} catch (error) {
			release?.();
			throw new Error(`Failed to start worker: ${errorMessage(error)}`);
		}
		// A script result can settle before worker shutdown. Its capacity stays reserved until exit.
		if (release) worker.once("exit", release);
		worker.on("message", (message: unknown) => {
			if (
				typeof message === "object" &&
				message !== null &&
				("watch:import" in message || "watch:require" in message)
			)
				return;
			events.message(message);
		});
		worker.on("error", (error: unknown) =>
			events.failure({
				kind: "sandbox",
				...(error instanceof Error ? { name: error.name } : {}),
				message: errorMessage(error),
			}),
		);
		worker.on("exit", (code) =>
			events.failure({ kind: "sandbox", message: `Worker exited with code ${code} before the script settled` }),
		);
		const stop = async (): Promise<void> => {
			Atomics.store(new Int32Array(interrupt), 0, 1);
			void worker.terminate().catch(ignoreShutdownError);
			if (!workers) worker.unref();
		};
		if (workers || options.onWorkerStarted) {
			const exited = new Promise<void>((resolve) => worker.once("exit", () => resolve()));
			if (workers) {
				workers.add(exited);
				void exited.then(() => workers.delete(exited));
			}
			try {
				options.onWorkerStarted?.(exited);
			} catch (error) {
				void stop();
				throw error;
			}
		}
		return { post: (message) => worker.postMessage(message), stop };
	};
}
export class CodemodeSandbox extends CodemodeSandboxBase {
	readonly #workers: Set<Promise<void>> | undefined;
	constructor(options: CodemodeSandboxOptions = {}) {
		const workers = options.drainOnClose ? new Set<Promise<void>>() : undefined;
		super(options, launcher(options, workers));
		this.#workers = workers;
	}
	override async close() {
		await super.close();
		if (this.#workers) await Promise.all(this.#workers);
	}
}
