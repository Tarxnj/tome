import { AuthoredPlugins } from "../../plugins/extension-manager/server/plugin-drafts.js";
import { type HostModule, type HostModuleChange, HostModuleChangeSchema, type ModuleAction } from "@tome/shared";
import { basename } from "node:path";
import { readFileSync } from "node:fs";
import { createRegistry } from "@tome/agent";
import { loadExtensionModule, watchExtensionModules, type ExtensionWatcher } from "@tome/agent/hot-reload/node";
import { resolveCanonicalPath, sha256Hex } from "../security.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/spine/http";
import type { AgentExtension } from "./agent-extension.js";
import type { CreateServerOptions } from "../http/http-server.js";
import type { AppContext, AppExtension } from "./app-registry.js";
import { bundleContract, ExtensionBundleService, fileExtension, trackedAgent } from "./extension-bundle.js";
import { ModuleSource, ModuleSourceChanged } from "./module-source.js";
import { ModuleStore } from "./module-store.js";
import type { ModuleSelection } from "@tome/spine/host";

type ModuleEntry = ModuleSelection & {
	id: string;
	name: string;
	source: ModuleSource;
	authored?: string;
	extensions: readonly AgentExtension[];
	service?: ExtensionBundleService;
};

export class HostModules {
	readonly files: string[];
	readonly #fixed: string[];
	readonly #items = new Map<string, ModuleEntry>();
	readonly #store: ModuleStore;
	readonly #authored: AuthoredPlugins;
	#watcher?: ExtensionWatcher;
	#configured: readonly AgentExtension[] = [];
	#changing = false;
	#closed = false;
	#updates = Promise.resolve();

	#queue(change: () => Promise<void>) {
		const next = this.#updates.then(change);
		this.#updates = next.catch(() => {});
		return next;
	}

	*resourceServices() {
		for (const { service } of this.#items.values()) if (service?.app.resources) yield service;
	}

	constructor(dataDir: string, options: CreateServerOptions) {
		this.#store = new ModuleStore(dataDir);
		this.#authored = new AuthoredPlugins(dataDir);
		this.#fixed = (options.extensionFiles ?? []).map((file) => resolveCanonicalPath(file));
		for (const offered of options.offeredExtensions ?? []) {
			const path = resolveCanonicalPath(offered);
			if (!/\.(mjs|ts|mts|tsx)$/.test(path) || this.#fixed.includes(path))
				throw new Error("Offer a separate .mjs, .ts, .mts or .tsx file.");
			this.#offer(path);
		}
		this.files = [...this.#fixed];
	}

	#offer(path: string, authored?: string) {
		const id = sha256Hex(path);
		this.#items.set(id, {
			name: basename(path),
			id,
			source: new ModuleSource(path),
			...(authored && { authored }),
			enabled: false,
			extensions: [],
		});
	}

	draftId(name: string) {
		return sha256Hex(this.#authored.path(name));
	}

	selected(id: string) {
		const item = this.#items.get(id);
		return item && { hash: item.hash, enabled: item.enabled };
	}

	installedDraft(id: string) {
		const item = this.#items.get(id);
		if (!item?.authored || !item.hash) throw new Error("Only installed chat-created plugins can be read here.");
		const source = readFileSync(this.#store.file(id, item.hash), "utf8");
		if (sha256Hex(source) !== item.hash) throw new Error("The installed plugin changed on disk.");
		return { source, revision: item.hash };
	}

	async applyDraft(context: AppContext, command: HostModuleChange, name: string, source: string, check: () => void) {
		const { id, action, lastChange, sourceRevision } = command;
		const old = this.#items.get(id);
		check();
		if (
			this.#closed ||
			this.#changing ||
			!sourceRevision ||
			context.db.isolateWorkspaces ||
			id !== this.draftId(name) ||
			(old && old.authored !== name) ||
			lastChange !== (old?.history?.at(-1)?.number ?? 0) ||
			(action === "install" ? !!old?.hash : action !== "update" || !old?.enabled)
		)
			throw new HttpError(409, "This plugin changed. Review the current revision.");
		const path = this.#authored.save(name, source, sourceRevision);
		if (!old) this.#offer(path, name);
		await this.change(context, command, check);
	}

	async #load(item: ModuleEntry, previous?: ModuleEntry) {
		if (!item.enabled || !item.hash) return;
		const extensions: readonly AgentExtension[] = await this.#store.load(this.#store.file(item.id, item.hash));
		const bundled = bundleContract(extensions);
		const first = extensions[0];
		if (item.authored && (extensions.length !== 1 || first?.name !== item.authored))
			throw new Error("The plugin must export one extension matching its proposed name.");
		const old = previous?.service;
		if (old && (!bundled || first?.name !== old.name))
			throw new Error("Remove the installed bundle before changing its identity.");
		if (bundled) {
			if (extensions.length !== 1 || !first?.bundle) throw new Error("Offer one versioned bundle per file.");
			if (old && previous?.hash !== item.hash && first.bundle.version === old.bundle.version)
				throw new Error("Change the bundle version before updating its contents.");
			item.version = first.bundle.version;
			item.service = new ExtensionBundleService(first.name, first.bundle);
		}
		item.extensions = extensions.map((extension) =>
			trackedAgent(extension, (run) => {
				if (this.#closed || this.#items.get(item.id) !== item)
					return Promise.reject(new Error("Plugin revision unavailable."));
				return item.service ? item.service.track(run()) : run();
			}),
		);
	}

	async init(context: AppContext, useOffers: boolean) {
		if (!useOffers) this.#items.clear();
		else
			for (const path of this.#authored.list()) {
				if (!this.#items.has(sha256Hex(path)) && !this.#fixed.includes(path))
					this.#offer(path, basename(path, ".mjs"));
			}
		const { runtime, options } = context;
		for (const item of this.#items.values()) {
			const saved = this.#store.read(item.id);
			this.#store.clean(item.id, saved);
			if (!saved) continue;
			Object.assign(item, saved);
			if (saved.build && (saved.hash === saved.build.hash || saved.previous?.hash === saved.build.hash))
				item.source.restore(this.#store.file(item.id, saved.build.hash), saved.build);
			await this.#load(item);
			if (item.enabled && saved.hash) this.files.push(this.#store.file(item.id, saved.hash));
		}
		const configured = (loaded: readonly AgentExtension[]) => {
			const extensions = [...(options.extensions ?? []), ...loaded];
			if (extensions.some((ext) => fileExtension(ext).bundle !== undefined))
				throw new Error("Use --offer-extension for a versioned bundle.");
			return extensions;
		};
		const managed = () => [...this.#items.values()].flatMap((item) => item.extensions);
		if (this.#fixed.length && options.watchExtensions) {
			const registry = createRegistry();
			this.#watcher = await watchExtensionModules({
				registry,
				paths: this.#fixed,
				onError: (error) => process.emitWarning(`Could not reload host extensions: ${String(error)}`),
			});
			const initial = registry.snapshot();
			this.#configured = configured(initial.installed());
			await runtime.init([...this.#configured, ...managed()]);
			const apply = async (snapshot: ReturnType<typeof registry.snapshot>) => {
				const next = configured(snapshot.installed());
				await runtime.changeModules([...next, ...managed()], this.files, () => {});
				this.#configured = next;
			};
			registry.beforeChange?.((snapshot) => {
				if (!this.#closed)
					void this.#queue(() => apply(snapshot)).catch((error) => process.emitWarning(String(error)));
			});
			const latest = registry.snapshot();
			if (initial !== latest) await this.#queue(() => apply(latest));
		} else {
			const loaded = await Promise.all(this.#fixed.map((file) => loadExtensionModule(file)));
			this.#configured = configured(loaded.flat());
			await runtime.init([...this.#configured, ...managed()]);
		}
		for (const item of this.#items.values()) await item.service?.start(context);
	}
	replaceAgent(context: AppContext, next: AgentExtension, publish: () => void) {
		return this.#queue(async () => {
			if (this.#closed) throw new Error("Host closed.");
			const configured = this.#configured.map((agent) => (agent.name === next.name ? next : agent));
			const managed = [...this.#items.values()].flatMap((item) => item.extensions);
			await context.runtime.changeModules([...configured, ...managed], this.files, () => {
				publish();
				this.#configured = configured;
			});
		});
	}

	async close() {
		this.#closed = true;
		this.#watcher?.close();
		await this.#updates;
		for (const item of this.#items.values()) await item.service?.close();
	}
	async list(): Promise<HostModule[]> {
		return Promise.all(
			Array.from(this.#items.values(), async ({ id, name, source }) => {
				const offer = await source.inspect();
				const item = this.#items.get(id);
				if (!item) throw new Error("Unknown host module.");
				const last = item.history?.at(-1);
				return {
					id,
					name,
					...offer,
					...(item.authored && { authored: item.authored }),
					...(item.hash && { revision: item.hash }),
					enabled: item.enabled,
					...(item.version !== undefined && { version: item.version }),
					available: !!offer.sourceRevision,
					installed: !!item.hash,
					update: item.enabled && !!offer.sourceRevision && item.hash !== offer.sourceRevision,
					...(item.previous !== undefined && { previous: item.previous }),
					...(last && { lastChange: last.number }),
				};
			}),
		);
	}
	readonly app: AppExtension = {
		name: "modules",
		start: (context) => ({
			handle: async (request) => {
				const { url, device, req, res, method } = request;
				const route = /^\/api\/extensions\/([a-z][a-z0-9-]{0,63})(?:\/|$)/.exec(url.pathname);
				if (route) {
					const item = [...this.#items.values()].find((entry) => entry.service?.name === route[1]);
					if (!item?.service) return false;
					if (device) throw new HttpError(403, "Bundle services are host only.");
					return item.service.handle(request);
				}
				const history = /^\/api\/host-modules\/([a-f0-9]{64})\/history$/.exec(url.pathname);
				if (!history && url.pathname !== "/api/host-modules") return false;
				if (device) throw new HttpError(403, "Manage modules on the host.");
				if (history?.[1]) {
					if (method !== "GET") return false;
					const item = this.#items.get(history[1]);
					if (!item) throw new HttpError(404, "Unknown host module.");
					sendJson(res, 200, item.history ?? []);
					return true;
				}
				if (method === "GET") {
					sendJson(res, 200, await this.list());
					return true;
				}
				if (method !== "POST") return false;
				await this.change(context, parseSchema(HostModuleChangeSchema, await readJsonBody(req, 1024)));
				sendJson(res, 200, await this.list());
				return true;
			},
		}),
	};

	async change(
		context: AppContext,
		{ action, id, sourceRevision, lastChange }: HostModuleChange,
		check: () => void = () => {},
	) {
		const old = this.#items.get(id);
		if (!old) throw new HttpError(404, "Unknown host module.");
		if (this.#closed || this.#changing || context.db.isolateWorkspaces)
			throw new HttpError(409, "Live module changes are unavailable on this host.");
		if (lastChange !== undefined && lastChange !== (old.history?.at(-1)?.number ?? 0))
			throw new HttpError(409, "This plugin changed. Review its current version and try again.");
		if ((action === "install" && old.hash) || (action === "update" && !old.enabled))
			throw new HttpError(409, "Refresh the host extension list.");
		if (action === "rollback" && (!old.previous || sourceRevision !== old.previous.hash))
			throw new HttpError(409, "Refresh and review the previous revision.");
		this.#changing = true;
		try {
			await this.#queue(() => {
				check();
				return this.#change(context, old, action, sourceRevision, check);
			});
		} catch (error) {
			if (error instanceof HttpError) throw error;
			throw new HttpError(400, error instanceof Error ? error.message : "Module change failed.");
		} finally {
			this.#store.clean(id, this.#items.get(id));
			this.#changing = false;
		}
	}
	async #change(
		context: AppContext,
		old: ModuleEntry,
		action: ModuleAction,
		sourceRevision: string | undefined,
		check: () => void,
	) {
		const item: ModuleEntry = { ...old, extensions: [] };
		delete item.service;
		const { id } = old;
		let reason = "Could not prepare the selected file.";
		try {
			if (action === "install" || action === "update") {
				delete item.version;
				if (sourceRevision !== undefined) item.hash = sourceRevision;
				else delete item.hash;
				const { source, build } = await item.source.read();
				if ((item.source.typescript || sourceRevision) && sourceRevision !== sha256Hex(source))
					throw new ModuleSourceChanged("The offered file changed. Refresh and review it again.");
				item.hash = this.#store.stage(id, source);
				if (build !== undefined) item.build = build;
				else delete item.build;
				item.enabled = true;
			} else if (action === "remove") {
				item.enabled = false;
				delete item.hash;
				delete item.version;
				delete item.previous;
				delete item.build;
			} else if (action === "rollback" && old.previous) {
				item.hash = old.previous.hash;
				if (old.previous.version !== undefined) item.version = old.previous.version;
				else delete item.version;
				if (!item.enabled) this.#store.verify(this.#store.file(id, item.hash), item.hash);
			} else {
				if (!item.hash) throw new Error("Install the module first.");
				item.enabled = action === "enable";
			}
			if (item.hash === old.hash && item.enabled === old.enabled) return;
			if (item.hash && old.hash && item.hash !== old.hash)
				item.previous = { hash: old.hash, ...(old.version !== undefined && { version: old.version }) };
			reason = "Module validation failed.";
			check();
			await this.#load(item, action === "update" ? old : undefined);
			reason = "The service or a worker rejected the change.";
			await this.#replace(context, old, item, () => {
				check();
				reason = "Could not save the selection.";
				this.#store.publish(id, item, {
					action,
					outcome: "applied",
					...((item.hash ?? old.hash) !== undefined && { revision: item.hash ?? old.hash }),
					...(item.version !== undefined
						? { version: item.version }
						: action === "remove" && old.version !== undefined && { version: old.version }),
				});
			});
		} catch (error) {
			const changed = error instanceof ModuleSourceChanged;
			if (this.#items.get(id) === old) {
				this.#store.clean(id, old);
				try {
					this.#store.publish(id, old, {
						action,
						outcome: "failed",
						reason: changed ? "Source changed after review." : reason,
						...(item.hash !== undefined && { revision: item.hash }),
						...(item.version !== undefined && { version: item.version }),
					});
				} catch (failure) {
					process.emitWarning(`Could not record extension failure: ${String(failure)}`);
				}
			}
			if (changed) throw new HttpError(409, error.message);
			throw error;
		}
	}

	async #replace(context: AppContext, old: ModuleEntry, item: ModuleEntry, save: () => void) {
		const selected = Array.from(this.#items.values(), (entry) => (entry === old ? item : entry));
		const files = [
			...this.#fixed,
			...selected.flatMap((entry) => (entry.enabled && entry.hash ? [this.#store.file(entry.id, entry.hash)] : [])),
		];
		const extensions = [...this.#configured, ...selected.flatMap((entry) => entry.extensions)];
		try {
			await context.runtime.changeModules(
				extensions,
				files,
				() => {
					save();
					this.#items.set(item.id, item);
					this.files.splice(0, this.files.length, ...files);
				},
				item.service?.start.bind(item.service, context),
			);
		} catch (error) {
			await item.service?.close();
			throw error;
		}
		await old.service?.close();
	}
}
