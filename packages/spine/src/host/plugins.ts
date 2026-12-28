import type { PluginHandlers } from "./plugin-service.ts";

type NamedContribution = { readonly name: string };

/** A host service definition with optional dependencies and agent contributions. */
export interface PluginDefinition<Context, Request, Transaction = unknown, Principal = Request> {
	readonly name: string;
	readonly apiVersion?: 1;
	readonly version?: string;
	readonly requires?: readonly string[];
	readonly reload?: "live" | "restart";
	readonly agent?: NamedContribution;
	start?: (
		context: Context,
	) => PluginHandlers<Request, Transaction, Principal> | Promise<PluginHandlers<Request, Transaction, Principal>>;
}

/** Configuration for definePlugin. Supply a version and let the host choose the API version. */
export type PluginOptions<Context, Request, Transaction, Agent extends object, Principal = Request> = Omit<
	PluginDefinition<Context, Request, Transaction, Principal>,
	"apiVersion" | "agent" | "version"
> & {
	readonly version: string;
	readonly agent?: Agent & { readonly name?: never };
};

export function isPluginName(name: unknown): name is string {
	return typeof name === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(name);
}

export function isPluginVersion(version: unknown): version is string {
	return typeof version === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}$/.test(version);
}

/** Declare a versioned host plugin. The optional agent contribution is registered under the same name. */
export function definePlugin<
	Context = void,
	Request = unknown,
	Transaction = unknown,
	Agent extends object = Record<string, unknown>,
	Principal = Request,
>(
	options: PluginOptions<Context, Request, Transaction, Agent, Principal>,
): Omit<PluginOptions<Context, Request, Transaction, Agent, Principal>, "agent"> & {
	readonly apiVersion: 1;
	readonly agent?: Agent & NamedContribution;
} {
	const { agent, ...plugin } = options;
	if (!isPluginName(plugin.name) || !isPluginVersion(plugin.version))
		throw new Error("Invalid plugin name or version.");
	return { ...plugin, apiVersion: 1, ...(agent && { agent: { ...agent, name: plugin.name } }) };
}

type PluginIdentity = Pick<PluginDefinition<unknown, never>, "name" | "version" | "apiVersion" | "requires">;

export function validatePlugin(plugin: PluginIdentity) {
	if (!isPluginName(plugin.name)) throw new Error("Invalid plugin name.");
	if (plugin.version !== undefined && !isPluginVersion(plugin.version)) throw new Error("Invalid plugin version.");
	if (plugin.apiVersion !== undefined && plugin.apiVersion !== 1)
		throw new Error(`Unsupported service API for ${plugin.name}`);
	if (plugin.requires !== undefined && (!Array.isArray(plugin.requires) || !plugin.requires.every(isPluginName)))
		throw new Error(`Invalid dependencies for ${plugin.name}`);
}

function indexPlugins<P extends PluginIdentity>(plugins: readonly P[]) {
	const byName = new Map<string, P>();
	for (const plugin of plugins) {
		validatePlugin(plugin);
		if (byName.has(plugin.name)) throw new Error(`Invalid or duplicate plugin: ${plugin.name}`);
		byName.set(plugin.name, plugin);
	}
	return byName;
}

/** Resolve configured overrides and disabled names before starting services or contributing tools. */
export function selectPlugins<P extends PluginIdentity>(
	defaults: readonly P[],
	overrides: readonly P[] = [],
	disabled: readonly string[] = [],
) {
	const bundled = indexPlugins(defaults);
	const configured = indexPlugins(overrides);
	const excluded = new Set(disabled);
	for (const name of excluded) {
		if (!bundled.has(name) && !configured.has(name)) throw new Error(`Unknown plugin: ${name}`);
	}
	const isDisabled = (plugin: P) => excluded.has(plugin.name);
	const activeDefaults = defaults.filter((plugin) => !isDisabled(plugin) && !configured.has(plugin.name));
	return {
		active: [...activeDefaults, ...overrides.filter((plugin) => !isDisabled(plugin))],
		disabled: [...defaults, ...overrides].filter(isDisabled),
		builtins: new Set(activeDefaults.map((plugin) => plugin.name)),
	};
}

export function pluginStartOrder<P extends PluginIdentity>(plugins: readonly P[]) {
	const byName = indexPlugins(plugins);
	const ordered = new Set<P>();
	const path = new Set<string>();
	function visit(plugin: P) {
		if (ordered.has(plugin)) return;
		if (path.has(plugin.name)) throw new Error(`Service dependency cycle at ${plugin.name}`);
		path.add(plugin.name);
		for (const name of plugin.requires ?? []) {
			const dependency = byName.get(name);
			if (!dependency) throw new Error(`${plugin.name} requires ${name}`);
			visit(dependency);
		}
		path.delete(plugin.name);
		ordered.add(plugin);
	}
	for (const plugin of plugins) visit(plugin);
	return [...ordered];
}
export { defineCatalog, type Catalog, type CatalogItem, type Contribution } from "./catalog.ts";
