import type {
	CloudflareInstanceStatus,
	CloudflareWorkflowBinding,
	CloudflareWorkflowInstance,
	CloudflareWorkflowStepConfig,
	CloudflareWorkflowStep,
	CloudflareWorkflowEvent,
	CloudflareWorkflowPayload,
	CloudflareWorkflowsEngineOptions,
	CloudflareWorkflowHandlerOptions,
	CloudflareWorkflowRunOverrides,
} from "./workflow-bindings.ts";
import { workflowGraph } from "./task-graph.ts";
import type { CloudflareOwnership } from "./conversation-ownership.ts";
import {
	extractErrorMeta,
	readChildOutcome,
	readChildSelection,
	readSignalWake,
	recordStepKey,
	resolveWakeAt,
	snapshotSignalWait,
	drainsOwnedChildren,
	resolveActivity,
	resolveStepOptions,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	workflowVersionGate,
	workflowRevision,
	createActivityChildren,
	resolveDefaultStepTimeout,
	snapshotRunOptions,
	snapshotSignalOptions,
	defineEngineFactory,
	SignalValidationError,
	prepareSignal,
	type ActivityContext,
	type ActivityChildOwner,
	type ActivityChildren,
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
import { delay, raceWithAbort, randomUUID } from "@tome/spine/platform";
import { watchActivityDeadlines } from "@tome/core";
import { cloneJson, copyJson, isRecord, parseJson } from "@tome/spine/json";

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
 * matching `^[a-zA-Z0-9_][a-zA-Z0-9_-]*$` with a stable suffix.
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
		const value = copyJson(status.output ?? null, { omitUndefinedProperties: true });
		return readChildOutcome<R>({ status: "completed", value });
	}
	if (status.status === "errored") {
		const failure = status.error;
		if (typeof failure === "string") return { status: "failed", error: { message: failure } };
		const name = failure?.name;
		return {
			status: "failed",
			error: {
				message: failure?.message ?? "Cloudflare Workflow instance errored",
				...(typeof name === "string" && name && name !== "Error" ? { name } : {}),
			},
		};
	}
	if (status.status === "terminated") {
		return { status: "cancelled", reason: "Workflow instance terminated" };
	}
	return { status: "running" };
}

function isNotFoundError(error: unknown): boolean {
	const message = extractErrorMeta(error).message;
	return /not[_\s-]*found|does not exist|unknown instance|no such/i.test(message);
}

function isAlreadyExistsError(error: unknown): boolean {
	const message = extractErrorMeta(error).message;
	return /already exists|duplicate|conflict|id.*taken/i.test(message);
}

async function isSettled(instance: CloudflareWorkflowInstance): Promise<boolean> {
	const { status } = await instance.status();
	return status === "complete" || status === "terminated" || status === "errored";
}

async function isAlreadySettledError(error: unknown, instance?: CloudflareWorkflowInstance): Promise<boolean> {
	const message = extractErrorMeta(error).message;
	if (/already.*(complete|terminated|errored)/i.test(message)) return true;
	if (!instance || !/cannot terminate|not running/i.test(message)) return false;
	return isSettled(instance);
}

class UnverifiedActivityChildError extends Error {}

async function dispatch(
	binding: CloudflareWorkflowBinding,
	ownership: CloudflareOwnership | undefined,
	runId: string,
	payload: CloudflareWorkflowPayload,
	settledOwner?: string,
	admission?: { readonly requireNew: boolean; readonly record: () => void },
) {
	const request: CloudflareWorkflowPayload = { ...payload, journalVersion: 2 };
	const params = ownership
		? (await ownership.reserve(runId, { ...request, managedOwnership: true }, settledOwner)).pending
		: request;
	admission?.record();
	if (!params) return;
	let created = true;
	try {
		await binding.create({ id: runId, params });
	} catch (error) {
		if (!isAlreadyExistsError(error)) throw error;
		try {
			await (await binding.get(runId)).status();
		} catch (lookup) {
			if (isNotFoundError(lookup)) throw error;
			throw lookup;
		}
		if (admission?.requireNew)
			throw new UnverifiedActivityChildError(
				`Existing activity child ${runId} has no recorded admission; use shared ownership or a new run ID`,
			);
		created = false;
	}
	await ownership?.started(runId);
	return created ? params : undefined;
}

async function closeChildren(
	binding: CloudflareWorkflowBinding,
	ownership: CloudflareOwnership,
	runId: string,
	mode: "drain" | "cancel" | "terminate",
) {
	const children = await ownership.seal(runId, mode === "terminate" ? "terminating" : undefined);
	const failures: unknown[] = [];
	for (const child of children) {
		try {
			if (child.pending) await dispatch(binding, ownership, child.runId, child.pending);
			if (mode !== "drain") await terminate(binding, ownership, child.runId);
		} catch (error) {
			failures.push(error);
		}
	}
	if (failures.length === 1) throw failures[0];
	if (failures.length > 1) throw new AggregateError(failures, "Failed to close owned workflows");
	return children.map((child) => child.runId);
}

async function terminate(
	binding: CloudflareWorkflowBinding,
	ownership: CloudflareOwnership | undefined,
	runId: string,
	instance?: CloudflareWorkflowInstance,
) {
	if (ownership) await closeChildren(binding, ownership, runId, "terminate");
	let outcome: "cancelled" | "settled" | "not_found" = "cancelled";
	try {
		if (!instance) {
			instance = await binding.get(runId);
			if (ownership && (await isSettled(instance))) outcome = "settled";
		}
		if (outcome === "cancelled") await instance.terminate();
	} catch (error) {
		if (await isAlreadySettledError(error, instance)) outcome = "settled";
		else if (isNotFoundError(error)) outcome = "not_found";
		else throw error;
	}
	await ownership?.seal(runId);
	return outcome;
}

async function paused(binding: CloudflareWorkflowBinding, runId: string): Promise<boolean> {
	try {
		const { status } = await (await binding.get(runId)).status();
		return status === "paused" || status === "waitingForPause";
	} catch {
		// A failed status lookup must not hide the original failure or skip child cleanup.
		return false;
	}
}

function isTimeoutError(error: unknown): boolean {
	const message = extractErrorMeta(error).message;
	const name = error instanceof Error ? error.name : "";
	return /timed?\s*out|timeout/i.test(message) || /timeout/i.test(name);
}

function hasOwnershipMethod<K extends keyof CloudflareOwnership>(
	ownership: CloudflareOwnership | undefined,
	key: K,
): ownership is CloudflareOwnership & Required<Pick<CloudflareOwnership, K>> {
	return typeof ownership?.[key] === "function";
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
	return copyJson(raw, { omitUndefinedProperties: true });
}

type Delivery = { wake: SignalWake; next: Promise<Delivery> };

/** Read each named wait independently. Only a recorded winner advances the queue for this signal and key. */
class SignalDeliveries {
	#tail = Promise.withResolvers<Delivery>();
	#head = this.#tail.promise;

	wait(event: Promise<SignalWake>, consumed: Promise<boolean>): Promise<SignalWake> {
		const head = this.#head;
		const candidate = Promise.withResolvers<SignalWake>();
		head.then(({ wake }) => candidate.resolve(wake));
		this.#head = consumed.then(async (used) => (used ? (await head).next : head));
		event.then((wake) => {
			const next = Promise.withResolvers<Delivery>();
			this.#tail.resolve({ wake, next: next.promise });
			this.#tail = next;
		}, candidate.reject);
		return candidate.promise;
	}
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
	const defaults = registerWorkflowDefinitions(workflowMap, options.workflows, options.activities);
	const now = options.now ?? (() => Date.now());
	const uuid = options.uuid ?? (() => randomUUID());
	const childPollIntervalMs = Math.max(100, options.childPollIntervalMs ?? 1000);
	const maxChildPollIntervalMs = Math.max(childPollIntervalMs, options.maxChildPollIntervalMs ?? 30_000);
	const defaultStepTimeoutMs = resolveDefaultStepTimeout(options.defaultStepTimeoutMs);
	const nextChildPollDelay = (poll: number): number =>
		Math.min(maxChildPollIntervalMs, childPollIntervalMs * 2 ** Math.min(poll, 6));

	return async (event, step, overrides) => {
		const payload = event.payload;
		const runId = event.instanceId;
		const extra = overrides?.activities;
		const activities = extra ? { ...defaults, ...registerWorkflowDefinitions(workflowMap, [], extra) } : defaults;
		const binding = overrides?.binding ?? options.binding;
		const ownership = payload.managedOwnership ? options.ownership : undefined;
		if (payload.managedOwnership && (!binding || !ownership))
			throw new Error("Managed ownership requires the shared coordinator and workflow binding");
		const cancelChildren = async () => {
			if (ownership && binding)
				await step.do("ownership:cancel", async () => {
					await closeChildren(binding, ownership, runId, "cancel");
					return "ok";
				});
		};
		const def = selectWorkflowVersion(workflowMap.get(payload.workflow), payload.version);
		if (!def) {
			await cancelChildren();
			throw new Error(
				payload.version === undefined
					? `Unknown tome workflow: ${payload.workflow}`
					: `Unknown tome workflow: ${payload.workflow} v${payload.version}`,
			);
		}
		const runController = new AbortController();
		const seen = new Set<string>();
		const legacyJournal = payload.journalVersion === undefined;
		const legacyEvents = legacyJournal ? new Set<string>() : undefined;
		const deliveries = new Map<string, SignalDeliveries>();
		const versions = new Map<string, Promise<EngineJsonValue>>();
		const address = (sub: SignalSubscription) => JSON.stringify([sub.signal, sub.key]);
		const operationKey = (key: string) => {
			recordStepKey(seen, runId, key);
			return key;
		};

		const childPayload = async (childOpts: ChildRunOptions): Promise<CloudflareWorkflowPayload> => {
			const childDef = selectWorkflowVersion(workflowMap.get(childOpts.workflow), childOpts.version);
			return {
				workflow: childOpts.workflow,
				version: childOpts.version ?? childDef?.version ?? 1,
				...(childDef ? { definitionRevision: await workflowRevision(childDef) } : {}),
				input: childOpts.input,
				...(childOpts.concurrencyKey === undefined ? {} : { concurrencyKey: childOpts.concurrencyKey }),
				...(childOpts.trace === undefined ? {} : { trace: childOpts.trace }),
				parentRunId: runId,
				parentClosePolicy: childOpts.parentClosePolicy ?? "cancel",
			};
		};

		const adapterPrefix = legacyJournal ? "" : "adapter_";
		const readTime = async (name: string) => {
			const raw = await step.do(operationKey(name), async () => JSON.stringify(now()));
			return parseJson(raw, "number");
		};
		const waitForChild = async <ChildResult extends EngineJsonValue = EngineJsonValue>(
			stepKey: string,
			targetRunId: string,
			prefix: typeof adapterPrefix,
		): Promise<RunOutcome<ChildResult>> => {
			if (!binding) {
				throw new Error("CloudflareWorkflowHandler requires a `binding` option to wait for child workflows");
			}
			const key = operationKey(`${prefix}wait_child:${stepKey}`);
			let poll = 0;
			while (true) {
				const raw = await step.do(`${key}:${poll}`, async () => {
					const inst = await binding.get(targetRunId);
					return JSON.stringify(mapCloudflareStatus<ChildResult>(await inst.status()));
				});
				const state = parseJson(raw);
				if (!state || typeof state !== "object" || !("status" in state) || state.status !== "running")
					return readChildOutcome<ChildResult>(state);
				await step.sleep(`${prefix}wait_child_sleep:${stepKey}:${poll}`, nextChildPollDelay(poll));
				poll++;
			}
		};

		const makeContext = (): WorkflowContext => {
			const ctx: WorkflowContext = {
				runId,
				signal: runController.signal,
				now: (stepKey) => readTime(`now:${stepKey}`),
				uuid: async (stepKey) => {
					const name = operationKey(`uuid:${stepKey}`);

					const raw = await step.do(name, async () => JSON.stringify(uuid()));
					return parseJson(raw, "string");
				},
				version: async (changeId, minSupported, maxSupported) => {
					const gate = workflowVersionGate(payload.workflow, changeId, minSupported, maxSupported);
					let selected = versions.get(gate.key);
					if (!selected) {
						selected = step
							.do(gate.key, async () =>
								JSON.stringify(gate.select(payload.definitionRevision === (await workflowRevision(def)))),
							)
							.then((raw) => parseJson(raw));
						versions.set(gate.key, selected);
					}
					return gate.read(await selected);
				},
				step: async (stepKey, activityName, input, stepOpts?: StepOptions) => {
					const key = operationKey(`step:${stepKey}`);
					const handler = resolveActivity(activities, activityName);
					if (!handler) throw new Error(`Unknown activity: ${activityName}`);
					const policy = resolveStepOptions(stepKey, stepOpts);
					const effectiveTimeoutMs = policy.timeoutMs ?? defaultStepTimeoutMs;
					const stepInput = cloneJson(input);
					const cfConfig: CloudflareWorkflowStepConfig = {
						retries: {
							limit: policy.maxAttempts - 1,
							delay: Math.max(100, policy.delayMs(1)),
							backoff: policy.backoffCoefficient === 1 ? "constant" : "exponential",
						},
						...(effectiveTimeoutMs > 0 ? { timeout: Math.ceil(effectiveTimeoutMs) } : {}),
					};
					let localAttempt = 0;
					const claims = new Map<
						string,
						{ runId: string; payload: CloudflareWorkflowPayload; admitted: boolean; started: boolean }
					>();
					const coordinator =
						(options.activityChildReceipts ?? ownership?.activityChildReceipts === true) &&
						hasOwnershipMethod(ownership, "openActivity") &&
						hasOwnershipMethod(ownership, "reserveActivityChild") &&
						hasOwnershipMethod(ownership, "forgetActivityChildren")
							? ownership
							: undefined;
					if (options.activityChildReceipts === true && !coordinator)
						throw new Error(
							"Activity child receipts require managed ownership and all three activity coordinator methods",
						);
					const execute = async (): Promise<string> => {
						localAttempt++;
						const actController = new AbortController();
						let finished = false;
						let succeeded = false;
						let interrupted = false;
						let activityScope:
							| {
									readonly children: ActivityChildren;
									readonly owner: ActivityChildOwner;
									readonly binding: CloudflareWorkflowBinding;
							  }
							| undefined;
						const activityKeys = new Set<string>();
						const admissions = new Map<string, string>();
						const forget = async (keys: readonly string[]) => {
							if (coordinator) await coordinator.forgetActivityChildren(runId, stepKey, keys);
							for (const key of keys) claims.delete(key);
						};
						const assertActive = () => {
							actController.signal.throwIfAborted();
							if (finished) throw new Error("Activity already completed");
						};
						const deadlines = watchActivityDeadlines(
							actController,
							stepKey,
							effectiveTimeoutMs,
							policy.heartbeatTimeoutMs,
						);
						const finish = async () => {
							finished = true;
							deadlines.close();
							if (!activityScope) return;
							const { children, owner } = activityScope;
							interrupted =
								!succeeded && !actController.signal.aborted && (await paused(activityScope.binding, runId));
							const retry = !succeeded && localAttempt < policy.maxAttempts;
							const closed = await Promise.allSettled([children.finish(retry ? "retry" : "settle")]);
							if (!retry) {
								const incomplete = new Map(
									[...admissions].filter(
										([key]) => !children.pending.has(key) && !children.cancelled.has(key),
									),
								);
								closed.push(
									...(await Promise.allSettled([createActivityChildren(stepKey, owner, incomplete).finish()])),
								);
							}
							await forget([...children.cancelled]);
							const failed = closed.find((result) => result.status === "rejected");
							if (failed) throw failed.reason;
						};
						try {
							if (binding) {
								const previous = coordinator
									? await coordinator.openActivity(runId, stepKey)
									: {
											attempt: localAttempt,
											children: [...claims]
												.filter(([, child]) => child.admitted)
												.map(([key, child]) => ({ key, runId: child.runId })),
										};
								localAttempt = previous.attempt;
								for (const { key, runId: id } of previous.children) admissions.set(key, id);
								const owner: ActivityChildOwner = {
									signal: actController.signal,
									interrupted: () => interrupted,
									async start(key, request) {
										recordStepKey(activityKeys, runId, key);
										assertActive();
										const childOpts = snapshotRunOptions(request);
										const payload = await childPayload(childOpts);
										assertActive();
										if (coordinator) {
											const child = await coordinator.reserveActivityChild(
												runId,
												stepKey,
												key,
												childOpts.runId,
												{
													...payload,
													journalVersion: 2,
													managedOwnership: true,
												},
											);
											admissions.set(key, child.runId);
											if (child.pending) await dispatch(binding, ownership, child.runId, child.pending);
											return child.runId;
										}
										const child = claims.get(key) ?? {
											runId: childOpts.runId,
											payload,
											admitted: false,
											started: false,
										};
										claims.set(key, child);
										if (!child.started) {
											try {
												await dispatch(binding, ownership, child.runId, child.payload, undefined, {
													requireNew: !ownership && !child.admitted,
													record() {
														child.admitted = true;
														admissions.set(key, child.runId);
													},
												});
												child.started = true;
											} catch (error) {
												if (error instanceof UnverifiedActivityChildError) {
													claims.delete(key);
													admissions.delete(key);
												}
												throw error;
											}
										}
										return child.runId;
									},
									async wait<R extends EngineJsonValue>(_key: string, id: string, signal: AbortSignal) {
										let poll = 0;
										while (true) {
											signal.throwIfAborted();
											const state = await raceWithAbort(
												binding.get(id).then((instance) => instance.status()),
												signal,
											);
											const mapped = mapCloudflareStatus<R>(state);
											if (mapped.status !== "running") return mapped;
											await delay(nextChildPollDelay(poll++), undefined, { signal });
										}
									},
									cancel: (id) => terminate(binding, ownership, id),
								};
								activityScope = {
									owner,
									binding,
									children: createActivityChildren(stepKey, owner, admissions),
								};
							}
							const activityChildren = activityScope?.children;
							const actCtx: ActivityContext = {
								runId,
								stepKey,
								attempt: localAttempt,
								signal: actController.signal,
								heartbeat: deadlines.heartbeat,
								...(payload.trace ? { trace: payload.trace } : {}),
								...(activityChildren
									? {
											restoreChildHandoffs: activityChildren.restoreChildHandoffs,
											startChild: <ChildInput extends EngineJsonValue, ChildResult extends EngineJsonValue>(
												childStepKey: string,
												request: ChildRunOptions<ChildInput>,
											): Promise<ChildRunHandle<ChildResult>> => {
												const opening = activityChildren
													.startChild<ChildInput, ChildResult>(childStepKey, request)
													.then((child) => ({
														...child,
														cancel: async (reason?: string) => {
															assertActive();
															await child.cancel(reason);
															await forget(
																[...admissions]
																	.filter(([, id]) => id === child.runId)
																	.map(([key]) => key),
															);
														},
													}));
												void opening.catch(() => undefined);
												return opening;
											},
										}
									: {}),
							};
							const result = await raceWithAbort(handler(cloneJson(stepInput), actCtx), actController.signal);
							const raw = JSON.stringify(copyJson(result ?? null, { omitUndefinedProperties: true }));
							succeeded = true;
							return raw;
						} finally {
							await finish();
						}
					};
					const raw = await step.do(key, cfConfig, execute);
					return parseJson(raw);
				},
				sleepUntil: async (stepKey, timestampMs) => {
					const wakeAt = resolveWakeAt(stepKey, timestampMs);
					await step.sleepUntil(operationKey(`sleep:${stepKey}`), wakeAt);
				},
				waitForSignal: async <T extends EngineJsonValue = EngineJsonValue>(
					stepKey: string,
					targets: readonly SignalSubscription[],
					waitOpts?: { readonly deadlineMs?: number },
				): Promise<SignalWake<T>> => {
					const { subscriptions, deadlineMs } = snapshotSignalWait(stepKey, targets, waitOpts);
					const signalKey = operationKey(`signal:${stepKey}`);
					if (subscriptions.length === 0 && deadlineMs !== undefined) {
						await step.sleepUntil(`signal_timeout:${stepKey}`, deadlineMs);
						return { kind: "timeout" };
					}
					let timeoutMs: number | undefined;
					if (deadlineMs !== undefined) {
						const current = await readTime(`${adapterPrefix}now:signal_now:${stepKey}`);
						const remaining = deadlineMs - current;
						if (remaining <= 0) return { kind: "timeout" };
						timeoutMs = remaining;
					}
					const single = subscriptions.length === 1;
					const waits = new Map<string, Promise<SignalWake>>();
					const decision = Promise.withResolvers<string | undefined>();
					let reused = false;
					for (const [index, sub] of subscriptions.entries()) {
						const id = address(sub);
						if (waits.has(id)) continue;
						const original = single ? signalKey : `${signalKey}:${index}`;
						const indexed = legacyEvents ? legacyEvents.has(original) : !single;
						const name = indexed ? `signal_event:${index}:${stepKey}` : original;
						legacyEvents?.add(name);
						const receive = async (): Promise<SignalWake> => {
							const type = encodeCloudflareEventType(sub.signal, sub.key);
							const event = await step.waitForEvent(name, {
								type,
								...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
							});
							if (event.type !== type) throw new TypeError("Invalid stored signal event type");
							return { kind: "signal", ...sub, value: decodeEventPayload(event.payload) };
						};
						let queue = deliveries.get(id);
						if (queue) reused = true;
						else {
							queue = new SignalDeliveries();
							deliveries.set(id, queue);
						}
						const consumed = decision.promise.then((selected) => selected === id);
						waits.set(id, queue.wait(receive(), consumed));
					}
					const [first] = waits.values();
					let consumed: string | undefined;
					try {
						const selected = single && first ? first : Promise.any(waits.values());
						const pending =
							reused && deadlineMs !== undefined
								? Promise.race([
										selected,
										step
											.sleepUntil(`signal_timeout:${stepKey}`, deadlineMs)
											.then(() => ({ kind: "timeout" })),
									])
								: selected;
						const candidate = await pending.catch((error: unknown) => {
							if (
								timeoutMs !== undefined &&
								(single
									? isTimeoutError(error)
									: error instanceof AggregateError && error.errors.every(isTimeoutError))
							)
								return { kind: "timeout" };
							throw error;
						});
						let locked: EngineJsonValue = candidate;
						if (!single || reused) {
							const raw = await step.do(`signal_winner:${stepKey}`, async () =>
								JSON.stringify(cloneJson(candidate)),
							);
							locked = parseJson(raw);
						}
						const winner = readSignalWake<T>(locked, subscriptions);
						if (winner.kind === "signal") consumed = address(winner);
						return winner;
					} finally {
						decision.resolve(consumed);
					}
				},
				withCleanup: async <T>(fn: (scope: WorkflowContext) => Promise<T>): Promise<T> => fn(makeContext()),
				nonCancellable: async <T>(fn: () => Promise<T>): Promise<T> => fn(),
				startChild: async <ChildInput extends EngineJsonValue, ChildResult extends EngineJsonValue>(
					stepKey: string,
					request: ChildRunOptions<ChildInput>,
				): Promise<ChildRunHandle<ChildResult>> => {
					if (!binding) {
						throw new Error(
							"CloudflareWorkflowHandler requires a `binding` option to start or wait for child workflows",
						);
					}
					const childOpts = snapshotRunOptions(request);
					const raw = await step.do(operationKey(`child:${stepKey}`), async () => {
						await dispatch(binding, ownership, childOpts.runId, await childPayload(childOpts));
						return JSON.stringify({ runId: childOpts.runId });
					});
					const stored = parseJson(raw);
					const childRunId = isRecord(stored) ? stored.runId : stored;
					if (typeof childRunId !== "string") throw new TypeError("Invalid stored child run ID");
					const cancelKey =
						typeof stored === "string"
							? `child_cancel:${stepKey}:${childRunId}`
							: `adapter_child_cancel:${stepKey}`;
					return {
						runId: childRunId,
						result: () => waitForChild<ChildResult>(`${stepKey}:result`, childRunId, adapterPrefix),
						cancel: async () => {
							await step.do(cancelKey, async () => {
								await terminate(binding, ownership, childRunId);
								return JSON.stringify(true);
							});
						},
					};
				},
				waitForChild: (stepKey, targetRunId) => waitForChild(stepKey, targetRunId, ""),
				waitForAnyChild: async <ChildResult extends EngineJsonValue = EngineJsonValue>(
					stepKey: string,
					candidates: readonly string[],
				): Promise<ChildRunSelection<ChildResult>> => {
					if (!binding) {
						throw new Error("CloudflareWorkflowHandler requires a `binding` option to wait for child workflows");
					}
					const runIds = [...candidates];
					if (runIds.length === 0) throw new Error("waitForAnyChild requires at least one child runId");
					const key = operationKey(`wait_any_child:${stepKey}`);
					let poll = 0;
					while (true) {
						const raw = await step.do(`${key}:${poll}`, async () => {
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
			result = cloneJson((await def.run(ctx, cloneJson(payload.input))) ?? null);
		} catch (error) {
			// A platform pause interrupts the wait but leaves the workflow open for replay.
			if (ownership && binding && !(await paused(binding, runId))) await cancelChildren();
			throw error;
		}
		if (ownership && binding) {
			const drain = drainsOwnedChildren(def.supervision);
			const ids = parseJson(
				await step.do("ownership:close", async () =>
					JSON.stringify(await closeChildren(binding, ownership, runId, drain ? "drain" : "cancel")),
				),
			);
			if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
				throw new TypeError("Invalid stored child IDs");
			if (drain) for (const [index, id] of ids.entries()) await waitForChild(`owned:${index}`, id, adapterPrefix);
		}
		return result;
	};
}

/**
 * `DurableEngine` adapter backed by a Cloudflare Workers `Workflow` binding.
 * Pairs with `createCloudflareWorkflowHandler()` inside your `WorkflowEntrypoint`.
 */
export class CloudflareWorkflowsEngine implements DurableEngine {
	readonly buffersSignals = false;
	readonly validatesSignals = true;
	readonly supportsSignalBufferCallback = true;
	readonly durableStartIds = true;

	readonly #binding: CloudflareWorkflowBinding<CloudflareWorkflowPayload>;
	readonly #ownership?: CloudflareOwnership;
	readonly canOwnConversation?: NonNullable<DurableEngine["canOwnConversation"]>;
	readonly taskGraphSource?: NonNullable<DurableEngine["taskGraphSource"]>;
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
			if (hasOwnershipMethod(ownership, "listTasks"))
				this.taskGraphSource = () =>
					workflowGraph(
						() => ownership.listTasks(),
						async (id) => {
							try {
								return (await (await this.#binding.get(id)).status()).status;
							} catch (error) {
								if (isNotFoundError(error)) return;
								throw error;
							}
						},
						this.#shutdown.signal,
					);
			this.canOwnConversation = async (runId, scope) =>
				scope ? undefined : (await ownership.accepting(runId)) && (await this.getRun(runId))?.status === "running";
			this.startRunForOwner = async (owner, request) => {
				const submitted = snapshotRunOptions(request);
				const status = await this.getRun(owner);
				return this.#start(submitted, { id: owner, live: status?.status === "running" });
			};
		}
		this.#pollIntervalMs = Math.max(25, options.pollIntervalMs ?? 200);
	}

	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void {
		this.#shutdown.signal.throwIfAborted();
		registerWorkflowDefinitions(this.#workflows, definitions.workflows, definitions.activities);
	}

	async startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return this.#start(snapshotRunOptions(options));
	}
	async #start<I extends EngineJsonValue>(options: StartRunOptions<I>, owner?: { id: string; live: boolean }) {
		if (this.#shutdown.signal.aborted) throw new Error("CloudflareWorkflowsEngine is closed");
		const def = selectWorkflowVersion(this.#workflows.get(options.workflow), options.version);
		const version = options.version ?? (def ? (def.version ?? 1) : undefined);
		const params: CloudflareWorkflowPayload = {
			...(def ? { definitionRevision: await workflowRevision(def) } : {}),
			workflow: options.workflow,
			...(version === undefined ? {} : { version }),
			input: options.input,
			...(options.concurrencyKey === undefined ? {} : { concurrencyKey: options.concurrencyKey }),
			...(options.trace === undefined ? {} : { trace: options.trace }),
		};
		const started = await dispatch(
			this.#binding,
			this.#ownership,
			options.runId,
			owner?.live ? { ...params, parentRunId: owner.id, parentClosePolicy: "cancel" } : params,
			owner?.live ? undefined : owner?.id,
		);
		if (started)
			this.#runWorkflowMeta.set(options.runId, {
				workflow: started.workflow,
				...(started.version === undefined ? {} : { version: started.version }),
			});
		return { runId: options.runId, created: started !== undefined };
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
		request: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		if (this.#shutdown.signal.aborted) return "closed";
		const options = snapshotSignalOptions(request);
		const run = await this.#lookup(options.runId);
		if (!run) return "not_found";
		if (run.state.status !== "running") return "closed";
		const { instance } = run;

		const { payload } = prepareSignal(options, this.#signalValidators(options), null, cloneJson);
		if (options.buffer && (await options.buffer(cloneJson(payload))) === "duplicate") return "duplicate";
		try {
			await instance.sendEvent({
				type: encodeCloudflareEventType(options.signal, options.key),
				payload: JSON.stringify(payload),
			});
			return "delivered";
		} catch (error) {
			if (isNotFoundError(error) || (await isAlreadySettledError(error, instance))) {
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
		if (run.state.status !== "running") {
			if (this.#ownership && run.state.status === "failed")
				await closeChildren(this.#binding, this.#ownership, runId, "cancel");
			else await this.#ownership?.seal(runId);
			return "settled";
		}
		const outcome = await terminate(this.#binding, this.#ownership, runId, run.instance);
		this.#runWorkflowMeta.delete(runId);
		return outcome;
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
