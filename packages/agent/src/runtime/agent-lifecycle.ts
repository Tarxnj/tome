import type { ConversationOptions, ReloadAgentOptions, ReloadAgentResult, Conversation } from "./agent-runtime.ts";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import { cloneJson, copyJson } from "@tome/kit/json";
import { AGENT_STATE_NS, applyAgentChange, configureAgent, validateAgentChange } from "../agents/resolve-agent.ts";
import type { DurableEngine } from "@tome/core/engine";
import type { AgentBlueprint } from "../extensions/agent-definitions.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import { writeConversation } from "./conversation-ownership.ts";
import type { AgentChange } from "../agents/agent-options.ts";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { Cursor } from "../conversations/conversation-records.ts";
import { isReloadableRegistry, installAgentExtensions } from "./agent-extensions.ts";
import type { RegistryReader } from "../extensions/agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

export function agentLifecycle<T extends ToolRegistration>(
	store: ConversationStore,
	engine: DurableEngine,
	registry: RegistryReader<T>,
	now: () => number,
	ensureOpen: (context: Context) => void,
	makeConversation: (id: ConversationId) => Conversation<T>,
) {
	const create = async (
		options: ConversationOptions = {},
		context: Context = BACKGROUND_CONTEXT,
		blueprint?: AgentBlueprint<T>,
	): Promise<Conversation<T>> => {
		ensureOpen(context);
		const { idempotencyKey, ownerRunId, agent } = options;
		const atomic = store.supportsIdempotentConversationCreation;
		if (idempotencyKey !== undefined && !atomic) {
			throw new Error("Store does not support idempotent conversation creation");
		}
		const defaults = blueprint && applyAgentChange({}, blueprint.config);
		const initial = agent === undefined ? defaults : applyAgentChange(defaults ?? {}, agent);
		const metadata = blueprint ? { agent: blueprint.name, ...options.metadata } : options.metadata;
		const initialState = atomic && initial ? copyJson(initial, { omitUndefinedProperties: true }) : undefined;
		const patch = !atomic && initial ? cloneJson(initial) : undefined;
		const details = metadata && cloneJson(metadata);
		if (blueprint) installAgentExtensions(registry, [blueprint]);
		const created = await writeConversation(engine, store, ownerRunId, (bound) =>
			bound.createConversation(
				{
					...(details === undefined ? {} : { metadata: details }),
					...(ownerRunId === undefined ? {} : { ownerRunId }),
					...(idempotencyKey === undefined ? {} : { idempotencyKey }),
					now: now(),
					...(initialState
						? {
								initialState: [
									{
										namespace: AGENT_STATE_NS,
										value: initialState,
										forkPolicy: "asOf",
									},
								],
							}
						: {}),
				},
				context,
			),
		);
		if (patch) await configureAgent(store, created.id, patch, undefined, context);
		return makeConversation(created.id);
	};

	const reloadAgentImpl = async (
		blueprint: AgentBlueprint<T>,
		reloadOpts?: ReloadAgentOptions,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<ReloadAgentResult> => {
		ensureOpen(context);
		const reloadable = [...blueprint.extensions];
		const name = blueprint.name;
		const patch: { -readonly [Key in keyof AgentChange]: AgentChange[Key] } = {
			model: null,
			thinkingLevel: null,
			instructions: null,
			cwd: null,
			maxTurns: null,
			toolExecution: null,
			steeringMode: null,
			followUpMode: null,
			afterFailedRun: null,
			compaction: null,
			activeTools: null,
			addedTools: null,
			allowedExtensions: null,
			disabledExtensions: null,
			...cloneJson(blueprint.config),
		} satisfies Required<AgentChange>;
		for (const field of reloadOpts?.preserveFields ?? []) delete patch[field];
		if (reloadOpts?.conversations !== undefined) validateAgentChange(patch);
		if (reloadable.length > 0) {
			if (!isReloadableRegistry(registry)) {
				throw new Error(`Cannot hot-reload agent "${blueprint.name}" because the registry is read-only`);
			}
			registry.reload(reloadable);
		}

		const targetIds = new Set<ConversationId>();
		if (reloadOpts?.conversations === "matching") {
			let cursor: Cursor | undefined;
			do {
				context.abortSignal?.throwIfAborted();
				const page = await store.listConversations(256, cursor, context);
				for (const rec of page.items) {
					if (rec.metadata?.agent === name) targetIds.add(rec.id);
				}
				cursor = page.next;
			} while (cursor !== undefined);
		} else if (Array.isArray(reloadOpts?.conversations)) {
			for (const id of reloadOpts.conversations) targetIds.add(id);
		}

		const updatedIds: ConversationId[] = [];
		for (const convId of targetIds) {
			context.abortSignal?.throwIfAborted();
			const existing = await store.getConversation(convId, context);
			if (!existing) continue;
			await configureAgent(store, convId, patch, undefined, context);
			updatedIds.push(convId);
		}

		return {
			extensionsReloaded: reloadable.map((ext) => ext.name),
			conversationsUpdated: updatedIds,
			registryVersion: registry.version?.() ?? 0,
		};
	};

	return {
		createConversation: (options?: ConversationOptions, context?: Context) => create(options, context),
		fromAgent: (blueprint: AgentBlueprint<T>, options?: ConversationOptions, context?: Context) =>
			create(options, context, blueprint),
		reloadAgent: reloadAgentImpl,
	};
}
