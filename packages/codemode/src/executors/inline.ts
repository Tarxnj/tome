import type { CodemodeSandboxBaseOptions } from "../sandbox/sandbox-types.ts";
import type { CodemodeWasmModule } from "../sandbox/load-wasm.ts";
import { CodemodeSandboxBase, observeWasm, type VmLauncher } from "../vm-execution.ts";
import { errorMessage } from "../errors.ts";
import { startVm } from "../sandbox/vm.ts";
export const DEFAULT_INTERRUPT_BUDGET = 100000;
const INLINE_MAX_STACK_SIZE = 256 * 1024;
export interface InlineCodemodeSandboxOptions extends CodemodeSandboxBaseOptions {
	wasm: CodemodeWasmModule | Promise<CodemodeWasmModule>;
	interruptBudget?: number;
}
export function inlineLauncher(
	wasm: CodemodeWasmModule | Promise<CodemodeWasmModule>,
	interruptBudget = DEFAULT_INTERRUPT_BUDGET,
): VmLauncher {
	observeWasm(wasm);
	return async (data, events) => {
		let module: CodemodeWasmModule;
		try {
			module = await wasm;
		} catch (error) {
			throw new Error(`Failed to load QuickJS: ${errorMessage(error)}`);
		}
		if (events.signal?.aborted) {
			return { post: () => {}, stop: async () => {} };
		}
		let stopped = false,
			decided = false,
			exceeded = false,
			count = 0;
		const vm = await startVm({
			data,
			wasm: module,
			maxStackSize: INLINE_MAX_STACK_SIZE,
			interruptBudget,
			shouldInterrupt: () => {
				if (stopped || decided || exceeded) return true;
				if (!(++count <= interruptBudget)) {
					exceeded = true;
					return true;
				}
				return false;
			},
			post: (message) => {
				const terminal = message.type === "done" || message.type === "crash";
				if (terminal && decided) return;
				if (terminal) decided = true;
				queueMicrotask(() => {
					if (stopped) return;
					if (terminal && exceeded)
						events.failure({
							kind: "timeout",
							message: `Execution exceeded its interrupt budget of ${interruptBudget}`,
						});
					else events.message(message);
				});
			},
		});
		return {
			post: (message) => {
				if (!stopped) vm.deliver(message);
			},
			stop: async () => {
				if (!stopped) {
					stopped = true;
					vm.dispose();
				}
			},
		};
	};
}
export class InlineCodemodeSandbox extends CodemodeSandboxBase {
	constructor(options: InlineCodemodeSandboxOptions) {
		super(options, inlineLauncher(options.wasm, options.interruptBudget));
	}
}
