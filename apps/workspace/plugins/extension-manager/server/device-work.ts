import { ArchiveAction, manageArchive } from "../../chat/server/archive-actions.js";
import { randomUUID } from "node:crypto";
import { conversationId } from "@tome/agent";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import {
	type Builtin,
	isCommandTool,
	DeviceWorkDecisionSchema,
	type DeviceWorkStatus,
	type OptionalApp,
	PluginRequestSchema,
} from "@tome/shared";
import { AgentContextState, type AgentContextValue } from "../../../src/agent-context.js";
import type { AppContext, AppExtensions, HostRequest } from "../../../src/extensions/app-registry.js";
import type { HostModules } from "../../../src/extensions/host-modules.js";
import { readDeviceAccess, saveDeviceAccess, type DeviceSession } from "../../execution/server/device-access.js";
import { privateAppChat } from "../../connections/server/app-grants.js";
import { runningInstallation, unavailableTools } from "./installation.js";
import { type Manage, Inspection } from "./management-tools.js";
import { textPage } from "../../../src/extensions/tool-pages.js";
import type { featureControl } from "./optional-apps.js";
import { applyChange, type PendingChange, prepareChange, discardChange, samePlugin } from "./plugin-change.js";

type Grant = DeviceSession & {
	lifetime: AbortController;
	changes: Map<string, PendingChange | Pick<PendingChange, "summary">>;
};

type Configuration = {
	context: AppContext;
	apps: AppExtensions;
	modules: HostModules;
	features: OptionalApp[];
	switchFeature: ReturnType<typeof featureControl>;
	hiddenTools: Set<Builtin>;
};

function denied() {
	return new HttpError(403, "Work on this device requires permission from the local owner for this session.");
}

function retire(grant: Grant) {
	grant.lifetime.abort(denied());
	for (const change of grant.changes.values())
		if ("target" in change && change.summary.state === "queued") discardChange(change);
}

function progress(grant?: Grant) {
	return {
		granted: !!grant,
		changes: grant ? Array.from(grant.changes.values(), (change) => change.summary).reverse() : [],
	};
}

// Only the device permission survives restart. Changes in flight belong to the exact grant that queued them.
export class DeviceWork {
	readonly #grants = new Map<string, Grant>();
	#config?: Configuration;
	#timer: NodeJS.Timeout | undefined;
	#working: Promise<void> | undefined;
	#closed = false;
	#stopObserving?: () => void;

	start(config: Configuration) {
		this.#config = config;
		for (const session of readDeviceAccess(config.context.db.dataDir))
			this.#grants.set(session.channel, { ...session, lifetime: new AbortController(), changes: new Map() });
		this.#stopObserving = config.context.events.observe((event) => {
			if (event.type === "channel.deleted") this.revoke(event.channelId);
		});
	}

	get #host() {
		if (!this.#config || this.#closed) throw denied();
		return this.#config;
	}

	#changed(channelId: string) {
		if (!this.#closed) this.#host.context.events.emit({ type: "device-work.updated", channelId });
	}

	revoke(channel: string) {
		const grant = this.#grants.get(channel);
		if (!grant) return;
		this.#grants.delete(channel);
		retire(grant);
		saveDeviceAccess(this.#host.context.db.dataDir, this.#grants.values());
		this.#changed(channel);
	}

	async close() {
		this.#closed = true;
		this.#stopObserving?.();
		for (const grant of this.#grants.values()) retire(grant);
		this.#grants.clear();
		clearTimeout(this.#timer);
		await this.#working;
	}

	async #private(channel: string) {
		const { db, runtime } = this.#host.context;
		const chat = await privateAppChat(db, channel);
		if (!chat || db.isolateWorkspaces || this.#host.hiddenTools.has("shell")) return;
		const agent = await db.getAgent(chat.agentId, channel);
		const state = await runtime.store.getState<AgentContextValue>(
			conversationId(chat.runtimeConversationId),
			AgentContextState.namespace,
		);
		if (
			!agent ||
			agent.paused ||
			agent.hidden ||
			agent.projectMachine ||
			!agent.enabledTools.some(isCommandTool) ||
			!state ||
			state.channelId !== channel ||
			state.agentId !== chat.agentId ||
			state.startedBy !== "user" ||
			state.machine ||
			state.depth ||
			state.readOnly ||
			state.helperOwner !== undefined ||
			state.allowedTools ||
			state.assignedDocument
		)
			return;
		return { chat, agent };
	}

	// A workspace or project rule can affect grants in other chats.
	async sharingChanged() {
		await Promise.all(Array.from(this.#grants.keys(), (channel) => this.allowed(channel)));
	}

	async #authorized(channel: string, conversation?: number) {
		const grant = this.#grants.get(channel);
		if (!grant || (conversation !== undefined && grant.conversation !== conversation)) return;
		const current = await this.#private(channel);
		if (this.#grants.get(channel) !== grant) return;
		if (
			current &&
			current.chat.runtimeConversationId === grant.conversation &&
			current.chat.agentId === grant.agent &&
			current.chat.profileId === grant.profile
		)
			return { ...current, grant };
		this.revoke(channel);
		return undefined;
	}

	async allowed(channel: string, conversation?: number) {
		return !!(await this.#authorized(channel, conversation));
	}

	#check(grant: Grant) {
		if (this.#closed || this.#grants.get(grant.channel) !== grant) throw denied();
	}

	async #status(channel: string, grant?: Grant): Promise<DeviceWorkStatus> {
		return { available: !!grant || !!(await this.#private(channel)), ...progress(grant) };
	}

	async handle(channel: string, { req, res, device, method }: HostRequest) {
		if (device) throw denied();
		const { runtime, db } = this.#host.context;
		const granted = await this.#authorized(channel);
		if (method === "GET") {
			sendJson(res, 200, await this.#status(channel, granted?.grant));
			return;
		}
		if (method !== "POST") throw new HttpError(405, "Unknown device permission operation.");
		const choice = parseSchema(DeviceWorkDecisionSchema, await readJsonBody(req, 1024));
		if (choice.action === "grant" && !granted) {
			const current = await this.#private(channel);
			if (!current) throw denied();
			if ((await runtime.isChannelRunning(channel)) || runtime.isSubmitting(channel))
				throw new HttpError(409, "Wait for the chat to finish before granting access.");
			const { chat } = current;
			if (!this.#grants.has(channel)) {
				const grant: Grant = {
					channel,
					conversation: chat.runtimeConversationId,
					agent: chat.agentId,
					profile: chat.profileId,
					lifetime: new AbortController(),
					changes: new Map(),
				};
				saveDeviceAccess(db.dataDir, [...this.#grants.values(), grant]);
				this.#grants.set(channel, grant);
				this.#changed(channel);
			}
		} else if (choice.action === "revoke") {
			this.revoke(channel);
		} else if (choice.action === "cancel") {
			if (!granted) throw denied();
			this.#check(granted.grant);
			const found = Array.from(granted.grant.changes).find(([, change]) => change.summary.id === choice.id);
			if (!found || !("target" in found[1]) || found[1].summary.state !== "queued")
				throw new HttpError(409, "This change is no longer queued.");
			granted.grant.changes.set(found[0], { summary: { ...found[1].summary, state: "cancelled" } });
			discardChange(found[1]);
			this.#changed(channel);
		}
		sendJson(res, 200, await this.#status(channel, this.#grants.get(channel)));
	}

	readonly invoke: Manage = async (operation, signal) => {
		const { channel, conversation, call, run } = operation;
		const current = await this.#authorized(channel, conversation);
		if (!current) throw denied();
		const { grant, chat, agent } = current;
		const { context, apps, modules, features, hiddenTools } = this.#host;
		const { db, runtime, options } = context;
		if ((await runtime.currentRunId(channel)) !== run) throw denied();
		this.#check(grant);
		if ("archive" in operation)
			return JSON.stringify(
				await manageArchive(context, chat, parseSchema(ArchiveAction, operation.archive), () => this.#check(grant)),
			);
		if ("inspect" in operation) {
			const { plugin, start } = parseSchema(Inspection, operation.inspect);
			if (plugin) {
				const { source, revision } = modules.installedDraft(plugin);
				return JSON.stringify({ revision, ...textPage(source, start ?? 0) });
			}
			if (start !== undefined) throw new Error("Choose an installed chat-created plugin before reading its code.");
			const [installation, settings, tools, items] = await Promise.all([
				runningInstallation(),
				db.getSettings(),
				runtime.availableTools(agent, false, true, undefined, channel),
				modules.list(),
			]);
			this.#check(grant);
			return JSON.stringify({
				installation,
				projectId: chat.projectId,
				workspaces: runtime.views.workspaces?.map(({ source: _, ...view }) => view) ?? [],
				settings: {
					backgroundHost: options.backgroundHost ?? "unavailable",
					model: chat.modelId ?? agent.modelId,
					provider: chat.modelProvider ?? agent.provider,
					thinking: chat.thinkingLevel ?? agent.thinkingLevel,
					approval: chat.approvalMode ?? agent.toolPolicy,
					askFirst: settings.askFirst,
					sessionWorkers: !!(options.sessionWorkers || apps.launch),
					disabledServices: options.disabledApps ?? [],
					disabledToolGroups: [...hiddenTools],
				},
				tools,
				unavailable: unavailableTools(tools, agent, hiddenTools, options.disabledApps ?? []),
				extensions: runtime.extensionNames,
				services: apps.services(),
				builtins: features,
				modules: items.map(({ buildError, ...item }) => ({
					...item,
					...(buildError && { buildError: "Build failed. Review on the host." }),
				})),
				...progress(grant),
			});
		}
		const key = JSON.stringify([run, call]);
		const known = grant.changes.get(key);
		if (known) return JSON.stringify(known.summary);
		const proposed = await prepareChange(
			randomUUID(),
			parseSchema(PluginRequestSchema, operation.request),
			modules,
			features,
			{
				db,
				workspace: agent.workspaceDir,
				signal: signal ? AbortSignal.any([signal, grant.lifetime.signal]) : grant.lifetime.signal,
			},
		);
		try {
			signal?.throwIfAborted();
			this.#check(grant);
			const concurrent = grant.changes.get(key);
			if (concurrent) return JSON.stringify(concurrent.summary);
			if ("state" in proposed) return JSON.stringify(proposed);
			for (const current of grant.changes.values()) {
				if ("target" in current && samePlugin(current.target, proposed.target))
					throw new Error("A change is already pending for this plugin.");
			}
			if (grant.changes.size >= 32) {
				const done = Array.from(grant.changes.entries()).find(([, entry]) =>
					["failed", "applied", "cancelled"].includes(entry.summary.state),
				);
				if (!done) throw new Error("Wait for queued plugin changes to finish or cancel them.");
				grant.changes.delete(done[0]);
			}
			grant.changes.set(key, proposed);
			this.#changed(channel);
			this.#schedule();
			return JSON.stringify(proposed.summary);
		} finally {
			if (!("state" in proposed) && grant.changes.get(key) !== proposed) discardChange(proposed);
		}
	};

	#next() {
		for (const grant of this.#grants.values())
			for (const [key, change] of grant.changes)
				if ("target" in change && change.summary.state === "queued") return { grant, key, change };
		return undefined;
	}

	#schedule() {
		if (this.#timer || this.#closed || this.#working) return;
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			this.#working = this.#drain()
				.catch(() => process.emitWarning("Unable to check queued plugin changes."))
				.finally(() => {
					this.#working = undefined;
					if (this.#next()) this.#schedule();
				});
		}, 250);
		this.#timer.unref();
	}

	async #drain() {
		const pending = this.#next();
		if (!pending) return;
		const { grant, key, change } = pending;
		const { context, modules, switchFeature } = this.#host;
		if (!context.runtime.readyForPluginChange) return;
		const { busy, waiting } = await context.runtime.getBusySets();
		if (busy.size || waiting.size) return;
		if (
			!(await this.allowed(grant.channel)) ||
			!context.runtime.readyForPluginChange ||
			this.#grants.get(grant.channel) !== grant ||
			grant.changes.get(key) !== change
		)
			return;
		const summary = change.summary;
		change.summary = { ...summary, state: "applying" };
		this.#changed(grant.channel);
		try {
			await applyChange(change, context, modules, switchFeature, () => this.#check(grant));
			change.summary = { ...summary, state: "applied" };
		} catch (error) {
			change.summary = {
				...summary,
				state: "failed",
				reason: error instanceof HttpError && error.status === 409 ? "changed" : "rejected",
			};
		} finally {
			grant.changes.set(key, { summary: change.summary });
			discardChange(change);
		}
		this.#changed(grant.channel);
	}
}
