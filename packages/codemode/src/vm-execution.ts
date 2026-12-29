import { toCodemodeIdentifier, validateCodemodeToolNames } from "./identifier.ts";
import { errorMessage } from "./errors.ts";
import { isRecord } from "./is-record.ts";
import type * as T from "./sandbox/sandbox-types.ts";
import {
	isWorkerToHostMessage,
	type HostToWorkerMessage,
	type VmStartData,
	type WorkerToHostMessage,
} from "./worker-messages.ts";

interface VmEvents {
	readonly signal?: AbortSignal;
	message(message: unknown): void;
	failure(error: T.CodemodeError): void;
}
export interface VmChannel {
	post(message: HostToWorkerMessage): void;
	stop(): Promise<void>;
}
// A reply can arrive after cancellation but before the asynchronous launcher returns.
export const cancelledChannel: VmChannel = Object.freeze({ post: () => {}, stop: async () => {} });
export type VmLauncher = (data: VmStartData, events: VmEvents) => VmChannel | Promise<VmChannel>;
export function observeWasm(wasm: T.CodemodeSandboxOptions["wasm"]): void {
	// A cancelled first call skips launch. Later launches still await the original promise.
	if (wasm instanceof Promise) void wasm.catch(() => undefined);
}
export function ignoreShutdownError(): undefined {
	return undefined;
}
class BridgeError extends Error {}
function decode(text: string, subject: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new BridgeError(`Could not decode ${subject}. The payload is not valid JSON`);
	}
}
function encodeResult(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	const json = JSON.stringify(value);
	if (json === undefined) throw new TypeError("Host result is not JSON-serializable");
	return json;
}
function writes(text: string): T.CodemodeStoreWrites {
	const decoded = decode(text, "store writes");
	if (!Array.isArray(decoded)) throw new BridgeError("store writes are not an array");
	const result: T.CodemodeStoreWrites = { set: {}, delete: [] };
	for (const row of decoded) {
		if (
			!Array.isArray(row) ||
			typeof row[0] !== "string" ||
			!(row.length === 1 || (row.length === 2 && typeof row[1] === "string"))
		)
			throw new BridgeError("store writes contain a malformed entry");
		if (row.length === 1) result.delete.push(row[0]);
		else
			Object.defineProperty(result.set, row[0], {
				value: decode(row[1], `store value for ${JSON.stringify(row[0])}`),
				enumerable: true,
				configurable: true,
				writable: true,
			});
	}
	return result;
}
function scriptError(text: string): T.CodemodeError {
	const data = decode(text, "script error");
	if (!isRecord(data)) throw new BridgeError("script error is not an object");
	const { name, message, stack } = data;
	if (
		typeof message !== "string" ||
		(name !== undefined && typeof name !== "string") ||
		(stack !== undefined && typeof stack !== "string")
	)
		throw new BridgeError("script error is malformed");
	return {
		kind: "script",
		message,
		...(name === undefined ? {} : { name }),
		...(stack === undefined ? {} : { stack }),
	};
}
const reserved = new Set([
	"tools",
	"ALL_TOOLS",
	"console",
	"text",
	"image",
	"exit",
	"globalThis",
	"store",
	"load",
	"Object",
	"Function",
	"Array",
	"Number",
	"Boolean",
	"String",
	"Symbol",
	"BigInt",
	"Math",
	"Date",
	"RegExp",
	"Error",
	"EvalError",
	"RangeError",
	"ReferenceError",
	"SyntaxError",
	"TypeError",
	"URIError",
	"AggregateError",
	"SuppressedError",
	"JSON",
	"Promise",
	"Proxy",
	"Reflect",
	"Map",
	"Set",
	"WeakMap",
	"WeakSet",
	"WeakRef",
	"FinalizationRegistry",
	"ArrayBuffer",
	"SharedArrayBuffer",
	"DataView",
	"Int8Array",
	"Uint8Array",
	"Uint8ClampedArray",
	"Int16Array",
	"Uint16Array",
	"Int32Array",
	"Uint32Array",
	"Float16Array",
	"Float32Array",
	"Float64Array",
	"BigInt64Array",
	"BigUint64Array",
	"Atomics",
	"Iterator",
	"Intl",
	"Infinity",
	"NaN",
	"undefined",
	"eval",
	"isFinite",
	"isNaN",
	"parseFloat",
	"parseInt",
	"decodeURI",
	"decodeURIComponent",
	"encodeURI",
	"encodeURIComponent",
	"escape",
	"unescape",
	"break",
	"case",
	"catch",
	"class",
	"const",
	"continue",
	"debugger",
	"default",
	"delete",
	"do",
	"else",
	"enum",
	"export",
	"extends",
	"false",
	"finally",
	"for",
	"function",
	"if",
	"import",
	"in",
	"instanceof",
	"new",
	"null",
	"return",
	"super",
	"switch",
	"this",
	"throw",
	"true",
	"try",
	"typeof",
	"var",
	"void",
	"while",
	"with",
	"yield",
	"let",
	"static",
	"implements",
	"interface",
	"package",
	"private",
	"protected",
	"public",
	"await",
]);
export function validateCodemodeGlobals(values: readonly T.CodemodeDeclaredGlobal[]): void {
	const seen = new Set<string>(),
		groups = new Set<string>();
	for (const global of values) {
		const parts = global.name.split(".");
		const [root] = parts;
		if (!root || parts.length > 2 || parts.some((p) => !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(p)) || reserved.has(root))
			throw new Error(`Invalid global name "${global.name}"`);
		if (seen.has(global.name)) throw new Error(`Global "${global.name}" is already registered`);
		if (parts.length === 2) groups.add(root);
		seen.add(global.name);
	}
	for (const name of groups)
		if (seen.has(name)) throw new Error(`Global "${name}" conflicts with the namespace "${name}"`);
}
function storeSnapshot(values?: Readonly<Record<string, unknown>>): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries(values ?? {})) {
		const json = JSON.stringify(value);
		if (json !== undefined) {
			Object.defineProperty(result, key, {
				value: json,
				enumerable: true,
				configurable: true,
				writable: true,
			});
		}
	}
	return result;
}
type Control = {
	readonly onStarted: T.CodemodeRunOptions["onStarted"];
	readonly onIdle: T.CodemodeRunOptions["onIdle"];
	readonly onCall: T.CodemodeRunOptions["onCall"];
};
type PendingCall = { row: T.CodemodeCall | undefined; since: number; controller: AbortController };
type ExecutionRequest = {
	executePending?: T.CodemodeExecuteOptions["executePending"];
	data: Omit<VmStartData, "tools" | "globals">;
	tools: readonly T.CodemodeDeclaredTool[];
	globals: readonly T.CodemodeDeclaredGlobal[];
	timeout: number;
	signal?: AbortSignal;
	control: Control | undefined;
	launch: VmLauncher;
	executors: { tool: ReadonlyMap<string, T.CodemodeTool>; global: ReadonlyMap<string, T.CodemodeTool> };
};
class Invocation {
	readonly result: Promise<T.CodemodeResult>;
	finished = false;
	readonly #resolve: (result: T.CodemodeResult) => void;
	#channel?: VmChannel;
	#launchController: AbortController | undefined;
	#buffer: HostToWorkerMessage[] = [];
	readonly #executors: ExecutionRequest["executors"];
	readonly #executePending: ExecutionRequest["executePending"];
	readonly #pendingNamespaces: readonly string[];
	readonly #registered: Set<string>;
	readonly #control: Control | undefined;
	readonly #signal: AbortSignal | undefined;
	readonly #pending = new Map<number, PendingCall>();
	readonly #sequences = new Set<number>();
	readonly #output: T.CodemodeOutputItem[] = [];
	readonly #calls: T.CodemodeCall[] = [];
	#cancelTimer: (() => void) | undefined;
	constructor(options: ExecutionRequest) {
		this.#executors = options.executors;
		this.#executePending = options.executePending;
		this.#pendingNamespaces = [...new Set(options.data.pendingNamespaces)].sort((a, b) => b.length - a.length);
		this.#registered = new Set(options.tools.map((t) => t.name));
		this.#control = options.control;
		this.#signal = options.signal;
		const { promise, resolve } = Promise.withResolvers<T.CodemodeResult>();
		this.result = promise;
		this.#resolve = resolve;
		if (Number.isFinite(options.timeout)) {
			const deadline = Date.now() + Math.max(0, options.timeout);
			let timer: ReturnType<typeof setTimeout> | undefined;
			const arm = (remaining: number) => {
				timer = setTimeout(
					() => {
						const left = deadline - Date.now();
						if (left > 0) arm(left);
						else this.finish({ kind: "timeout", message: `Execution timed out after ${options.timeout} ms` });
					},
					Math.max(0, Math.min(Math.ceil(remaining), 2_147_483_647)),
				);
			};
			arm(options.timeout);
			this.#cancelTimer = () => clearTimeout(timer);
		}
		if (options.signal?.aborted) this.#abort();
		else options.signal?.addEventListener("abort", this.#abort, { once: true });
		if (this.finished) return;
		const data: VmStartData = {
			code: options.data.code,
			...(this.#pendingNamespaces.length ? { pendingNamespaces: this.#pendingNamespaces } : {}),
			tools: options.tools.map((tool) => ({
				name: tool.name,
				jsName: tool.jsName ?? toCodemodeIdentifier(tool.name),
				description: tool.description ?? "",
			})),
			globals: options.globals.map((value) => ({ name: value.name, spread: value.spread === true })),
			memoryLimitBytes: options.data.memoryLimitBytes,
			store: options.data.store,
			...(options.data.deterministic ? { deterministic: options.data.deterministic } : {}),
		};
		const launchController = new AbortController();
		this.#launchController = launchController;
		let launched: VmChannel | Promise<VmChannel>;
		try {
			launched = options.launch(data, {
				signal: launchController.signal,
				message: (message) => this.#receive(message),
				failure: (error) => this.finish(error),
			});
		} catch (error) {
			this.finish({ kind: "sandbox", message: errorMessage(error) });
			return;
		}
		const attach = (channel: VmChannel) => {
			// Cancellation can finish the invocation before its asynchronous launch returns.
			if (this.finished) {
				void channel.stop().catch(ignoreShutdownError);
				return;
			}
			this.#channel = channel;
			for (const message of this.#buffer.splice(0)) channel.post(message);
		};
		if (launched !== null && typeof launched === "object" && "then" in launched) {
			launched.then(attach, (error) => this.finish({ kind: "sandbox", message: errorMessage(error) }));
		} else {
			attach(launched);
		}
	}
	#abort = (): void => {
		const reason: unknown = this.#signal?.reason;
		this.finish({ kind: "aborted", message: reason instanceof Error ? reason.message : "Execution aborted" });
	};
	#post(message: HostToWorkerMessage): void {
		if (this.#channel) this.#channel.post(message);
		else this.#buffer.push(message);
	}
	deliver(seq: number, now: number, id: number, outcome: T.CodemodeOutcome): void {
		if (this.finished) return;
		if (!Number.isFinite(now)) throw new Error(`The clock value of result ${seq} is not a finite number`);
		if (!Number.isInteger(seq) || seq < 1 || this.#sequences.has(seq))
			throw new Error(`Result number ${seq} is not a positive integer used once`);
		const call = this.#pending.get(id);
		if (!call) throw new Error(`Call ${id} is not waiting for a result`);
		const payload = outcome.ok ? encodeResult(outcome.value) : outcome.message;
		let properties: string | undefined;
		if (!outcome.ok && outcome.properties !== undefined) {
			properties = isRecord(outcome.properties) ? JSON.stringify(outcome.properties) : undefined;
			if (!properties?.startsWith("{")) throw new Error(`The properties of result ${seq} are not an object`);
		}
		this.#sequences.add(seq);
		this.#pending.delete(id);
		this.#settleCall(call, outcome.ok ? "ok" : "error");
		this.#post({
			type: "result",
			id,
			ok: outcome.ok,
			payload,
			seq,
			now,
			...(properties === undefined ? {} : { properties }),
		});
	}
	#settleCall(call: PendingCall, status: T.CodemodeCallStatus): void {
		if (call.row) {
			call.row.status = status;
			call.row.durationMs = performance.now() - call.since;
		}
	}
	#receive(value: unknown): void {
		if (this.finished) return;
		try {
			if (!isWorkerToHostMessage(value)) throw new BridgeError("unknown message from the worker");
			switch (value.type) {
				case "output":
					this.#output.push(value.item);
					break;
				case "crash":
					this.finish({ kind: "sandbox", message: value.message });
					break;
				case "started":
					this.#control?.onStarted?.(value.fingerprint);
					break;
				case "idle":
					this.#control?.onIdle?.(value.seq, value.issued);
					break;
				case "done":
					if (value.ok)
						this.finish(
							undefined,
							value.value === undefined ? undefined : decode(value.value, "return value"),
							writes(value.writes),
							value.during,
						);
					else this.finish(scriptError(value.error), undefined, undefined, value.during);
					break;
				case "call":
					this.#call(value);
					break;
			}
		} catch (error) {
			this.finish({
				kind: "sandbox",
				message:
					error instanceof BridgeError
						? `Sandbox bridge failed. ${error.message}. Check custom toJSON methods and changes to built-in prototypes.`
						: `Sandbox host failed: ${errorMessage(error)}`,
			});
		}
	}
	#call(message: Extract<WorkerToHostMessage, { type: "call" }>): void {
		if (this.#pending.has(message.id)) throw new BridgeError(`duplicate call id ${message.id}`);
		const args = this.#control && message.args !== undefined ? decode(message.args, "call arguments") : undefined;
		const row: T.CodemodeCall | undefined =
			message.target === "tool" ? { name: message.name, status: "cancelled", durationMs: 0 } : undefined;
		const call: PendingCall = { row, since: performance.now(), controller: new AbortController() };
		if (row) this.#calls.push(row);
		this.#pending.set(message.id, call);
		const namespace =
			message.target === "tool" && !this.#registered.has(message.name)
				? this.#pendingNamespaces.find(
						(n) => message.name.startsWith(`${n}__`) && message.name.length > n.length + 2,
					)
				: undefined;
		if (this.#control) {
			this.#control.onCall({
				id: message.id,
				target: message.target,
				name: namespace ? message.name.slice(namespace.length + 2) : message.name,
				...(namespace ? { namespace } : {}),
				args,
			});
		} else void this.#executeCall(message, call, namespace);
	}
	async #executeCall(
		message: Extract<WorkerToHostMessage, { type: "call" }>,
		call: PendingCall,
		namespace?: string,
	): Promise<void> {
		let response: HostToWorkerMessage;
		try {
			const target = message.target === "tool" ? "tool" : "global";
			const tool = this.#executors[target].get(message.name);
			const args: unknown = message.args === undefined ? undefined : JSON.parse(message.args);
			const signal = call.controller.signal;
			let value: unknown;
			if (tool) value = await tool.execute(args, { signal });
			else if (namespace && this.#executePending)
				value = await this.#executePending(message.name.slice(namespace.length + 2), args, { signal, namespace });
			else throw new Error(`Unknown ${target} "${message.name}"`);
			response = {
				type: "result",
				id: message.id,
				ok: true,
				payload: encodeResult(value),
			};
		} catch (error) {
			response = { type: "result", id: message.id, ok: false, payload: errorMessage(error) };
		}
		if (!this.#pending.delete(message.id)) return;
		this.#settleCall(call, response.ok ? "ok" : "error");
		this.#post(response);
	}
	finish(
		error?: T.CodemodeError,
		value?: unknown,
		storeWrites: T.CodemodeStoreWrites = { set: {}, delete: [] },
		during?: T.CodemodeDuring,
	): void {
		if (this.finished) return;
		this.finished = true;
		this.#launchController?.abort();
		this.#launchController = undefined;
		this.#cancelTimer?.();
		this.#cancelTimer = undefined;
		this.#signal?.removeEventListener("abort", this.#abort);
		const now = performance.now();
		for (const call of this.#pending.values()) {
			if (call.row) call.row.durationMs = now - call.since;
			call.controller.abort();
		}
		this.#pending.clear();
		this.#buffer = [];
		const ended = during === undefined ? {} : { during: { seq: during.seq, issued: during.issued } };
		const result: T.CodemodeResult = error
			? { ok: false, error, output: this.#output, calls: this.#calls, ...ended }
			: { ok: true, value, output: this.#output, calls: this.#calls, storeWrites, ...ended };
		if (!this.#channel) {
			this.#resolve(result);
			return;
		}
		void this.#channel
			.stop()
			.catch(ignoreShutdownError)
			.then(() => this.#resolve(result));
	}
}
export const DEFAULT_CODEMODE_TIMEOUT_MS = 30_000;
export const DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;

function checkDeadline(timeoutMs: number) {
	if (timeoutMs !== Infinity && (!Number.isFinite(timeoutMs) || timeoutMs <= 0))
		throw new RangeError("timeoutMs must be positive or Infinity");
}

export function codemodeLimits({
	timeoutMs = DEFAULT_CODEMODE_TIMEOUT_MS,
	memoryLimitBytes = DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES,
}: Pick<T.CodemodeSandboxBaseOptions, "timeoutMs" | "memoryLimitBytes"> = {}) {
	checkDeadline(timeoutMs);
	if (memoryLimitBytes !== Infinity && (!Number.isSafeInteger(memoryLimitBytes) || memoryLimitBytes <= 0))
		throw new RangeError("memoryLimitBytes must be a positive safe integer or Infinity");
	return { timeoutMs, memoryLimitBytes };
}

export class CodemodeSandboxBase {
	readonly #tools = new Map<string, T.CodemodeTool>();
	readonly #globals = new Map<string, T.CodemodeTool>();
	readonly #active = new Set<Invocation>();
	readonly #timeout: number;
	readonly #memoryLimit: number | undefined;
	readonly #launch: VmLauncher;
	#closed = false;
	constructor(options: T.CodemodeSandboxBaseOptions, launch: VmLauncher) {
		const limits = codemodeLimits(options);
		this.#timeout = limits.timeoutMs;
		this.#memoryLimit = limits.memoryLimitBytes === Infinity ? undefined : limits.memoryLimitBytes;
		this.#launch = launch;
		for (const tool of options.tools ?? []) this.registerTool(tool);
		validateCodemodeGlobals(options.globals ?? []);
		for (const global of options.globals ?? []) this.#globals.set(global.name, global);
	}
	registerTool(tool: T.CodemodeTool): void {
		validateCodemodeToolNames([...this.#tools.values(), tool]);
		this.#tools.set(tool.name, tool);
	}
	unregisterTool(name: string): boolean {
		return this.#tools.delete(name);
	}
	get tools(): T.CodemodeTool[] {
		return [...this.#tools.values()];
	}
	get globals(): T.CodemodeTool[] {
		return [...this.#globals.values()];
	}
	#start(
		code: string,
		tools: readonly T.CodemodeDeclaredTool[],
		globals: readonly T.CodemodeDeclaredGlobal[],
		options: T.CodemodeExecuteOptions,
		executors: ExecutionRequest["executors"],
		control?: T.CodemodeRunOptions,
	): Invocation {
		const timeout = options.timeoutMs ?? this.#timeout;
		checkDeadline(timeout);
		const signal = options.signal;
		const invocation = new Invocation({
			executePending: options.executePending,
			tools,
			globals,
			data: {
				code,
				...(options.pendingNamespaces ? { pendingNamespaces: options.pendingNamespaces } : {}),
				store: storeSnapshot(options.store),
				memoryLimitBytes: this.#memoryLimit,
				...(control ? { deterministic: { startedAt: control.startedAt, seed: control.seed } } : {}),
			},
			timeout,
			...(signal ? { signal } : {}),
			control: control
				? { onStarted: control.onStarted, onCall: control.onCall, onIdle: control.onIdle }
				: undefined,
			launch: this.#launch,
			executors,
		});
		this.#active.add(invocation);
		return invocation;
	}
	async execute(code: string, options: T.CodemodeExecuteOptions = {}): Promise<T.CodemodeResult> {
		if (this.#closed) throw new Error("Sandbox is closed");
		const executors = { tool: new Map(this.#tools), global: this.#globals };
		const invocation = this.#start(
			code,
			[...executors.tool.values()],
			[...this.#globals.values()],
			options,
			executors,
		);
		return invocation.result.finally(() => this.#active.delete(invocation));
	}
	start(code: string, options: T.CodemodeRunOptions): T.CodemodeRun {
		if (this.#closed) throw new Error("Sandbox is closed");
		if (!Number.isFinite(options.startedAt) || options.startedAt < 0)
			throw new Error("startedAt must be a non-negative number of milliseconds since the epoch");
		if (!Number.isInteger(options.seed) || options.seed < 0 || options.seed > 0xffffffff)
			throw new Error("seed must be a 32-bit unsigned integer");
		const tools = options.tools ?? [];
		validateCodemodeToolNames(tools);
		const globals = options.globals ?? [];
		validateCodemodeGlobals(globals);
		const invocation = this.#start(code, tools, globals, options, { tool: new Map(), global: new Map() }, options);
		const result = invocation.result.finally(() => this.#active.delete(invocation));
		return {
			result,
			deliver: (seq, now, id, outcome) => invocation.deliver(seq, now, id, outcome),
			get finished() {
				return invocation.finished;
			},
		};
	}
	async close(): Promise<void> {
		this.#closed = true;
		await Promise.all(
			[...this.#active].map((run) => {
				run.finish({ kind: "aborted", message: "Sandbox closed" });
				return run.result;
			}),
		);
	}
}
