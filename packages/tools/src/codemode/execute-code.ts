import {
	NestedCallConflict,
	defineExtension,
	defineTool,
	errorMessage,
	section,
	type Extension,
	type NestedToolExecutionResult,
	type ToolDiagnostic,
	type ToolExecutionApi,
	type ToolExecutionResult,
	type ToolRegistration,
	type ToolPark,
} from "@tome/agent";
import {
	codemodeLimits,
	InlineCodemodeSandbox,
	loadQuickJSWasm,
	type CodemodeHostCall,
	type CodemodeOutcome,
	type CodemodeResult,
	type CodemodeRun,
	type CodemodeSandboxBase,
} from "@tome/codemode";
import { toCodemodeIdentifier } from "@tome/codemode/declarations";
import { CODEMODE_SOURCE_GRAMMAR, parseCodemodeSource } from "@tome/codemode/source";
import { withAbortSignal, type Context } from "@tome/kit/context";
import { copyJson, isJsonValue, isRecord, jsonEqual, type JsonValue } from "@tome/kit/json";
import { ownedSlice } from "@tome/kit/output";
import { notifyObserver } from "@tome/kit/observer";
import { type Static, Type } from "typebox";
import {
	codemodeDescription,
	codemodeSection,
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
import { discover, discoveryNames, toolOutcome, modelCall } from "./script-calls.ts";

import {
	readStart,
	readJournal,
	readResult,
	readStore,
	type StartState,
	type CallDelivery,
	type JournalState,
	type CodemodeNestedCall,
	type CodemodeToolDetails,
} from "./script-history.ts";
export type { CodemodeNestedCall, CodemodeToolDetails } from "./script-history.ts";

export const CODEMODE_MODULE_VERSION = 2;
export const CODEMODE_TOOL_NAME = "codemode";
export const CODEMODE_STORE_STATE_NS = "tome.codemode.store";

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
	/** Sample the built-in sandbox limits once per new script. Explicit static limits remain upper bounds. */
	readonly getLimits?: (context: Context) => Promise<{ timeoutMs: number; memoryLimitBytes: number }>;
	readonly maxOutputTokens?: number;
	readonly inlineBudget?: number;
	readonly includeDetails?: readonly string[];
	/** Save up to 500 characters of successful text output for these nested tools. */
	readonly previewOutput?: readonly string[];
	readonly models?: boolean;
	readonly globals?: readonly CodemodeGlobal[];
};

async function scriptLimits(options: CodemodeToolOptions, context: Context) {
	const selected = await options.getLimits?.(context);
	if (
		selected &&
		![selected.timeoutMs, selected.memoryLimitBytes].every((value) => Number.isSafeInteger(value) && value > 0)
	)
		throw new RangeError("Invalid Code Mode limits");
	if (selected)
		return codemodeLimits({
			timeoutMs: Math.min(selected.timeoutMs, options.timeoutMs ?? Infinity),
			memoryLimitBytes: Math.min(selected.memoryLimitBytes, options.memoryLimitBytes ?? Infinity),
		});
	return codemodeLimits(options);
}

const limits = { maxBytes: 4 * 1024 * 1024, maxLines: 100_000 };
const truncateText = (text: string, count: number): string =>
	text.length <= count ? text : `${ownedSlice(text, 0, count - 3)}...`;
const record = (value: unknown) => copyJson(value, { omitUndefinedProperties: true });
const failed = (message: string): ToolExecutionResult<CodemodeToolDetails> => ({
	output: [{ type: "text", text: message }],
	isError: true,
});
const describeCall = (call: CodemodeHostCall): string =>
	`${call.target === "tool" ? "tools." : ""}${call.name}(${JSON.stringify(call.args) ?? ""})`;

type ScriptToolCall = CodemodeHostCall & { target: "tool"; row: CodemodeNestedCall };
type ScriptAction = ScriptToolCall | (CodemodeHostCall & { target: "global" });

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
	private readonly replayIndex: Map<number, CallDelivery>;
	private cursor = 0;
	private replaying = false;
	private readonly rerun: boolean;
	private firstIssued: number | undefined;
	private issued = 0;
	private covered = 0;
	private length: number;
	private released = false;
	private pendingReplay: { call: ScriptAction; entry: CallDelivery }[] = [];
	private readonly waiting: ScriptAction[] = [];
	private readonly ready = new Map<number, CodemodeOutcome>();
	private queue: { id: number; at: number; outcome: CodemodeOutcome; global?: CallDelivery["global"] }[] = [];
	private readonly acknowledgments = new Map<CallDelivery | undefined, number>();
	private saving = false;
	private decision: Promise<ToolExecutionResult<CodemodeToolDetails>> | undefined;
	private fingerprintTask: Promise<void> | undefined;
	private pumpTask: Promise<void> | undefined;
	private failure: unknown;
	private readonly rows: CodemodeNestedCall[] = [];
	private partialResults: { id: number; message: string }[] = [];
	private partialCount = 0;
	private modelCalls = 0;
	private readonly modelWaiters = new Set<() => void>();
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
		this.journal = savedJournal;
		this.replay = savedJournal.entries.map((entry) => ({ ...entry }));
		this.length = this.replay.length;
		this.replayIndex = new Map(this.replay.map((entry) => [entry.id, entry]));
		this.replaying = this.length > 0;
		this.rerun = rerun;
		this.firstIssued = savedJournal.firstIssued;
		this.covered = this.replay.reduce((max, entry) => Math.max(max, entry.issuedAfter ?? 0), this.firstIssued ?? 0);
	}

	private get stopped(): boolean {
		return (
			this.controller.signal.aborted ||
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
		const savedResult = await api.getMemo("codemode.result", context);
		if (savedResult !== undefined) return readResult(savedResult);

		const parsed = parseCodemodeSource(source);
		const existingStart = await api.getMemo("codemode.start", context);
		const rerun = existingStart !== undefined;
		const savedJournal = readJournal(await api.getMemo("codemode.journal", context), rerun);
		let startState: StartState;
		if (existingStart !== undefined) {
			startState = readStart(existingStart);
		} else {
			const agent = await api.agent(context);
			const { tools, namespaces } = discoveryCatalog(agent);
			const globals = [
				...discoveryNames.map((name) => ({ name, spread: true })),
				...(options.models === false
					? []
					: [...CATALOG_GLOBALS, ...Object.keys(MODEL_CALLS)].map((name) => ({ name, spread: true }))),
				...(options.globals ?? []).map((global) => ({ name: global.name, spread: global.spread === true })),
			];
			const { timeoutMs, memoryLimitBytes } = await scriptLimits(options, context);
			const now = api.now();
			const seed = new DataView(crypto.getRandomValues(new Uint8Array(4)).buffer).getUint32(0);
			const effectiveTimeout = Math.min(timeoutMs, parsed.options.timeoutMs ?? Infinity);
			const operatorMaxTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
			const maxOutputTokens =
				parsed.options.maxOutputTokens === undefined
					? operatorMaxTokens
					: Math.min(parsed.options.maxOutputTokens, operatorMaxTokens);
			const existingStore = await api.getState(CODEMODE_STORE_STATE_NS, context);
			const initial: StartState = {
				version: CODEMODE_MODULE_VERSION,
				startedAt: now,
				seed,
				...(effectiveTimeout !== Infinity && { deadline: now + effectiveTimeout }),
				...(!options.sandbox && memoryLimitBytes !== Infinity && { memoryLimitBytes }),
				tools,
				namespaces,
				globals,
				maxOutputTokens,
				store: readStore(existingStore),
			};
			startState = readStart(await api.putMemo("codemode.start", record(initial), { ifAbsent: true }, context));
		}

		return new ScriptCall(options, api, context, startState, savedJournal, rerun).resume(parsed.code);
	}

	private async resume(code: string): Promise<ToolExecutionResult<CodemodeToolDetails> | ToolPark> {
		const { api, context, options } = this;
		context.abortSignal?.throwIfAborted();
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

		const memoryLimitBytes =
			this.start.memoryLimitBytes === undefined
				? options.memoryLimitBytes
				: Math.min(this.start.memoryLimitBytes, options.memoryLimitBytes ?? Infinity);
		const supplied = options.sandbox;
		const sandbox =
			typeof supplied === "function"
				? supplied()
				: (supplied ??
					new InlineCodemodeSandbox({
						wasm: loadQuickJSWasm(),
						...(memoryLimitBytes !== undefined && { memoryLimitBytes }),
					}));

		const abort = () => this.controller.abort(context.abortSignal?.reason);
		context.abortSignal?.addEventListener("abort", abort, { once: true });
		try {
			context.abortSignal?.throwIfAborted();
			this.run = sandbox.start(code, {
				startedAt: this.start.startedAt,
				seed: this.start.seed,
				tools: this.start.tools.filter((tool) => !tool.hidden),
				pendingNamespaces: this.start.namespaces.filter((group) => group.pending).map((group) => group.name),
				globals: this.start.globals,
				store: this.start.store,
				signal: this.controller.signal,
				timeoutMs: remaining ?? Infinity,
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
				// Cancel nested work now, but leave the invocation retryable until its host lease ends.
				const closed = new Error("The code mode sandbox was closed while the script ran");
				this.controller.abort(closed);
				const signal = context.abortSignal;
				if (signal && !signal.aborted)
					await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
				signal?.throwIfAborted();
				throw closed;
			}
			this.controller.abort(new Error("The script has ended"));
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
							`Recovery followed a different path. The script ended after result ${during.seq}, but the saved run continued.`,
						),
					);
				}
			}
			return this.complete(result);
		} finally {
			this.controller.abort(new Error("The script has ended"));
			clearTimeout(this.sleepCheck);
			context.abortSignal?.removeEventListener("abort", abort);
			if (typeof supplied !== "object") {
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
			calls: this.rows.map((row) => (row.status === "running" ? { ...row, status: "cancelled" } : row)),
		};
	}

	private async decide(
		decision: ToolExecutionResult<CodemodeToolDetails>,
	): Promise<ToolExecutionResult<CodemodeToolDetails>> {
		const result: ToolExecutionResult<CodemodeToolDetails> = { ...decision, details: this.details() };
		return this.saveResult(result);
	}

	private async saveResult(result: ToolExecutionResult<CodemodeToolDetails>) {
		return readResult(await this.api.putMemo("codemode.result", record(result), { ifAbsent: true }, this.context));
	}

	private fail(error: unknown): void {
		if (this.failure === undefined) {
			this.failure = error === undefined ? new Error("Code Mode host rejected without an error") : error;
			this.controller.abort(error);
		}
	}

	private diverge(message: string): void {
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
			return this.saveResult(output);
		}
		if (!this.api.updateStateWithMemo) {
			throw new Error("Saving codemode state requires atomic updateStateWithMemo support");
		}
		const completion = await this.api.updateStateWithMemo<Record<string, JsonValue>, JsonValue>(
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
			{ key: "codemode.result", value: record(output) },
			{ forkPolicy: "asOf" },
			this.context,
		);
		return readResult(completion.memo);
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
				await this.api.putMemo("codemode.start", record(this.start), undefined, this.context);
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
		if (made.id !== this.issued + 1) {
			this.fail(new Error(`Invalid Code Mode call sequence: expected ${this.issued + 1}, received ${made.id}`));
			return;
		}
		const request = modelCall(made);
		let call: ScriptAction;
		if (request.target === "tool") {
			const row: CodemodeNestedCall = {
				id: request.id,
				name: request.name.startsWith(CODEMODE_INTERNAL_PREFIX)
					? request.name.slice(CODEMODE_INTERNAL_PREFIX.length)
					: request.name,
				args: truncateText(JSON.stringify(request.args) ?? "", 200),
				status: "running",
			};
			this.rows.push(row);
			call = { ...request, target: "tool", row };
		} else call = { ...request, target: "global" };
		this.issued = call.id;
		const entry = this.replaying ? this.replayIndex.get(call.id) : undefined;
		if (entry !== undefined) {
			// The sandbox reports the calls in a batch before its idle boundary.
			this.pendingReplay.push({ call, entry });
			return;
		}
		this.launch(call);
	}

	private async replayCall(call: ScriptAction, entry: CallDelivery) {
		await this.gate.promise;
		if (this.stopped) return;
		if (entry.global !== undefined) {
			if (call.target !== "global" || call.name !== entry.global.name || !jsonEqual(call.args, entry.global.args)) {
				this.diverge(`call ${call.id} is ${describeCall(call)}, but was a call to ${entry.global.name}`);
				return;
			}
			this.ready.set(call.id, entry.global.outcome);
			this.deliverReplay();
			return;
		}
		if (call.target !== "tool") {
			this.diverge(`call ${call.id} is ${describeCall(call)}, but was a tool call`);
			return;
		}
		try {
			this.ready.set(call.id, await this.callTool(call));
			this.deliverReplay();
		} catch (error) {
			this.callFailed(call, error);
		}
	}

	private callFailed(call: CodemodeHostCall, error: unknown): void {
		if (this.stopped) return;
		if (this.rerun && !this.context.abortSignal?.aborted && error instanceof NestedCallConflict)
			this.diverge(`call ${call.id} is ${describeCall(call)}: ${error.message}`);
		else this.fail(error);
	}

	private deliverReplay(): void {
		while (!this.stopped) {
			const entry = this.replay[this.cursor];
			if (!entry) return;
			const result = this.ready.get(entry.id);
			if (entry.id > this.issued || result === undefined) return;
			this.ready.delete(entry.id);
			this.deliver(++this.cursor, entry.at, entry.id, result);
		}
	}

	private deliver(sequence: number, at: number, id: number, outcome: CodemodeOutcome): void {
		// A synchronous startup failure or an intervening shutdown leaves no recipient.
		if (!this.run || this.stopped) return;
		try {
			this.run.deliver(sequence, at, id, outcome);
		} catch (error) {
			this.fail(error);
		}
	}

	private idle(seq: number, issued: number): void {
		if (this.stopped) return;
		const delivered = this.replaying ? this.cursor : this.length;
		const delivery = this.journal.entries[seq - 1];
		if (
			!Number.isSafeInteger(seq) ||
			seq < 0 ||
			(seq !== 0 && !delivery) ||
			seq > delivered ||
			!Number.isSafeInteger(issued) ||
			issued !== this.issued ||
			issued < seq
		) {
			this.fail(new Error(`Invalid Code Mode progress: delivered ${seq}, issued ${issued}`));
			return;
		}
		if (this.rerun && seq <= this.replay.length) {
			const previous = seq === 0 ? this.firstIssued : this.replay[seq - 1]?.issuedAfter;
			if (previous !== undefined && previous !== issued) {
				this.diverge(
					seq === 0
						? `its first run made ${issued} calls, where it had made ${previous}`
						: `after result ${seq} it had made ${issued} calls, where it had made ${previous}`,
				);
				return;
			}
		}
		if (this.pendingReplay.length) {
			for (const { call, entry } of this.pendingReplay) void this.replayCall(call, entry);
			this.pendingReplay = [];
		}
		this.acknowledgments.set(delivery, issued);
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
			!this.queue.length;
		const check = async () => {
			if (!idle()) return;
			const keys = this.rows.filter((row) => row.status === "running").map((row) => `c${row.id}`);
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
			this.sleepCheck = setTimeout(() => {
				void check().catch((error) => {
					if (idle()) this.fail(error);
				});
			}, delay);
		};
		schedule();
	}

	private async release(): Promise<void> {
		await this.gate.promise;
		if (this.stopped || this.released) return;

		this.released = true;

		this.launchCovered();
	}

	private launchCovered(): void {
		if (!this.released || this.stopped) return;
		for (const call of this.waiting.splice(0)) this.launch(call);
	}

	private launch(call: ScriptAction): void {
		if (this.stopped) return;
		if (!this.released || call.id > this.covered) {
			this.waiting.push(call);
			return;
		}
		const pending = call.target === "tool" ? this.callTool(call) : this.callGlobal(call);
		void pending.then(
			(outcome) => {
				if (this.stopped) return;
				const meta =
					call.target === "global"
						? {
								global: {
									name: call.name,
									outcome,
									...(call.args === undefined ? {} : { args: call.args }),
								},
							}
						: {};
				this.queue.push({ id: call.id, at: this.api.now(), outcome, ...meta });
				this.triggerPump();
			},
			(error) => this.callFailed(call, error),
		);
	}

	private async callTool(call: ScriptToolCall): Promise<CodemodeOutcome> {
		const { row } = call;
		if (call.args !== undefined && (!isRecord(call.args) || !isJsonValue(call.args))) {
			const message = `Tool "${call.name}" expects an arguments object`;

			row.status = "error";
			row.error = message;
			return { ok: false, message };
		}
		const isModel = call.name.startsWith(CODEMODE_INTERNAL_PREFIX);
		if (isModel) await this.acquireModel();
		let result: NestedToolExecutionResult;
		try {
			if (this.stopped) throw new Error("The script has ended");
			const callContext = withAbortSignal(this.controller.signal, this.context);
			result = await this.api.executeTool(call.name, call.args ?? {}, callContext, {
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
		const { signal } = this.controller;
		while (this.modelCalls >= MAX_CONCURRENT_MODEL_CALLS) {
			signal.throwIfAborted();
			await new Promise<void>((resolve) => {
				const wake = () => {
					this.modelWaiters.delete(wake);
					signal.removeEventListener("abort", wake);
					resolve();
				};
				this.modelWaiters.add(wake);
				signal.addEventListener("abort", wake, { once: true });
			});
		}
		signal.throwIfAborted();
		this.modelCalls++;
	}

	private releaseModel(): void {
		this.modelCalls--;
		this.modelWaiters.values().next().value?.();
	}

	private async callGlobal(call: CodemodeHostCall): Promise<CodemodeOutcome> {
		try {
			if (discoveryNames.includes(call.name)) return { ok: true, value: discover(this.start, call) };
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

	private triggerPump(): void {
		if (this.saving || this.stopped || (!this.queue.length && !this.acknowledgments.size)) return;
		const task = this.pump().finally(() => {
			if (this.pumpTask === task) this.pumpTask = undefined;
		});
		this.pumpTask = task;
	}

	private async pump(): Promise<void> {
		this.saving = true;
		try {
			while (!this.stopped && (this.queue.length || this.acknowledgments.size)) {
				const batch = this.queue.splice(0);
				const acknowledgments = [...this.acknowledgments];
				this.acknowledgments.clear();
				try {
					for (const [delivery, issued] of acknowledgments) {
						if (delivery === undefined) this.journal.firstIssued ??= issued;
						else delivery.issuedAfter ??= issued;
					}
					for (const item of batch) {
						this.journal.entries.push({
							id: item.id,
							at: item.at,
							...(item.global === undefined ? {} : { global: item.global }),
						});
					}
					await this.api.putMemo("codemode.journal", record(this.journal), undefined, this.context);
				} catch (error) {
					this.fail(error);
					return;
				}
				if (this.stopped) return;
				for (const [, issued] of acknowledgments) this.covered = Math.max(this.covered, issued);
				for (const item of batch) {
					this.length++;
					this.deliver(this.length, item.at, item.id, item.outcome);
				}
				this.launchCovered();
			}
		} finally {
			this.saving = false;
		}
	}
}

export function createCodemodeTool(options: CodemodeToolOptions = {}) {
	codemodeLimits(options);
	if (options.getLimits && options.sandbox) throw new TypeError("Code Mode limits require the built-in sandbox.");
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
