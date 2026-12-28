import { retryLimit } from "@tome/ai/utils/retry";
import type { Context } from "@tome/spine/context";
import type { ConversationStore } from "../store/conversation-store.ts";
import type {
	AgentChange,
	AgentState,
	CompactionPolicy,
	CompactionSettings,
	ModelRef,
	RuntimeSettings,
	ResolvedRuntimeSettings,
} from "./agent-options.ts";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { PromptSection } from "../extensions/hooks.ts";
import type { RegistrySnapshot, ResolvedAgent } from "../extensions/agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import { wrapExecution } from "./tool-suspension.ts";

/** State namespace for a conversation's saved agent configuration. */
export const AGENT_STATE_NS = "tome.agent";
/** State namespace for provider-specific conversation data. */
export const PROVIDER_STATE_NS = "tome.provider";
export const INSTRUCTIONS_KEY = "instructions";

/** Fallback policies used when the host omits runtime settings. */
export const DEFAULT_SETTINGS: ResolvedRuntimeSettings = {
	retry: {
		enabled: true,
		maxRetries: 3,
		baseDelayMs: 1_000,
		maxDelayMs: 30_000,
	},
	compaction: {
		enabled: true,
		reserveTokens: 16_384,
		keepRecentTokens: 20_000,
		backgroundTokens: 32_768,
		modelOverrides: {},
	},
	stream: {},
	progress: {
		outputIntervalMs: 100,
		partialIntervalMs: 100,
		persist: true,
		interruptedModelStream: "commit_and_retry",
	},
	steeringMode: "one-at-a-time",
	followUpMode: "one-at-a-time",
	afterFailedRun: "keep",
	toolExecution: "parallel",
};

/** Apply defaults for the selected model. Only implicit summary thresholds scale down on smaller windows. */
export function resolveSettings(override?: RuntimeSettings, contextWindow = 0): ResolvedRuntimeSettings {
	const scale = contextWindow > 0 ? Math.min(1, contextWindow / 128_000) : 1;
	if (!override && scale === 1) return DEFAULT_SETTINGS;
	override ??= {};
	return {
		retry: {
			enabled: override.retry?.enabled ?? DEFAULT_SETTINGS.retry.enabled,
			maxRetries: retryLimit(override.retry?.maxRetries ?? DEFAULT_SETTINGS.retry.maxRetries),
			baseDelayMs: override.retry?.baseDelayMs ?? DEFAULT_SETTINGS.retry.baseDelayMs,
			maxDelayMs: override.retry?.maxDelayMs ?? DEFAULT_SETTINGS.retry.maxDelayMs,
		},
		compaction: {
			enabled: override.compaction?.enabled ?? DEFAULT_SETTINGS.compaction.enabled,
			reserveTokens:
				override.compaction?.reserveTokens ?? Math.floor(DEFAULT_SETTINGS.compaction.reserveTokens * scale),
			keepRecentTokens: override.compaction?.keepRecentTokens ?? DEFAULT_SETTINGS.compaction.keepRecentTokens,
			backgroundTokens:
				override.compaction?.backgroundTokens ?? Math.floor(DEFAULT_SETTINGS.compaction.backgroundTokens * scale),
			modelOverrides: override.compaction?.modelOverrides ?? {},
		},
		stream: override.stream ?? DEFAULT_SETTINGS.stream,
		progress: {
			outputIntervalMs: override.progress?.outputIntervalMs ?? DEFAULT_SETTINGS.progress.outputIntervalMs,
			partialIntervalMs:
				override.progress?.partialIntervalMs ??
				override.progress?.outputIntervalMs ??
				DEFAULT_SETTINGS.progress.partialIntervalMs,
			persist: override.progress?.persist ?? DEFAULT_SETTINGS.progress.persist,
			interruptedModelStream:
				override.progress?.interruptedModelStream ?? DEFAULT_SETTINGS.progress.interruptedModelStream,
		},
		steeringMode: override.steeringMode ?? DEFAULT_SETTINGS.steeringMode,
		followUpMode: override.followUpMode ?? DEFAULT_SETTINGS.followUpMode,
		afterFailedRun: override.afterFailedRun ?? DEFAULT_SETTINGS.afterFailedRun,
		toolExecution: override.toolExecution ?? DEFAULT_SETTINGS.toolExecution,
	};
}

function validateCompactionFields(policy: Partial<CompactionPolicy>): void {
	for (const key of ["reserveTokens", "keepRecentTokens", "backgroundTokens"] as const) {
		const value = policy[key];
		if (value === undefined) continue;
		if (!Number.isSafeInteger(value) || value < 0) {
			throw new RangeError(`compaction.${key} must be an integer 0 or more, got ${String(value)}`);
		}
	}
}

export function validateAgentChange(change: AgentChange): void {
	if (change.maxTurns !== undefined && change.maxTurns !== null) {
		if (!Number.isSafeInteger(change.maxTurns) || change.maxTurns < 1) {
			throw new RangeError(`maxTurns must be an integer 1 or more, got ${String(change.maxTurns)}`);
		}
	}
	if (change.compaction !== undefined && change.compaction !== null) {
		validateCompactionFields(change.compaction);
		if (change.compaction.modelOverrides) {
			for (const override of Object.values(change.compaction.modelOverrides)) {
				validateCompactionFields(override);
			}
		}
	}
}

/** Apply a configuration patch without modifying the original state. */
export function applyAgentChange(current: AgentState, change: AgentChange): AgentState {
	validateAgentChange(change);
	const next: Record<string, unknown> = { ...current };
	for (const [key, value] of Object.entries(change)) {
		if (value === null) delete next[key];
		else if (value !== undefined) next[key] = value;
	}
	return next;
}

/** Save agent overrides for one conversation. */
export async function configureAgent(
	store: Pick<ConversationStore, "updateState">,
	conversationId: ConversationId,
	change: AgentChange,
	options?: { readonly idempotencyKey?: string },
	context?: Context,
): Promise<AgentState> {
	const patch = structuredClone(change);
	validateAgentChange(patch);
	const updated = await store.updateState<AgentState>(
		conversationId,
		AGENT_STATE_NS,
		(current) => applyAgentChange(current ?? {}, patch),
		{
			forkPolicy: "asOf",
			...(options?.idempotencyKey === undefined ? {} : { idempotencyKey: options.idempotencyKey }),
		},
		context,
	);
	return updated ?? {};
}

/** Add named tools to a conversation's saved selection. */
export async function addToolsToAgent(
	store: ConversationStore,
	conversationId: ConversationId,
	names: readonly string[],
	options?: { readonly idempotencyKey?: string },
	context?: Context,
): Promise<void> {
	if (!names.length) return;
	const requested = [...names];
	await store.updateState<AgentState>(
		conversationId,
		AGENT_STATE_NS,
		(current) => {
			const existing = new Set(current?.addedTools);
			const before = existing.size;
			for (const name of requested) existing.add(name);
			if (existing.size === before) return undefined;
			return { ...current, addedTools: [...existing] };
		},
		{
			forkPolicy: "asOf",
			...(options?.idempotencyKey === undefined ? {} : { idempotencyKey: options.idempotencyKey }),
		},
		context,
	);
}

const sectionOwners = new WeakMap<PromptSection, string>();
const toolOwners = new WeakMap<ToolRegistration, string>();

export function sectionExtension(section: PromptSection): string | undefined {
	return sectionOwners.get(section);
}

export function toolExtension(tool: ToolRegistration): string | undefined {
	return toolOwners.get(tool);
}

function applyWrap<V>(
	items: Map<string, { item: V; owner: string }>,
	key: string,
	owner: string,
	transform: (item: V) => V,
	nameOf: (item: V) => string,
	report?: (error: unknown, extension: string) => void,
): void {
	const existing = items.get(key);
	if (!existing) return;
	try {
		const next = transform(existing.item);
		if (nameOf(next) !== key) throw new Error(`Wrapper renamed ${key} to ${nameOf(next)}`);
		items.set(key, { item: next, owner });
	} catch (error) {
		items.delete(key);
		report?.(error, owner);
	}
}

/** Resolve enabled tools, hooks and prompt sections from an agent configuration and a registry snapshot. */
export function resolveAgent<T extends ToolRegistration = ToolRegistration>(
	state: AgentState,
	snapshot: RegistrySnapshot<T>,
	report?: (error: unknown, extension: string) => void,
): ResolvedAgent<T> {
	const allowed = state.allowedExtensions ? new Set(state.allowedExtensions) : undefined;
	const disabled = new Set(state.disabledExtensions ?? []);
	const extensions = snapshot
		.installed()
		.filter((ext) => (!allowed || allowed.has(ext.name)) && !disabled.has(ext.name));

	const toolMap = new Map<string, { item: T; owner: string }>();
	const sectionMap = new Map<string, { item: PromptSection<T>; owner: string }>();

	for (const ext of extensions) {
		for (const tool of ext.tools ?? []) {
			toolMap.set(tool.name, { item: tool, owner: ext.name });
		}
		for (const sec of ext.sections ?? []) {
			sectionMap.set(sec.key, { item: sec, owner: ext.name });
		}
	}

	for (const ext of extensions) {
		for (const wrap of ext.wraps ?? []) {
			if (wrap.kind === "tool") {
				applyWrap(
					toolMap,
					wrap.tool,
					ext.name,
					(tool) => wrapExecution(tool, wrap.wrap),
					(tool) => tool.name,
					report,
				);
			} else if (wrap.kind === "section") {
				applyWrap(
					sectionMap,
					wrap.section,
					ext.name,
					(sec) => wrap.wrap(sec),
					(sec) => sec.key,
					report,
				);
			} else throw new TypeError(`Invalid wrapper in extension ${ext.name}`);
		}
	}

	const allTools: T[] = [];
	for (const { item: tool, owner } of toolMap.values()) {
		toolOwners.set(tool, owner);
		allTools.push(tool);
	}

	const sections: PromptSection<T>[] = [];
	if (state.instructions !== undefined) {
		const instrSection: PromptSection<T> = {
			key: INSTRUCTIONS_KEY,
			tag: false,
			render: () => state.instructions,
		};
		sectionOwners.set(instrSection, "agent");
		sections.push(instrSection);
	}
	for (const { item: sec, owner } of sectionMap.values()) {
		sectionOwners.set(sec, owner);
		sections.push(sec);
	}

	const activeFilter = state.activeTools ? new Set(state.activeTools) : undefined;
	const addedSet = new Set(state.addedTools ?? []);

	const callable: T[] = [];
	const modelTools: T[] = [];
	const deferred: T[] = [];

	for (const tool of allTools) {
		const callers = tool.callers ?? ["model", "tools"];
		const modelExposed = callers.includes("model");
		const allowedByActive = !activeFilter || activeFilter.has(tool.name) || addedSet.has(tool.name);
		const unlocked = !tool.deferred || addedSet.has(tool.name);
		if (callers.includes("tools") && (!modelExposed || allowedByActive)) {
			callable.push(tool);
		}
		if (!modelExposed) continue;
		if (!allowedByActive) continue;
		if (!unlocked) {
			deferred.push(tool);
		} else {
			modelTools.push(tool);
		}
	}

	return {
		...state,
		thinkingLevel: state.thinkingLevel ?? "off",
		extensions,
		tools: modelTools,
		callable,
		deferred,
		sections,
	};
}

/** Resolve the summary budget after applying conversation and model overrides. */
export function compactionPolicy(
	settings: ResolvedRuntimeSettings,
	model: ModelRef,
	conversation?: CompactionSettings,
): CompactionPolicy {
	const { modelOverrides, ...base } = settings.compaction;
	const key = `${model.provider}/${model.modelId}`;
	const local = conversation?.modelOverrides?.[key];
	const layers = [local, modelOverrides?.[key], conversation];
	const pick = <K extends keyof CompactionPolicy>(name: K): CompactionPolicy[K] => {
		for (const layer of layers) {
			if (layer?.[name] !== undefined) return layer[name];
		}
		return base[name];
	};
	return {
		enabled: local?.enabled ?? (conversation?.enabled === false ? false : pick("enabled")),
		reserveTokens: pick("reserveTokens"),
		keepRecentTokens: pick("keepRecentTokens"),
		backgroundTokens: pick("backgroundTokens"),
	};
}
