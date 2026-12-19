import { PluginHost, type PluginHandlers } from "@tome/spine/host";
import { selectPlugins, type PluginDefinition } from "@tome/spine/plugins";
import type { SharedResources as HostResources, ResourceRegistry as HostRegistry } from "@tome/spine/permissions";
export type { SharedItem } from "@tome/spine/permissions";
import type { SqliteExecutor } from "@tome/core/sqlite";
import type { SessionLauncher } from "../workers/session-workers.js";
import type { AgentExtension } from "./agent-extension.js";
import type { AppService, Builtin } from "@tome/shared";
import { HttpError, type ApiRequest } from "../http/http-body.js";
import type { TomeServerInstance, CreateServerOptions } from "../http/http-server.js";
import type { EventHub } from "../http/websocket-events.js";
import type { SecretBox } from "../security.js";

/** Services available to a trusted plugin while the workspace host is running. */
export type AppContext = Pick<TomeServerInstance, "db" | "runtime" | "auth" | "computer" | "mcp" | "a2a"> & {
	readonly previews?: ReturnType<typeof import("../../plugins/preview/server/app-preview.js").appPreviews>;
	readonly events: EventHub;
	readonly secrets: SecretBox;
	readonly options: Readonly<CreateServerOptions>;
};

/** Describe resources a workspace plugin can share through the host’s SQLite transaction. */
export type SharedResources = HostResources<SqliteExecutor>;
export type ResourceRegistry = HostRegistry<SqliteExecutor>;
/** An authenticated workspace request. The device field identifies a paired owner session. */
export type HostRequest = ApiRequest & { device?: string };
/** Request, resource and cleanup handlers returned by a workspace plugin. */
export type AppHandlers = PluginHandlers<HostRequest, SqliteExecutor>;

/** A workspace host plugin with optional worker launch and tool group configuration. */
export interface AppExtension extends PluginDefinition<AppContext, HostRequest, SqliteExecutor> {
	readonly agent?: AgentExtension;
	readonly launchSession?: SessionLauncher;
	readonly toolGroups?: readonly Builtin[];
}

/** Manage the active workspace plugins and coordinate compatible service replacements. */
export class AppExtensions extends PluginHost<AppContext, HostRequest, SqliteExecutor, AppExtension> {
	readonly #bundled: Set<string>;
	readonly options: CreateServerOptions;
	readonly launch?: SessionLauncher;

	constructor(options: CreateServerOptions, defaults: readonly AppExtension[]) {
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
		const agents = [...(options.extensions ?? []), ...this.extensions()];
		if (launch !== undefined) this.launch = launch;
		this.options = { ...options, extensions: agents, disabledExtensions: [...disabled] };
	}

	protected override canReload(app: AppExtension) {
		return super.canReload(app) && !app.launchSession && !app.toolGroups?.length;
	}
	usesBuiltin(name: string) {
		return this.#bundled.has(name);
	}

	services(): AppService[] {
		return this.plugins.map((feature) => {
			const service = this.status(feature.name);
			return {
				name: feature.name,
				...(feature.version !== undefined && { version: feature.version }),
				source: this.usesBuiltin(feature.name) ? "builtin" : "host",
				apiVersion: 1,
				requires: feature.requires ?? [],
				reload: this.canReload(feature) ? "live" : "restart",
				revision: service?.revision ?? 1,
				access: [
					"Trusted host",
					...(feature.agent ? ["Agent"] : []),
					...(feature.launchSession ? ["Session launcher"] : []),
					...(service?.resources ? ["Shared resources"] : []),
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
