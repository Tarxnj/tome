import {
	defineExtension,
	defineTool,
	errorMessage,
	section,
	type Extension,
	type JsonObject,
	type NestedToolExecutionResult,
	type ToolDiagnostic,
	type ToolExecutionApi,
	type ToolExecutionResult,
	type ToolRegistration,
	type ToolPark,
} from "@tome/agent";
import {
	DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES,
	DEFAULT_CODEMODE_TIMEOUT_MS,
	InlineCodemodeSandbox,
	loadQuickJSWasm,
	type CodemodeHostCall,
	type CodemodeOutcome,
	type CodemodeResult,
	type CodemodeRun,
	type CodemodeSandboxBase,
	type CodemodeWasmModule,
} from "@tome/codemode";
import { toCodemodeIdentifier } from "@tome/codemode/declarations";
import { CODEMODE_SOURCE_GRAMMAR, parseCodemodeSource } from "@tome/codemode/source";
import { withAbortSignal, type Context } from "@tome/core/context";
import { copyJson, jsonEqual, type JsonValue } from "@tome/core/json";
import { ownedSlice } from "@tome/core/output";
import { notifyObserver } from "@tome/core/watch";
import { type Static, Type } from "typebox";
import { rankDocuments } from "../search/rank-tools.ts";
import {
	codemodeDescription,
	codemodeSection,
	describeApi,
	discoveryCatalog,
	DEFAULT_CODEMODE_INLINE_BUDGET,
} from "./tool-catalog.ts";
import {
	CATALOG_GLOBALS,
	catalogCall,
	CODEMODE_INTERNAL_PREFIX,
	createModelTools,
	GENERATE_IMAGES_TOOL,
	MAX_CONCURRENT_MODEL_CALLS,
	MODEL_CALLS,
} from "./models.ts";
import { DEFAULT_MAX_OUTPUT_TOKENS, formatResult, type OutputFile } from "./output.ts";

export const CODEMODE_MODULE_VERSION = 2;
export const CODEMODE_TOOL_NAME = "codemode";
export const CODEMODE_STORE_STATE_NS = "tome.codemode.store";

type ToolEntry = {
	readonly name: string;
	readonly jsName: string;
	readonly description: string;
	readonly structured?: true;
	readonly hidden?: true;
};

type StartState = {
	readonly version: number;
	readonly startedAt: number;
	readonly seed: number;
	fingerprint?: string;
	readonly deadline?: number;
	readonly tools: ToolEntry[];
	readonly namespaces: {
		readonly name: string;
		readonly description?: string;
		readonly instructions?: string;
		readonly pending?: boolean;
		readonly tools: string[];
	}[];
	readonly globals: { readonly name: string; readonly spread: boolean }[];
	readonly maxOutputTokens: number;
	readonly store: Record<string, JsonValue>;
};

type CallDelivery = {
	readonly id: number;
	readonly at: number;
	issuedAfter?: number;
	readonly global?: { readonly name: string; readonly args?: JsonValue; readonly outcome: JsonObject };
};

type JournalState = {
	entries: CallDelivery[];
	firstIssued?: number;
};

export type CodemodeNestedCall = {
	id: number;
	name: string;
	args: string;
	status: "running" | "ok" | "error" | "cancelled";
	durationMs?: number;
	details?: JsonValue;
	subject?: JsonObject;
	outputPreview?: string;
	error?: string;
};

export type CodemodeToolDetails = {
	readonly calls: readonly CodemodeNestedCall[];
	readonly fullOutputPath?: string;
};

export type CodemodeGlobal = {
	readonly name: string;
	readonly spread?: boolean;
	execute(args: unknown, api: ToolExecutionApi, context: Context): Promise<JsonValue | undefined>;
};

const parameters = Type.Object({
	code: Type.String({ description: "Raw JavaScript source." }),
});

export type CodemodeToolInput = Static<typeof parameters>;

export type CodemodeToolOptions = {
	readonly sandbox?: CodemodeSandboxBase | (() => CodemodeSandboxBase);
	readonly timeoutMs?: number;
	readonly memoryLimitBytes?: number;
	readonly maxOutputTokens?: number;
	readonly inlineBudget?: number;
	readonly includeDetails?: readonly string[];
	/** Save up to 500 characters of successful text output for these nested tools. */
	readonly previewOutput?: readonly string[];
	readonly models?: boolean;
	readonly globals?: readonly CodemodeGlobal[];
};

const limits = { maxBytes: 4 * 1024 * 1024, maxLines: 100_000 };
const discoveryNames = ["api", "searchTools", "describeTool", "describeNamespace"];
const truncateText = (text: string, count: number): string =>
	text.length <= count ? text : `${ownedSlice(text, 0, count - 3)}...`;
const clone = <T>(value: T): T => copyJson(value, { omitUndefinedProperties: true }) as T;
const failed = (message: string): ToolExecutionResult<CodemodeToolDetails> => ({
	output: [{ type: "text", text: message }],
	isError: true,
});
const describeCall = (call: CodemodeHostCall): string =>
	`${call.target === "tool" ? "tools." : ""}${call.name}(${JSON.stringify(call.args) ?? ""})`;

let cachedWasm: Promise<CodemodeWasmModule> | undefined;
function defaultWasm(): Promise<CodemodeWasmModule> {
	if (!cachedWasm) cachedWasm = loadQuickJSWasm();
	const pending = cachedWasm;
	void pending.catch(() => {
		if (cachedWasm === pending) cachedWasm = undefined;
	});
	return pending;
}

function toolOutcome(name: string, structured: boolean, result: NestedToolExecutionResult): CodemodeOutcome {
	const raw = result.structuredOutput;
	const value = structured
		? raw
		: typeof raw === "string"
			? raw
			: Array.isArray(raw)
				? raw
						.flatMap((item) =>
							typeof item === "object" && item !== null && !Array.isArray(item) && item.type === "text"
								? [item.text]
								: [],
						)
						.join("\n")
				: "";
	if (!result.isError || (structured && value !== undefined)) return { ok: true, value };
	const errors = result.diagnostics
		.filter((note) => note.severity === "error")
		.map((note) => note.message)
		.join("\n");
	return {
		ok: false,
		message: (!structured && typeof value === "string" ? value : "") || errors || `Tool ${name} failed`,
		...(value === undefined ? {} : { properties: { structuredOutput: value } }),
	};
}

function modelCall(call: CodemodeHostCall): CodemodeHostCall {
	const tool = call.target === "global" && Object.hasOwn(MODEL_CALLS, call.name) ? MODEL_CALLS[call.name] : undefined;
	if (tool === undefined) return call;
	const [model, ctx] = Array.isArray(call.args) ? call.args : [];
	return { id: call.id, target: "tool", name: tool, args: { model: model ?? null, context: ctx ?? null } };
}

class ScriptCall {
	private readonly options: CodemodeToolOptions;
	private readonly api: ToolExecutionApi;
	private readonly context: Context;
	private readonly controller = new AbortController();
	private readonly gate = Promise.withResolvers<void>();
	private run: CodemodeRun | undefined;
	private readonly start: StartState;
	private readonly journal: JournalState;
	private readonly replay: CallDelivery[];
	private readonly replayIndex: Map<number, number>;
	private cursor = 0;
	private replaying = false;
	private readonly rerun: boolean;
	private firstIssued: number | undefined;
	private issued = 0;
	private covered = 0;
	private length: number;
	private released = false;
	private held: CodemodeHostCall[] = [];
	private waiting: CodemodeHostCall[] = [];
	private readonly ready = new Map<number, CodemodeOutcome>();
	private queue: { id: number; at: number; outcome: CodemodeOutcome; global?: CallDelivery["global"] }[] = [];
	private readonly acknowledgments = new Map<number, number>();
	private saving = false;
	private decision: Promise<ToolExecutionResult<CodemodeToolDetails>> | undefined;
	private fingerprintTask: Promise<void> | undefined;
	private pumpTask: Promise<void> | undefined;
	private failure: unknown;
	private readonly rows = new Map<number, CodemodeNestedCall>();
	private partialResults: { id: number; message: string }[] = [];
	private partialCount = 0;
	private modelCalls = 0;
	private readonly modelWaiters: (() => void)[] = [];
	private images = 0;
	private pause: ToolPark | undefined;
	private sleepCheck: ReturnType<typeof setTimeout> | undefined;
	private idleVersion = 0;

	private constructor(
		options: CodemodeToolOptions,
		api: ToolExecutionApi,
		context: Context,
		startState: StartState,
		savedJournal: JournalState,
		rerun: boolean,
	) {
		this.options = options;
		this.api = api;
		this.context = context;
		this.start = startState;
		this.journal = clone(savedJournal);
		this.replay = clone(savedJournal.entries);
		this.length = this.replay.length;
		this.replayIndex = new Map(this.replay.map((entry, index) => [entry.id, index]));
		this.replaying = this.length > 0;
		this.rerun = rerun;
		this.firstIssued = savedJournal.firstIssued;
		this.covered = this.replay.reduce((max, entry) => Math.max(max, entry.issuedAfter ?? 0), this.firstIssued ?? 0);
	}

	private get stopped(): boolean {
		return (
			this.pause !== undefined ||
			this.decision !== undefined ||
			this.failure !== undefined ||
			this.run?.finished === true
		);
	}

	static async execute(
		options: CodemodeToolOptions,
		api: ToolExecutionApi,
		context: Context,
		source: string,
	): Promise<ToolExecutionResult<CodemodeToolDetails> | ToolPark> {
		const savedResult = await api.getMemo<ToolExecutionResult<CodemodeToolDetails>>("codemode.result", context);
		if (savedResult !== undefined) return clone(savedResult);

		const parsed = parseCodemodeSource(source);
		const agent = await api.agent(context);
		const { tools, namespaces } = discoveryCatalog(agent);
		const globals = [
			...discoveryNames.map((name) => ({ name, spread: true })),
			...(options.models === false
				? []
				: [...CATALOG_GLOBALS, ...Object.keys(MODEL_CALLS)].map((name) => ({ name, spread: true }))),
			...(options.globals ?? []).map((global) => ({ name: global.name, spread: global.spread === true })),
		];

		const existingStart = await api.getMemo<StartState>("codemode.start", context);
		const rerun = existingStart !== undefined;
		let startState: StartState;
		if (existingStart !== undefined) {
			startState = clone(existingStart);
		} else {
			const now = api.now();
			const [seed] = crypto.getRandomValues(new Uint32Array(1));
			if (seed === undefined) throw new Error("Missing script seed");
			const operatorTimeout =
				options.timeoutMs === Infinity ? undefined : (options.timeoutMs ?? DEFAULT_CODEMODE_TIMEOUT_MS);
			const effectiveTimeout =
				parsed.options.timeoutMs === undefined
					? operatorTimeout
					: operatorTimeout === undefined
						? parsed.options.timeoutMs
						: Math.min(parsed.options.timeoutMs, operatorTimeout);
			const operatorMaxTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
			const maxOutputTokens =
				parsed.options.maxOutputTokens === undefined
					? operatorMaxTokens
					: Math.min(parsed.options.maxOutputTokens, operatorMaxTokens);
			const existingStore = (await api.getState<Record<string, JsonValue>>(CODEMODE_STORE_STATE_NS, context)) ?? {};
			const initial: StartState = {
				version: CODEMODE_MODULE_VERSION,
				startedAt: now,
				seed,
				...(effectiveTimeout === undefined ? {} : { deadline: now + effectiveTimeout }),
				tools,
				namespaces,
				globals,
				maxOutputTokens,
				store: clone(existingStore),
			};
			startState = clone(await api.putMemo("codemode.start", initial, { ifAbsent: true }, context));
		}

		const savedJournal = (await api.getMemo<JournalState>("codemode.journal", context)) ?? { entries: [] };
		return new ScriptCall(options, api, context, startState, savedJournal, rerun).resume(parsed.code);
	}

	private async resume(code: string): Promise<ToolExecutionResult<CodemodeToolDetails> | ToolPark> {
		const { api, context, options } = this;
		if (this.start.version !== CODEMODE_MODULE_VERSION) {
			return this.decide(
				failed(
					`The script cannot resume: it started under code mode version ${this.start.version}, this is ${CODEMODE_MODULE_VERSION}.`,
				),
			);
		}
		const remaining = this.start.deadline === undefined ? undefined : this.start.deadline - api.now();
		if (remaining !== undefined && remaining <= 0) {
			return this.decide(failed("Script timed out: its deadline passed while it was interrupted."));
		}

		let sandbox: CodemodeSandboxBase;
		let ownsSandbox = false;
		if (typeof options.sandbox === "function") {
			sandbox = options.sandbox();
			ownsSandbox = true;
		} else if (options.sandbox !== undefined) {
			sandbox = options.sandbox;
		} else {
			sandbox = new InlineCodemodeSandbox({
				wasm: defaultWasm(),
				memoryLimitBytes:
					options.memoryLimitBytes === Infinity
						? Infinity
						: (options.memoryLimitBytes ?? DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES),
			});
			ownsSandbox = true;
		}

		const abort = () => this.controller.abort(context.abortSignal?.reason);
		context.abortSignal?.addEventListener("abort", abort, { once: true });
		if (context.abortSignal?.aborted) abort();

		try {
			this.run = sandbox.start(code, {
				startedAt: this.start.startedAt,
				seed: this.start.seed,
				tools: this.start.tools.filter((tool) => !tool.hidden),
				pendingNamespaces: this.start.namespaces.filter((group) => group.pending).map((group) => group.name),
				globals: this.start.globals,
				store: this.start.store,
				signal: this.controller.signal,
				...(remaining === undefined ? {} : { timeoutMs: remaining }),
				onStarted: (fingerprint) => {
					this.fingerprintTask = this.fingerprint(fingerprint);
				},
				onCall: (call) => this.called(call),
				onIdle: (seq, issued) => this.idle(seq, issued),
			});
			const result = await this.run.result;
			if (this.fingerprintTask !== undefined) await this.fingerprintTask;
			if (this.pumpTask !== undefined) await this.pumpTask;
			if (this.failure !== undefined) throw this.failure;
			if (this.pause) {
				context.abortSignal?.throwIfAborted();
				return this.pause;
			}
			if (this.decision !== undefined) return await this.decision;
			context.abortSignal?.throwIfAborted();
			if (!result.ok && result.error.kind === "aborted" && !this.controller.signal.aborted) {
				// Host shutdown may close the sandbox first. Leave the invocation retryable until its lease ends.
				const signal = context.abortSignal;
				if (signal) {
					await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
					signal.throwIfAborted();
				}
				throw new Error("The code mode sandbox was closed while the script ran");
			}
			if (!this.controller.signal.aborted) {
				this.controller.abort(new Error("The script has ended"));
			}
			const during = result.during;
			if (this.rerun && during !== undefined && during.seq <= this.replay.length) {
				const continued =
					(during.seq === 0
						? this.replay.length > 0 || this.firstIssued !== undefined
						: this.replay[during.seq - 1]?.issuedAfter !== undefined) ||
					this.replay.slice(during.seq).some((entry) => entry.id > during.issued);
				if (continued) {
					return this.decide(
						failed(
							`The script took a different path when resumed after a restart: it ended after result ${during.seq}, where it went on before.`,
						),
					);
				}
			}
			return this.complete(result);
		} finally {
			if (!this.controller.signal.aborted) {
				this.controller.abort(new Error("The script has ended"));
			}
			clearTimeout(this.sleepCheck);
			context.abortSignal?.removeEventListener("abort", abort);
			if (ownsSandbox) {
				try {
					await sandbox.close();
				} catch {
					notifyObserver(() =>
						this.api.diagnostic({
							severity: "warn",
							code: "sandbox_cleanup",
							message: "Could not close the Code Mode sandbox.",
						}),
					);
				}
			}
		}
	}

	private details(): CodemodeToolDetails {
		return {
			calls: [...this.rows.values()]
				.sort((a, b) => a.id - b.id)
				.map((row) => (row.status === "running" ? { ...row, status: "cancelled" } : row)),
		};
	}

	private async decide(
		decision: ToolExecutionResult<CodemodeToolDetails>,
	): Promise<ToolExecutionResult<CodemodeToolDetails>> {
		const result: ToolExecutionResult<CodemodeToolDetails> = { ...decision, details: this.details() };
		return clone(
			await this.api.putMemo(
				"codemode.result",
				clone(result as unknown as JsonValue),
				{ ifAbsent: true },
				this.context,
			),
		) as unknown as ToolExecutionResult<CodemodeToolDetails>;
	}

	private fail(error: unknown): void {
		if (this.failure === undefined) {
			this.failure = error;
			this.controller.abort(error);
		}
	}

	private diverge(message: string): void {
		if (this.decision !== undefined || this.failure !== undefined) return;
		this.decision = this.decide(failed(`The script took a different path when resumed after a restart: ${message}`));
		void this.decision.then(
			() => this.controller.abort(new Error(message)),
			(error) => this.fail(error),
		);
	}

	private async complete(result: CodemodeResult): Promise<ToolExecutionResult<CodemodeToolDetails>> {
		const details = this.details();
		const diagnostics: ToolDiagnostic[] = this.partialResults.map(({ message }) => ({
			severity: "warn",
			code: "nested_output_truncated",
			message,
		}));
		if (this.partialCount > diagnostics.length) {
			diagnostics.push({
				severity: "warn",
				code: "nested_output_truncated",
				message: `Additional nested calls with truncated output: ${this.partialCount - diagnostics.length}.`,
			});
		}
		const formatted = await formatResult(result, {
			generatedImages: this.images,
			wallMs: this.api.now() - this.start.startedAt,
			maxOutputTokens: this.start.maxOutputTokens,
			calls: details.calls,
			limits,
			write: this.outputFiles(),
		});
		const output: ToolExecutionResult<CodemodeToolDetails> = {
			output: formatted.content,
			isError: !result.ok,
			...(diagnostics.length ? { diagnostics } : {}),
			details: {
				...details,
				...(formatted.fullOutputPath === undefined ? {} : { fullOutputPath: formatted.fullOutputPath }),
			},
		};
		if (!result.ok || (Object.keys(result.storeWrites.set).length === 0 && result.storeWrites.delete.length === 0)) {
			return clone(await this.api.putMemo("codemode.result", clone(output), { ifAbsent: true }, this.context));
		}
		if (!this.api.updateStateWithMemo) {
			throw new Error("Saving codemode state requires atomic updateStateWithMemo support");
		}
		const completion = await this.api.updateStateWithMemo<
			Record<string, JsonValue>,
			ToolExecutionResult<CodemodeToolDetails>
		>(
			CODEMODE_STORE_STATE_NS,
			(current) => {
				const nextStore: Record<string, JsonValue> = { ...current };
				for (const key of result.storeWrites.delete) delete nextStore[key];
				for (const [key, value] of Object.entries(result.storeWrites.set)) {
					Object.defineProperty(nextStore, key, {
						value: copyJson(value, { omitUndefinedProperties: true }),
						enumerable: true,
						writable: true,
						configurable: true,
					});
				}
				return nextStore;
			},
			{ key: "codemode.result", value: clone(output) },
			{ forkPolicy: "asOf" },
			this.context,
		);
		return clone(completion.memo);
	}

	private outputFiles(): OutputFile {
		const env = this.api.env;
		let directory: Promise<string> | undefined;
		return async (name, data) => {
			if (env === undefined) return { kind: "failed", error: "no execution environment" };
			try {
				directory ??= (async () => {
					const saved = await this.api.getMemo<string>("codemode.outputDir", this.context);
					if (saved !== undefined) return saved;
					const created = await env.createTempDir("tome-codemode-", this.context);
					if (!created.ok) throw new Error(created.error.message);
					return this.api.putMemo("codemode.outputDir", created.value, { ifAbsent: true }, this.context);
				})().catch((error) => {
					directory = undefined;
					throw error;
				});
				const path = `${await directory}/${name}`;
				const result = await env.writeFile(path, data, this.context);
				return result.ok ? { kind: "saved", path } : { kind: "failed", error: result.error.message };
			} catch (error) {
				return { kind: "failed", error: errorMessage(error) };
			}
		};
	}

	private async fingerprint(value: string): Promise<void> {
		const previous = this.start.fingerprint;
		if (previous !== undefined && previous !== value) {
			this.decision = this.decide(
				failed(`The script cannot resume: the sandbox changed since it started (${previous} -> ${value}).`),
			);
			await this.decision.catch((error) => this.fail(error));
			this.controller.abort(new Error("Sandbox fingerprint changed"));
			return;
		}
		if (previous === undefined) {
			try {
				this.start.fingerprint = value;
				await this.api.putMemo(
					"codemode.start",
					clone(this.start as unknown as JsonValue),
					undefined,
					this.context,
				);
			} catch (error) {
				this.fail(error);
				return;
			}
		}
		this.gate.resolve();
		if (this.replaying) this.deliverReplay();
		else if (!this.rerun) void this.release();
	}

	private called(made: CodemodeHostCall): void {
		if (this.stopped) return;
		const call = modelCall(made);
		if (call.target === "tool" && !this.rows.has(call.id)) {
			this.rows.set(call.id, {
				id: call.id,
				name: call.name.startsWith(CODEMODE_INTERNAL_PREFIX)
					? call.name.slice(CODEMODE_INTERNAL_PREFIX.length)
					: call.name,
				args: truncateText(call.args === undefined ? "" : (JSON.stringify(call.args) ?? ""), 200),
				status: "running",
			});
		}
		this.issued = Math.max(this.issued, call.id);
		const index = this.replaying ? this.replayIndex.get(call.id) : undefined;
		if (index === undefined) {
			if (!this.released) this.held.push(call);
			else {
				this.waiting.push(call);
				this.launchCovered();
			}
			return;
		}
		const entry = this.replay[index];
		if (!entry) {
			this.diverge(`missing delivery for call ${call.id}`);
			return;
		}
		if (entry.global !== undefined) {
			if (call.target !== "global" || call.name !== entry.global.name || !jsonEqual(call.args, entry.global.args)) {
				this.diverge(`call ${call.id} is ${describeCall(call)}, but was a call to ${entry.global.name}`);
				return;
			}
			this.ready.set(call.id, entry.global.outcome as CodemodeOutcome);
			void this.gate.promise.then(() => this.deliverReplay());
			return;
		}
		if (call.target !== "tool") {
			this.diverge(`call ${call.id} is ${describeCall(call)}, but was a tool call`);
			return;
		}
		void this.gate.promise
			.then(() => this.callTool(call))
			.then(
				(outcome) => {
					this.ready.set(call.id, outcome);
					this.deliverReplay();
				},
				(error) => {
					if (this.stopped) return;
					if (this.context.abortSignal?.aborted) this.fail(error);
					else this.diverge(`call ${call.id} is ${describeCall(call)}: ${errorMessage(error)}`);
				},
			);
	}

	private deliverReplay(): void {
		while (this.cursor < this.replay.length && !this.stopped) {
			const entry = this.replay[this.cursor];
			if (!entry) {
				this.diverge(`missing delivery at ${this.cursor}`);
				return;
			}
			const result = this.ready.get(entry.id);
			if (entry.id > this.issued || result === undefined) return;
			this.ready.delete(entry.id);
			if (!this.run) {
				this.fail(new Error("Cannot replay before the script starts"));
				return;
			}
			this.run.deliver(++this.cursor, entry.at, entry.id, result);
		}
	}

	private idle(seq: number, issued: number): void {
		if (this.stopped) return;
		if (this.rerun && seq <= this.replay.length) {
			const step = this.replay[seq - 1];
			if (seq !== 0 && !step) {
				this.diverge(`missing delivery at ${seq}`);
				return;
			}
			const previous = step ? step.issuedAfter : this.firstIssued;
			if (previous !== undefined && previous !== issued) {
				this.diverge(
					seq === 0
						? `its first run made ${issued} calls, where it had made ${previous}`
						: `after result ${seq} it had made ${issued} calls, where it had made ${previous}`,
				);
				return;
			}
		}
		this.acknowledgments.set(seq, issued);
		this.checkIdle(seq, issued);
		if (!this.replaying) {
			if (seq === 0 && this.rerun) void this.release();
			if (seq === this.length) this.triggerPump();
		} else if (seq === this.cursor) {
			const next = this.replay[seq];
			if (next !== undefined) {
				if (next.id > issued) this.diverge(`it waits without making call ${next.id}, which it made before`);
			} else {
				this.replaying = false;
				this.triggerPump();
				void this.release();
			}
		}
	}

	private checkIdle(seq: number, issued: number) {
		const version = ++this.idleVersion;
		clearTimeout(this.sleepCheck);
		const observe = this.api.suspendedNestedRunIds;
		if (!observe || seq === issued) return;
		let delay = 40;
		const idle = () =>
			!this.stopped &&
			this.idleVersion === version &&
			this.length === seq &&
			this.issued === issued &&
			!this.queue.length &&
			!this.controller.signal.aborted;
		const check = async () => {
			if (!idle()) return;
			const keys = [...this.rows.values()].filter((row) => row.status === "running").map((row) => `c${row.id}`);
			if (keys.length !== issued - seq) return;
			if (!this.replaying && !this.saving && this.covered >= issued) {
				const runIds = await observe(keys);
				if (!idle()) return;
				if (runIds?.length) {
					this.pause = {
						kind: "wait",
						policy: "any",
						runIds,
						...(this.start.deadline === undefined ? {} : { until: this.start.deadline }),
					};
					this.controller.abort(new Error("Waiting for nested tools"));
					return;
				}
			}
			delay = Math.min(delay * 2, 2000);
			schedule();
		};
		const schedule = () => {
			this.sleepCheck = setTimeout(() => void check().catch((error) => this.fail(error)), delay);
		};
		schedule();
	}

	private async release(): Promise<void> {
		await this.gate.promise;
		if (this.stopped || this.released) return;
		const held = this.held.splice(0);
		this.released = true;
		this.waiting.push(...held, ...this.held.splice(0));
		this.launchCovered();
	}

	private launchCovered(): void {
		if (!this.released || this.stopped) return;
		const admitted = this.waiting.filter((call) => call.id <= this.covered);
		this.waiting = this.waiting.filter((call) => call.id > this.covered);
		for (const call of admitted) this.launch(call);
	}

	private launch(call: CodemodeHostCall): void {
		if (this.stopped) return;
		const pending = call.target === "tool" ? this.callTool(call) : this.callGlobal(call);
		void pending.then(
			(outcome) => {
				if (this.stopped) return;
				const meta =
					call.target === "global"
						? {
								global: {
									name: call.name,
									outcome: outcome as JsonObject,
									...(call.args === undefined ? {} : { args: call.args as JsonValue }),
								},
							}
						: {};
				this.queue.push({ id: call.id, at: this.api.now(), outcome, ...meta });
				this.triggerPump();
			},
			(error) => {
				if (this.stopped) return;
				if (this.context.abortSignal?.aborted || !this.rerun) this.fail(error);
				else this.diverge(`call ${call.id} is ${describeCall(call)}: ${errorMessage(error)}`);
			},
		);
	}

	private async callTool(call: CodemodeHostCall): Promise<CodemodeOutcome> {
		if (
			call.args !== undefined &&
			(typeof call.args !== "object" || call.args === null || Array.isArray(call.args))
		) {
			const message = `Tool "${call.name}" expects an arguments object`;
			const row = this.rows.get(call.id);
			if (row !== undefined) {
				row.status = "error";
				row.error = message;
			}
			return { ok: false, message };
		}
		const isModel = call.name.startsWith(CODEMODE_INTERNAL_PREFIX);
		if (isModel) {
			await this.acquireModel();
			if (this.stopped) {
				this.releaseModel();
				throw new Error("The script has ended");
			}
		}
		let result: NestedToolExecutionResult;
		try {
			const callContext = withAbortSignal(this.controller.signal, this.context);
			result = await this.api.executeTool(call.name, (call.args ?? {}) as JsonObject, callContext, {
				key: `c${call.id}`,
				...(call.namespace ? { namespace: call.namespace } : {}),
			});
		} finally {
			if (isModel) this.releaseModel();
		}
		if (call.name === GENERATE_IMAGES_TOOL) {
			const value = result.structuredOutput;
			if (value !== null && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.output)) {
				this.images += value.output.filter(
					(item) => item !== null && typeof item === "object" && !Array.isArray(item) && item.type === "image",
				).length;
			}
		}
		const structured = call.namespace
			? result.structured === true
			: this.start.tools.find((tool) => tool.name === call.name)?.structured === true;
		if (!structured && !this.stopped) this.notePartialResult(call, result.diagnostics);
		const outcome = toolOutcome(call.name, structured, result);
		const row = this.rows.get(call.id);
		if (row !== undefined) {
			row.status = result.isError ? "error" : "ok";
			if (result.durationMs !== undefined) row.durationMs = result.durationMs;
			if (result.subject !== undefined) row.subject = result.subject;
			if (result.details !== undefined && this.options.includeDetails?.includes(call.name))
				row.details = result.details;
			const error = outcome.ok
				? result.diagnostics
						.filter((note) => note.severity === "error")
						.map((note) => note.message)
						.join("\n")
				: outcome.message;
			if (result.isError && error) row.error = truncateText(error, 500);
			if (
				!result.isError &&
				outcome.ok &&
				typeof outcome.value === "string" &&
				this.options.previewOutput?.includes(call.name)
			)
				row.outputPreview = truncateText(outcome.value, 500);
		}
		return outcome;
	}

	private notePartialResult(call: CodemodeHostCall, diagnostics: readonly ToolDiagnostic[]): void {
		const partial = diagnostics.find((item) => item.code === "truncated");
		if (partial === undefined) return;
		const spill = diagnostics.find((item) => item.code === "full_output");
		const message =
			truncateText(`tools.${toCodemodeIdentifier(call.name)}: ${partial.message}`, 2048) +
			(spill === undefined ? "" : `\n${truncateText(spill.message, 2048)}`);
		this.partialCount++;
		this.partialResults = [...this.partialResults, { id: call.id, message }].sort((a, b) => a.id - b.id).slice(0, 5);
	}

	private async acquireModel(): Promise<void> {
		while (this.modelCalls >= MAX_CONCURRENT_MODEL_CALLS) {
			if (this.controller.signal.aborted) throw new Error("The script has ended");
			await new Promise<void>((resolve) => {
				const onAbort = () => {
					const idx = this.modelWaiters.indexOf(wake);
					if (idx !== -1) this.modelWaiters.splice(idx, 1);
					resolve();
				};
				const wake = () => {
					this.controller.signal.removeEventListener("abort", onAbort);
					resolve();
				};
				this.controller.signal.addEventListener("abort", onAbort, { once: true });
				this.modelWaiters.push(wake);
			});
		}
		if (this.controller.signal.aborted) throw new Error("The script has ended");
		this.modelCalls++;
	}

	private releaseModel(): void {
		this.modelCalls--;
		this.modelWaiters.shift()?.();
	}

	private async callGlobal(call: CodemodeHostCall): Promise<CodemodeOutcome> {
		try {
			if (discoveryNames.includes(call.name)) return { ok: true, value: this.discover(call) };
			const callContext = withAbortSignal(this.controller.signal, this.context);
			if (CATALOG_GLOBALS.some((name) => name === call.name))
				return { ok: true, value: await catalogCall(call.name, call.args, this.api.models, callContext) };
			const custom = this.options.globals?.find((global) => global.name === call.name);
			if (!custom) return { ok: false, message: `Unknown global ${call.name}` };
			return { ok: true, value: await custom.execute(call.args, this.api, callContext) };
		} catch (error) {
			if (this.context.abortSignal?.aborted) throw error;
			return { ok: false, message: errorMessage(error) };
		}
	}

	private discover(call: CodemodeHostCall): JsonValue | undefined {
		const args: unknown[] = Array.isArray(call.args) ? call.args : [];
		const tools = this.start.tools.filter((tool) => !tool.hidden);
		const namespaces = this.start.namespaces;
		const matches = (namespace: StartState["namespaces"][number], name: string) =>
			namespace.name === name || toCodemodeIdentifier(namespace.name) === toCodemodeIdentifier(name);
		if (call.name === "api") {
			const selectors = args.map((arg) => {
				if (typeof arg === "string") return arg;
				if (!arg || typeof arg !== "object" || !("query" in arg) || typeof arg.query !== "string")
					throw new TypeError("api() expects tool names, namespace names, or { query, namespace? }");
				const namespace = "namespace" in arg ? arg.namespace : undefined;
				if (namespace !== undefined && typeof namespace !== "string")
					throw new TypeError("api() namespace must be a string");
				return namespace === undefined ? { query: arg.query } : { query: arg.query, namespace };
			});
			return describeApi(this.start, ...selectors);
		}
		if (call.name === "describeTool") {
			if (typeof args[0] !== "string") throw new Error("describeTool() expects a tool name");
			return tools.find((tool) => tool.name === args[0] || tool.jsName === args[0])?.description;
		}
		if (call.name === "describeNamespace") {
			const name = args[0];
			if (typeof name !== "string") throw new Error("describeNamespace() expects a namespace name");
			const namespace = namespaces.find((ns) => matches(ns, name));
			return namespace === undefined
				? undefined
				: {
						name: namespace.name,
						...(namespace.pending ? { pending: true } : {}),
						...(namespace.description === undefined ? {} : { description: namespace.description }),
						...(namespace.instructions === undefined ? {} : { instructions: namespace.instructions }),
						tools: namespace.tools
							.map((toolName) => tools.find((tool) => tool.name === toolName)?.jsName)
							.filter((jsName): jsName is string => jsName !== undefined),
					};
		}
		const [query, options] = args;
		if (typeof query !== "string") throw new Error("searchTools() expects a query string");
		const option = (key: string): unknown =>
			options !== null && options !== undefined ? Reflect.get(Object(options), key) : undefined;
		const limit = option("limit") ?? 8;
		const namespace = option("namespace");
		if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) {
			throw new Error("searchTools() limit must be a positive integer");
		}
		if (namespace !== undefined && namespace !== null && typeof namespace !== "string") {
			throw new Error("searchTools() namespace must be a string");
		}
		const documents = tools.flatMap((tool) => {
			const own = namespaces.find((ns) => ns.tools.includes(tool.name));
			if (typeof namespace === "string" && (!own || !matches(own, namespace))) return [];
			return [
				{
					name: tool.name,
					text: tool.description,
					namespaceText:
						own === undefined ? "" : [own.name, own.description ?? "", own.instructions ?? ""].join(" "),
				},
			];
		});
		return rankDocuments(query, documents, limit).map((name) => {
			const tool = tools.find((item) => item.name === name);
			if (!tool) throw new Error(`Unknown tool ${name}`);
			return { name: tool.jsName, description: tool.description };
		});
	}

	private triggerPump(): void {
		if (this.saving || this.stopped || this.run?.finished || (!this.queue.length && !this.acknowledgments.size))
			return;
		const task = this.pump().finally(() => {
			if (this.pumpTask === task) this.pumpTask = undefined;
		});
		this.pumpTask = task;
	}

	private async pump(): Promise<void> {
		this.saving = true;
		try {
			while (!this.stopped && !this.run?.finished && (this.queue.length || this.acknowledgments.size)) {
				const batch = this.queue.splice(0);
				const acknowledgments = [...this.acknowledgments];
				this.acknowledgments.clear();
				try {
					for (const [seq, issued] of acknowledgments) {
						if (seq === 0) this.journal.firstIssued ??= issued;
						else {
							const entry = this.journal.entries[seq - 1];
							if (entry !== undefined) entry.issuedAfter ??= issued;
						}
					}
					for (const item of batch) {
						this.journal.entries.push(
							clone({ id: item.id, at: item.at, ...(item.global === undefined ? {} : { global: item.global }) }),
						);
					}
					await this.api.putMemo(
						"codemode.journal",
						clone(this.journal as unknown as JsonValue),
						undefined,
						this.context,
					);
				} catch (error) {
					this.fail(error);
					return;
				}
				if (this.stopped) return;
				for (const [, issued] of acknowledgments) this.covered = Math.max(this.covered, issued);
				for (const item of batch) {
					this.length++;
					if (!this.run) {
						this.fail(new Error("Cannot deliver before the script starts"));
						return;
					}
					if (!this.run.finished) this.run.deliver(this.length, item.at, item.id, item.outcome);
				}
				this.launchCovered();
			}
		} finally {
			this.saving = false;
		}
	}
}

export function createCodemodeTool(options: CodemodeToolOptions = {}) {
	const includeModels = options.models !== false;
	return defineTool<typeof parameters, CodemodeToolDetails>({
		name: CODEMODE_TOOL_NAME,
		description: codemodeDescription(includeModels),
		parameters,
		outputLimits: limits,
		callers: ["model"],
		replay: "safe",
		constrainedSampling: { type: "grammar", variants: { openai_lark: CODEMODE_SOURCE_GRAMMAR } },
		prepareArguments(raw) {
			if (typeof raw === "string") return { code: raw };
			return raw;
		},
		execute: (args, api, context) => ScriptCall.execute(options, api, context, args.code),
	});
}

export function createCodemodeExtension(options: CodemodeToolOptions = {}): Extension {
	const includeModels = options.models !== false;
	const budget = options.inlineBudget ?? DEFAULT_CODEMODE_INLINE_BUDGET;
	const tools: ToolRegistration[] = [createCodemodeTool(options)];
	if (includeModels) {
		tools.push(...createModelTools());
	}
	return defineExtension({
		name: "codemode",
		tools,
		sections: [
			section("codemode", (input) => {
				if (!input.agent.tools.some((tool) => tool.name === CODEMODE_TOOL_NAME)) return;
				const callable = input.agent.callable.filter(
					(t) => t.name !== CODEMODE_TOOL_NAME && !t.name.startsWith(CODEMODE_INTERNAL_PREFIX) && !t.deferred,
				);
				return codemodeSection(callable, input.agent.extensions, budget);
			}),
		],
	});
}
