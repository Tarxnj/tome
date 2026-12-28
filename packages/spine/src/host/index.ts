import type { TSchema, Static } from "typebox";
import { derived, type ReadableState } from "../state/derived.ts";
import { Catalogs, type Catalog, type CatalogItem } from "./catalog.ts";
import { ObjectHost, type ObjectLink } from "../objects/host.ts";
import { validatePlugin, pluginStartOrder, type PluginDefinition } from "./plugins.ts";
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
	P extends HostPlugin<Context, Request, Transaction, Principal> = PluginDefinition<
		Context,
		Request,
		Transaction,
		unknown
	>,
	Principal = Request,
> {
	#mounted: readonly PluginService<Request, Transaction, Principal>[] = [];
	#active = new Map<string, PluginService<Request, Transaction, Principal>>();
	#catalogs = new Catalogs();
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

	get plugins(): readonly P[] {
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
			plugin.apiVersion === 1 && plugin.reload === "live" && !!plugin.start && (!plugin.agent || !!this.replaceAgent)
		);
	}
	/** A host with an agent registry calls publish once, inside the same synchronous switch as its tools. */
	protected replaceAgent?(
		context: Context,
		agent: NonNullable<P["agent"]>,
		revision: number,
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
	#stage(services: ReadonlyMap<string, PluginService<Request, Transaction, Principal>>, mounted = this.#mounted) {
		const names = new Set(services.keys());
		for (const service of mounted) {
			if (names.has(service.name)) throw new Error(`Duplicate service: ${service.name}`);
			names.add(service.name);
			service.validateResources();
		}
		const all = [...services.values(), ...mounted];
		const catalogs = new Catalogs();
		for (const service of all) catalogs.add(service.name, service.app.contributions ?? []);
		const publish = this.#objects.prepare(all.flatMap((service) => service.app.objects ?? []));
		return () => {
			this.#catalogs = catalogs;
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
	async #build(context: Context, plugin: P, revision: number) {
		const app = await plugin.start?.(context);
		if (
			!app ||
			typeof app !== "object" ||
			Array.isArray(app) ||
			(app.close !== undefined && typeof app.close !== "function")
		)
			throw new TypeError(`Invalid service handlers for ${plugin.name}.`);
		const service = new PluginService<Request, Transaction, Principal>(plugin.name, app, revision);
		try {
			if (app.handle !== undefined && typeof app.handle !== "function")
				throw new TypeError(`Invalid route handler for ${plugin.name}.`);
			service.validateResources();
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
			try {
				for (const plugin of this.#plugins) {
					if (this.#closing) throw new Error("Host closed.");
					if (plugin.start) starting.set(plugin.name, await this.#build(context, plugin, 1));
				}
				if (this.#closing) throw new Error("Host closed.");
				await this.#stage(starting, Array.from(mounted))();
				this.#active = starting;
				this.#running = { context };
				this.#changed();
			} catch (error) {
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

	reload(plugin: P & HostPlugin<Context, Request, Transaction, Principal>) {
		return this.#change(async () => {
			if (!this.#running) throw new Error("Host closed.");
			validatePlugin(plugin);
			const index = this.#plugins.findIndex((p) => p.name === plugin.name);
			const previous = this.#plugins[index];
			const old = this.#active.get(plugin.name);
			if (
				!previous ||
				!old ||
				!this.canReload(previous) ||
				!this.canReload(plugin) ||
				!!plugin.agent !== !!previous.agent ||
				JSON.stringify(plugin.requires ?? []) !== JSON.stringify(previous.requires ?? [])
			)
				throw new Error("This service change requires a host restart.");
			const { context } = this.#running;
			const next = await this.#build(context, plugin, old.revision + 1);
			let selected = false;
			let expired = false;
			let drained: Promise<void> | undefined;
			try {
				const commit = this.#stageChange(plugin.name, next);
				const publish = () => {
					if (expired || selected) throw new Error("This plugin update expired.");
					if (this.#closing) throw new Error("Host closed.");
					this.#plugins = Object.freeze(this.#plugins.with(index, plugin));
					drained = commit();
					selected = true;
					this.#changed();
				};
				const agent = plugin.agent;
				if (agent && this.replaceAgent) await this.replaceAgent(context, agent, next.revision, publish);
				else publish();
				if (!selected) throw new Error("The agent update was not published.");
			} finally {
				expired = true;
				await drained;
				await (selected ? old : next).close();
			}
		});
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
		for (const service of [...this.#mounted, ...this.#active.values()]) {
			const result = service.handle(request);
			if (typeof result === "boolean" ? result : await result) return true;
		}
		return false;
	}

	async #stop(services = this.#active) {
		if (this.#running) {
			this.#running = undefined;
			this.#catalogs = new Catalogs();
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
