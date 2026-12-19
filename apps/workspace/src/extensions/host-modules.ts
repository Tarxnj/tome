import { type HostModule, ModuleAction, ModuleRevision } from "@tome/shared";
import { basename } from "node:path";
import { createRegistry } from "@tome/agent";
import { loadExtensionModule, watchExtensionModules, type ExtensionWatcher } from "@tome/agent/hot-reload/node";
import { Type } from "typebox";
import { resolveCanonicalPath, sha256Hex } from "../security.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "../http/http-body.js";
import type { AgentExtension } from "./agent-extension.js";
import type { CreateServerOptions } from "../http/http-server.js";
import type { AppContext, AppExtension } from "./app-registry.js";
import { bundleContract, ExtensionBundleService, fileExtension } from "./extension-bundle.js";
import { ModuleSource } from "./module-source.js";
import { ModuleStore } from "./module-store.js";
import type { ModuleSelection } from "@tome/spine/host";

const change = Type.Object(
	{
		id: Type.String(),
		action: ModuleAction,
		sourceRevision: Type.Optional(ModuleRevision),
	},
	{ additionalProperties: false },
);
type ModuleEntry = ModuleSelection & {
	id: string;
	name: string;
	source: ModuleSource;
	extensions: readonly AgentExtension[];
	service?: ExtensionBundleService;
};

export class HostModules {
	readonly files: string[];
	readonly #fixed: string[];
	readonly #items = new Map<string, ModuleEntry>();
	readonly #store: ModuleStore;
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
		this.#fixed = (options.extensionFiles ?? []).map((file) => resolveCanonicalPath(file));
		for (const offered of options.offeredExtensions ?? []) {
			const path = resolveCanonicalPath(offered);
			if (!/\.(mjs|ts|mts|tsx)$/.test(path) || this.#fixed.includes(path))
				throw new Error("Offer a separate .mjs, .ts, .mts or .tsx file.");
			const id = sha256Hex(path);
			this.#items.set(id, {
				name: basename(path),
				id,
				source: new ModuleSource(path),
				enabled: false,
				extensions: [],
			});
		}
		this.files = [...this.#fixed];
	}

	#managed(replacement?: ModuleEntry) {
		return [...this.#items.values()].map((item) => (item.id === replacement?.id ? replacement : item));
	}

	async #load(item: ModuleEntry, previous?: ModuleEntry) {
		if (!item.enabled || !item.hash) return;
		const extensions: readonly AgentExtension[] = await this.#store.load(this.#store.file(item.id, item.hash));
		const bundled = bundleContract(extensions);
		const first = extensions[0];
		const old = previous?.service?.extension;
		if (old && (!bundled || first?.name !== old.name))
			throw new Error("Remove the installed bundle before changing its identity.");
		if (!bundled) {
			item.extensions = extensions;
			return;
		}
		if (extensions.length !== 1 || !first) throw new Error("Offer one versioned bundle per file.");
		if (old && previous?.hash !== item.hash && first.bundle?.version === old.bundle?.version)
			throw new Error("Change the bundle version before updating its contents.");
		if (first.bundle?.version !== undefined) item.version = first.bundle?.version;
		item.service = new ExtensionBundleService(first);
		item.extensions = [item.service.extension];
	}

	async init(context: AppContext, useOffers: boolean) {
		if (!useOffers) this.#items.clear();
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
		const fixed = options.extensions ?? [];
		const configured = (loaded: readonly AgentExtension[]) => {
			const extensions = [...fixed, ...loaded];
			if (extensions.some((ext) => fileExtension(ext).bundle !== undefined))
				throw new Error("Use --offer-extension for a versioned bundle.");
			return extensions;
		};
		const managed = () => this.#managed().flatMap((item) => item.extensions);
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
			if (initial !== registry.snapshot()) await apply(registry.snapshot());
			registry.beforeChange?.((snapshot) => {
				if (!this.#closed)
					void this.#queue(() => apply(snapshot)).catch((error) => process.emitWarning(String(error)));
			});
		} else {
			const loaded = await Promise.all(this.#fixed.map((file) => loadExtensionModule(file)));
			this.#configured = configured(loaded.flat());
			await runtime.init([...this.#configured, ...managed()]);
		}
		for (const item of this.#items.values()) await item.service?.start(context);
	}
	async close() {
		this.#closed = true;
		this.#watcher?.close();
		await this.#updates;
		for (const item of this.#items.values()) await item.service?.close();
	}
	async #list(): Promise<HostModule[]> {
		return Promise.all(
			this.#managed().map(async ({ id, name, source }) => {
				const offer = await source.inspect();
				const item = this.#items.get(id);
				if (!item) throw new Error("Unknown host module.");
				const last = item.history?.at(-1);
				return {
					id,
					name,
					...offer,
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
					const item = this.#managed().find((entry) => entry.service?.extension.name === route[1]);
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
					sendJson(res, 200, await this.#list());
					return true;
				}
				if (method !== "POST") return false;
				const { action, id, sourceRevision } = parseSchema(change, await readJsonBody(req, 1024));
				const old = this.#items.get(id);
				if (!old) throw new HttpError(404, "Unknown host module.");
				if (this.#closed || this.#changing || context.db.isolateWorkspaces)
					throw new HttpError(409, "Live module changes are unavailable on this host.");
				if ((action === "install" && old.hash) || (action === "update" && !old.enabled))
					throw new HttpError(409, "Refresh the host extension list.");
				if (action === "rollback" && (!old.previous || sourceRevision !== old.previous.hash))
					throw new HttpError(409, "Refresh and review the previous revision.");
				this.#changing = true;
				try {
					await this.#queue(() => this.#change(context, old, action, sourceRevision));
				} catch (error) {
					if (error instanceof HttpError) throw error;
					throw new HttpError(400, error instanceof Error ? error.message : "Module change failed.");
				} finally {
					this.#store.clean(id, this.#items.get(id));
					this.#changing = false;
				}
				sendJson(res, 200, await this.#list());
				return true;
			},
		}),
	};

	async #change(context: AppContext, old: ModuleEntry, action: ModuleAction, sourceRevision?: string) {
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
				if ((item.source.typescript || sourceRevision) && sourceRevision !== sha256Hex(source)) {
					reason = "Source changed after review.";
					throw new HttpError(409, "The offered file changed. Refresh and review it again.");
				}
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
			await this.#load(item, action === "update" ? old : undefined);
			reason = "The service or a worker rejected the change.";
			await this.#replace(context, old, item, () => {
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
			if (this.#items.get(id) === old) {
				this.#store.clean(id, old);
				try {
					this.#store.publish(id, old, {
						action,
						outcome: "failed",
						reason,
						...(item.hash !== undefined && { revision: item.hash }),
						...(item.version !== undefined && { version: item.version }),
					});
				} catch (failure) {
					process.emitWarning(`Could not record extension failure: ${String(failure)}`);
				}
			}
			throw error;
		}
	}

	async #replace(context: AppContext, old: ModuleEntry, item: ModuleEntry, save: () => void) {
		const selected = this.#managed(item);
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
