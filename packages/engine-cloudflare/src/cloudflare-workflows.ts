import type {
	CloudflareInstanceStatus,
	CloudflareWorkflowBinding,
	CloudflareWorkflowStepConfig,
	CloudflareWorkflowStep,
	CloudflareWorkflowEvent,
	CloudflareWorkflowPayload,
	CloudflareWorkflowsEngineOptions,
	CloudflareWorkflowHandlerOptions,
	CloudflareWorkflowRunOverrides,
} from "./workflow-bindings.ts";
import type { CloudflareOwnership } from "./conversation-ownership.ts";
import {
	readChildOutcome,
	readChildSelection,
	readSignalWake,
	drainsOwnedChildren,
	resolveActivity,
	resolveStepOptions,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	workflowVersionGate,
	workflowRevision,
	resolveDefaultStepTimeout,
	defineEngineFactory,
	SignalValidationError,
	prepareSignal,
	type ActivityContext,
	type ActivityMap,
	type ChildRunHandle,
	type ChildRunOptions,
	type ChildRunSelection,
	type DurableEngine,
	type EngineJsonValue,
	type RunId,
	type RunOutcome,
	type SendSignalOptions,
	type SignalSubscription,
	type SignalValidator,
	type SignalWake,
	type StartRunOptions,
	type StepOptions,
	type WorkflowContext,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { delay, raceWithAbort, randomUUID, watchActivityDeadlines } from "@tome/core/host";
import { parseJson, copyJson } from "@tome/core/json";

function cloneJson<T>(value: T): T {
	return copyJson(value, { omitUndefinedProperties: true }) as T;
}

function fnv1aHex(input: string): string {
	let hash = 2166136261;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

function sanitizeSlug(input: string, maxLength: number): string {
	const cleaned = input.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
	return (cleaned || "s").slice(0, maxLength);
}

/**
 * Deterministically maps a tome `(signal, key)` pair to a Cloudflare Workflows event `type`
 * matching `^[a-zA-Z0-9_][a-zA-Z0-9_-]*$` with collision-resistant hashing.
 */
export function encodeCloudflareEventType(signal: string, key: string): string {
	const sigSlug = sanitizeSlug(signal, 28);
	const keySlug = sanitizeSlug(key, 28);
	const digest = fnv1aHex(`${signal.length}:${signal}|${key.length}:${key}`);
	return `tome_${sigSlug}_${keySlug}_${digest}`;
}

function mapCloudflareStatus<R extends EngineJsonValue = EngineJsonValue>(
	status: CloudflareInstanceStatus,
): { readonly status: "running" } | RunOutcome<R> {
	if (status.status === "complete") {
		const raw = status.output;
		const value = (raw === undefined ? null : raw) as R;
		return { status: "completed", value };
	}
	if (status.status === "errored") {
		const message =
			typeof status.error === "string"
				? status.error
				: (status.error?.message ?? "Cloudflare Workflow instance errored");
		return { status: "failed", error: { message } };
	}
	if (status.status === "terminated") {
		return { status: "cancelled", reason: "Workflow instance terminated" };
	}
	return { status: "running" };
}

function isNotFoundError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /not[_\s-]*found|does not exist|unknown instance|no such/i.test(message);
}

function isAlreadyExistsError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /already exists|duplicate|conflict|id.*taken/i.test(message);
}

function isAlreadySettledError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /already.*(complete|terminated|errored)|cannot terminate|not running/i.test(message);
}

async function dispatch(
	binding: CloudflareWorkflowBinding,
	ownership: CloudflareOwnership | undefined,
	runId: string,
	payload: CloudflareWorkflowPayload,
) {
	const params = ownership
		? (await ownership.reserve(runId, { ...payload, managedOwnership: true })).pending
		: payload;
	if (!params) return false;
	let created = true;
	try {
		await binding.create({ id: runId, params });
	} catch (error) {
		if (!isAlreadyExistsError(error)) throw error;
		created = false;
	}
	await ownership?.started(runId);
	return created;
}

async function closeChildren(
	binding: CloudflareWorkflowBinding,
	ownership: CloudflareOwnership,
	runId: string,
	cancel: boolean,
) {
	const children = await ownership.seal(runId);
	for (const child of children) {
		if (child.pending) await dispatch(binding, ownership, child.runId, child.pending);
		if (cancel) await terminate(binding, ownership, child.runId);
	}
	return children.map((child) => child.runId);
}

async function terminate(
	binding: CloudflareWorkflowBinding,
	ownership: CloudflareOwnership | undefined,
	runId: string,
) {
	if (ownership) await closeChildren(binding, ownership, runId, true);
	try {
		await (await binding.get(runId)).terminate();
	} catch (error) {
		if (!isAlreadySettledError(error) && !isNotFoundError(error)) throw error;
	}
}

function isTimeoutError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	const name = error instanceof Error ? error.name : "";
	return /timed?\s*out|timeout/i.test(message) || /timeout/i.test(name);
}

function decodeEventPayload(raw: unknown): EngineJsonValue {
	if (typeof raw === "string") {
		try {
			return parseJson(raw);
		} catch {
			return raw;
		}
	}
	if (raw === undefined) return null;
	return cloneJson(raw as EngineJsonValue);
}

/**
 * Creates a Cloudflare `WorkflowEntrypoint.run(event, step)` handler that executes tome
 * workflows and activities deterministically over Cloudflare Workflows step primitives.
 */
export function createCloudflareWorkflowHandler(
	options: CloudflareWorkflowHandlerOptions,
): (
	event: CloudflareWorkflowEvent<CloudflareWorkflowPayload>,
	step: CloudflareWorkflowStep,
	overrides?: CloudflareWorkflowRunOverrides,
) => Promise<EngineJsonValue> {
	const workflowMap = new Map<string, Map<number, WorkflowDefinition>>();
	registerWorkflowDefinitions(workflowMap, options.workflows);
	const now = options.now ?? (() => Date.now());
	const uuid = options.uuid ?? (() => randomUUID());
	const childPollIntervalMs = Math.max(100, options.childPollIntervalMs ?? 1000);
	const maxChildPollIntervalMs = Math.max(childPollIntervalMs, options.maxChildPollIntervalMs ?? 30_000);
	const defaultStepTimeoutMs = resolveDefaultStepTimeout(options.defaultStepTimeoutMs);
	const nextChildPollDelay = (poll: number): number =>
		Math.min(maxChildPollIntervalMs, childPollIntervalMs * 2 ** Math.min(poll, 6));

	return async (event, step, overrides) => {
		const payload = event.payload;
		const def = selectWorkflowVersion(workflowMap.get(payload.workflow), payload.version);
		if (!def) {
			throw new Error(
				payload.version === undefined
					? `Unknown tome workflow: ${payload.workflow}`
					: `Unknown tome workflow: ${payload.workflow} v${payload.version}`,
			);
		}
		const runId = event.instanceId;
		const activities: ActivityMap = overrides?.activities
			? { ...options.activities, ...overrides.activities }
			: options.activities;
		const binding = overrides?.binding ?? options.binding;
		const ownership = payload.managedOwnership ? options.ownership : undefined;
		if (payload.managedOwnership && (!binding || !ownership))
			throw new Error("Managed ownership requires the shared coordinator and workflow binding");
		const runController = new AbortController();

		const childPayload = async (childOpts: ChildRunOptions): Promise<CloudflareWorkflowPayload> => {
			const childDef = selectWorkflowVersion(workflowMap.get(childOpts.workflow), childOpts.version);
			return {
				workflow: childOpts.workflow,
				version: childOpts.version ?? childDef?.version ?? 1,
				...(childDef ? { definitionRevision: await workflowRevision(childDef) } : {}),
				input: cloneJson(childOpts.input),
				...(childOpts.concurrencyKey === undefined ? {} : { concurrencyKey: childOpts.concurrencyKey }),
				...(childOpts.trace === undefined ? {} : { trace: childOpts.trace }),
				parentRunId: runId,
				parentClosePolicy: childOpts.parentClosePolicy ?? "cancel",
			};
		};

		const makeContext = (): WorkflowContext => {
			const ctx: WorkflowContext = {
				runId,
				signal: runController.signal,
				now: async (stepKey) => {
					const name = `now:${stepKey}`;

					const raw = await step.do(name, async () => JSON.stringify(now()));
					return parseJson(raw, "number");
				},
				uuid: async (stepKey) => {
					const name = `uuid:${stepKey}`;

					const raw = await step.do(name, async () => JSON.stringify(uuid()));
					return parseJson(raw, "string");
				},
				version: async (changeId, minSupported, maxSupported) => {
					const gate = workflowVersionGate(payload.workflow, changeId, minSupported, maxSupported);
					const raw = await step.do(gate.key, async () =>
						JSON.stringify(gate.select(payload.definitionRevision === (await workflowRevision(def)))),
					);
					return gate.read(parseJson(raw));
				},
				step: async <I extends EngineJsonValue, O extends EngineJsonValue>(
					stepKey: string,
					activityName: string,
					input: I,
					stepOpts?: StepOptions,
				): Promise<O> => {
					const handler = resolveActivity(activities, activityName);
					if (!handler) throw new Error(`Unknown activity: ${activityName}`);
					const effectiveTimeoutMs = stepOpts?.timeoutMs !== undefined ? stepOpts.timeoutMs : defaultStepTimeoutMs;
					const policy = resolveStepOptions(stepKey, stepOpts);
					const cfConfig: CloudflareWorkflowStepConfig = {
						retries: {
							limit: policy.maxAttempts - 1,
							delay: Math.max(100, policy.delayMs(1)),
							backoff: policy.backoffCoefficient === 1 ? "constant" : "exponential",
						},
						...(effectiveTimeoutMs > 0 ? { timeout: Math.ceil(effectiveTimeoutMs) } : {}),
					};
					let localAttempt = 0;
					const execute = async (): Promise<string> => {
						localAttempt++;
						const actController = new AbortController();
						const deadlines = watchActivityDeadlines(
							actController,
							activityName,
							effectiveTimeoutMs,
							stepOpts?.heartbeatTimeoutMs,
						);
						try {
							const actCtx: ActivityContext = {
								runId,
								stepKey,
								attempt: localAttempt,
								signal: actController.signal,
								heartbeat: deadlines.heartbeat,
								...(payload.trace ? { trace: payload.trace } : {}),
								...(binding
									? {
											startChild: async <
												ChildInput extends EngineJsonValue,
												ChildResult extends EngineJsonValue,
											>(
												_childStepKey: string,
												childOpts: ChildRunOptions<ChildInput>,
											): Promise<ChildRunHandle<ChildResult>> => {
												await dispatch(binding, ownership, childOpts.runId, await childPayload(childOpts));
												return {
													runId: childOpts.runId,
													result: async () => {
														let poll = 0;
														while (true) {
															actController.signal.throwIfAborted();
															const inst = await binding.get(childOpts.runId);
															const mapped = mapCloudflareStatus<ChildResult>(await inst.status());
															if (mapped.status !== "running") return mapped;
															await delay(nextChildPollDelay(poll++), undefined, {
																signal: actController.signal,
															});
														}
													},
													cancel: async () => {
														await terminate(binding, ownership, childOpts.runId);
													},
												};
											},
										}
									: {}),
							};
							const result = await raceWithAbort(handler(input, actCtx), actController.signal);
							return JSON.stringify(cloneJson((result ?? null) as EngineJsonValue));
						} finally {
							deadlines.close();
						}
					};
					const raw = await step.do(`step:${stepKey}`, cfConfig, execute);
					return parseJson(raw) as O;
				},
				sleepUntil: async (stepKey, timestampMs) => {
					await step.sleepUntil(`sleep:${stepKey}`, timestampMs);
				},
				waitForSignal: async <T extends EngineJsonValue = EngineJsonValue>(
					stepKey: string,
					subscriptions: readonly SignalSubscription[],
					waitOpts?: { readonly deadlineMs?: number },
				): Promise<SignalWake<T>> => {
					if (subscriptions.length === 0) {
						if (waitOpts?.deadlineMs !== undefined) {
							await step.sleepUntil(`signal_timeout:${stepKey}`, waitOpts.deadlineMs);
						}
						return { kind: "timeout" };
					}
					let timeoutMs: number | undefined;
					if (waitOpts?.deadlineMs !== undefined) {
						const current = await ctx.now(`signal_now:${stepKey}`);
						const remaining = waitOpts.deadlineMs - current;
						if (remaining <= 0) return { kind: "timeout" };
						timeoutMs = remaining;
					}
					const [sub] = subscriptions;
					if (sub && subscriptions.length === 1) {
						try {
							const ev = await step.waitForEvent(`signal:${stepKey}`, {
								type: encodeCloudflareEventType(sub.signal, sub.key),
								...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
							});
							return {
								kind: "signal",
								signal: sub.signal,
								key: sub.key,
								value: decodeEventPayload(ev.payload) as T,
							};
						} catch (error) {
							if (timeoutMs !== undefined && isTimeoutError(error)) return { kind: "timeout" };
							throw error;
						}
					}
					try {
						const candidate = await Promise.any(
							subscriptions.map(async (sub, index): Promise<SignalWake<T>> => {
								const ev = await step.waitForEvent(`signal:${stepKey}:${index}`, {
									type: encodeCloudflareEventType(sub.signal, sub.key),
									...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
								});
								return {
									kind: "signal",
									signal: sub.signal,
									key: sub.key,
									value: decodeEventPayload(ev.payload) as T,
								};
							}),
						);
						const lockedRaw = await step.do(`signal_winner:${stepKey}`, async () =>
							JSON.stringify(cloneJson(candidate)),
						);
						return readSignalWake<T>(parseJson(lockedRaw), subscriptions);
					} catch (error) {
						if (
							timeoutMs !== undefined &&
							error instanceof AggregateError &&
							error.errors.every((item) => isTimeoutError(item))
						) {
							return { kind: "timeout" };
						}
						throw error;
					}
				},
				withCleanup: async <T>(fn: (scope: WorkflowContext) => Promise<T>): Promise<T> => fn(makeContext()),
				nonCancellable: async <T>(fn: () => Promise<T>): Promise<T> => fn(),
				startChild: async <ChildInput extends EngineJsonValue, ChildResult extends EngineJsonValue>(
					stepKey: string,
					childOpts: ChildRunOptions<ChildInput>,
				): Promise<ChildRunHandle<ChildResult>> => {
					if (!binding) {
						throw new Error(
							"CloudflareWorkflowHandler requires a `binding` option to start or wait for child workflows",
						);
					}
					const childRunIdRaw = await step.do(`child:${stepKey}`, async () => {
						await dispatch(binding, ownership, childOpts.runId, await childPayload(childOpts));
						return JSON.stringify(childOpts.runId);
					});
					const childRunId = parseJson(childRunIdRaw, "string");
					return {
						runId: childRunId,
						result: () => ctx.waitForChild<ChildResult>(`${stepKey}:result`, childRunId),
						cancel: async () => {
							await step.do(`child_cancel:${stepKey}:${childRunId}`, async () => {
								await terminate(binding, ownership, childRunId);
								return JSON.stringify(true);
							});
						},
					};
				},
				waitForChild: async <ChildResult extends EngineJsonValue = EngineJsonValue>(
					stepKey: string,
					targetRunId: string,
				): Promise<RunOutcome<ChildResult>> => {
					if (!binding) {
						throw new Error("CloudflareWorkflowHandler requires a `binding` option to wait for child workflows");
					}
					let poll = 0;
					while (true) {
						const raw = await step.do(`wait_child:${stepKey}:${poll}`, async () => {
							const inst = await binding.get(targetRunId);
							return JSON.stringify(mapCloudflareStatus<ChildResult>(await inst.status()));
						});
						const state = parseJson(raw);
						if (!state || typeof state !== "object" || !("status" in state) || state.status !== "running")
							return readChildOutcome<ChildResult>(state);
						await step.sleep(`wait_child_sleep:${stepKey}:${poll}`, nextChildPollDelay(poll));
						poll++;
					}
				},
				waitForAnyChild: async <ChildResult extends EngineJsonValue = EngineJsonValue>(
					stepKey: string,
					runIds: readonly string[],
				): Promise<ChildRunSelection<ChildResult>> => {
					if (!binding) {
						throw new Error("CloudflareWorkflowHandler requires a `binding` option to wait for child workflows");
					}
					if (runIds.length === 0) throw new Error("waitForAnyChild requires at least one child runId");
					let poll = 0;
					while (true) {
						const raw = await step.do(`wait_any_child:${stepKey}:${poll}`, async () => {
							for (const id of runIds) {
								const inst = await binding.get(id);
								const mapped = mapCloudflareStatus<ChildResult>(await inst.status());
								if (mapped.status !== "running") {
									return JSON.stringify({ runId: id, outcome: mapped });
								}
							}
							return JSON.stringify(null);
						});
						const winner = parseJson(raw);
						if (winner !== null) return readChildSelection<ChildResult>(winner, runIds);
						await step.sleep(`wait_any_child_sleep:${stepKey}:${poll}`, nextChildPollDelay(poll));
						poll++;
					}
				},
			};
			return ctx;
		};

		const ctx = makeContext();
		let result: EngineJsonValue;
		try {
			result = await def.run(ctx, payload.input);
		} catch (error) {
			if (ownership && binding)
				await step.do("ownership:cancel", async () => {
					await closeChildren(binding, ownership, runId, true);
					return "ok";
				});
			throw error;
		}
		if (ownership && binding) {
			const drain = drainsOwnedChildren(def.supervision);
			const ids = parseJson(
				await step.do("ownership:close", async () =>
					JSON.stringify(await closeChildren(binding, ownership, runId, !drain)),
				),
			);
			if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
				throw new TypeError("Invalid stored child IDs");
			if (drain) for (const [index, id] of ids.entries()) await ctx.waitForChild(`owned:${index}`, id);
		}
		return cloneJson(result ?? null);
	};
}

/**
 * `DurableEngine` adapter backed by a Cloudflare Workers `Workflow` binding.
 * Pairs with `createCloudflareWorkflowHandler()` inside your `WorkflowEntrypoint`.
 */
export class CloudflareWorkflowsEngine implements DurableEngine {
	readonly buffersSignals = false;
	readonly validatesSignals = true;
	readonly durableStartIds = true;

	readonly #binding: CloudflareWorkflowBinding<CloudflareWorkflowPayload>;
	readonly #ownership?: CloudflareOwnership;
	readonly canOwnConversation?: NonNullable<DurableEngine["canOwnConversation"]>;
	readonly startRunForOwner?: NonNullable<DurableEngine["startRunForOwner"]>;
	readonly #pollIntervalMs: number;
	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #runWorkflowMeta = new Map<string, { readonly workflow: string; readonly version?: number }>();
	readonly #shutdown = new AbortController();

	constructor(options: CloudflareWorkflowsEngineOptions) {
		this.#binding = options.binding;
		const ownership = options.ownership;
		if (ownership) {
			this.#ownership = ownership;
			this.canOwnConversation = async (runId, scope) =>
				scope ? undefined : (await ownership.accepting(runId)) && (await this.getRun(runId))?.status === "running";
			this.startRunForOwner = async (owner, request) => {
				const status = await this.getRun(owner);
				return this.#start(request, status?.status === "running" ? owner : undefined);
			};
		}
		this.#pollIntervalMs = Math.max(25, options.pollIntervalMs ?? 200);
	}

	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void {
		this.#shutdown.signal.throwIfAborted();
		registerWorkflowDefinitions(this.#workflows, definitions.workflows);
	}

	async startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return this.#start(options);
	}
	async #start<I extends EngineJsonValue>(options: StartRunOptions<I>, owner?: string) {
		if (this.#shutdown.signal.aborted) throw new Error("CloudflareWorkflowsEngine is closed");
		const def = selectWorkflowVersion(this.#workflows.get(options.workflow), options.version);
		const version = options.version ?? (def ? (def.version ?? 1) : undefined);
		const params: CloudflareWorkflowPayload = {
			...(def ? { definitionRevision: await workflowRevision(def) } : {}),
			workflow: options.workflow,
			...(version === undefined ? {} : { version }),
			input: cloneJson(options.input),
			...(options.concurrencyKey === undefined ? {} : { concurrencyKey: options.concurrencyKey }),
			...(options.trace === undefined ? {} : { trace: options.trace }),
		};
		const created = await dispatch(
			this.#binding,
			this.#ownership,
			options.runId,
			owner === undefined ? params : { ...params, parentRunId: owner, parentClosePolicy: "cancel" },
		);
		if (created)
			this.#runWorkflowMeta.set(options.runId, {
				workflow: options.workflow,
				...(version === undefined ? {} : { version }),
			});
		return { runId: options.runId, created };
	}

	#signalValidators({
		runId,
		signal: signalName,
		key,
		validator,
	}: SendSignalOptions): readonly SignalValidator[] | undefined {
		const meta = this.#runWorkflowMeta.get(runId);
		if (meta) {
			const def = selectWorkflowVersion(this.#workflows.get(meta.workflow), meta.version);
			return def?.signals;
		}
		const matching: SignalValidator[] = [];
		for (const versions of this.#workflows.values()) {
			for (const def of versions.values()) {
				const found = def.signals?.find((s) => s.name === signalName);
				if (found && !matching.includes(found)) matching.push(found);
			}
		}
		if (matching.length > 1 && !validator) {
			throw new SignalValidationError(
				`Signal "${signalName}" matches multiple registered workflow schemas; pass an explicit SignalValidator when sending across isolates`,
				{ signal: signalName, key, runId },
			);
		}
		return matching.length === 1 ? matching : undefined;
	}

	async #lookup<R extends EngineJsonValue>(runId: string) {
		try {
			const instance = await this.#binding.get(runId);
			const state = mapCloudflareStatus<R>(await instance.status());
			if (state.status !== "running") this.#runWorkflowMeta.delete(runId);
			return { instance, state };
		} catch (error) {
			if (!isNotFoundError(error)) throw error;
			this.#runWorkflowMeta.delete(runId);
			return undefined;
		}
	}

	async sendSignal<T extends EngineJsonValue>(
		options: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		if (this.#shutdown.signal.aborted) return "closed";
		const run = await this.#lookup(options.runId);
		if (!run) return "not_found";
		if (run.state.status !== "running") return "closed";
		const { instance } = run;

		const { payload } = prepareSignal(options, this.#signalValidators(options), null, cloneJson);
		try {
			await instance.sendEvent({
				type: encodeCloudflareEventType(options.signal, options.key),
				payload: JSON.stringify(payload),
			});
			return "delivered";
		} catch (error) {
			if (isNotFoundError(error) || isAlreadySettledError(error)) {
				this.#runWorkflowMeta.delete(options.runId);
				return isNotFoundError(error) ? "not_found" : "closed";
			}
			throw error;
		}
	}

	async getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
		return (await this.#lookup<R>(runId))?.state;
	}

	async waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		const waiting = signal ? AbortSignal.any([signal, this.#shutdown.signal]) : this.#shutdown.signal;
		while (true) {
			waiting.throwIfAborted();
			const state = await raceWithAbort(this.getRun<R>(runId), waiting);
			waiting.throwIfAborted();
			if (state === undefined) throw new Error(`Unknown run: ${runId}`);
			if (state.status !== "running") return state;
			await delay(this.#pollIntervalMs, undefined, { signal: waiting });
		}
	}

	async cancelRun(runId: string): Promise<"cancelled" | "settled" | "not_found"> {
		if (this.#shutdown.signal.aborted) throw new Error("CloudflareWorkflowsEngine is closed");
		const run = await this.#lookup(runId);
		if (!run) return "not_found";
		if (run.state.status !== "running") return "settled";
		const { instance } = run;
		if (this.#ownership) await closeChildren(this.#binding, this.#ownership, runId, true);
		try {
			await instance.terminate();
			this.#runWorkflowMeta.delete(runId);
			return "cancelled";
		} catch (error) {
			if (isAlreadySettledError(error)) {
				this.#runWorkflowMeta.delete(runId);
				return "settled";
			}
			if (isNotFoundError(error)) {
				this.#runWorkflowMeta.delete(runId);
				return "not_found";
			}
			throw error;
		}
	}

	async close(): Promise<void> {
		this.#shutdown.abort(new Error("CloudflareWorkflowsEngine is closed"));
		this.#runWorkflowMeta.clear();
	}
}

export const cloudflareWorkflowsEngineFactory = defineEngineFactory<
	CloudflareWorkflowsEngineOptions,
	CloudflareWorkflowsEngine
>({
	name: "cloudflare-workflows",
	async create(options) {
		return new CloudflareWorkflowsEngine(options);
	},
});
