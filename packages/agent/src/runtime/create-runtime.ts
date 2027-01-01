import type { RuntimeOptions } from "./runtime-options.ts";
import type {
	CreateRuntimeOptions,
	StartWorkflowOptions,
	WorkflowHandle,
	Conversation,
	AgentRuntime,
} from "./agent-runtime.ts";
import { GATE_RECHECK_SIGNAL, PENDING_GATES_STATE, type PendingGate } from "../execution/workflow-steps.ts";
import { raceWithAbort, randomUUID, isTimerInterval } from "@tome/kit/platform";
import { documentLifecycle } from "../documents/document-service.ts";
import {
	TOME_ATTRIBUTION,
	mergeClientIdentity,
	withClientIdentity,
	type AssistantMessage,
	type ClientIdentity,
	type Models,
} from "@tome/ai";
import { BACKGROUND_CONTEXT, withCancel, withoutAbortSignal, type Context } from "@tome/kit/context";
import { cloneJson, type JsonValue } from "@tome/kit/json";
import { closeOnce, notifyObserver } from "@tome/kit/observer";
import type { NativeWatchHandle } from "@tome/kit/watch";
import { watchDocument, watchDocuments, readTaskGraph, watchTaskGraph, watchTaskTree } from "../observations.ts";
import { NOOP_TELEMETRY_CONTEXT } from "@tome/telemetry";
import { createAgentActivities } from "../activities/index.ts";
import { readContext } from "../agents/model-context.ts";
import { configureAgent, validateAgentChange } from "../agents/resolve-agent.ts";
import { ResetEntry } from "../conversations/entries.ts";
import { readDefinedState, updateDefinedState, writeDefinedState } from "../conversations/state.ts";
import {
	ConversationLiveProjection,
	ConversationViewSource,
	readConversationSnapshot,
	visibleProgress,
} from "../conversations/conversation-view.ts";
import { InProcessEngine } from "../engine/in-process-engine.ts";
import {
	selectWorkflowVersion,
	snapshotSignalOptions,
	prepareSignal,
	type ActivityMap,
	type DurableEngine,
	type EngineJsonValue,
	type SignalValidator,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { ConversationNotFound, RuntimeClosedError } from "../errors.ts";
import { createRegistry } from "../extensions/extension-registry.ts";
import {
	cancelSubagentsForRun,
	listSubagents,
	spawnSubagent as spawnSubagentImpl,
} from "../subagents/subagent-lifecycle.ts";
import { runTaskGraph as runTaskGraphImpl } from "../subagents/task-graph.ts";
import { MemoryConversationStore } from "../store/memory-conversation-store.ts";
import { addUsage } from "../store/submission-admission.ts";
import type { ConversationReadStore, ConversationStore } from "../store/conversation-store.ts";
import { LiveStreamHub } from "../stream/index.ts";
import { writeConversation } from "./conversation-ownership.ts";
import { customWorkflowName, prepareWorkflowRegistration } from "./workflow-registration.ts";
import type { RuntimeSettings } from "../agents/agent-options.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { Cursor, UsageState } from "../conversations/conversation-records.ts";
import { installAgentExtensions } from "./agent-extensions.ts";
import type { RegistryReader, Extension } from "../extensions/agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import {
	CONTEXT_COMPACTION_ID,
	type ContextCompactionInput,
	type ContextCompactionOutput,
} from "../workflows/index.ts";
import { sendBufferedSignal } from "./signal-delivery.ts";
import { createSubmissionService } from "./submission-service.ts";
import { agentLifecycle } from "./agent-lifecycle.ts";

/** Client identity used for requests when the host supplies none. */
export const DEFAULT_RUNTIME_IDENTITY: ClientIdentity = { attribution: TOME_ATTRIBUTION };

function makeModelsGetter(models: RuntimeOptions["models"], identity?: ClientIdentity): () => Models {
	const resolved = mergeClientIdentity(DEFAULT_RUNTIME_IDENTITY, identity);
	if (typeof models === "function") return () => withClientIdentity(models(), resolved);
	const wrapped = withClientIdentity(models, resolved);
	return () => wrapped;
}

/** Create an agent runtime. Without a supplied store or engine, conversations and work live in memory. */
export function createRuntime<T extends ToolRegistration = ToolRegistration>(
	options: CreateRuntimeOptions<NoInfer<T>>,
): AgentRuntime<T> {
	if (options.registry && options.extensions?.length)
		throw new TypeError(
			"Supply a registry or a list of extensions. Use createRegistry(extensions) to initialize both.",
		);
	if (options.pollIntervalMs !== undefined && options.pollIntervalMs !== 0 && !isTimerInterval(options.pollIntervalMs))
		throw new RangeError("Invalid runtime pollIntervalMs");
	const store: ConversationStore = options.store ?? new MemoryConversationStore();
	const ownsStore = options.ownsStore ?? options.store === undefined;
	const engine: DurableEngine =
		options.engine ??
		new InProcessEngine({
			...(options.now ? { now: options.now } : {}),
			...(store instanceof MemoryConversationStore ? { terminalParticipants: [documentLifecycle(store)] } : {}),
		});
	const ownsEngine = options.ownsEngine ?? options.engine === undefined;
	const readOnly = engine.readOnly === true;
	if (readOnly !== (store.readOnly === true))
		throw new TypeError("Open both the store and engine read-only to inspect a runtime.");
	const registry: RegistryReader<T> = options.registry ?? createRegistry<T>(options.extensions ?? []);
	const observations = new Set<NativeWatchHandle<unknown>>();
	const openingObservations = new Set<(reason?: unknown) => void>();
	const trackObservation = async <V>(
		open: (context: Context) => Promise<NativeWatchHandle<V>>,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<NativeWatchHandle<V>> => {
		const opening = withCancel(context);
		openingObservations.add(opening.cancel);
		try {
			const watch = await open(opening.context);
			if (closed) {
				await watch.stop();
				throw new RuntimeClosedError();
			}
			observations.add(watch);
			void watch.closed.then(() => observations.delete(watch));
			return watch;
		} finally {
			openingObservations.delete(opening.cancel);
		}
	};
	const report: NonNullable<typeof options.onReport> = (error, info, context) =>
		notifyObserver(() => options.onReport?.(error, info, context));
	const stream =
		options.stream ?? new LiveStreamHub({ onError: (error) => report(error, { kind: "listener_error" }) });
	const now = options.now ?? Date.now;
	const telemetry = options.telemetry ?? NOOP_TELEMETRY_CONTEXT;
	const settingsGetter = (): RuntimeSettings | undefined =>
		typeof options.settings === "function" ? options.settings() : options.settings;
	const modelsGetter = makeModelsGetter(options.models, options.identity);

	const {
		host,
		activities,
		close: closeActivities,
	} = createAgentActivities({
		store,
		engine,
		...(engine.buffersSignals === true
			? {
					wakeGate: async (runId: string, key: string) => {
						await engine.sendSignal({ runId, signal: GATE_RECHECK_SIGNAL, key, payload: null });
					},
				}
			: {}),
		stream,
		models: modelsGetter,
		registry,
		...(options.prepareTools && { prepareTools: options.prepareTools }),
		...(options.onPrompt && { onPrompt: options.onPrompt }),
		...(options.env ? { env: options.env } : {}),
		settings: settingsGetter,
		now,
		report,
		telemetry,
	});

	const prepareJobs = (extensions: readonly Extension<T>[]) =>
		prepareWorkflowRegistration([...extensions, options], activities, engine.supervisedChildren === true);
	const registerJobs = () => {
		const { definitions, workflows, activities } = prepareJobs(registry.snapshot().installed());
		engine.register({ workflows, activities });
		return definitions;
	};

	let closed = false;
	const liveProjection = new ConversationLiveProjection();
	const viewSources = new Set<ConversationViewSource>();
	const ensureOpen = (context?: Context) => {
		if (closed) throw new RuntimeClosedError();
		context?.abortSignal?.throwIfAborted();
	};

	const ensureWritable = (context?: Context) => {
		ensureOpen(context);
		if (readOnly) throw new Error("Cannot change a read-only runtime");
	};

	const submissions = createSubmissionService(host, engine, options, liveProjection, () => closed, ensureWritable);
	const { submit, makeHandle, startInConversation } = submissions;
	const viewObservation = store.observationSource?.(async () => null);
	const viewPosition = viewObservation?.position?.bind(viewObservation);
	const viewSource = (id: ConversationId): ConversationViewSource => {
		const source = new ConversationViewSource(
			makeConversation(id),
			() => liveProjection.current(id),
			async (opts, context) => {
				const read = async (bound: ConversationReadStore) => {
					const snapshot = await readConversationSnapshot(bound, id, opts, context);
					const state: Record<string, JsonValue> = Object.create(null);
					for (const namespace of opts.namespaces ?? []) {
						const value = await bound.getState<JsonValue>(id, namespace, undefined, context);
						if (value !== undefined) state[namespace] = value;
					}
					const persistedProgress =
						snapshot.activeRun && bound.listProgress
							? await bound.listProgress(id, undefined, context)
							: undefined;
					return {
						...snapshot,
						state,
						...(persistedProgress === undefined ? {} : { persistedProgress }),
					};
				};
				return store.readTransaction ? store.readTransaction(read) : read(store);
			},
			store.subscribeCommits?.bind(store) ?? viewObservation?.subscribe?.bind(viewObservation),
			() => viewSources.delete(source),
			viewPosition,
			(error) => report(error, { kind: "listener_error" }),
		);
		viewSources.add(source);
		return source;
	};
	const makeConversation = (id: ConversationId): Conversation<T> => {
		const conv: Conversation<T> = {
			id,
			agent: (context = BACKGROUND_CONTEXT) => host.resolveAgent(id, context),
			async configure(change, context = BACKGROUND_CONTEXT) {
				ensureWritable(context);
				await configureAgent(store, id, change, undefined, context);
			},
			submit: (draft, context = BACKGROUND_CONTEXT) => submit(id, draft, context),
			submitWithState: (draft, update, context = BACKGROUND_CONTEXT) => submit(id, draft, context, update),
			async prompt(content, promptOpts) {
				const ctx = promptOpts?.context ?? BACKGROUND_CONTEXT;
				const handle = await this.submit(
					{
						type: "input",
						content,
						...(promptOpts?.requestId === undefined ? {} : { requestId: promptOpts.requestId }),
					},
					ctx,
				);
				const submission = await handle.wait(ctx);
				const view = await this.context(undefined, ctx);
				let answer: AssistantMessage | undefined;
				let answerEntryId: EntryId | undefined;
				if (submission.settlement.status === "done" && submission.settlement.answerEntryId !== undefined) {
					answerEntryId = submission.settlement.answerEntryId;
					const entry = await store.getEntry(id, answerEntryId, ctx);
					answer = entry?.model?.find((m): m is AssistantMessage => m.role === "assistant");
				}
				return {
					submission,
					...(answer === undefined ? {} : { answer }),
					...(answerEntryId === undefined ? {} : { answerEntryId }),
					messages: view.messages,
				};
			},
			steer(content, opts) {
				return this.submit(
					{
						type: "input",
						content,
						whenBusy: "steer",
						...(opts?.requestId === undefined ? {} : { requestId: opts.requestId }),
					},
					opts?.context,
				);
			},
			followUp(content, opts) {
				return this.submit(
					{
						type: "input",
						content,
						whenBusy: "followUp",
						...(opts?.requestId === undefined ? {} : { requestId: opts.requestId }),
					},
					opts?.context,
				);
			},
			async compact(instructions, context = BACKGROUND_CONTEXT) {
				ensureWritable(context);
				const runId = `compact:${id}:${randomUUID()}`;
				await startInConversation<ContextCompactionInput>(
					id,
					{
						runId,
						workflow: CONTEXT_COMPACTION_ID,
						concurrencyKey: `conversation:${id}:compact`,
						input: {
							conversationId: id,
							reason: "manual",
							blocking: false,
							...(instructions === undefined ? {} : { instructions }),
						},
					},
					context,
				);
				return engine.waitForRun<ContextCompactionOutput>(runId, context.abortSignal);
			},
			async reset(handoff, context = BACKGROUND_CONTEXT) {
				const handle = await this.submit(
					{
						type: "write",
						entry: {
							kind: ResetEntry.kind,
							head: "self",
							...(handoff === undefined
								? {}
								: { model: [{ role: "user", content: handoff, timestamp: now() }] }),
						},
					},
					context,
				);
				const settled = await handle.wait(context);
				if (settled.settlement.status === "unanswered") {
					const reason = settled.settlement.reason;
					throw new Error(`Conversation reset was not applied (${reason})`);
				}
			},
			async fork(atEntryId, forkOpts, context = BACKGROUND_CONTEXT) {
				ensureWritable(context);
				const { idempotencyKey, ownerRunId, metadata, agent } = cloneJson(forkOpts ?? {});
				if (idempotencyKey !== undefined && !store.supportsIdempotentForks)
					throw new Error("Store does not support idempotent forks");
				if (agent) validateAgentChange(agent);
				const created = await writeConversation(engine, store, ownerRunId, (bound) =>
					bound.forkConversation(
						id,
						atEntryId,
						{
							...(idempotencyKey === undefined ? {} : { idempotencyKey }),
							...(ownerRunId === undefined ? {} : { ownerRunId }),
							...(metadata === undefined ? {} : { metadata }),
							now: now(),
						},
						context,
					),
				);
				if (agent) {
					await configureAgent(
						store,
						created.id,
						agent,
						idempotencyKey === undefined
							? undefined
							: { idempotencyKey: JSON.stringify(["fork", idempotencyKey]) },
						context,
					);
				}
				return makeConversation(created.id);
			},
			context: (opts, context = BACKGROUND_CONTEXT) =>
				readContext(store, id, { ...opts, cache: host.contextCache }, context),
			entries: (query = {}, limit = 100, cursor, context = BACKGROUND_CONTEXT) =>
				store.scanEntries({ ...query, conversationId: id }, limit, cursor, context),
			async snapshot(snapOpts, context = BACKGROUND_CONTEXT) {
				ensureOpen();
				const page = { ...snapOpts };
				const read = (bound: ConversationReadStore) => readConversationSnapshot(bound, id, page, context);
				return store.readTransaction ? store.readTransaction(read) : read(store);
			},
			async liveProgress(context = BACKGROUND_CONTEXT) {
				ensureOpen();
				if (!store.listProgress) return [];
				const progress = await store.listProgress(id, undefined, context);
				const active = await store.getActiveRun(id, context);
				return active ? progress.filter((record) => visibleProgress(record, active.runId)) : [];
			},
			usage: (context = BACKGROUND_CONTEXT) => store.getUsage(id, context),
			getState: (namespace, opts, context = BACKGROUND_CONTEXT) => store.getState(id, namespace, opts, context),
			putState: async (namespace, value, opts, context = BACKGROUND_CONTEXT) => {
				ensureWritable(context);
				await store.putState(id, namespace, value, opts, context);
				stream.publish({ type: "state_changed", conversationId: id, namespace });
			},
			readState: (state, opts, context = BACKGROUND_CONTEXT) => readDefinedState(store, id, state, opts, context),
			writeState: async (state, value, context = BACKGROUND_CONTEXT) => {
				ensureWritable(context);
				await writeDefinedState(store, id, state, value, context);
				stream.publish({ type: "state_changed", conversationId: id, namespace: state.namespace });
			},
			updateState: async (state, updater, context = BACKGROUND_CONTEXT) => {
				ensureWritable(context);
				const value = await updateDefinedState(store, id, state, updater, context);
				stream.publish({ type: "state_changed", conversationId: id, namespace: state.namespace });
				return value;
			},
			async abort(target, context = BACKGROUND_CONTEXT) {
				ensureWritable(context);
				const cleanupContext = withoutAbortSignal(context);
				const wait = <T>(operation: Promise<T>) => raceWithAbort(operation, context.abortSignal);
				const runId = typeof target === "object" ? target.runId : undefined;
				const reason = typeof target === "object" ? target.reason : target;
				const active = await wait(store.getActiveRun(id, context));
				if (typeof target === "object" && active?.runId !== runId) return;
				const stopChildren = () =>
					cancelSubagentsForRun(
						runtimeApi,
						conv,
						active?.runId,
						reason ?? "Parent conversation aborted",
						cleanupContext,
					);
				if (!active) {
					await wait(stopChildren());
					return;
				}
				const pendingStart = submissions.pendingStart(active.runId);
				if (pendingStart) {
					await wait(Promise.allSettled([pendingStart]));
				}
				context.abortSignal?.throwIfAborted();
				const [cancelStatus] = await wait(Promise.all([engine.cancelRun(active.runId, reason), stopChildren()]));
				if (cancelStatus === "cancelled") {
					const runState = await wait(engine.getRun(active.runId));
					if (runState?.status === "running") {
						await wait(engine.waitForRun(active.runId, context.abortSignal));
					}
				}
				context.abortSignal?.throwIfAborted();
				const afterCancel = await wait(store.getActiveRun(id, cleanupContext));
				if (!afterCancel || afterCancel.runId === active.runId) await wait(stopChildren());
				const stillActive = await wait(store.getActiveRun(id, cleanupContext));
				if (stillActive?.runId === active.runId) {
					const finalState = await wait(engine.getRun(active.runId));
					context.abortSignal?.throwIfAborted();
					if (finalState?.status !== "running") {
						await submissions.settleUnanswered(
							id,
							stillActive,
							{ reason: "aborted" },
							"withdraw",
							cleanupContext,
						);
					}
				}
			},
			waitForIdle: (context) => submissions.waitForIdle(id, context),
			spawnSubagent: (spec) => spawnSubagentImpl(runtimeApi, { ...spec, parentConversation: conv }),
			subagents: (context = BACKGROUND_CONTEXT) => {
				ensureOpen();
				return listSubagents(runtimeApi, conv, context);
			},
			runTaskGraph: (nodes, graphOpts) =>
				runTaskGraphImpl(runtimeApi, nodes, {
					...graphOpts,
					parentConversation: conv,
				}),
			reloadAgent: (blueprint, reloadOpts, context = BACKGROUND_CONTEXT) =>
				lifecycle.reloadAgent(
					blueprint,
					{
						conversations: [id],
						...(reloadOpts?.preserveFields === undefined ? {} : { preserveFields: reloadOpts.preserveFields }),
					},
					context,
				),
			subscribe: (listener) => stream.subscribe(id, listener),
			watch: (context = BACKGROUND_CONTEXT) => stream.watch(id, context),
			watchView: async (opts, context) => {
				ensureOpen();
				return viewSource(id).watch(opts, context);
			},
			observeView: async (observer, opts, context) => {
				ensureOpen();
				return viewSource(id).observe(observer, opts, context);
			},
		};
		return conv;
	};

	const sendSignalInternal = async <V extends EngineJsonValue = EngineJsonValue>(
		runId: string,
		signal: string | SignalValidator<V>,
		key: string,
		payload: V,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> => {
		ensureWritable(context);
		const request = {
			runId,
			signal: typeof signal === "string" ? signal : signal.name,
			key,
			payload,
			...(typeof signal === "string" ? {} : { validator: signal }),
		};
		if (engine.validatesSignals && (engine.buffersSignals || !engine.supportsSignalBufferCallback)) {
			return engine.sendSignal(request);
		}
		const captured = snapshotSignalOptions(request);
		if (engine.validatesSignals) {
			return sendBufferedSignal(
				store,
				captured,
				context,
				(buffer) => engine.sendSignal({ ...captured, buffer }),
				ensureOpen,
			);
		}
		const validated = prepareSignal(captured, undefined, null, cloneJson);
		const delivery = { runId, signal: request.signal, key, payload: validated.payload };
		if (engine.buffersSignals) return engine.sendSignal(delivery);
		return sendBufferedSignal(
			store,
			delivery,
			context,
			async (buffer) => {
				const state = await engine.getRun(runId);
				if (!state) return "not_found";
				if (state.status !== "running") return "closed";
				if ((await buffer(delivery.payload)) === "duplicate") return "duplicate";
				return engine.sendSignal(delivery);
			},
			ensureOpen,
		);
	};

	const assertCustomRunId = (runId: string): string => {
		const trimmed = runId.trim();
		if (!trimmed) {
			throw new Error("Workflow runId must be a non-empty string");
		}
		if (trimmed.startsWith("run:") || trimmed.startsWith("compact:")) {
			throw new Error(`Workflow runId "${trimmed}" uses a reserved conversation prefix`);
		}
		return trimmed;
	};

	const makeWorkflowHandle = <R extends EngineJsonValue = EngineJsonValue>(
		runId: string,
		created: boolean,
	): WorkflowHandle<R> => ({
		runId,
		created,
		status: () => {
			ensureOpen();
			return engine.getRun<R>(runId);
		},
		result: (context = BACKGROUND_CONTEXT) => {
			ensureOpen();
			return engine.waitForRun<R>(runId, context.abortSignal);
		},
		signal: (signal, key, payload, context = BACKGROUND_CONTEXT) =>
			sendSignalInternal(runId, signal, key, payload, context),
		cancel: async (reason) => {
			ensureWritable();
			return engine.cancelRun(runId, reason);
		},
	});

	const recheckPendingGates = async () => {
		if (engine.buffersSignals !== true) return;
		let cursor: Cursor | undefined;
		do {
			const page = await store.listConversations(256, cursor);
			for (const conversation of page.items) {
				if (closed) return;
				const active = await store.getActiveRun(conversation.id);
				if (!active) continue;
				const pending = await store.getState<PendingGate[]>(conversation.id, PENDING_GATES_STATE);
				for (const gate of pending ?? []) {
					if (closed) return;
					if (gate.runId === active.runId || (await engine.getRun(gate.runId))?.status === "running") {
						await host.wakeGate?.(gate.runId, gate.key);
					}
				}
			}
			cursor = page.next;
		} while (cursor !== undefined);
	};
	let gateRechecks = Promise.resolve();
	const requestGateRechecks = () => {
		gateRechecks = gateRechecks.then(recheckPendingGates).catch((error) => {
			if (!closed) report(error, { kind: "host_error", callback: "recheckPendingGates" });
		});
	};
	let registeredWorkflowDefs: ReturnType<typeof registerJobs> | undefined;
	const startExecution = () => {
		const unsubRegistry = registry.subscribe(() => {
			if (closed || !registeredWorkflowDefs) return;
			try {
				registeredWorkflowDefs = registerJobs();
			} catch (error) {
				if (!closed) report(error, { kind: "host_error", callback: "syncRegisteredJobs" });
			}
			requestGateRechecks();
		});
		let unsubscribeValidation: (() => void) | undefined;
		let unsubscribeStream: (() => void) | undefined;
		try {
			unsubscribeValidation = registry.beforeChange?.((next) => {
				prepareJobs(next.installed());
			});
			unsubscribeStream = submissions.subscribe();
			// Leave a caller's running jobs intact if any observation hook refused registration.
			if (options.agents) installAgentExtensions(registry, options.agents, prepareJobs);
			registeredWorkflowDefs = registerJobs();
		} catch (error) {
			closed = true;
			const onError = (issue: unknown) => report(issue, { kind: "listener_error" });
			if (unsubscribeStream) notifyObserver(unsubscribeStream, onError);
			if (unsubscribeValidation) notifyObserver(unsubscribeValidation, onError);
			notifyObserver(unsubRegistry, onError);
			throw error;
		}
		const startupDispatch = submissions.startRecovery();
		requestGateRechecks();
		return { unsubRegistry, unsubscribeStream, unsubscribeValidation, startupDispatch };
	};
	const execution = readOnly ? undefined : startExecution();

	const lifecycle = agentLifecycle(store, engine, registry, now, ensureWritable, makeConversation);
	function scheduleOperation<Args extends unknown[], Result>(
		read: () => ((...args: Args) => Promise<Result>) | undefined,
		check = ensureWritable,
	) {
		return async (...args: Args) => {
			check();
			const run = read();
			if (!run) throw new Error("Engine does not support durable schedules");
			return run.apply(engine, args);
		};
	}

	const runtimeApi: AgentRuntime<T> = {
		store,
		engine,
		stream,
		registry,
		watchDocument(identity, opts, context) {
			ensureOpen();
			return trackObservation((ctx) => watchDocument(store, identity, opts, ctx), context);
		},
		watchDocuments(query, opts, context) {
			ensureOpen();
			return trackObservation((ctx) => watchDocuments(store, query, opts, ctx), context);
		},
		async taskGraph(context) {
			ensureOpen();
			return readTaskGraph(engine, context);
		},
		watchTaskGraph(opts, context) {
			ensureOpen();
			return trackObservation((ctx) => watchTaskGraph(engine, opts, ctx), context);
		},
		watchTaskTree(rootRunId, opts, context) {
			ensureOpen();
			return trackObservation((ctx) => watchTaskTree(engine, rootRunId, opts, ctx), context);
		},
		...lifecycle,
		async openConversation(id, context = BACKGROUND_CONTEXT) {
			ensureOpen();
			const found = await store.getConversation(id, context);
			return found ? makeConversation(id) : undefined;
		},
		async run(blueprint, input, runOpts) {
			const ctx = runOpts?.context ?? BACKGROUND_CONTEXT;
			ensureWritable(ctx);
			const prompt = cloneJson(input);
			const conversation = await lifecycle.fromAgent(blueprint, runOpts?.agent ? { agent: runOpts.agent } : {}, ctx);
			const result = await conversation.prompt(prompt, { context: ctx });
			return { ...result, conversation };
		},
		spawnSubagent: (spec) => spawnSubagentImpl(runtimeApi, spec),
		runTaskGraph: (nodes, graphOpts) => runTaskGraphImpl(runtimeApi, nodes, graphOpts),
		async listOwnedConversations(ownerRunId, limit, cursor, context = BACKGROUND_CONTEXT) {
			if (!store.listOwnedConversations) throw new Error("Store does not support task-owned conversations");
			return store.listOwnedConversations(ownerRunId, limit, cursor, context);
		},
		listConversations: (limit, cursor, context = BACKGROUND_CONTEXT) =>
			store.listConversations(limit, cursor, context),
		async submission(id, context = BACKGROUND_CONTEXT) {
			const rec = await store.getSubmission(id, context);
			return rec ? makeHandle(rec.id, rec.runId) : undefined;
		},
		async usage(context = BACKGROUND_CONTEXT): Promise<UsageState> {
			const totals: UsageState = { models: Object.create(null), tools: Object.create(null) };
			let cursor: Cursor | undefined;
			do {
				context.abortSignal?.throwIfAborted();
				const page = await store.listConversations(256, cursor, context);
				for (const conv of page.items) {
					context.abortSignal?.throwIfAborted();
					const single = await store.getUsage(conv.id, context);
					for (const bucket of ["models", "tools"] as const) {
						const total = totals[bucket];
						for (const [key, usage] of Object.entries(single[bucket])) {
							total[key] = addUsage(total[key], usage);
						}
					}
				}
				cursor = page.next;
			} while (cursor !== undefined);
			return { models: { ...totals.models }, tools: { ...totals.tools } };
		},
		async startWorkflow<
			I extends EngineJsonValue = EngineJsonValue,
			R extends EngineJsonValue = EngineJsonValue,
			A extends ActivityMap = ActivityMap,
		>(
			workflow: WorkflowDefinition<I, R, A> | string,
			input: I,
			wfOpts?: StartWorkflowOptions,
		): Promise<WorkflowHandle<R>> {
			ensureWritable();
			const workflowName = customWorkflowName(
				typeof workflow === "string" ? workflow : workflow.name,
				wfOpts?.concurrencyKey,
			);
			const versions = registeredWorkflowDefs?.get(workflowName);
			if (!versions) {
				throw new Error(`Unknown workflow "${workflowName}". Register it via createRuntime({ workflows: [...] }).`);
			}
			if (typeof workflow !== "string") {
				if (wfOpts?.version !== undefined) {
					throw new Error(
						`Cannot override version (${wfOpts.version}) when starting typed workflow "${workflowName}" v${workflow.version ?? 1}. Pass the target WorkflowDefinition or the workflow name string.`,
					);
				}
				const registered = versions.get(workflow.version ?? 1);
				if (registered !== workflow) {
					throw new Error(
						`Workflow definition "${workflowName}" v${workflow.version ?? 1} is not the registered definition instance for this runtime. Pass the exact registered WorkflowDefinition or start by workflow name string.`,
					);
				}
			}
			const selected = typeof workflow === "string" ? selectWorkflowVersion(versions, wfOpts?.version) : workflow;
			if (!selected) throw new Error(`Unknown workflow "${workflowName}" version ${wfOpts?.version}`);
			const runId =
				wfOpts?.runId === undefined ? `wf:${workflowName}:${randomUUID()}` : assertCustomRunId(wfOpts.runId);
			const trace = wfOpts?.trace ?? options.trace;
			const res = await engine.startRun<I>({
				runId,
				workflow: workflowName,
				version: selected.version ?? 1,
				input,
				...(wfOpts?.concurrencyKey === undefined ? {} : { concurrencyKey: wfOpts.concurrencyKey }),
				...(trace === undefined ? {} : { trace }),
			});
			return makeWorkflowHandle<R>(res.runId, res.created);
		},
		workflow<R extends EngineJsonValue = EngineJsonValue>(runId: string): WorkflowHandle<R> {
			ensureOpen();
			return makeWorkflowHandle<R>(assertCustomRunId(runId), false);
		},
		sendSignal: sendSignalInternal,
		createSchedule: scheduleOperation(() => engine.createSchedule),
		getSchedule: scheduleOperation(() => engine.getSchedule, ensureOpen),
		listSchedules: scheduleOperation(() => engine.listSchedules, ensureOpen),
		updateSchedule: scheduleOperation(() => engine.updateSchedule),
		pauseSchedule: scheduleOperation(() => engine.pauseSchedule),
		resumeSchedule: scheduleOperation(() => engine.resumeSchedule),
		deleteSchedule: scheduleOperation(() => engine.deleteSchedule),
		triggerSchedule: scheduleOperation(() => engine.triggerSchedule),
		subscribe: (listener) => stream.subscribeAll(listener),
		close: closeOnce(async (context: Context = BACKGROUND_CONTEXT) => {
			closed = true;
			for (const cancel of openingObservations) cancel(new RuntimeClosedError());
			submissions.beginShutdown();
			const errors: unknown[] = [];
			const cleanup = async (dispose: () => unknown) => {
				try {
					await dispose();
				} catch (error) {
					errors.push(error);
				}
			};
			for (const watch of [...observations]) {
				await cleanup(() => watch.stop());
			}
			if (execution) await cleanup(execution.unsubscribeStream);
			for (const source of [...viewSources]) {
				await cleanup(() => source.close());
			}
			viewSources.clear();
			liveProjection.clear();
			if (execution) {
				await cleanup(execution.unsubRegistry);
				if (execution.unsubscribeValidation) await cleanup(execution.unsubscribeValidation);
				await cleanup(() => gateRechecks);
				await cleanup(() => execution.startupDispatch);
			}
			if (ownsEngine) await cleanup(() => engine.close());
			await cleanup(closeActivities);
			await cleanup(() => stream.close());
			if (ownsStore) await cleanup(() => store.close(context));
			if (errors.length === 1) throw errors[0];
			if (errors.length > 1) throw new AggregateError(errors, "Runtime shutdown failed");
		}),
	};
	return runtimeApi;
}

/** Open a saved conversation or throw ConversationNotFound if its ID is absent. */
export async function requireConversation<T extends ToolRegistration>(
	runtime: AgentRuntime<T>,
	id: ConversationId,
	context?: Context,
): Promise<Conversation<T>> {
	const found = await runtime.openConversation(id, context);
	if (!found) throw new ConversationNotFound(id);
	return found;
}
