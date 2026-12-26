export type Navigate = (path: string) => void;
export type SettingsTab =
	| "preferences"
	| "shortcuts"
	| "appearance"
	| "layout"
	| "overview"
	| "data"
	| "general"
	| "providers"
	| "devices"
	| "extensions"
	| "permissions"
	| "apps"
	| "skills"
	| "tools";

export function safeDecodeRouteParam(raw: string): string {
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

export function channelPath(channelId: string, entryId?: number) {
	const path = `/channel/${encodeURIComponent(channelId)}`;
	return entryId === undefined ? path : `${path}#entry-${entryId}`;
}

export function entryIdFromHash(hash: string) {
	const entry = Number(/^#entry-([1-9]\d*)$/.exec(hash)?.[1]);
	return Number.isSafeInteger(entry) ? entry : undefined;
}
export function channelSettingsPath(channelId: string) {
	return `${channelPath(channelId)}/settings`;
}
export function channelIdFromPath(path: string) {
	const id = /^\/channel\/([^/]+)(?:\/settings)?$/.exec(path)?.[1];
	return id === undefined ? undefined : safeDecodeRouteParam(id);
}
export function settingsTabFromPath(path: string, disabledApps: readonly string[] = []): SettingsTab | undefined {
	if (path !== "/settings" && !path.startsWith("/settings/")) return undefined;
	const tab = path.slice("/settings/".length);
	switch (tab) {
		case "data":
			return disabledApps.includes("backups") ? "overview" : tab;
		case "apps":
			return disabledApps.includes("connections") ? "overview" : tab;
		case "skills":
			return disabledApps.includes("skills") ? "overview" : tab;
		case "tools":
			return disabledApps.includes("agents") ? "overview" : tab;
		case "preferences":
		case "shortcuts":
		case "permissions":
		case "layout":
		case "extensions":
		case "general":
		case "appearance":
		case "devices":
		case "providers":
			return tab;
		default:
			return "overview";
	}
}
