import {
	dependencyOrder,
	meetsMinimum,
	ModuleSource,
	ModuleSourceChanged,
	type ModuleSelection,
	type PluginPackageReview,
} from "@tome/kit/plugins/node";
import type { ModuleFailure } from "@tome/kit/protocol";
import { HttpError } from "@tome/kit/http";
import type { HostModuleChange, StagedPlugin } from "@tome/shared";
import { sha256Hex } from "../security.js";
import type { AgentExtension } from "./agent-extension.js";
import type { ExtensionBundleService } from "./extension-bundle.js";
import type { ModuleStore } from "./module-store.js";

export type ModuleEntry = ModuleSelection & {
	id: string;
	name: string;
	source: ModuleSource;
	authored?: string;
	package?: { pin: string; release: NonNullable<ModuleSelection["release"]> } | { pin: null };
	extensions: readonly AgentExtension[];
	loaded?: string;
	service?: ExtensionBundleService;
};

export type PackagePlan = {
	root: PluginPackageReview;
	reviews: PluginPackageReview[];
	snapshot: string;
	discard(): void;
};

export function packageRelease({ version, requiredPlugins }: PluginPackageReview) {
	const requires = (requiredPlugins ?? []).map(({ id, name, minimumVersion }) => ({
		id,
		name,
		...(minimumVersion && { minimumVersion }),
	}));
	return { version, requires };
}

export function orderedModules(entries: ReadonlyMap<string, ModuleEntry>, loaded = true) {
	return dependencyOrder(
		entries,
		(item) => {
			if (!item.enabled || !item.release) return;
			return item.release.requires.map(({ id, name, minimumVersion }) => {
				const dependency = entries.get(id);
				const version = dependency?.release?.version;
				if (
					!dependency?.enabled ||
					(loaded && !dependency.extensions.some((extension) => extension.name === name)) ||
					(minimumVersion && (!version || !meetsMinimum(version, minimumVersion)))
				)
					throw new ModuleSourceChanged(
						`${item.name} needs ${name}${minimumVersion ? ` ${minimumVersion} or later` : ""}. Check the required plugin before continuing.`,
					);
				return id;
			});
		},
		"Plugin",
	);
}

export class PackageInstalls {
	readonly #pending = new Map<string, PackagePlan>();
	readonly #store: ModuleStore;
	readonly #items: ReadonlyMap<string, ModuleEntry>;
	constructor(store: ModuleStore, items: ReadonlyMap<string, ModuleEntry>) {
		this.#store = store;
		this.#items = items;
	}
	#change(id: string) {
		return (this.#items.get(id) ?? this.#store.read(id))?.history?.at(-1)?.number ?? 0;
	}
	#snapshot(reviews: PluginPackageReview[]) {
		return sha256Hex(
			JSON.stringify(
				reviews.map(({ id, revision, requiredPlugins }) => [
					revision,
					this.#change(id),
					requiredPlugins?.map((dep) => this.#change(dep.id)),
				]),
			),
		);
	}
	discard(stage: string) {
		const plan = this.#pending.get(stage);
		this.#pending.delete(stage);
		plan?.discard();
	}
	close() {
		for (const stage of this.#pending.keys()) this.discard(stage);
	}

	async prepare(source: unknown, signal: AbortSignal): Promise<PackagePlan> {
		const packages = this.#store.packages;
		const reviews = await packages.stageGroup(source, {
			signal,
			installed: (id, name) => {
				const current = this.#items.get(id);
				if (!current?.enabled || !current.extensions.some((extension) => extension.name === name)) return;
				return current.release?.version;
			},
		});
		const discard = () => packages.discardGroup(reviews);
		try {
			signal.throwIfAborted();
			const root = reviews.at(-1);
			if (!root) throw new Error("Empty plugin review.");
			return { root, reviews, snapshot: this.#snapshot(reviews), discard };
		} catch (error) {
			discard();
			throw error;
		}
	}

	review(plan: PackagePlan): StagedPlugin {
		const { root, reviews, snapshot } = plan;
		const packages = this.#store.packages;
		try {
			const read = (review: PluginPackageReview) => ({ review, code: packages.read(review.stage, review.revision) });
			const response = {
				...read(root),
				lastChange: this.#change(root.id),
				...(root.requiredPlugins?.length && { group: snapshot, required: reviews.slice(0, -1).map(read) }),
			};
			const first = this.#pending.keys().next().value;
			if (first && this.#pending.size >= 4) this.discard(first);
			this.#pending.set(root.stage, plan);
			return response;
		} catch (error) {
			plan.discard();
			throw error;
		}
	}

	take(command: { stage: string; revision: string; lastChange: number; group?: string }) {
		const plan = this.#pending.get(command.stage);
		const root = plan?.root;
		if (
			!root ||
			!plan ||
			root.revision !== command.revision ||
			command.lastChange !== this.#change(root.id) ||
			(root.requiredPlugins?.length && command.group !== plan.snapshot)
		)
			throw new HttpError(409, "This plugin changed. Stage it again and review the current version.");
		this.#pending.delete(command.stage);
		return plan;
	}

	select(plan: PackagePlan) {
		if (plan.snapshot !== this.#snapshot(plan.reviews))
			throw new HttpError(409, "This plugin changed. Stage it again and review the current version.");
		return plan.reviews.map((review) => {
			const old = this.#items.get(review.id);
			if (old && !old.package) throw new Error("Package identity belongs to another host module.");
			if (old?.hash && !old.enabled) throw new HttpError(409, "Enable the installed plugin before updating.");
			const change: HostModuleChange = {
				action: old?.hash ? "update" : "install",
				id: review.id,
				lastChange: this.#change(review.id),
				sourceRevision: review.moduleRevision,
			};
			return { review, old, change };
		});
	}

	async apply(
		changes: ReturnType<PackageInstalls["select"]>,
		check: () => void,
		load: (item: ModuleEntry, old?: ModuleEntry) => Promise<void>,
		activate: (items: ModuleEntry[], save: () => void) => Promise<void>,
	) {
		const store = this.#store;
		const candidates = new Map<string, ModuleEntry>();
		const reviews = changes.map((item) => item.review);
		let failure: ModuleFailure = "source";
		let published = false;
		try {
			// Check all the reviewed bytes before running any imported code.
			for (const { review, old } of changes) {
				check();
				const { id, name, moduleRevision: pin } = review;
				const hash = store.stage(id, store.packages.read(review.stage, review.revision));
				if (hash !== pin) throw new ModuleSourceChanged("Stage this plugin again.");
				if (reviews.length === 1 && old?.enabled && old.hash === hash && store.packages.matchesOffer(review))
					return;
				const prior = old ?? store.read(id);
				const previous =
					prior?.hash && prior.hash !== hash
						? {
								hash: prior.hash,
								...(prior.version && { version: prior.version }),
								...(prior.release && { release: prior.release }),
							}
						: prior?.previous;
				const release = packageRelease(review);
				candidates.set(id, {
					id,
					name,
					hash,
					source: new ModuleSource(store.file(id, hash)),
					package: { pin, release },
					enabled: true,
					extensions: [],
					release,
					...(previous && { previous }),
					...(prior?.history && { history: prior.history }),
				});
			}
			failure = "validation";
			for (const item of candidates.values()) {
				check();
				await load(item, this.#items.get(item.id));
			}
			failure = "activation";
			check();
			await activate([...candidates.values()], () => {
				check();
				failure = "save";
				store.packages.acceptGroup(reviews, (offers) => {
					for (const { review, path } of offers) {
						const item = candidates.get(review.id);
						if (!item?.hash) throw new Error("Missing staged plugin.");
						item.source = new ModuleSource(path);
						store.verify(store.file(item.id, item.hash), item.hash);
						store.publish(item.id, item, {
							action: this.#items.get(item.id)?.hash ? "update" : "install",
							outcome: "applied",
							revision: item.hash,
							...(item.version && { version: item.version }),
						});
					}
				});
				published = true;
			});
		} catch (error) {
			if (!published) {
				const reason = error instanceof ModuleSourceChanged ? "stale" : failure;
				for (const { change, old } of changes) {
					if (old) store.recordFailure(change.id, old, change.action, reason, candidates.get(change.id));
				}
			}
			throw error;
		} finally {
			for (const { id } of reviews) store.clean(id, this.#items.get(id));
		}
	}
}
