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
import { compilePlugin, checkDraftName } from "./plugin-drafts.js";
import type { featureControl } from "./optional-apps.js";

type Target =
	| { kind: "feature"; enabled: boolean; app: OptionalApp }
	| { kind: "module"; command: HostModuleChange; draft?: string }
	| { kind: "package"; plan: PackagePlan };

export type PendingChange = {
	summary: PluginProgress;
	target: Target;
	source?: string;
	completion?: Promise<void>;
};

// A plugin can throw an arbitrary string or host data. Only send our own repair instructions to the model.
export function pluginProblem(error: unknown) {
	const message = error instanceof Error ? error.message : "";
	if (message.includes("matching its proposed name"))
		return "Export one extension whose name exactly matches the requested plugin name.";
	if (message.includes("Change the bundle version"))
		return "Increment the plugin version when changing a versioned bundle.";
	if (message.includes("workspace API instead of imports"))
		return "Remove imports from the browser code and use the workspace API.";
	if (message.includes("default workspace function")) return "Export a default function from the workspace module.";
	if (message.includes("workspace.mjs:"))
		return "The embedded workspace is invalid JavaScript. Use workspace.source for TSX or compile it before embedding.";
	if (message.includes("apiVersion") || message.includes("versioned plugin"))
		return "Use apiVersion 1, a new version and matching plugin and agent names for a service.";
	if (message.includes("already registered") || message.includes("Duplicate"))
		return "Choose unique plugin, tool and control identifiers.";
	return "Check the default export, plugin contributions and startup hooks. Inspect the current selection before retrying.";
}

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
	const { plugin, source, action, workspace } = request;
	if (workspace && (source !== undefined || typeof plugin !== "string"))
		throw new Error("Use workspace for an interface-only plugin or source for a complete plugin, never both.");
	const draft = source !== undefined || workspace !== undefined;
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
		if (!draft) throw new Error("Supply TypeScript source or a workspace to validate.");
		return { state: "validated", revision: sha256Hex(await compilePlugin(plugin, request)) };
	}
	if (draft && action !== "create" && action !== "update")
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
		if (!draft) throw new Error("Supply the plugin source.");
		const moduleId = modules.draftId(plugin);
		const prior = items.find((item) => item.id === moduleId);
		if (prior?.installed || items.some((item) => item.name === `${plugin}.mjs` && item.authored !== plugin))
			throw new Error("This plugin already exists. Inspect its id and use update.");
		const compiled = await compilePlugin(plugin, request);
		const revision = sha256Hex(compiled);
		return {
			summary: { id, plugin, moduleId, action: "install", state: "queued", revision },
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
	const summary = { id, plugin: hostModuleLabel(item, items), action, ...(item.authored && { moduleId: item.id }) };
	if (action === "install" || action === "update") {
		if (action === "install" ? item.installed : !item.enabled)
			throw new Error("Install new plugins or update an enabled plugin.");
		if (draft && !item.authored) throw new Error("Only chat-created plugins accept replacement source.");
		const compiled = draft && item.authored ? await compilePlugin(item.authored, request) : undefined;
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
