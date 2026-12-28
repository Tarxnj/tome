import type { DisplayLanguage } from "../languages/labels.js";

export const installedPrefix = "local:";
export const layoutPrefix = "tome.workspace.module.";
export const moduleName = /^[a-z][a-z0-9-]{0,47}$/;
export function installedName(id: string) {
	const name = id.slice(installedPrefix.length);
	return id.startsWith(installedPrefix) && moduleName.test(name) ? name : "";
}

export function workspaceFileName(id: string) {
	const device = installedName(id);
	return device ? `${device}.mjs` : `${id}.tsx`;
}

export function indexWorkspaces<Load extends () => Promise<unknown>>(files: Record<string, Load>) {
	const bundled = new Map<string, Load>();
	for (const [path, load] of Object.entries(files)) {
		const id = path.slice("./workspaces/".length, -".tsx".length);
		if (!id || id.startsWith(installedPrefix)) throw new Error(`Workspace name reserved: ${path}`);
		bundled.set(id, load);
	}
	return bundled;
}
export function workspaceLabel(id: string, t: DisplayLanguage["t"]) {
	if (!id) return t("Standard");
	const device = installedName(id);
	const title = (device || id).replaceAll("-", " ").replace(/\b\w/g, (l) => l.toUpperCase());
	return device ? t("{name} (installed)", { name: title }) : title;
}
