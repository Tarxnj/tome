import type { ConversationOptions, ReloadAgentOptions, ReloadAgentResult, Conversation } from "./agent-runtime.ts";
import { BACKGROUND_CONTEXT, type Context } from "@tome/spine/context";
import { copyJson } from "@tome/spine/json";
import { AGENT_STATE_NS, applyAgentChange, configureAgent } from "../agents/resolve-agent.ts";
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
	ensureOpen: () => void,
	makeConversation: (id: ConversationId) => Conversation<T>,
) {
	const create = async (
		options: ConversationOptions = {},
		context: Context = BACKGROUND_CONTEXT,
		blueprint?: AgentBlueprint<T>,
	): Promise<Conversation<T>> => {
		ensureOpen();
		context.abortSignal?.throwIfAborted();
		const { idempotencyKey, ownerRunId, agent } = options;
		const atomic = store.supportsIdempotentConversationCreation;
		if (idempotencyKey !== undefined && !atomic) {
			throw new Error("Store does not support idempotent conversation creation");
		}
		const defaults = blueprint && applyAgentChange({}, blueprint.config);
		const initial = agent === undefined ? defaults : applyAgentChange(defaults ?? {}, agent);
		const metadata = blueprint ? { agent: blueprint.name, ...options.metadata } : options.metadata;
		if (blueprint) installAgentExtensions(registry, [blueprint]);
		const created = await writeConversation(engine, store, ownerRunId, (bound) =>
			bound.createConversation(
				{
					...(metadata === undefined ? {} : { metadata }),
					...(ownerRunId === undefined ? {} : { ownerRunId }),
					...(idempotencyKey === undefined ? {} : { idempotencyKey }),
					now: now(),
					...(atomic && initial
						? {
								initialState: [
									{
										namespace: AGENT_STATE_NS,
										value: copyJson(initial, { omitUndefinedProperties: true }),
										forkPolicy: "asOf",
									},
								],
							}
						: {}),
				},
				context,
			),
		);
		if (initial && !atomic) await configureAgent(store, created.id, initial, undefined, context);
		return makeConversation(created.id);
	};

	const reloadAgentImpl = async (
		blueprint: AgentBlueprint<T>,
		reloadOpts?: ReloadAgentOptions,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<ReloadAgentResult> => {
		ensureOpen();
		context.abortSignal?.throwIfAborted();
		const reloadable = [...blueprint.extensions];
		if (reloadable.length > 0) {
			if (!isReloadableRegistry(registry)) {
				throw new Error(`Cannot hot-reload agent "${blueprint.name}" because the registry is read-only`);
			}
			registry.reload(reloadable);
		}

		const targetIds: ConversationId[] = [];
		if (reloadOpts?.conversations === "matching") {
			let cursor: Cursor | undefined;
			do {
				context.abortSignal?.throwIfAborted();
				const page = await store.listConversations(256, cursor, context);
				for (const rec of page.items) {
					if (rec.metadata?.agent === blueprint.name) targetIds.push(rec.id);
				}
				cursor = page.next;
			} while (cursor !== undefined);
		} else if (Array.isArray(reloadOpts?.conversations)) {
			targetIds.push(...reloadOpts.conversations);
		}

		const preserve = new Set(reloadOpts?.preserveFields ?? []);
		const updatedIds: ConversationId[] = [];
		for (const convId of targetIds) {
			context.abortSignal?.throwIfAborted();
			const existing = await store.getConversation(convId, context);
			if (!existing) continue;
			const prev = (await store.getState<AgentChange>(convId, AGENT_STATE_NS, undefined, context)) ?? {};
			const nextChange: Record<string, unknown> = {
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
				...blueprint.config,
			};
			for (const field of preserve) {
				if (prev[field] !== undefined) nextChange[field] = prev[field];
				else delete nextChange[field];
			}
			await configureAgent(store, convId, nextChange, undefined, context);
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
