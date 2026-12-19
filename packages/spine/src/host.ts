import { validatePlugin, pluginStartOrder, type PluginDefinition } from "./plugins.ts";
import type { ResourceRegistry, SharedResources } from "./permissions.ts";
import { PluginService } from "./plugin-service.ts";

/** Start services in dependency order and replace compatible services while earlier requests finish. */
export class PluginHost<
	Context,
	Request,
	Transaction = never,
	P extends PluginDefinition<Context, Request, Transaction> = PluginDefinition<Context, Request, Transaction>,
> {
	#active = new Map<string, PluginService<Request, Transaction>>();
	#plugins: P[];
	#running: { context: Context } | undefined;
	#changing: Promise<void> | undefined;
	#closing?: Promise<void>;

	constructor(plugins: readonly P[]) {
		this.#plugins = pluginStartOrder(plugins);
		for (const plugin of plugins) this.#checkReload(plugin);
	}
	#checkReload(plugin: P) {
		if (plugin.reload === "live" && !this.canReload(plugin))
			throw new Error("Live updates require a v1 route service.");
	}

	get plugins(): readonly P[] {
		return this.#plugins;
	}
	get busy() {
		return !!this.#changing;
	}
	protected canReload(plugin: P) {
		return plugin.apiVersion === 1 && plugin.reload === "live" && !!plugin.start && !plugin.agent;
	}
	status(name: string) {
		const service = this.#active.get(name);
		return service && { revision: service.revision, resources: !!service.app.resources };
	}

	extensions() {
		return this.#plugins.map((p) => p.agent).filter((agent): agent is NonNullable<P["agent"]> => !!agent);
	}

	async #build(context: Context, plugin: P, revision: number) {
		const service = new PluginService<Request, Transaction>(
			plugin.name,
			(await plugin.start?.(context)) ?? {},
			revision,
		);
		try {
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
			const next = enabled ? await this.#build(this.#running.context, plugin, 1) : undefined;
			try {
				if (this.#closing) throw new Error("Host closed.");
				const saved = publish();
				if (saved) await saved;
			} catch (error) {
				await next?.close();
				throw error;
			}
			const old = this.#active.get(plugin.name);
			this.#plugins = nextPlugins;
			if (next) this.#active.set(plugin.name, next);
			else this.#active.delete(plugin.name);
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
				JSON.stringify(plugin.requires ?? []) !== JSON.stringify(previous.requires ?? [])
			)
				throw new Error("This service change requires a host restart.");
			const next = await this.#build(this.#running.context, plugin, old.revision + 1);
			if (this.#closing) {
				await next.close();
				throw new Error("Host closed.");
			}
			this.#plugins[index] = plugin;
			this.#active.set(plugin.name, next);
			await old.close();
		});
	}

	withResources<T>(
		use: (resources: ResourceRegistry<Transaction>) => Promise<T>,
		additional: Iterable<PluginService<Request, Transaction>> = [],
	) {
		const resources = new Map<string, { api: SharedResources<Transaction>; instance: string }>();
		const services = [];
		for (const service of [...this.#active.values(), ...additional]) {
			const api = service.app.resources;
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
		if (!this.#running) return false;
		for (const service of this.#active.values()) {
			const result = service.handle(request);
			if (typeof result === "boolean" ? result : await result) return true;
		}
		return false;
	}

	async #stop(services = this.#active) {
		this.#running = undefined;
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
