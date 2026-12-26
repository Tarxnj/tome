import { validatePlugin, pluginStartOrder, type PluginDefinition } from "./plugins.ts";
import type { ResourceRegistry, SharedResources } from "./permissions.ts";
import { PluginService, type PluginHandlers } from "./plugin-service.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { errorMessage } from "../error-message.ts";

/** The definition and service state published together for one active plugin. */
export type ActivePlugin<P> = {
	readonly plugin: P;
	readonly revision: number;
	readonly resources: boolean;
};

// A mixed host can also include plugins that use definePlugin's default startup context.
type HostPlugin<Context, Request, Transaction, NoContext = void> = Omit<
	PluginDefinition<Context, Request, Transaction>,
	"start"
> & {
	start?(
		context: Context | NoContext,
	): PluginHandlers<Request, Transaction> | Promise<PluginHandlers<Request, Transaction>>;
};

/** Start services in dependency order and replace compatible services while earlier requests finish. */
export class PluginHost<
	Context,
	Request,
	Transaction = never,
	P extends HostPlugin<Context, Request, Transaction> = PluginDefinition<Context, Request, Transaction>,
> {
	#active = new Map<string, PluginService<Request, Transaction>>();
	#plugins: readonly P[];
	readonly #listeners = new ListenerSet();
	#snapshot: readonly ActivePlugin<P>[] | undefined;
	#running: { context: Context } | undefined;
	#changing: Promise<void> | undefined;
	#closing?: Promise<void>;

	// Infer the service contract alongside P, which preserves each plugin's agent contribution.
	constructor(plugins: readonly (P & PluginDefinition<Context, Request, Transaction>)[]);
	constructor(plugins: readonly (P & HostPlugin<Context, Request, Transaction>)[]);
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
				notifyObserver(notify, (error) => process.emitWarning(`Plugin listener failed: ${errorMessage(error)}`));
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

	async #build(context: Context, plugin: P, revision: number) {
		const app = await plugin.start?.(context);
		if (
			!app ||
			typeof app !== "object" ||
			Array.isArray(app) ||
			(app.close !== undefined && typeof app.close !== "function")
		)
			throw new TypeError(`Invalid service handlers for ${plugin.name}.`);
		const service = new PluginService<Request, Transaction>(plugin.name, app, revision);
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

	start(context: Context) {
		return this.#change(async () => {
			if (this.#running) throw new Error("Host already started.");
			const starting = new Map<string, PluginService<Request, Transaction>>();
			try {
				for (const plugin of this.#plugins) {
					if (this.#closing) throw new Error("Host closed.");
					if (plugin.start) starting.set(plugin.name, await this.#build(context, plugin, 1));
				}
				if (this.#closing) throw new Error("Host closed.");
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
	setEnabled(plugin: P, enabled: boolean, publish: () => void | Promise<void>) {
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
				const saved = publish();
				if (saved) await saved;
			} catch (error) {
				await next?.close();
				throw error;
			}
			const old = this.#active.get(plugin.name);
			this.#plugins = Object.freeze(nextPlugins);
			if (next) this.#active.set(plugin.name, next);
			else this.#active.delete(plugin.name);
			this.#changed();
			await old?.close();
		});
	}

	reload(plugin: P) {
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
			const publish = () => {
				if (expired || selected) throw new Error("This plugin update expired.");
				if (this.#closing) throw new Error("Host closed.");
				this.#plugins = Object.freeze(this.#plugins.with(index, plugin));
				this.#active.set(plugin.name, next);
				selected = true;
				this.#changed();
			};
			try {
				const agent = plugin.agent;
				if (agent && this.replaceAgent) await this.replaceAgent(context, agent, next.revision, publish);
				else publish();
				if (!selected) throw new Error("The agent update was not published.");
			} finally {
				expired = true;
				await (selected ? old : next).close();
			}
		});
	}

	withResources<T>(
		use: (resources: ResourceRegistry<Transaction>) => Promise<T>,
		additional: Iterable<PluginService<Request, Transaction>> = [],
	) {
		const resources = new Map<string, { api: SharedResources<Transaction>; instance: string }>();
		if (this.#closing) return use(resources);
		const services = [];
		for (const service of [...this.#active.values(), ...additional]) {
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
		for (const service of this.#active.values()) {
			const result = service.handle(request);
			if (typeof result === "boolean" ? result : await result) return true;
		}
		return false;
	}

	async #stop(services = this.#active) {
		if (this.#running) {
			this.#running = undefined;
			this.#changed();
		} else if (services === this.#active) this.#listeners.clear();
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
export { RevisionStore, type ModuleSelection, type BuildInputs } from "./revision-store.ts";
