import { WorkerModuleError } from "@tome/kit/workers";
import { AuthoredPlugins } from "../../plugins/extension-manager/server/plugin-drafts.js";
import {
	type HostModule,
	type HostModuleStatus,
	type HostModuleChange,
	HostModuleChangeSchema,
	PluginInstallRequest,
} from "@tome/shared";
import { basename } from "node:path";
import { readFileSync } from "node:fs";
import { createRegistry } from "@tome/agent";
import { loadExtensionModule, watchExtensionModules, type ExtensionWatcher } from "@tome/agent/hot-reload/node";
import { resolveCanonicalPath, sha256Hex } from "../security.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import type { AgentExtension } from "./agent-extension.js";
import type { CreateServerOptions } from "../http/http-server.js";
import type { AppContext, AppExtension, AppExtensions } from "./app-registry.js";
import { bundleContract, ExtensionBundleService, fileExtension, trackedAgent } from "./extension-bundle.js";
import {
	ModuleSource,
	type PluginPackageReview,
	ModuleSourceChanged,
	applyModule,
	restoreModule,
	type ModuleSelection,
} from "@tome/kit/plugins/node";
import { ModuleStore, pluginImports } from "./module-store.js";

type ModuleEntry = ModuleSelection & {
	id: string;
	name: string;
	source: ModuleSource;
	authored?: string;
	package?: { pin: string | null };
	extensions: readonly AgentExtension[];
	loaded?: string;
	service?: ExtensionBundleService;
};

export class HostModules {
	readonly files: string[];
	readonly #fixed: string[];
	readonly #items = new Map<string, ModuleEntry>();
	readonly #store: ModuleStore;
	readonly #authored: AuthoredPlugins;
	readonly #pending = new Map<string, PluginPackageReview>();
	#staging = false;
	#watcher?: ExtensionWatcher;
	#configured: readonly AgentExtension[] = [];
	#changing: { previous: ModuleEntry; change: HostModuleChange } | undefined;
	#workerRejection: string | undefined;
	#closed = false;
	#updates = Promise.resolve();

	#queue(change: () => Promise<void>) {
		const next = this.#updates.then(change);
		this.#updates = next.catch(() => {});
		return next;
	}

	#host?: Pick<AppExtensions, "mount">;
	*services(items: Iterable<ModuleEntry> = this.#items.values()) {
		for (const { service } of items) if (service?.bundle.start) yield service;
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
			source: new ModuleSource(path, { imports: pluginImports }),
			...(authored && { authored }),
			enabled: false,
			extensions: [],
		});
	}

	#packageOffer({ path, review }: { path: string; review: PluginPackageReview }) {
		const current = this.#items.get(review.id);
		if (current && !current.package) throw new Error("Package identity belongs to another host module.");
		const offer = { name: review.name, source: new ModuleSource(path), package: { pin: review.moduleRevision } };
		if (current) Object.assign(current, offer);
		else
			this.#items.set(review.id, {
				...offer,
				id: review.id,
				extensions: [],
				...(this.#store.read(review.id) ?? { enabled: false }),
			});
	}

	#packageChange(id: string) {
		return (this.#items.get(id) ?? this.#store.read(id))?.history?.at(-1)?.number ?? 0;
	}
	async #installPackage(context: AppContext, body: unknown, signal: AbortSignal) {
		if (this.#closed || context.db.isolateWorkspaces)
			throw new HttpError(409, "Live module changes are unavailable on this host.");
		const command = parseSchema(PluginInstallRequest, body);
		try {
			if (command.action === "stage") {
				if (this.#staging) throw new HttpError(409, "Another plugin is staging.");
				this.#staging = true;
				try {
					const review = await this.#store.packages.stage(command.source, { signal });
					const first = this.#pending.keys().next().value;
					if (first && this.#pending.size >= 4) {
						this.#store.packages.discard(first);
						this.#pending.delete(first);
					}
					this.#pending.set(review.stage, review);
					const lastChange = this.#packageChange(review.id);
					return { review, code: this.#store.packages.read(review.stage, review.revision), lastChange };
				} finally {
					this.#staging = false;
				}
			}
			const { stage } = command;
			if (command.action === "discard") {
				if (this.#pending.delete(stage)) this.#store.packages.discard(stage);
				return { ok: true };
			}
			const review = this.#pending.get(stage);
			if (!review || review.revision !== command.revision || this.#changing)
				throw new HttpError(409, "Stage this plugin again and review the current version.");
			const current = this.#items.get(review.id);
			if (this.#packageChange(review.id) !== command.lastChange)
				throw new HttpError(409, "This plugin changed. Stage it again.");
			if (current?.hash && !current.enabled)
				throw new HttpError(409, "Enable the installed plugin before updating.");
			signal.throwIfAborted();
			this.#packageOffer(this.#store.packages.accept(stage, command.revision));
			this.#pending.delete(stage);
			await this.change(context, {
				action: current?.hash ? "update" : "install",
				id: review.id,
				lastChange: command.lastChange,
				sourceRevision: review.moduleRevision,
			});
			return { ok: true };
		} catch (error) {
			if (error instanceof HttpError) throw error;
			if (error instanceof ModuleSourceChanged) throw new HttpError(409, error.message);
			throw new HttpError(400, error instanceof Error ? error.message : "Could not prepare this package.");
		}
	}

	draftId(name: string) {
		return sha256Hex(this.#authored.path(name));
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
		const { extensions, loaded } = await this.#store.load(this.#store.file(item.id, item.hash));
		if (!loaded) throw new Error("Expected an installed module.");
		item.loaded = loaded.revision;
		const bundled = extensions.some((extension) => extension.bundle !== undefined) && bundleContract(extensions);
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

	async init(context: AppContext, useOffers: boolean, host: Pick<AppExtensions, "mount">) {
		this.#host = host;
		if (!useOffers) this.#items.clear();
		else {
			if (context.options.useLock !== false) this.#store.packages.clearPending();
			const packages = this.#store.packages.list((id, name) => {
				process.emitWarning(`Plugin package ${id} is unavailable. Stage it again before updating.`);
				const installed = this.#store.read(id);
				if (!installed?.hash) return;
				this.#items.set(id, {
					id,
					name,
					source: new ModuleSource(this.#store.file(id, installed.hash)),
					package: { pin: null },
					enabled: false,
					extensions: [],
				});
			});
			for (const offer of packages) this.#packageOffer(offer);
			for (const path of this.#authored.list()) {
				if (!this.#items.has(sha256Hex(path)) && !this.#fixed.includes(path))
					this.#offer(path, basename(path, ".mjs"));
			}
		}
		const { runtime, options } = context;
		for (const item of this.#items.values()) {
			Object.assign(item, restoreModule(this.#store, item.id, item.source));
			await this.#load(item);
			if (item.enabled && item.hash) this.files.push(this.#store.file(item.id, item.hash));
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
	replaceAgents(
		context: AppContext,
		apply: (agents: readonly AgentExtension[]) => AgentExtension[],
		publish: () => void,
	) {
		return this.#queue(async () => {
			if (this.#closed) throw new Error("Host closed.");
			const configured = apply(this.#configured);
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
		for (const stage of this.#pending.keys()) this.#store.packages.discard(stage);
		this.#pending.clear();
		for (const item of this.#items.values()) await item.service?.close();
	}
	async list(): Promise<HostModule[]> {
		return Promise.all(
			Array.from(this.#items.values(), async ({ id, name, source }) => {
				let offer = await source.inspect();
				const item = this.#items.get(id);
				if (!item) throw new Error("Unknown host module.");
				if (item.package && offer.sourceRevision !== item.package.pin)
					offer = { buildError: "The offered package changed. Stage it again." };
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
	#status({ runtime }: AppContext): HostModuleStatus[] {
		const { active, workers } = runtime.moduleStatus();
		return Array.from(this.#items.values(), (item): HostModuleStatus => {
			const last = item.history?.at(-1);
			const expected = item.enabled ? item.hash : null;
			const pending = this.#changing?.previous === item ? this.#changing.change : undefined;
			const running =
				item.loaded && item.extensions.every((extension) => active.has(extension)) ? item.loaded : null;
			const decision: HostModuleStatus["decision"] = pending
				? { state: "pending", ...(pending.sourceRevision && { revision: pending.sourceRevision }) }
				: last?.outcome === "failed"
					? {
							state: "rejected",
							...(last.revision && { revision: last.revision }),
							...(last.failure && { failure: last.failure }),
						}
					: { state: "settled" };
			return {
				id: item.id,
				selected: item.hash ?? null,
				active: running,
				lastChange: last?.number ?? 0,
				decision,
				workers: workers.map((worker): HostModuleStatus["workers"][number] => {
					if (worker.state !== "reported") return { id: worker.id, state: worker.state };
					const revision = worker.revisions.find(({ id }) => id === item.id)?.revision ?? null;
					const rejected = worker.rejected && this.#workerRejection === item.id && decision.state === "rejected";
					if (rejected) return { id: worker.id, state: "rejected", active: revision };
					if (revision !== expected) return { id: worker.id, state: "pending", active: revision };
					return revision
						? { id: worker.id, state: "running", active: revision }
						: { id: worker.id, state: "inactive", active: null };
				}),
			};
		});
	}

	readonly app: AppExtension = {
		name: "modules",
		start: (context) => ({
			handle: async (request) => {
				const { url, device, req, res, method } = request;
				if (url.pathname === "/api/plugin-packages" && method === "POST") {
					if (device !== undefined) throw new HttpError(403, "Install packages on the host.");
					const abort = new AbortController();
					res.once("close", () => abort.abort());
					sendJson(res, 200, await this.#installPackage(context, await readJsonBody(req, 8192), abort.signal));
					return true;
				}
				const history = /^\/api\/host-modules\/([a-f0-9]{64})\/history$/.exec(url.pathname);
				const status = url.pathname === "/api/host-modules/status";
				if (!history && !status && url.pathname !== "/api/host-modules") return false;
				if (device) throw new HttpError(403, "Manage modules on the host.");
				if (status) {
					if (method !== "GET") return false;
					sendJson(res, 200, this.#status(context));
					return true;
				}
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

	async change(context: AppContext, change: HostModuleChange, check: () => void = () => {}) {
		const old = this.#items.get(change.id);
		if (!old) throw new HttpError(404, "Unknown host module.");
		if (this.#closed || this.#changing || context.db.isolateWorkspaces)
			throw new HttpError(409, "Live module changes are unavailable on this host.");
		if (
			old.package &&
			(change.action === "install" || change.action === "update") &&
			change.sourceRevision !== old.package.pin
		)
			throw new HttpError(409, "Review the current package revision.");
		this.#changing = { previous: old, change };
		this.#workerRejection = undefined;
		try {
			await this.#queue(async () => {
				await applyModule(change, {
					store: this.#store,
					source: old.source,
					current: old,
					check,
					prepare: (candidate) => {
						candidate.extensions = [];
						delete candidate.service;
						delete candidate.loaded;
						return this.#load(candidate, change.action === "update" ? old : undefined);
					},
					activate: (candidate, publish) => this.#replace(context, old, candidate, publish),
				});
				if (change.action === "remove" && old.package) {
					this.#store.packages.forget(old.id);
					this.#items.delete(old.id);
				}
			});
		} catch (error) {
			if (error instanceof HttpError) throw error;
			if (error instanceof ModuleSourceChanged) throw new HttpError(409, error.message);
			if (error instanceof WorkerModuleError) this.#workerRejection = change.id;
			throw new HttpError(400, error instanceof Error ? error.message : "Module change failed.");
		} finally {
			this.#changing = undefined;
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
			const publish = () => {
				save();
				this.#items.set(item.id, item);
				this.files.splice(0, this.files.length, ...files);
			};
			if (!item.service?.bundle.start && !old.service?.bundle.start) {
				await context.runtime.changeModules(extensions, files, publish);
				return;
			}
			if (!this.#host) throw new Error("Host is not running.");
			const apply = context.runtime.prepareModules(extensions, files);
			await item.service?.start(context);
			await this.#host.mount(this.services(selected), (select) => apply(() => select(publish)));
		} catch (error) {
			if (this.#items.get(item.id) !== item) await item.service?.close();
			throw error;
		}
	}
}
