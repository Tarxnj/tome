import {
	hostModuleLabel,
	type HostModuleChange,
	type OptionalApp,
	type PluginRequest,
	type PluginProgress,
} from "@tome/shared";
import type { HostModules } from "../../../src/extensions/host-modules.js";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { sha256Hex } from "../../../src/security.js";
import { buildDraft, checkDraftName } from "./plugin-drafts.js";
import type { featureControl } from "./optional-apps.js";

type Target =
	| { kind: "feature"; enabled: boolean; app: OptionalApp }
	| { kind: "module"; command: HostModuleChange; draft?: string };

export type PendingChange = {
	summary: PluginProgress;
	target: Target;
	source?: string;
};

export async function prepareChange(
	id: string,
	{ plugin, source, action }: PluginRequest,
	modules: HostModules,
	features: OptionalApp[],
): Promise<PendingChange | { state: "validated"; revision: string }> {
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
	const { command, draft } = target;
	if (draft) {
		if (!change.source) throw new Error("Missing compiled plugin source.");
		await modules.applyDraft(context, command, draft, change.source, check);
	} else await modules.change(context, command, check);
	const selected = modules.selected(command.id);
	if (
		command.action === "remove"
			? selected?.hash
			: !selected?.hash ||
				(command.sourceRevision && selected.hash !== command.sourceRevision) ||
				(command.action !== "rollback" && selected.enabled !== (command.action !== "disable"))
	)
		throw new Error("Could not verify the plugin revision.");
}
