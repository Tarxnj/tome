import type { appPreviews } from "../../plugins/preview/server/app-preview.js";
import { sharingRolePolicy } from "../../plugins/sharing/server/sharing-roles.js";
import { PluginHost, type PluginHandlers, type PluginReplacement } from "@tome/kit";
import { selectPlugins, type PluginDefinition } from "@tome/kit/plugins";
import type { SharedResources as HostResources, ResourceRegistry as HostRegistry } from "@tome/kit/permissions";
export type { SharedItem } from "@tome/kit/permissions";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { SessionLauncher } from "../workers/session-workers.js";
import type { AgentExtension } from "./agent-extension.js";
import { trackedAgent } from "./extension-bundle.js";
import type { HostModules } from "./host-modules.js";
import type { AppService, Builtin } from "@tome/shared";
import { HttpError, type ApiRequest } from "@tome/kit/http";
import type { TomeServerInstance, CreateServerOptions } from "../http/http-server.js";
import type { EventHub } from "../http/websocket-events.js";
import type { SecretBox } from "../security.js";

/** Services available to a trusted plugin while the workspace host is running. */
export type AppContext = Pick<TomeServerInstance, "db" | "runtime" | "auth" | "computer" | "mcp" | "a2a"> & {
	readonly previews?: ReturnType<typeof appPreviews>;
	readonly events: EventHub;
	readonly objects?: Pick<
		AppExtensions,
		"presence" | "invalidate" | "catalog" | "registry" | "registryReport" | "pluginData"
	>;
	readonly secrets: SecretBox;
	readonly options: Readonly<CreateServerOptions>;
};

/** Describe resources a workspace plugin can share through the host’s SQLite transaction. */
export type SharedResources = HostResources<SqliteExecutor>;
export type ResourceRegistry = HostRegistry<SqliteExecutor>;
/** An authenticated workspace request. The device field identifies a paired owner session. */
export type HostSession = { readonly device?: string; readonly administration?: boolean };
export type HostRequest = ApiRequest & HostSession;

/** For authenticated workspace requests only. Local machine controls still require a host session. */
export function canAdministerWorkspace(session: HostSession): boolean {
	return session.device === undefined || session.administration === true;
}
/** Request, resource and cleanup handlers returned by a workspace plugin. */
export type AppHandlers = PluginHandlers<HostRequest, SqliteExecutor, HostSession>;

/** A workspace host plugin with optional worker launch and tool group configuration. */
export interface AppExtension extends PluginDefinition<AppContext, HostRequest, SqliteExecutor, HostSession> {
	readonly agent?: AgentExtension;
	readonly launchSession?: SessionLauncher;
	readonly toolGroups?: readonly Builtin[];
}

/** Manage the active workspace plugins and coordinate compatible service replacements. */
export class AppExtensions extends PluginHost<AppContext, HostRequest, SqliteExecutor, AppExtension, HostSession> {
	readonly #bundled: Set<string>;
	readonly #modules: HostModules;
	readonly options: CreateServerOptions;
	readonly launch?: SessionLauncher;

	constructor(options: CreateServerOptions, defaults: readonly AppExtension[], modules: HostModules) {
		const selection = selectPlugins(defaults, options.appExtensions, options.disabledApps);
		const disabled = new Set(options.disabledExtensions);
		for (const app of selection.disabled) {
			for (const group of app.toolGroups ?? []) disabled.add(group);
		}
		let launch: SessionLauncher | undefined;
		for (const app of selection.active) {
			if (!app.launchSession) continue;
			if (launch) throw new Error("Choose only one session launcher.");
			launch = app.launchSession;
		}
		super(selection.active);
		this.#bundled = selection.builtins;
		this.#modules = modules;
		const agents = [...(options.extensions ?? [])];
		for (const plugin of this.plugins) {
			if (plugin.agent) agents.push(plugin.reload === "live" ? this.#bind(plugin.agent, 1) : plugin.agent);
		}
		if (launch !== undefined)
			this.launch = (id, host) => {
				const active = this.plugins.find((p) => p.launchSession)?.launchSession;
				if (!active) throw new Error("Worker launcher unavailable.");
				return active(id, host);
			};
		this.options = { ...options, extensions: agents, disabledExtensions: [...disabled] };
	}

	protected override routeBase(plugin: string) {
		return `/api/plugins/${plugin}`;
	}
	protected override reloadKeys({ agent, launchSession }: AppExtension) {
		const keys: string[] = [];
		if (launchSession) keys.push("launcher");
		if (agent?.ui) keys.push(`view:${agent.ui.id}`);
		if (agent?.toolView) keys.push(`tool-view:${agent.toolView.id}`, `tool-panel:${agent.toolView.tool}`);
		for (const tool of agent?.tools ?? []) keys.push(`tool:${tool.name}`);
		return keys;
	}

	protected override canReload(app: AppExtension) {
		return super.canReload(app) && (!app.agent || (app.agent.name === app.name && !app.agent.bundle));
	}

	#bind(agent: AgentExtension, revision: number) {
		return trackedAgent(agent, (run) => this.track(agent.name, revision, run));
	}

	protected override async coordinateReload(
		context: AppContext,
		changes: readonly PluginReplacement<AppExtension>[],
		publish: () => void,
	) {
		const replacements = new Map(changes.map(({ plugin }) => [plugin.name, plugin]));
		const proposed = this.plugins.map((plugin) => replacements.get(plugin.name) ?? plugin);
		sharingRolePolicy(proposed);
		for (const { plugin } of changes) context.db.policy.plugins.checkReplacement(plugin);
		const launcher = changes.some(({ previous, plugin }) => previous.launchSession || plugin.launchSession);
		if (launcher && proposed.filter((p) => p.launchSession).length !== (this.launch ? 1 : 0))
			throw new Error("Changing the worker transport requires a host restart.");
		const select = () => {
			if (launcher && !context.runtime.readyForPluginChange)
				throw new Error("Wait for active sessions to finish before changing the worker launcher.");
			publish();
			if (this.options.appExtensions)
				this.options.appExtensions = this.options.appExtensions.map((p) => replacements.get(p.name) ?? p);
		};
		if (!changes.some(({ plugin, previous }) => previous.agent || plugin.agent)) {
			select();
			return;
		}
		if (this.launch || this.options.sessionWorkers || context.db.isolateWorkspaces)
			throw new Error("Use an offered file to update agents in separate session workers.");
		const removed = new Set(changes.flatMap(({ previous }) => (previous.agent ? [previous.agent.name] : [])));
		const additions = changes.flatMap(({ plugin, revision }) =>
			plugin.agent ? [this.#bind(plugin.agent, revision)] : [],
		);
		const apply = (agents: readonly AgentExtension[]) => {
			const writes = new Map(additions.map((agent) => [agent.name, agent]));
			const next = agents.flatMap((agent) => {
				if (!removed.has(agent.name)) return [agent];
				const replacement = writes.get(agent.name);
				writes.delete(agent.name);
				return replacement ? [replacement] : [];
			});
			return [...next, ...writes.values()];
		};
		const extensions = apply(this.options.extensions ?? []);
		await this.#modules.replaceAgents(context, apply, () => {
			select();
			this.options.extensions = extensions;
		});
	}
	usesBuiltin(name: string) {
		return this.#bundled.has(name);
	}

	services(): AppService[] {
		return this.snapshot().map(({ plugin: feature, revision, resources }) => {
			return {
				name: feature.name,
				...(feature.version !== undefined && { version: feature.version }),
				source: this.usesBuiltin(feature.name) ? "builtin" : "host",
				apiVersion: 1,
				requires: feature.requires ?? [],
				reload: this.canReload(feature) ? "live" : "restart",
				revision,
				access: [
					"Trusted host",
					...(feature.agent ? ["Agent"] : []),
					...(feature.launchSession ? ["Session launcher"] : []),
					...(resources ? ["Shared resources"] : []),
					...(feature.toolGroups ?? []),
				],
			};
		});
	}

	async switchBuiltin(feature: AppExtension, enabled: boolean, publish: () => void) {
		if (this.busy) throw new HttpError(409, "Service update unavailable. Try again.");
		await this.setEnabled(feature, enabled, () => {
			publish();
			if (enabled) this.#bundled.add(feature.name);
			else this.#bundled.delete(feature.name);
		});
	}
}
