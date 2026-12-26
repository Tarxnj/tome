import { raceWithAbort, randomUUID } from "@tome/spine/platform";
import { cleanupSessionResources, type Models } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal, withTelemetry, type Context } from "@tome/spine/context";
import type { JsonValue } from "@tome/spine/json";
import type { ExecutionEnv } from "@tome/environments";
import {
	isolateTelemetry,
	createTypedMetrics,
	createTypedSpanStarter,
	NOOP_TELEMETRY_CONTEXT,
	NOOP_TELEMETRY_METRICS,
	type TelemetryContext,
} from "@tome/telemetry";
import { ContextCache } from "../agents/model-context.ts";
import { AGENT_STATE_NS, PROVIDER_STATE_NS, resolveAgent, resolveSettings } from "../agents/resolve-agent.ts";
import { readDefinedState, updateDefinedState, writeDefinedState } from "../conversations/state.ts";
import type { ActivityContext, DurableEngine } from "@tome/core/engine";
import { isEngineInterruption } from "../execution/interruption.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { LiveStreamSink } from "../stream/index.ts";
import { AGENT_TELEMETRY_SCHEMA } from "../telemetry.ts";
import type { AgentHooks, HookApi } from "../extensions/hooks.ts";
import type { AgentState, RuntimeSettings, ResolvedRuntimeSettings } from "../agents/agent-options.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { Cursor, ForkStatePolicy } from "../conversations/conversation-records.ts";
import type { EnvTarget, ReportInfo, RuntimeOptions } from "./runtime-options.ts";
import type { RegistryReader, ResolvedAgent } from "../extensions/agent-extension.ts";
import type { ToolWakePayload } from "../execution/workflow-steps.ts";
import { copyToolWake } from "../tools/tool-input.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

/** Services that execute model, tool and compaction steps outside workflow replay. */
export interface ActivityHost {
	readonly store: ConversationStore;
	readonly engine?: Pick<DurableEngine, "getRun" | "cancelRun" | "waitForRun" | "taskTreeSource"> &
		Partial<
			Pick<
				DurableEngine,
				| "sendSignal"
				| "buffersSignals"
				| "validatesSignals"
				| "supportsSignalBufferCallback"
				| "startRunForOwner"
				| "startRunForOwnerInTransaction"
			>
		>;
	readonly wakeGate?: (runId: string, key: string) => Promise<void>;
	readonly gateRegistryToken?: () => string;
	readonly stream: LiveStreamSink;
	readonly models: () => Models;
	readonly registry: RegistryReader;
	readonly env: (target: EnvTarget, context: Context) => Promise<ExecutionEnv | undefined>;
	readonly settings: () => ResolvedRuntimeSettings;
	readonly now: () => number;
	readonly report: (error: unknown, info: ReportInfo, context?: Context) => void;
	readonly telemetry: TelemetryContext;
	readonly contextCache: ContextCache;
	readonly providerSessionIds: Set<string>;
	resolveAgent(conversationId: ConversationId, context?: Context): Promise<ResolvedAgent>;
	ensureProviderSessionId(conversationId: ConversationId, context?: Context): Promise<string>;
	makeHookApi(
		conversationId: ConversationId,
		runId: string,
		signal: AbortSignal,
		env: ExecutionEnv | undefined,
		wake?: ToolWakePayload,
	): HookApi;
	contextFor(actCtx: ActivityContext): Context;
	withStepSpan<T>(activityName: string, actCtx: ActivityContext, fn: (context: Context) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}

export async function clearCommittedProgress(
	host: ActivityHost,
	conversationId: ConversationId,
	runId: string,
	key: string | undefined,
	context: Context,
): Promise<void> {
	try {
		await host.store.deleteProgress?.(conversationId, runId, key, context);
	} catch (error) {
		host.report(error, { kind: "host_error", callback: "store.deleteProgress" }, context);
	}
}

/** Bind models, storage and host callbacks for a worker that runs agent activities. */
export type CreateActivityHostOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly store: ConversationStore;
	readonly engine?: NonNullable<ActivityHost["engine"]>;
	readonly wakeGate?: (runId: string, key: string) => Promise<void>;
	readonly stream: LiveStreamSink;
	readonly models: () => Models;
	readonly registry: RegistryReader<T>;
	readonly prepareTools?: RuntimeOptions<T>["prepareTools"];
	readonly env?:
		| ExecutionEnv
		| ((target: EnvTarget, context: Context) => ExecutionEnv | undefined | Promise<ExecutionEnv | undefined>);
	readonly settings?: () => RuntimeSettings | undefined;
	readonly now?: () => number;
	readonly report?: (error: unknown, info: ReportInfo, context?: Context) => void;
	readonly telemetry?: TelemetryContext;
};

/** Build the services used by createAgentActivities when hosting workers separately. */
export function createActivityHost<T extends ToolRegistration = ToolRegistration>(
	options: CreateActivityHostOptions<T>,
): ActivityHost {
	const contextCache = new ContextCache();
	const providerSessionIds = new Set<string>();
	const now = options.now ?? Date.now;
	const report = options.report ?? (() => {});
	const telemetry = isolateTelemetry(options.telemetry ?? NOOP_TELEMETRY_CONTEXT, (error, operation) =>
		report(error, { kind: "host_error", callback: `telemetry.${operation}` }),
	);
	const getSettings = () => resolveSettings(options.settings?.());

	const resolveEnv = async (target: EnvTarget, context: Context): Promise<ExecutionEnv | undefined> => {
		if (!options.env) return undefined;
		if (typeof options.env === "function") return await options.env(target, context);
		return options.env;
	};

	const resolveAgentFor = async (conversationId: ConversationId, context?: Context): Promise<ResolvedAgent> => {
		const read = () => options.store.getState<AgentState>(conversationId, AGENT_STATE_NS, undefined, context);
		let state = (await read()) ?? {};
		const pending = state.activeTools && options.prepareTools?.(state.activeTools);
		if (pending) {
			await raceWithAbort(pending, context?.abortSignal);
			state = (await read()) ?? {};
		}
		return resolveAgent(state, options.registry.snapshot(), (error, extension) =>
			report(error, { kind: "extension_error", extension }, context),
		);
	};

	const ensureProviderSessionId = async (conversationId: ConversationId, context?: Context): Promise<string> => {
		const existing = await options.store.getState<{ readonly sessionId?: string }>(
			conversationId,
			PROVIDER_STATE_NS,
			undefined,
			context,
		);
		if (existing?.sessionId) {
			providerSessionIds.add(existing.sessionId);
			return existing.sessionId;
		}
		const candidate = randomUUID();
		const stored = await options.store.updateState<{ readonly sessionId?: string }>(
			conversationId,
			PROVIDER_STATE_NS,
			(current) => (current?.sessionId ? undefined : { sessionId: candidate }),
			{ forkPolicy: "initial" },
			context,
		);
		const sessionId = stored?.sessionId ?? candidate;
		providerSessionIds.add(sessionId);
		return sessionId;
	};

	const contextFor = (actCtx: ActivityContext): Context => {
		return withAbortSignal(actCtx.signal, BACKGROUND_CONTEXT);
	};

	const metrics = createTypedMetrics(telemetry.metrics ?? NOOP_TELEMETRY_METRICS, [AGENT_TELEMETRY_SCHEMA]);
	const stepCounter = metrics.counter("tome.agent.steps");
	const stepDuration = metrics.histogram("tome.agent.step.duration");

	const withStepSpan = async <R>(
		activityName: string,
		actCtx: ActivityContext,
		fn: (context: Context) => Promise<R>,
	): Promise<R> => {
		const base = contextFor(actCtx);
		const parent =
			actCtx.trace && telemetry.propagation ? (telemetry.propagation.extract(actCtx.trace) ?? telemetry) : telemetry;
		const starter = createTypedSpanStarter(parent, [AGENT_TELEMETRY_SCHEMA]);
		const started = performance.now();
		return starter(
			"tome.agent.step",
			{
				"run.id": actCtx.runId,
				"step.key": actCtx.stepKey,
				activity: activityName,
				attempt: actCtx.attempt,
			},
			async (span) => {
				try {
					const out = await fn(withTelemetry(span, base));
					stepCounter.add(1, { activity: activityName, outcome: "ok" });
					stepDuration.record(performance.now() - started, { activity: activityName, outcome: "ok" }, span);
					return out;
				} catch (error) {
					stepCounter.add(1, { activity: activityName, outcome: "error" });
					stepDuration.record(performance.now() - started, { activity: activityName, outcome: "error" }, span);
					span.setStatus({ status: "error" });
					throw error;
				}
			},
		);
	};

	const makeHookApi = (
		conversationId: ConversationId,
		runId: string,
		signal: AbortSignal,
		env: ExecutionEnv | undefined,
		wake?: ToolWakePayload,
	): HookApi => ({
		conversationId,
		runId,
		get models() {
			return options.models();
		},
		get registry() {
			return options.registry.snapshot();
		},
		env,
		signal,
		...(wake === undefined ? {} : { wake: copyToolWake(wake) }),
		agent: (context?: Context) => resolveAgentFor(conversationId, context),
		now,
		entry: (id: EntryId, context?: Context) => options.store.getEntry(conversationId, id, context),
		entries: (query = {}, limit = 100, cursor?: Cursor, context?: Context) =>
			options.store.scanEntries({ ...query, conversationId }, limit, cursor, context),
		getState: <V = JsonValue>(namespace: string, context?: Context) =>
			options.store.getState<V>(conversationId, namespace, undefined, context),
		putState: <V = JsonValue>(
			namespace: string,
			value: V,
			putOpts?: { readonly forkPolicy?: ForkStatePolicy },
			context?: Context,
		) => options.store.putState(conversationId, namespace, value, putOpts, context),
		readState: (state, context?: Context) =>
			readDefinedState(options.store, conversationId, state, undefined, context),
		writeState: (state, value, context?: Context) =>
			writeDefinedState(options.store, conversationId, state, value, context),
		updateState: (state, updater, context?: Context) =>
			updateDefinedState(options.store, conversationId, state, updater, context),
	});

	let gateSnapshot = options.registry.snapshot();
	let gateToken = randomUUID();
	const gateRegistryToken = () => {
		const snapshot = options.registry.snapshot();
		if (snapshot !== gateSnapshot) {
			gateSnapshot = snapshot;
			gateToken = randomUUID();
		}
		return gateToken;
	};

	return {
		store: options.store,
		...(options.engine === undefined ? {} : { engine: options.engine }),
		...(options.wakeGate === undefined ? {} : { wakeGate: options.wakeGate }),
		stream: options.stream,
		models: options.models,
		registry: options.registry,
		gateRegistryToken,
		env: resolveEnv,
		settings: getSettings,
		now,
		report,
		telemetry,
		contextCache,
		providerSessionIds,
		resolveAgent: resolveAgentFor,
		ensureProviderSessionId,
		makeHookApi,
		contextFor,
		withStepSpan,
		async close(): Promise<void> {
			const ids = [...providerSessionIds];
			providerSessionIds.clear();
			await Promise.allSettled(ids.map(async (id) => cleanupSessionResources(id)));
			contextCache.clear();
		},
	};
}

export async function runEachHook<K extends keyof AgentHooks>(
	agent: ResolvedAgent,
	name: K,
	invoke: (handler: NonNullable<AgentHooks[K]>, extensionName: string) => Promise<void> | void,
	host: ActivityHost,
	signal: AbortSignal,
	context: Context,
): Promise<void> {
	for (const extension of agent.extensions) {
		const handler = extension.hooks?.[name];
		if (typeof handler !== "function") continue;
		signal.throwIfAborted();
		try {
			await invoke(handler, extension.name);
			signal.throwIfAborted();
		} catch (error) {
			if (signal.aborted || isEngineInterruption(error)) throw error;
			host.report(error, { kind: "extension_error", extension: extension.name, hook: String(name) }, context);
		}
	}
}
