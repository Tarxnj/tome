import type { appPreviews } from "../../plugins/preview/server/app-preview.js";
import { PluginHost, type PluginHandlers } from "@tome/spine";
import { selectPlugins, type PluginDefinition } from "@tome/spine/plugins";
import type { SharedResources as HostResources, ResourceRegistry as HostRegistry } from "@tome/spine/permissions";
export type { SharedItem } from "@tome/spine/permissions";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import type { SessionLauncher } from "../workers/session-workers.js";
import type { AgentExtension } from "./agent-extension.js";
import { trackedAgent } from "./extension-bundle.js";
import type { HostModules } from "./host-modules.js";
import type { AppService, Builtin } from "@tome/shared";
import { HttpError, type ApiRequest } from "@tome/spine/http";
import type { TomeServerInstance, CreateServerOptions } from "../http/http-server.js";
import type { EventHub } from "../http/websocket-events.js";
import type { SecretBox } from "../security.js";

/** Services available to a trusted plugin while the workspace host is running. */
export type AppContext = Pick<TomeServerInstance, "db" | "runtime" | "auth" | "computer" | "mcp" | "a2a"> & {
	readonly previews?: ReturnType<typeof appPreviews>;
	readonly events: EventHub;
	readonly objects?: Pick<AppExtensions, "presence" | "invalidate" | "catalog">;
	readonly secrets: SecretBox;
	readonly options: Readonly<CreateServerOptions>;
};

/** Describe resources a workspace plugin can share through the host’s SQLite transaction. */
export type SharedResources = HostResources<SqliteExecutor>;
export type ResourceRegistry = HostRegistry<SqliteExecutor>;
/** An authenticated workspace request. The device field identifies a paired owner session. */
export type HostSession = { readonly device?: string };
export type HostRequest = ApiRequest & HostSession;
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
		if (launch !== undefined) this.launch = launch;
		this.options = { ...options, extensions: agents, disabledExtensions: [...disabled] };
	}

	protected override canReload(app: AppExtension) {
		return (
			super.canReload(app) &&
			!app.launchSession &&
			!app.toolGroups?.length &&
			(!app.agent || (app.agent.name === app.name && !app.agent.bundle))
		);
	}

	#bind(agent: AgentExtension, revision: number) {
		return trackedAgent(agent, (run) => this.track(agent.name, revision, run));
	}

	protected override async replaceAgent(
		context: AppContext,
		agent: AgentExtension,
		revision: number,
		publish: () => void,
	) {
		const next = this.#bind(agent, revision);
		await this.#modules.replaceAgent(context, next, () => {
			publish();
			this.options.extensions =
				this.options.extensions?.map((agent) => (agent.name === next.name ? next : agent)) ?? [];
			if (this.options.appExtensions)
				this.options.appExtensions = this.options.appExtensions.map(
					(config) => this.plugins.find((entry) => entry.name === config.name) ?? config,
				);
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
