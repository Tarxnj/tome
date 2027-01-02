import { WorkerModuleError } from "@tome/kit/workers";
import { AuthoredPlugins, buildDraft } from "../../plugins/extension-manager/server/plugin-drafts.js";
import { WorkspaceReports } from "../../plugins/extension-manager/server/workspace-reports.js";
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
import { ModuleSource, ModuleSourceChanged, applyModule, restoreModule } from "@tome/kit/plugins/node";
import { ModuleStore, pluginImports } from "./module-store.js";
import {
	PackageInstalls,
	orderedModules,
	packageRelease,
	type PackagePlan,
	type ModuleEntry,
} from "./package-installs.js";

export class HostModules {
	readonly workspaceReports = new WorkspaceReports();
	readonly files: string[];
	readonly #fixed: string[];
	readonly #items = new Map<string, ModuleEntry>();
	readonly #store: ModuleStore;
	readonly #authored: AuthoredPlugins;
	readonly #installs: PackageInstalls;
	#staging: Promise<PackagePlan> | undefined;
	#watcher?: ExtensionWatcher;
	#configured: readonly AgentExtension[] = [];
	readonly #changes = new Map<string, HostModuleChange>();
	readonly #workerRejections = new Set<string>();
	readonly #lifetime = new AbortController();
	get #closed() {
		return this.#lifetime.signal.aborted;
	}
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
		this.#installs = new PackageInstalls(this.#store, this.#items);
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

	async preparePackage(source: unknown, signal: AbortSignal) {
		if (this.#closed || this.#staging) throw new HttpError(409, "Another plugin is staging or the host closed.");
		this.#staging = this.#installs.prepare(source, AbortSignal.any([signal, this.#lifetime.signal]));
		try {
			return await this.#staging;
		} finally {
			this.#staging = undefined;
		}
	}

	async applyPackage(context: AppContext, plan: PackagePlan, check: () => void) {
		if (this.#closed || context.db.isolateWorkspaces || this.#changes.size || this.#staging)
			throw new HttpError(409, "Live module changes are unavailable on this host.");
		check();
		const changes = this.#installs.select(plan);
		for (const { change } of changes) this.#changes.set(change.id, change);
		this.#workerRejections.clear();
		try {
			await this.#queue(() =>
				this.#installs.apply(
					changes,
					check,
					(item, previous) => this.#load(item, previous),
					(items, publish) => this.#replace(context, items, publish),
				),
			);
		} catch (error) {
			if (error instanceof WorkerModuleError) for (const id of this.#changes.keys()) this.#workerRejections.add(id);
			throw error;
		} finally {
			this.#changes.clear();
		}
	}

	async #installPackage(context: AppContext, body: unknown, signal: AbortSignal) {
		if (this.#closed || context.db.isolateWorkspaces)
			throw new HttpError(409, "Live module changes are unavailable on this host.");
		const command = parseSchema(PluginInstallRequest, body);
		try {
			if (command.action === "stage")
				return this.#installs.review(await this.preparePackage(command.source, signal));
			if (command.action === "discard") {
				this.#installs.discard(command.stage);
				return { ok: true };
			}
			if (this.#changes.size || this.#staging) throw new HttpError(409, "Another plugin is changing.");
			signal.throwIfAborted();
			const plan = this.#installs.take(command);
			try {
				await this.applyPackage(context, plan, () => signal.throwIfAborted());
			} finally {
				plan.discard();
			}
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

	async inspectDraft(id: string, runtime: AppContext["runtime"], signal: AbortSignal) {
		const item = this.#items.get(id);
		if (!item?.authored || !item.hash) throw new Error("Only installed chat-created plugins can be read here.");
		const { hash: revision, authored: name, enabled } = item;
		const views = runtime.views;
		const workspaceCheck = enabled ? await this.workspaceReports.inspect(views, name, signal) : undefined;
		signal.throwIfAborted();
		const active = this.#items.get(id);
		if (
			active?.hash !== revision ||
			active.enabled !== enabled ||
			(workspaceCheck && runtime.views.revision !== views.revision)
		)
			throw new Error("The plugin changed during inspection. Check its current revision again.");
		const source = readFileSync(this.#store.file(id, revision), "utf8");
		if (sha256Hex(source) !== revision) throw new Error("The installed plugin changed on disk.");
		return { source, revision, enabled, workspaceCheck };
	}

	async applyDraft(context: AppContext, command: HostModuleChange, name: string, source: string, check: () => void) {
		const { id, action, lastChange, sourceRevision } = command;
		const old = this.#items.get(id);
		check();
		if (
			this.#closed ||
			this.#changes.size ||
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
		// Keep the active revision if the browser module cannot even be imported.
		for (const extension of extensions) {
			if (extension.workspace) await buildDraft(extension.workspace.source, "browser");
		}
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
			for (const { review, path } of packages) {
				if (this.#items.has(review.id)) throw new Error("Duplicate host module identity.");
				this.#items.set(review.id, {
					id: review.id,
					name: review.name,
					source: new ModuleSource(path),
					package: { pin: review.moduleRevision, release: packageRelease(review) },
					extensions: [],
					enabled: false,
				});
			}
			for (const path of this.#authored.list()) {
				if (!this.#items.has(sha256Hex(path)) && !this.#fixed.includes(path))
					this.#offer(path, basename(path, ".mjs"));
			}
		}
		const { runtime, options } = context;
		for (const item of this.#items.values()) Object.assign(item, restoreModule(this.#store, item.id, item.source));
		const order = orderedModules(this.#items, false);
		for (const item of order) {
			await this.#load(item);
			if (item.enabled && item.hash) this.files.push(this.#store.file(item.id, item.hash));
		}
		this.#select(orderedModules(this.#items));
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
		this.#lifetime.abort();
		this.#watcher?.close();
		await Promise.allSettled([this.#updates, this.#staging]);
		this.#installs.close();
		for (const item of [...this.#items.values()].reverse()) await item.service?.close();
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
					...(item.previous && {
						previous: {
							hash: item.previous.hash,
							...(item.previous.version !== undefined && { version: item.previous.version }),
						},
					}),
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
			const pending = this.#changes.get(item.id);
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
					const rejected = worker.rejected && this.#workerRejections.has(item.id) && decision.state === "rejected";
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
				if (url.pathname === "/api/host-modules/workspace" && method === "POST") {
					await this.workspaceReports.receive(request, context.runtime);
					return true;
				}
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
		if (this.#closed || this.#changes.size || context.db.isolateWorkspaces)
			throw new HttpError(409, "Live module changes are unavailable on this host.");
		if (
			old.package &&
			(change.action === "install" || change.action === "update") &&
			change.sourceRevision !== old.package.pin
		)
			throw new HttpError(409, "Review the current package revision.");
		this.#changes.set(change.id, change);
		this.#workerRejections.clear();
		try {
			await this.#queue(async () => {
				await applyModule(change, {
					store: this.#store,
					source: old.source,
					current: old,
					check,
					prepare: (candidate) => {
						if ((change.action === "update" || change.action === "install") && old.package?.pin)
							candidate.release = old.package.release;
						if (candidate.package) orderedModules(new Map(this.#items).set(candidate.id, candidate), false);
						candidate.extensions = [];
						delete candidate.service;
						delete candidate.loaded;
						return this.#load(candidate, change.action === "update" ? old : undefined);
					},
					activate: (candidate, publish) => this.#replace(context, [candidate], publish),
				});
				if (change.action === "remove" && old.package) {
					this.#store.packages.forget(old.id);
					this.#items.delete(old.id);
				}
			});
		} catch (error) {
			if (error instanceof HttpError) throw error;
			if (error instanceof ModuleSourceChanged) throw new HttpError(409, error.message);
			if (error instanceof WorkerModuleError) this.#workerRejections.add(change.id);
			throw new HttpError(400, error instanceof Error ? error.message : "Module change failed.");
		} finally {
			this.#changes.clear();
		}
	}

	#select(ordered: ModuleEntry[]) {
		this.#items.clear();
		for (const item of ordered) this.#items.set(item.id, item);
	}

	async #replace(context: AppContext, items: ModuleEntry[], save: () => void) {
		const entries = new Map(this.#items);
		for (const item of items) entries.set(item.id, item);
		const selected = orderedModules(entries);
		const files = [
			...this.#fixed,
			...selected.flatMap((entry) => (entry.enabled && entry.hash ? [this.#store.file(entry.id, entry.hash)] : [])),
		];
		const extensions = [...this.#configured, ...selected.flatMap((entry) => entry.extensions)];
		try {
			const publish = () => {
				save();
				this.#select(selected);
				this.files.splice(0, this.files.length, ...files);
			};
			if (!items.some((item) => item.service?.bundle.start || this.#items.get(item.id)?.service?.bundle.start)) {
				await context.runtime.changeModules(extensions, files, publish);
				return;
			}
			if (!this.#host) throw new Error("Host is not running.");
			const apply = context.runtime.prepareModules(extensions, files);
			for (const item of items) await item.service?.start(context);
			await this.#host.mount(this.services(selected), (select) => apply(() => select(publish)));
		} catch (error) {
			for (const item of items.toReversed()) if (this.#items.get(item.id) !== item) await item.service?.close();
			throw error;
		}
	}
}
