import { ModuleSource, ModuleSourceChanged } from "./module-source.ts";
import type { ModuleSelection, RevisionStore } from "./revision-store.ts";
import type { ModuleRequest, ModuleFailure } from "../transport/protocol.ts";
import { warn, errorMessage } from "../error-message.ts";
export { ModuleSource, ModuleSourceChanged };
export { RevisionStore, sha256Hex, type BuildInputs, type ModuleSelection } from "./revision-store.ts";
export { ModulePackages } from "./module-packages.ts";
export { PluginPackageSource, PluginPackageTarget, PluginPackageReview } from "./package-types.ts";

export interface ModuleRollout<T extends ModuleSelection> {
	readonly store: RevisionStore;
	readonly source: ModuleSource;
	readonly current: T;
	/** Recheck authority immediately before staging, validating and persisting. */
	check?(): void;
	/** Prepare the new service using the selected bytes. Never edit the current service. */
	prepare?(candidate: T): Promise<void>;
	/** Call publish once, synchronously with the handoff to the new service. */
	activate(candidate: T, publish: () => void): Promise<void>;
}

const failureReasons = {
	source: "Could not prepare the selected file.",
	stale: "Source changed after review.",
	validation: "Module validation failed.",
	activation: "The service or a worker rejected the change.",
	save: "Could not save the selection.",
} satisfies Record<ModuleFailure, string>;

const active = new WeakMap<RevisionStore, Set<string>>();

/** Recover the last saved decision on startup. Only the owner of this directory should load or replace modules. */
export function restoreModule(store: RevisionStore, id: string, source: ModuleSource): ModuleSelection {
	if (active.get(store)?.has(id)) throw new ModuleSourceChanged("A module change is pending.");
	const saved = store.read(id);
	store.clean(id, saved);
	if (!saved) return { enabled: false };
	const build = saved.build;
	if (build && (saved.hash === build.hash || saved.previous?.hash === build.hash))
		source.restore(store.file(id, build.hash), build);
	return saved;
}

function selection<T extends ModuleSelection>(change: ModuleRequest, old: T): T {
	const { action, lastChange, sourceRevision } = change;
	if (lastChange !== undefined && lastChange !== (old.history?.at(-1)?.number ?? 0))
		throw new ModuleSourceChanged("This plugin changed. Review its current version and try again.");
	if ((action === "install" && old.hash) || (action === "update" && !old.enabled))
		throw new ModuleSourceChanged("Refresh the host extension list.");
	const item = { ...old };
	if (action === "rollback") {
		if (!old.previous || sourceRevision !== old.previous.hash)
			throw new ModuleSourceChanged("Refresh and review the previous revision.");
		item.hash = old.previous.hash;
		if (old.previous.version !== undefined) item.version = old.previous.version;
		else delete item.version;
	}
	return item;
}

async function stage(
	{ id, action, sourceRevision }: ModuleRequest,
	store: RevisionStore,
	source: ModuleSource,
	item: ModuleSelection,
) {
	switch (action) {
		case "install":
		case "update": {
			delete item.version;
			if (sourceRevision !== undefined) item.hash = sourceRevision;
			else delete item.hash;
			if (source.bundled && !sourceRevision)
				throw new ModuleSourceChanged("Review the built revision before installing.");
			const compiled = await source.read(sourceRevision);
			item.hash = store.stage(id, compiled.source);
			if (compiled.build) item.build = compiled.build;
			else delete item.build;
			item.enabled = true;
			break;
		}
		case "remove":
			item.enabled = false;
			delete item.hash;
			delete item.version;
			delete item.previous;
			delete item.build;
			break;
		case "rollback":
			break;
		case "enable":
		case "disable":
			if (!item.hash) throw new Error("Install the module first.");
			item.enabled = action === "enable";
			break;
		default:
			throw new Error("Unknown module action.");
	}
	if (item.hash) store.verify(store.file(id, item.hash), item.hash);
}

/** Keep the current version if preparation, authorization or persistence fails. Store one decision per real change. */
export async function applyModule<T extends ModuleSelection>(
	change: ModuleRequest,
	rollout: ModuleRollout<T>,
): Promise<T> {
	const { store } = rollout;
	const { id } = change;
	const busy = active.get(store) ?? new Set<string>();
	if (busy.has(id)) throw new ModuleSourceChanged("A module change is pending.");
	active.set(store, busy);
	busy.add(id);
	try {
		return await selectModule(change, rollout);
	} finally {
		busy.delete(id);
	}
}

async function selectModule<T extends ModuleSelection>(change: ModuleRequest, rollout: ModuleRollout<T>): Promise<T> {
	const { store, source, current: old } = rollout;
	const { id, action } = change;
	const item = selection(change, old);
	rollout.check?.();
	const prior = store.read(id);
	if (prior?.history?.at(-1)?.number !== old.history?.at(-1)?.number || prior?.hash !== old.hash)
		throw new ModuleSourceChanged("Refresh the saved selection.");

	let published = false;
	let expired = false;
	let failure: ModuleFailure = "source";
	try {
		await stage(change, store, source, item);
		if (item.hash === old.hash && item.enabled === old.enabled) return old;
		if (item.hash && old.hash && item.hash !== old.hash)
			item.previous = { hash: old.hash, ...(old.version !== undefined && { version: old.version }) };
		failure = "validation";
		const { hash, enabled } = item;
		const verifySelection = () => {
			if (item.hash !== hash || item.enabled !== enabled)
				throw new ModuleSourceChanged("Module selection changed after staging.");
		};
		rollout.check?.();
		await rollout.prepare?.(item);
		verifySelection();
		failure = "activation";
		await rollout.activate(item, () => {
			if (expired) throw new Error("Module selection expired.");
			expired = true;
			rollout.check?.();
			verifySelection();
			if (hash) store.verify(store.file(id, hash), hash);
			failure = "save";
			const revision = item.hash ?? old.hash;
			const version = item.version ?? (action === "remove" ? old.version : undefined);
			store.publish(id, item, {
				action,
				outcome: "applied",
				...(revision !== undefined && { revision }),
				...(version !== undefined && { version }),
			});
			published = true;
		});
		if (!published) throw new Error("Module selection was not published.");
		return item;
	} catch (error) {
		if (!published) {
			store.clean(id, old);
			try {
				if (error instanceof ModuleSourceChanged) failure = "stale";
				store.publish(id, old, {
					action,
					outcome: "failed",
					failure,
					reason: failureReasons[failure],
					...(item.hash !== undefined && { revision: item.hash }),
					...(item.version !== undefined && { version: item.version }),
				});
			} catch (writeError) {
				warn(`Could not record extension failure: ${errorMessage(writeError)}`);
			}
		}
		throw error;
	} finally {
		expired = true;
		store.clean(id, published ? item : old);
	}
}

export { loadModule, watchModules, type WatchModulesOptions, type ModuleWatcher } from "./watch-modules.ts";
