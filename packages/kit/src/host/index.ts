import { PluginReloadError, reloadGroups, type PluginReloadOptions } from "./reload.ts";
export { PluginReloadError, type PluginReloadOptions } from "./reload.ts";
import type { PluginData } from "../sqlite/plugin-archive.ts";
import type { TSchema, Static } from "typebox";
import {
	PluginHttpRouter,
	createPluginHttpHandler,
	createPluginSocketHandler,
	type PluginHttpOptions,
	type PluginSocketOptions,
} from "../http/plugins.ts";
import { derived, type ReadableState } from "../state/derived.ts";
import { Catalogs, type Catalog, type CatalogItem } from "./catalog.ts";
import {
	ContributionRegistries,
	RegistryUnavailable,
	type Registry,
	type RegistryItem,
	type RegistryReader,
	type RegistryReport,
} from "./registries.ts";
import { ObjectHost, type ObjectLink } from "../objects/host.ts";
import { isPluginName, validatePlugin, pluginStartOrder, type PluginDefinition } from "./plugins.ts";
import type { ResourceRegistry, SharedResources } from "./permissions.ts";
import { PluginService, type PluginHandlers } from "./plugin-service.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { errorMessage, warn } from "../error-message.ts";

/** The definition and service state published together for one active plugin. */
export type ActivePlugin<P> = {
	readonly plugin: P;
	readonly revision: number;
	readonly resources: boolean;
};

/** One candidate within a coordinated service update. */
export type PluginReplacement<P> = { readonly previous: P; readonly plugin: P; readonly revision: number };

// A mixed host can also include plugins that use definePlugin's default startup context.
type HostPlugin<Context, Request, Transaction, Principal, NoContext = void> = Omit<
	PluginDefinition<Context, Request, Transaction, Principal>,
	"start"
> & {
	start?(
		context: Context | NoContext,
	): PluginHandlers<Request, Transaction, Principal> | Promise<PluginHandlers<Request, Transaction, Principal>>;
};

/** Start services in dependency order and replace compatible services while earlier requests finish. */
export class PluginHost<
	Context,
	Request,
	Transaction = never,
	P extends HostPlugin<Context, Request, Transaction, Principal> = Omit<
		PluginDefinition<Context, Request, Transaction>,
		"start"
	>,
	Principal = Request,
> {
	#mounted: readonly PluginService<Request, Transaction, Principal>[] = [];
	#active = new Map<string, PluginService<Request, Transaction, Principal>>();
	#catalogs = new Catalogs();
	#registries = new ContributionRegistries();
	#http = new PluginHttpRouter<Principal>();
	readonly #objects = new ObjectHost<Principal>([], {
		onError: (error) => warn(`Object service failed: ${errorMessage(error)}`),
	});
	#plugins: readonly P[];
	readonly #listeners = new ListenerSet();
	#snapshot: readonly ActivePlugin<P>[] | undefined;
	#running: { context: Context } | undefined;
	#changing: Promise<void> | undefined;
	#closing?: Promise<void>;

	// Infer the service contract alongside P, which preserves each plugin's agent contribution.
	constructor(plugins: readonly (P & PluginDefinition<Context, Request, Transaction, Principal>)[]);
	constructor(plugins: readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[]);
	constructor(plugins: readonly P[]) {
		this.#plugins = Object.freeze(pluginStartOrder(plugins));
		for (const plugin of plugins) this.#checkReload(plugin);
	}
	#checkReload(plugin: P) {
		if (plugin.reload === "live" && !this.canReload(plugin))
			throw new Error("Live updates require a v1 route service.");
	}

	get plugins(): readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[] {
		return this.#plugins;
	}

	/** Read the same selection until the host starts, commits a change or stops. */
	snapshot(): readonly ActivePlugin<P>[] {
		this.#snapshot ??= Object.freeze(
			this.#running
				? this.#plugins.map((plugin) => {
						const service = this.#active.get(plugin.name);
						return Object.freeze({ plugin, revision: service?.revision ?? 1, resources: !!service?.resources });
					})
				: [],
		);
		return this.#snapshot;
	}

	/** Watch committed selections. The callback runs after the current synchronous switch. */
	subscribe(listener: () => void): () => boolean {
		return this.#closing ? () => false : this.#listeners.subscribe(listener);
	}

	#changed() {
		this.#snapshot = undefined;
		if (!this.#listeners.size) return;
		const listeners = this.#listeners.snapshot();
		queueMicrotask(() => {
			for (const notify of listeners) {
				notifyObserver(notify, (error) => warn(`Plugin listener failed: ${errorMessage(error)}`));
			}
			if (!this.#running) this.#listeners.clear();
		});
	}
	get busy() {
		return !!this.#changing;
	}
	protected canReload(plugin: P) {
		return (
			plugin.apiVersion === 1 &&
			plugin.reload === "live" &&
			(!!plugin.start || !!plugin.agent) &&
			(!plugin.agent || !!this.coordinateReload)
		);
	}
	/** A host with an agent registry calls publish once, inside the same synchronous switch as its tools. */
	protected coordinateReload?(
		context: Context,
		changes: readonly PluginReplacement<P>[],
		publish: () => void,
	): Promise<void>;

	/** Keep work started through a plugin's other entry points alive until it has finished. */
	protected track<T>(name: string, revision: number, run: () => Promise<T>): Promise<T> {
		const current = this.#active.get(name);
		if (!current || this.#closing || current.revision !== revision)
			return Promise.reject(new Error("Plugin revision unavailable."));
		return current.track(run());
	}

	status(name: string) {
		const service = this.#active.get(name);
		return service && { revision: service.revision, resources: !!service.resources };
	}

	extensions() {
		return this.#plugins.map((p) => p.agent).filter((agent): agent is NonNullable<P["agent"]> => !!agent);
	}

	/** Accept a connection only after the application authenticates the request. */
	connectObjects(principal: Principal, options?: { signal?: AbortSignal }): ObjectLink {
		if (this.#closing || !this.#running) throw new Error("Host is not running.");
		return this.#objects.connect(principal, options);
	}
	revokeObjects(matches: (principal: Principal) => boolean) {
		this.#objects.revoke(matches);
	}
	readonly presence = this.#objects.presence.bind(this.#objects);
	readonly invalidate = this.#objects.invalidate.bind(this.#objects);
	catalog<S extends TSchema>(catalog: Catalog<S>): ReadableState<readonly CatalogItem<Static<S>>[]> {
		const selection = { subscribe: this.subscribe.bind(this), getSnapshot: this.snapshot.bind(this) };
		return derived((read) => {
			read(selection);
			return this.#catalogs.read(catalog);
		});
	}
	/** A host can reserve a separate URL subtree for every plugin. */
	protected routeBase(_plugin: string): string {
		return "/";
	}
	/** Create one handler that follows committed route selections without replacing the listener. */
	http(options: PluginHttpOptions<Principal>): (request: globalThis.Request) => Promise<Response> {
		const empty = new PluginHttpRouter<Principal>();
		return createPluginHttpHandler(options, () => (this.#running && !this.#closing ? this.#http : empty));
	}
	/** Admit upgrades to the active selection. Retiring a service ends its connections. */
	webSocket(options: PluginSocketOptions<Principal>) {
		const empty = new PluginHttpRouter<Principal>();
		return createPluginSocketHandler(options, () => (this.#running && !this.#closing ? this.#http : empty));
	}
	/** Export and restore one authorized scope on the active plugin revision. */
	pluginData(name: string, principal: Principal, scope: string): PluginData {
		const service = this.#service(name);
		if (!service?.app.archive || this.#closing || !this.#running) throw new RegistryUnavailable();
		const data = service.app.archive.bind(principal, scope);
		return {
			export: () => this.#invoke(service, () => data.export()),
			restore: (input, options) => this.#invoke(service, () => data.restore(input, options)),
			remove: (expected) => this.#invoke(service, () => data.remove(expected)),
		};
	}
	/** Observe the committed contributions and their live dependencies. */
	registry<T>(registry: Registry<T>): ReadableState<readonly RegistryItem<T>[]> {
		const selection = { subscribe: this.subscribe.bind(this), getSnapshot: this.snapshot.bind(this) };
		return derived((read) => {
			read(selection);
			return this.#registries.read(registry, read);
		});
	}
	/** Read healthy entries with diagnostics, failing only on the caller's named dependencies. */
	registryReport<T>(registry: Registry<T>, reader: RegistryReader): ReadableState<RegistryReport<T>> {
		const selection = { subscribe: this.subscribe.bind(this), getSnapshot: () => this.#registries };
		return ContributionRegistries.report(selection, registry, reader);
	}
	#service(name: string) {
		return this.#active.get(name) ?? this.#mounted.find((service) => service.name === name);
	}
	#invoke<T>(service: PluginService<Request, Transaction, Principal>, use: () => T | Promise<T>): Promise<T> {
		if (!this.#running || this.#closing || this.#service(service.name) !== service)
			return Promise.reject(new RegistryUnavailable());
		try {
			return service.track(Promise.resolve(use()));
		} catch (error) {
			return Promise.reject(error);
		}
	}
	#stage(services: ReadonlyMap<string, PluginService<Request, Transaction, Principal>>, mounted = this.#mounted) {
		const names = new Set(services.keys());
		for (const service of mounted) {
			if (names.has(service.name)) throw new Error(`Duplicate service: ${service.name}`);
			names.add(service.name);
			this.#validate(service);
		}
		const all = [...services.values(), ...mounted];
		const catalogs = new Catalogs();
		for (const service of all) catalogs.add(service.name, service.app.contributions ?? [], service.revision);
		const http = new PluginHttpRouter<Principal>(
			all.flatMap((service) =>
				service.app.http !== undefined
					? [
							{
								plugin: service.name,
								revision: service.revision,
								signal: service.signal,
								basePath: this.routeBase(service.name),
								http: service.app.http,
								invoke: <T>(use: () => Promise<T>) => this.#invoke(service, use),
							},
						]
					: [],
			),
		);
		const registries = new ContributionRegistries(
			all.map((service) => ({
				plugin: service.name,
				revision: service.revision,
				retained: this.#service(service.name) === service,
				contributions: service.app.registries ?? [],
				invoke: <T>(use: () => T | Promise<T>) => this.#invoke(service, use),
			})),
		);
		const publish = this.#objects.prepare(all.flatMap((service) => service.app.objects ?? []));
		return () => {
			this.#catalogs = catalogs;
			this.#registries = registries;
			this.#http = http;
			this.#mounted = mounted;
			return publish();
		};
	}

	/** Publish externally prepared services with a worker or registry selection.
	 * Keep existing instances in the list to retain them. New candidates are discarded on failure. */
	mount(
		services: Iterable<PluginService<Request, Transaction, Principal>>,
		apply: (publish: (save?: () => void) => void) => Promise<void>,
	) {
		const next = Array.from(services);
		return this.#change(async () => {
			const previous = this.#mounted;
			let selected = false;
			let expired = false;
			let drained: Promise<void> | undefined;
			try {
				if (!this.#running) throw new Error("Host is not running.");
				const commit = this.#stage(this.#active, next);
				await apply((save) => {
					if (expired || this.#closing) throw new Error("Service selection expired.");
					expired = true;
					save?.();
					drained = commit();
					selected = true;
					this.#changed();
				});
				if (!selected) throw new Error("Service selection was not published.");
			} finally {
				expired = true;
				await drained;
				const retained = new Set(this.#mounted);
				for (const service of (selected ? previous : next).toReversed())
					if (!retained.has(service)) await service.close();
			}
		});
	}
	#stageChange(name: string, next: PluginService<Request, Transaction, Principal> | undefined) {
		const services = new Map(this.#active);
		if (next) services.set(name, next);
		else services.delete(name);
		const publish = this.#stage(services);
		return () => {
			this.#active = services;
			return publish();
		};
	}
	#validate(service: PluginService<Request, Transaction, Principal>) {
		const { app, name, revision } = service;
		if (!isPluginName(name) || !Number.isSafeInteger(revision) || revision < 1)
			throw new TypeError("Invalid plugin service identity.");
		if (
			!app ||
			typeof app !== "object" ||
			Array.isArray(app) ||
			(app.close !== undefined && typeof app.close !== "function")
		)
			throw new TypeError(`Invalid service handlers for ${name}.`);
		if (app.handle !== undefined && typeof app.handle !== "function")
			throw new TypeError(`Invalid route handler for ${name}.`);
		service.validateResources();
	}
	async #build(context: Context, plugin: P, revision: number) {
		const app = plugin.start ? await plugin.start(context) : {};
		const service = new PluginService<Request, Transaction, Principal>(plugin.name, app, revision);
		try {
			this.#validate(service);
			return service;
		} catch (error) {
			await service.close();
			throw error;
		}
	}

	async #change(action: () => Promise<void>) {
		if (this.#closing) throw new Error("Host closed.");
		if (this.#changing) throw new Error("A service update is in progress.");
		this.#changing = Promise.resolve().then(action);
		try {
			await this.#changing;
		} finally {
			this.#changing = undefined;
		}
	}

	start(context: Context, mounted: Iterable<PluginService<Request, Transaction, Principal>> = []) {
		return this.#change(async () => {
			if (this.#running) throw new Error("Host already started.");
			const starting = new Map<string, PluginService<Request, Transaction, Principal>>();
			const prepared = Array.from(mounted);
			try {
				for (const plugin of this.#plugins) {
					if (this.#closing) throw new Error("Host closed.");
					if (plugin.start || plugin.reload === "live")
						starting.set(plugin.name, await this.#build(context, plugin, 1));
				}
				if (this.#closing) throw new Error("Host closed.");
				await this.#stage(starting, prepared)();
				this.#active = starting;
				this.#running = { context };
				this.#changed();
			} catch (error) {
				for (const service of prepared.reverse()) await service.close();
				await this.#stop(starting);
				throw error;
			}
		});
	}

	/** Publish a service selection after validation. A failed save leaves the previous service active. */
	setEnabled(
		plugin: P & HostPlugin<Context, Request, Transaction, Principal>,
		enabled: boolean,
		publish: () => void | Promise<void>,
	) {
		return this.#change(async () => {
			if (!this.#running) throw new Error("Host closed.");
			validatePlugin(plugin);
			const current = this.#plugins.find((p) => p.name === plugin.name);
			if (!!current === enabled) return;
			if ((current ?? plugin).agent) throw new Error("This service change requires a host restart.");
			if (enabled) this.#checkReload(plugin);
			const nextPlugins = pluginStartOrder(
				enabled ? [...this.#plugins, plugin] : this.#plugins.filter((p) => p !== current),
			);
			const next = enabled && plugin.start ? await this.#build(this.#running.context, plugin, 1) : undefined;
			try {
				if (this.#closing) throw new Error("Host closed.");
				const commit = this.#stageChange(plugin.name, next);
				const saved = publish();
				if (saved) await saved;
				const old = this.#active.get(plugin.name);
				this.#plugins = Object.freeze(nextPlugins);
				const drained = commit();
				this.#changed();
				await drained;
				await old?.close();
			} catch (error) {
				await next?.close();
				throw error;
			}
		});
	}

	/** Keys of application-specific contributions whose ownership must change together. */
	protected reloadKeys(_plugin: P): readonly string[] {
		return [];
	}

	/** Replace unrelated services independently. Dependencies always switch as a group. */
	reload(
		input:
			| (P & HostPlugin<Context, Request, Transaction, Principal>)
			| readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[],
		{ atomic = false }: PluginReloadOptions = {},
	) {
		const replacements = "name" in input ? [input] : Array.from(input);
		return this.#change(async () => {
			if (!this.#running) throw new Error("Host closed.");
			if (!replacements.length) return;
			const groups = reloadGroups<P>(this.#plugins, replacements, (plugin) => this.reloadKeys(plugin), atomic);
			const updated: string[] = [];
			const failed: { plugins: string[]; cause: unknown }[] = [];
			for (const group of groups) {
				const names = group.map((p) => p.name);
				try {
					await this.#replace(group);
					updated.push(...names);
				} catch (cause) {
					if (groups.length === 1) throw cause;
					failed.push({ plugins: names, cause });
				}
			}
			if (failed.length) throw new PluginReloadError(updated, failed);
		});
	}

	async #replace(replacements: readonly P[]) {
		if (!this.#running || this.#closing) throw new Error("Host closed.");
		const proposed = new Map<string, P>();
		const current = new Map(this.#plugins.map((p) => [p.name, p]));
		for (const plugin of replacements) {
			const previous = current.get(plugin.name);
			if (!previous || !this.#active.has(plugin.name) || !this.canReload(previous) || !this.canReload(plugin))
				throw new Error("This service change requires a host restart.");
			proposed.set(plugin.name, plugin);
		}
		const plugins = Object.freeze(pluginStartOrder(this.#plugins.map((p) => proposed.get(p.name) ?? p)));
		const { context } = this.#running;
		const services = new Map<string, PluginService<Request, Transaction, Principal>>();
		const candidates: PluginService<Request, Transaction, Principal>[] = [];
		const changes: PluginReplacement<P>[] = [];
		const retiring = [...this.#active.values()].filter((s) => proposed.has(s.name));
		let selected = false;
		let expired = false;
		let drained: Promise<void> | undefined;
		try {
			for (const plugin of plugins) {
				if (this.#closing) throw new Error("Host closed.");
				const old = this.#active.get(plugin.name);
				if (!old) continue;
				const previous = current.get(plugin.name);
				if (!proposed.has(plugin.name) || !previous) {
					services.set(plugin.name, old);
					continue;
				}
				const next = await this.#build(context, plugin, old.revision + 1);
				candidates.push(next);
				changes.push({ previous, plugin, revision: next.revision });
				services.set(plugin.name, next);
			}
			const commit = this.#stage(services);
			const publish = () => {
				if (expired || selected) throw new Error("This plugin update expired.");
				if (this.#closing) throw new Error("Host closed.");
				this.#plugins = plugins;
				this.#active = services;
				drained = commit();
				selected = true;
				this.#changed();
			};
			if (this.coordinateReload) await this.coordinateReload(context, changes, publish);
			else publish();
			if (!selected) throw new Error("The plugin update was not published.");
		} catch (error) {
			if (!selected) throw error;
			// Published routes are already live. Retrying these revisions would run setup a second time.
			warn(`Updated ${[...proposed.keys()].join(", ")}. After publication: ${errorMessage(error)}`);
		} finally {
			expired = true;
			await drained;
			for (const service of (selected ? retiring : candidates).reverse()) await service.close();
		}
	}

	withResources<T>(
		use: (resources: ResourceRegistry<Transaction>) => Promise<T>,
		additional: Iterable<PluginService<Request, Transaction, Principal>> = [],
	) {
		const resources = new Map<string, { api: SharedResources<Transaction>; instance: string }>();
		if (this.#closing) return use(resources);
		const services = [];
		for (const service of [...this.#active.values(), ...this.#mounted, ...additional]) {
			const api = service.resources;
			if (!api) continue;
			if (resources.has(service.name)) throw new Error(`Duplicate shared resource service: ${service.name}`);
			resources.set(service.name, { api, instance: service.instance });
			services.push(service);
		}
		let pending = use(resources);
		for (const service of services) pending = service.track(pending);
		return pending;
	}

	async handle(request: Request) {
		if (!this.#running || this.#closing) return false;
		const order = [...this.#mounted.map((service) => service.name), ...this.#active.keys()];
		for (const name of order) {
			if (this.#closing) return false;
			const service = this.#service(name);
			if (!service) continue;
			const result = service.handle(request);
			if (typeof result === "boolean" ? result : await result) return true;
		}
		return false;
	}

	async #stop(services = this.#active) {
		if (this.#running) {
			this.#running = undefined;
			this.#catalogs = new Catalogs();
			this.#registries = new ContributionRegistries();
			this.#http = new PluginHttpRouter<Principal>();
			this.#changed();
		} else if (services === this.#active) this.#listeners.clear();
		if (services === this.#active) {
			await this.#objects.close();
			for (const service of this.#mounted.toReversed()) await service.close();
			this.#mounted = [];
		}
		const active = [...services.values()].reverse();
		services.clear();
		for (const service of active) await service.close();
	}
	close() {
		this.#closing ??= Promise.resolve(this.#changing).then(
			() => this.#stop(),
			() => this.#stop(),
		);
		return this.#closing;
	}
}

export { PluginService, type PluginHandlers } from "./plugin-service.ts";
