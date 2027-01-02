import { providerContract } from "../../plugins/providers/server/plugin-providers.js";
import { isPluginName } from "@tome/kit/plugins";
import type { ToolRegistration } from "@tome/agent";
import { Type } from "typebox";
import { readSchema } from "@tome/shared";
import { sha256Hex } from "../security.js";
import { HttpError } from "@tome/kit/http";
import { ObjectUnavailable, type ObjectService } from "@tome/kit/objects";
import { PluginService } from "@tome/kit";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { AppContext, AppExtension, HostRequest, HostSession } from "./app-registry.js";
import {
	extensionContextSource,
	toolRegistration,
	type AgentExtension,
	type ExtensionBundle,
} from "./agent-extension.js";

const Manifest = Type.Object(
	{
		apiVersion: Type.Literal(1),
		version: Type.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}$" }),
		start: Type.Optional(Type.Unknown()),
	},
	{ additionalProperties: false },
);

const filePluginKeys = new Set(["name", "apiVersion", "version", "agent", "start", "requires", "toolGroups"]);

// Both the host and the session worker load the same agent contribution.
export function fileExtension(plugin: AgentExtension & AppExtension): AgentExtension {
	if (
		plugin.apiVersion === undefined &&
		plugin.version === undefined &&
		plugin.agent === undefined &&
		plugin.start === undefined
	)
		return plugin;
	if (plugin.apiVersion !== 1 || plugin.version === undefined)
		throw new Error("A file plugin must include apiVersion 1 and a version.");
	if (plugin.requires?.length || plugin.reload || plugin.launchSession || plugin.toolGroups?.length)
		throw new Error("Configure service dependencies and worker settings when starting the host.");
	if (
		Object.keys(plugin).some((key) => !filePluginKeys.has(key)) ||
		plugin.agent?.bundle ||
		(plugin.agent !== undefined && plugin.agent?.name !== plugin.name)
	)
		throw new Error("Expected a single versioned plugin.");
	const { name, agent, apiVersion, version, start } = plugin;
	return { ...agent, name, bundle: { apiVersion, version, ...(start !== undefined ? { start } : {}) } };
}

export function bundleContract(extensions: readonly AgentExtension[]) {
	const entries = [];
	for (const extension of extensions) {
		const { name, bundle, tools } = extension;
		const providers = providerContract(extension);
		if (bundle !== undefined) {
			readSchema(Manifest, bundle);
			if (!isPluginName(name) || (bundle.start !== undefined && typeof bundle.start !== "function"))
				throw new Error("Invalid extension bundle name or service.");
		}
		entries.push({
			name,
			version: bundle?.version,
			service: !!bundle?.start,
			providers,
			tools: tools?.map(toolRegistration),
			namespace: extension.namespace,
			namespaces: extension.namespaces,
			sections: extension.sections,
			wraps: extension.wraps,
			hooks: extension.hooks,
			workflows: extension.workflows,
			activities: extension.activities,
			documentation: extension.documentation,
			approvalPolicy: extension.approvalPolicy,
			contextSource: extensionContextSource(extension)?.tool,
			ui: extension.ui,
			workspace: extension.workspace,
			toolView: extension.toolView,
		});
	}
	// JSON normally drops callbacks, which could hide a missing worker policy.
	return entries.some(
		({ version, providers, contextSource, workspace }) =>
			version !== undefined || providers?.length || contextSource !== undefined || workspace !== undefined,
	)
		? sha256Hex(
				JSON.stringify(entries, (_key, value: unknown) => (typeof value === "function" ? "[callback]" : value)),
			)
		: undefined;
}

export function trackedAgent(
	extension: AgentExtension,
	track: <T>(run: () => Promise<T>) => Promise<T>,
): AgentExtension {
	if (!extension.tools?.length) return extension;
	const tools = extension.tools.map((source): ToolRegistration => {
		const tool = toolRegistration(source);
		if (typeof tool.execute !== "function") throw new Error(`Invalid tool in extension ${extension.name}.`);
		const cancel = tool.cancel?.bind(tool);
		return {
			...tool,
			execute: (...args) => track(() => tool.execute(...args)),
			...(cancel && { cancel: (...args) => track(() => cancel(...args)) }),
		};
	});
	const source = extensionContextSource(extension);
	if (!source) return { ...extension, tools };
	return {
		...extension,
		tools,
		contextSource: {
			tool: source.tool,
			list: (scope) => track(async () => source.list(scope)),
			read: (scope, item) => track(async () => source.read(scope, item)),
		},
	};
}

export class ExtensionBundleService extends PluginService<HostRequest, SqliteExecutor, HostSession> {
	readonly bundle: ExtensionBundle;
	constructor(name: string, bundle: ExtensionBundle) {
		super(name, {});
		this.bundle = bundle;
	}

	override handle(request: HostRequest) {
		const route = `/api/extensions/${this.name}`;
		if (request.url.pathname !== route && !request.url.pathname.startsWith(`${route}/`)) return false;
		if (request.device) throw new HttpError(403, "Bundle services are host only.");
		return super.handle(request);
	}

	async start(context: AppContext) {
		if (!this.bundle.start) return;
		this.app = (await this.bundle.start(context)) ?? {};
		this.validateResources();
		if (this.app.resources && context.options.appExtensions?.some((app) => app.name === this.name))
			throw new Error("This resource name belongs to a host service.");
		if (
			(!this.app.resources &&
				!this.app.handle &&
				!this.app.objects?.length &&
				!this.app.contributions?.length &&
				!this.app.registries?.length &&
				!this.app.http?.routes.length &&
				!this.app.archive) ||
			(this.app.handle !== undefined && typeof this.app.handle !== "function") ||
			(this.app.close !== undefined && typeof this.app.close !== "function")
		) {
			throw new Error("A bundle service needs a route, shared resource, live object, data archive or contribution.");
		}
		if (this.app.objects) {
			this.app = {
				...this.app,
				objects: this.app.objects.map((service) => ({
					...hostOnly(service),
					...(service.versions && { versions: service.versions.map(hostOnly) }),
				})),
			};
		}
	}
}
function hostOnly(service: ObjectService<HostSession>): ObjectService<HostSession> {
	if (typeof service.canRead !== "function" || typeof service.bind !== "function")
		throw new Error("Invalid object service.");
	const member = service.canMember?.bind(service);
	return {
		contract: service.contract,
		...(service.identify && { identify: service.identify.bind(service) }),
		...(member && {
			canMember: (principal, key, selection, signal) =>
				principal.device ? Promise.resolve(false) : member(principal, key, selection, signal),
		}),
		canRead: (principal, key, signal) =>
			principal.device ? Promise.resolve(false) : service.canRead(principal, key, signal),
		bind(principal, ...args) {
			if (principal.device) throw new ObjectUnavailable();
			return service.bind(principal, ...args);
		},
	};
}
