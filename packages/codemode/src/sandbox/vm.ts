import { Intrinsics, JSException, MAX_STACK_SIZE, QuickJS, type JSValueHandle } from "quickjs-wasi";
import type { CodemodeOutputItem } from "./sandbox-types.ts";
import type { CodemodeWasmModule } from "./load-wasm.ts";
import { PRELUDE_SOURCE } from "./globals.ts";
import { describeError, scriptException } from "../errors.ts";
import { quietOutput } from "./wasi.ts";
import type { HostToWorkerMessage, VmStartData, WorkerToHostMessage } from "../worker-messages.ts";
interface VmSession {
	deliver(message: HostToWorkerMessage): void;
	dispose(): void;
}
interface StartVmOptions {
	data: VmStartData;
	wasm: CodemodeWasmModule;
	maxStackSize?: number;
	interruptBudget?: number;
	post(message: WorkerToHostMessage): void;
	shouldInterrupt(): boolean;
}
function preludeHash(): string {
	let value = 2166136261;
	for (let i = 0; i < PRELUDE_SOURCE.length; i++) value = Math.imul(value ^ PRELUDE_SOURCE.charCodeAt(i), 16777619);
	return (value >>> 0).toString(16).padStart(8, "0");
}
const PRELUDE_HASH = preludeHash();
function isHeapExhaustion(error: JSException): boolean {
	return error.name === "InternalError" && error.message === "out of memory";
}
function randomSource(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let mixed = Math.imul(state ^ (state >>> 15), state | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		return (mixed ^ (mixed >>> 14)) >>> 0;
	};
}
type ExecutionClock = { creating: boolean; startedAt: number; now: number; seed: number };
function clockOutput(clock: ExecutionClock) {
	const random = randomSource(clock.seed ^ 0x9e3779b9);
	return (memory: { readonly buffer: ArrayBufferLike }) => ({
		...quietOutput(memory),
		clock_time_get(id: number, _precision: bigint, pointer: number): number {
			const ticks = clock.creating
				? id === 0
					? BigInt(clock.seed + 1) * 1000n
					: 0n
				: BigInt(Math.round(id === 0 ? clock.now : clock.now - clock.startedAt)) * 1000000n;
			new DataView(memory.buffer).setBigUint64(pointer, ticks, true);
			return 0;
		},
		random_get(pointer: number, length: number): number {
			const bytes = new Uint8Array(memory.buffer, pointer, length);
			for (let i = 0; i < length; i += 4) {
				const value = random();
				for (let k = 0; k < 4 && i + k < length; k++) bytes[i + k] = value >>> (8 * k);
			}
			return 0;
		},
	});
}
function readOptionalString(value?: JSValueHandle) {
	return value && !value.isUndefined ? value.toString() : undefined;
}
function outputItem(format: string, payload: string, mime: JSValueHandle): CodemodeOutputItem {
	if (format === "image") return { type: "image", data: payload, mimeType: mime.toString() };
	const item: CodemodeOutputItem = { type: "text", text: payload };
	if (format === "console") item.console = true;
	return item;
}

export async function startVm(options: StartVmOptions): Promise<VmSession> {
	// Host callbacks run inside QuickJS; launchers must defer replies instead of re-entering this VM.
	const { data, post } = options,
		deterministic = data.deterministic;
	const stackSize = options.maxStackSize ?? MAX_STACK_SIZE;
	const clock: ExecutionClock | undefined = deterministic && {
		creating: true,
		startedAt: deterministic.startedAt,
		now: deterministic.startedAt,
		seed: deterministic.seed >>> 0,
	};
	const vm = await QuickJS.create({
		wasm: options.wasm,
		memoryLimit: data.memoryLimitBytes,
		maxStackSize: stackSize,
		interruptHandler: options.shouldInterrupt,
		...(deterministic ? { timezoneOffset: 0, intrinsics: Intrinsics.ALL & ~Intrinsics.WEAK_REF } : {}),
		wasi: clock ? clockOutput(clock) : quietOutput,
	});
	if (clock) clock.creating = false;
	let disposed = false,
		pendingDispose = false,
		inVm = 0,
		done = false,
		issued = 0,
		processing = 0,
		expected = 1;
	const runInVm = <T>(fn: () => T): T => {
		inVm++;
		try {
			return fn();
		} finally {
			inVm--;
			if (inVm === 0 && pendingDispose) {
				pendingDispose = false;
				vm.dispose();
			}
		}
	};
	const queued = new Map<number, HostToWorkerMessage>();
	let api: JSValueHandle, settle: JSValueHandle, stalled: JSValueHandle;
	const native = vm._getExports();
	const crash = (error: unknown): void => {
		done = true;
		post({ type: "crash", message: describeError(error) });
	};
	const failScript = (error: unknown): void => {
		if (!(error instanceof JSException)) {
			crash(error);
			return;
		}
		done = true;
		let serialized: string;
		let during: { seq: number; issued: number } | undefined;
		try {
			serialized = scriptException(error);
			if (deterministic && isHeapExhaustion(error)) during = { seq: processing, issued };
		} finally {
			if (!disposed) error.dispose();
		}
		post({
			type: "done",
			ok: false,
			error: serialized,
			...(during === undefined ? {} : { during }),
		});
	};
	const drain = (): void => {
		let jobs = 0;
		while (!disposed && !done && native.qjs_is_job_pending()) {
			if (native.qjs_execute_pending_job() < 0) {
				// Heap exhaustion can escape the guest's catch handlers while promise jobs run.
				const error = new JSException(vm.getException());
				if (isHeapExhaustion(error)) {
					failScript(error);
					return;
				}
				error.dispose();
				throw new Error("Promise job failed");
			}
			if (++jobs % 50 === 0 && options.shouldInterrupt()) throw new Error("Execution interrupted");
		}
		if (!disposed && !done) vm.callFunction(stalled, api).dispose();
	};
	const writeOptionalString = (value: string | undefined) =>
		value === undefined ? vm.undefined : vm.newString(value);
	const apply = ({ id, ok, payload, properties }: HostToWorkerMessage): void => {
		runInVm(() => {
			vm.withScope(() => {
				const result = writeOptionalString(payload);
				const metadata = writeOptionalString(properties);
				vm.callFunction(settle, api, vm.newNumber(id), ok ? vm.true : vm.false, result, metadata);
			});
			drain();
		});
	};
	const session: VmSession = {
		dispose() {
			if (!disposed) {
				disposed = true;
				if (inVm > 0) pendingDispose = true;
				else vm.dispose();
			}
		},
		deliver(message) {
			if (disposed || done) return;
			try {
				if (!clock) {
					apply(message);
					return;
				}
				const seq = message.seq;
				if (seq === undefined || !Number.isInteger(seq) || seq < expected || queued.has(seq))
					throw new Error(`Result ${message.id} has sequence number ${seq}, expected ${expected} or later, once`);
				queued.set(seq, message);
				// Replay follows recorded delivery order, even when the transport returns replies out of order.
				for (let ready = queued.get(expected); ready !== undefined; ready = queued.get(expected)) {
					queued.delete(expected);
					if (ready.now !== undefined && Number.isFinite(ready.now)) clock.now = Math.max(clock.now, ready.now);
					processing = expected;
					apply(ready);
					if (disposed) return;
					post({ type: "idle", seq: expected, issued });
					expected++;
					if (done) return;
				}
			} catch (error) {
				if (!disposed) failScript(error);
			}
		},
	};
	try {
		const bridge = vm.newFunction("bridge", (opcode, key, body, extra) => {
			const op = opcode.toString();
			if (op === "output") {
				post({ type: "output", item: outputItem(key.toString(), body.toString(), extra) });
			} else if (op === "done") {
				done = true;
				const result: WorkerToHostMessage = key.toBoolean()
					? { type: "done", ok: true, writes: extra.toString(), value: readOptionalString(body) }
					: { type: "done", ok: false, error: body.toString() };
				if (deterministic) result.during = { seq: processing, issued };
				post(result);
			} else if (op === "call" || op === "global") {
				const target = op === "global" ? "global" : "tool";
				const id = key.toNumber();
				const name = body.toString();
				const args = readOptionalString(extra);
				issued++;
				post({ type: "call", target, id, name, args });
			}
			return vm.undefined;
		});
		api = vm.withScope((scope) =>
			scope.escape(
				vm.callFunction(
					vm.evalCode(PRELUDE_SOURCE, "codemode-prelude.js"),
					vm.undefined,
					bridge,
					vm.newString(JSON.stringify(data.tools)),
					vm.newString(JSON.stringify(data.globals)),
					vm.newString(JSON.stringify(data.store)),
					vm.newString(JSON.stringify(data.pendingNamespaces ?? [])),
				),
			),
		);
		settle = api.getProp("settle");
		stalled = api.getProp("stalled");
		const run = api.getProp("run");
		if (deterministic)
			post({
				type: "started",
				fingerprint: `quickjs-wasi ${vm.versions["quickjs-wasi"]}, quickjs ${vm.versions.quickjs}, prelude ${PRELUDE_HASH}, deterministic 1, stack ${stackSize}, heap ${data.memoryLimitBytes ?? "none"}, budget ${options.interruptBudget ?? "none"}`,
			});
		try {
			const ran = runInVm(() => {
				// QuickJS's native AsyncFunction also concatenates into a wrapper string, so parse-check alternate delimiters before evalCode.
				const arrowSource = `(async () => {${data.code}\n})`;
				let arrowCompiled = true;
				try {
					vm.compile(arrowSource, "codemode.js");
				} catch {
					// evalCode below reports the original script's syntax error.
					arrowCompiled = false;
				}
				if (arrowCompiled) {
					for (const wrapper of [
						`async function __codemode__() {${data.code}\n}`,
						`({ async __codemode__() {${data.code}\n} })`,
					]) {
						try {
							vm.compile(wrapper, "codemode.js");
						} catch (error) {
							done = true;
							const raw = error instanceof Error ? error.message : String(error);
							const message =
								raw.replace(/^Compilation error:\s*(?:SyntaxError:\s*)?/i, "") || "Invalid script syntax";
							post({
								type: "done",
								ok: false,
								error: scriptException({ name: "SyntaxError", message }),
								...(deterministic ? { during: { seq: processing, issued } } : {}),
							});
							return false;
						}
					}
				}
				const script = vm.evalCode(arrowSource, "codemode.js");
				try {
					vm.callFunction(run, api, script).dispose();
				} finally {
					script.dispose();
				}
				drain();
				return true;
			});
			if (ran && !disposed && deterministic) post({ type: "idle", seq: 0, issued });
		} catch (error) {
			if (!disposed) failScript(error);
		}
	} catch (error) {
		crash(error);
	}
	return session;
}
