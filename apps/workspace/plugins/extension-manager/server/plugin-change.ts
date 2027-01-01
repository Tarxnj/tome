import {
	hostModuleLabel,
	type HostModuleChange,
	type OptionalApp,
	type PluginRequest,
	type PluginProgress,
} from "@tome/shared";
import type { HostModules } from "../../../src/extensions/host-modules.js";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { chatPackage } from "./chat-package.js";
import type { PackagePlan } from "../../../src/extensions/package-installs.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { sha256Hex } from "../../../src/security.js";
import { buildDraft, checkDraftName } from "./plugin-drafts.js";
import type { featureControl } from "./optional-apps.js";

type Target =
	| { kind: "feature"; enabled: boolean; app: OptionalApp }
	| { kind: "module"; command: HostModuleChange; draft?: string }
	| { kind: "package"; plan: PackagePlan };

export type PendingChange = {
	summary: PluginProgress;
	target: Target;
	source?: string;
};

export function discardChange(change: PendingChange) {
	delete change.source;
	if (change.target.kind === "package") change.target.plan.discard();
}

function targets(target: Target) {
	if (target.kind === "feature") return [target.app.name];
	if (target.kind === "package") return target.plan.reviews.map((review) => review.id);
	return [target.command.id];
}

export function samePlugin(left: Target, right: Target) {
	if ((left.kind === "feature") !== (right.kind === "feature")) return false;
	const ids = targets(left);
	return targets(right).some((id) => ids.includes(id));
}

export async function prepareChange(
	id: string,
	request: PluginRequest,
	modules: HostModules,
	features: OptionalApp[],
	owner?: { workspace: string; db: TomeDb; signal: AbortSignal },
): Promise<PendingChange | { state: "validated"; revision: string }> {
	const { plugin, source, action } = request;
	if (typeof plugin !== "string") {
		if (!owner) throw new Error("A package needs an authorized host.");
		const selected = chatPackage(request, owner.workspace, owner.db);
		const plan = await modules.preparePackage(selected, owner.signal);
		const review = plan.root;
		return {
			summary: {
				id,
				plugin: review.name,
				action: "install",
				state: "queued",
				revision: review.moduleRevision,
				required: plan.reviews.slice(0, -1).map(({ name, version }) => ({ name, version })),
			},
			target: { kind: "package", plan },
		};
	}
	if (action === "validate") {
		checkDraftName(plugin);
		if (!source) throw new Error("Supply TypeScript source to validate.");
		return { state: "validated", revision: sha256Hex(await buildDraft(source)) };
	}
	if (source !== undefined && action !== "create" && action !== "update")
		throw new Error("Only create and update accept new source.");
	const feature = features.find((entry) => entry.name === plugin);
	if (feature) {
		if (action !== "enable" && action !== "disable") throw new Error("A built-in can only be enabled or disabled.");
		return {
			summary: { id, plugin, action, state: "queued" },
			target: { kind: "feature", enabled: action === "enable", app: feature },
		};
	}
	const items = await modules.list();
	if (action === "create") {
		if (!source) throw new Error("Supply the plugin source.");
		const moduleId = modules.draftId(plugin);
		const prior = items.find((item) => item.id === moduleId);
		if (prior?.installed || items.some((item) => item.name === `${plugin}.mjs` && item.authored !== plugin))
			throw new Error("This plugin already exists. Inspect its id and use update.");
		const compiled = await buildDraft(source);
		const revision = sha256Hex(compiled);
		return {
			summary: { id, plugin, action: "install", state: "queued", revision },
			target: {
				kind: "module",
				draft: plugin,
				command: { id: moduleId, action: "install", lastChange: prior?.lastChange ?? 0, sourceRevision: revision },
			},
			source: compiled,
		};
	}
	const item = items.find((entry) => entry.id === plugin);
	if (!item) throw new Error("Use a built-in name or a module id from inspect_tome.");
	const command = { id: item.id, action, lastChange: item.lastChange ?? 0 };
	const summary = { id, plugin: hostModuleLabel(item, items), action };
	if (action === "install" || action === "update") {
		if (action === "install" ? item.installed : !item.enabled)
			throw new Error("Install new plugins or update an enabled plugin.");
		if (source && !item.authored) throw new Error("Only chat-created plugins accept replacement source.");
		const compiled = source ? await buildDraft(source) : undefined;
		const revision = compiled ? sha256Hex(compiled) : item.sourceRevision;
		if (!revision) throw new Error("The offered plugin is unavailable. Check its source and build in Settings.");
		return {
			summary: { ...summary, state: "queued", revision },
			target: {
				kind: "module",
				command: { ...command, sourceRevision: revision },
				...(compiled && item.authored && { draft: item.authored }),
			},
			...(compiled && { source: compiled }),
		};
	}
	if (!item.installed) throw new Error("Install this plugin first.");
	if (action === "rollback" && !item.previous) throw new Error("No earlier revision is available.");
	return {
		summary: { ...summary, state: "queued" },
		target: {
			kind: "module",
			command: { ...command, ...(action === "rollback" && item.previous && { sourceRevision: item.previous.hash }) },
		},
	};
}

export async function applyChange(
	change: PendingChange,
	context: AppContext,
	modules: HostModules,
	switchFeature: ReturnType<typeof featureControl>,
	check: () => void,
) {
	const { target } = change;
	if (target.kind === "feature") {
		await switchFeature({ name: target.app.name, enabled: target.enabled }, check);
		if (target.app.active !== target.enabled) throw new Error("Could not verify the live feature.");
		return;
	}
	if (target.kind === "package") return modules.applyPackage(context, target.plan, check);
	const { command, draft } = target;
	if (draft) {
		if (!change.source) throw new Error("Missing compiled plugin source.");
		await modules.applyDraft(context, command, draft, change.source, check);
	} else await modules.change(context, command, check);
}
