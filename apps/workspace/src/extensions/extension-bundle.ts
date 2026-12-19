import { isPluginName } from "@tome/spine/plugins";
import type { ToolRegistration } from "@tome/agent";
import { Type } from "typebox";
import { readSchema } from "@tome/shared";
import { sha256Hex } from "../security.js";
import { PluginService } from "@tome/spine/host";
import type { SqliteExecutor } from "@tome/core/sqlite";
import type { AppContext, AppExtension, HostRequest } from "./app-registry.js";
import type { AgentExtension } from "./agent-extension.js";

const Manifest = Type.Object(
	{
		apiVersion: Type.Literal(1),
		version: Type.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}$" }),
		start: Type.Optional(Type.Unknown()),
	},
	{ additionalProperties: false },
);

// Both the host and the session worker load the same agent contribution.
export function fileExtension(plugin: AgentExtension & AppExtension): AgentExtension {
	if (plugin.apiVersion === undefined || plugin.version === undefined) return plugin;
	if (plugin.requires?.length || plugin.reload || plugin.launchSession || plugin.toolGroups?.length)
		throw new Error("Configure service dependencies and worker settings when starting the host.");
	if (plugin.bundle || plugin.agent?.bundle || (plugin.agent && plugin.agent.name !== plugin.name))
		throw new Error("Expected a single versioned plugin.");
	const { name, agent, apiVersion, version, start } = plugin;
	return { ...agent, name, bundle: { apiVersion, version, ...(start ? { start } : {}) } };
}

export function bundleContract(extensions: readonly AgentExtension[]) {
	const entries = [];
	for (const extension of extensions) {
		const { name, bundle, tools } = extension;
		if (bundle === undefined) continue;
		readSchema(Manifest, bundle);
		if (!isPluginName(name) || (bundle.start !== undefined && typeof bundle.start !== "function"))
			throw new Error("Invalid extension bundle name or service.");
		for (const tool of tools ?? []) {
			if (!tool.name || typeof tool.execute !== "function" || !tool.parameters)
				throw new Error(`Invalid tool in bundle ${name}`);
		}
		entries.push({
			name,
			version: bundle.version,
			service: !!bundle.start,
			tools,
			namespace: extension.namespace,
			namespaces: extension.namespaces,
			sections: extension.sections,
			wraps: extension.wraps,
			hooks: extension.hooks,
			workflows: extension.workflows,
			activities: extension.activities,
			approvalPolicy: extension.approvalPolicy,
			ui: extension.ui,
			toolView: extension.toolView,
		});
	}
	// JSON normally drops callbacks, which could hide a missing worker policy.
	return entries.length
		? sha256Hex(JSON.stringify(entries, (_key, value) => (typeof value === "function" ? "[callback]" : value)))
		: undefined;
}

export class ExtensionBundleService extends PluginService<HostRequest, SqliteExecutor> {
	readonly extension: AgentExtension;
	constructor(extension: AgentExtension) {
		super(extension.name, {});
		const tools = extension.tools?.map((tool): ToolRegistration => {
			const cancel = tool.cancel?.bind(tool);
			return {
				...tool,
				execute: (...args) => this.track(tool.execute(...args)),
				...(cancel && { cancel: (...args) => this.track(cancel(...args)) }),
			};
		});
		this.extension = { ...extension, ...(tools && { tools }) };
	}

	async start(context: AppContext) {
		const bundle = this.extension.bundle;
		if (!bundle?.start) return;
		this.app = (await bundle.start(context)) ?? {};
		this.validateResources();
		if (this.app.resources && context.options.appExtensions?.some((app) => app.name === this.name))
			throw new Error("This resource name belongs to a host service.");
		if (
			(!this.app.resources && !this.app.handle) ||
			(this.app.handle !== undefined && typeof this.app.handle !== "function") ||
			(this.app.close !== undefined && typeof this.app.close !== "function")
		) {
			throw new Error("A bundle service needs a route handler or shared resources.");
		}
	}
}
