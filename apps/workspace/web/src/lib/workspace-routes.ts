export type Navigate = (path: string) => void;
export type SettingsTab = "data" | "general" | "providers" | "appearance" | "devices" | "extensions" | "layout";

export function safeDecodeRouteParam(raw: string): string {
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

export function channelPath(channelId: string) {
	return `/channel/${encodeURIComponent(channelId)}`;
}
export function channelIdFromPath(path: string) {
	const id = /^\/channel\/([^/]+)$/.exec(path)?.[1];
	return id === undefined ? undefined : safeDecodeRouteParam(id);
}
export function settingsTabFromPath(path: string, disabledApps: readonly string[] = []): SettingsTab | undefined {
	if (path !== "/settings" && !path.startsWith("/settings/")) return undefined;
	const tab = path.slice("/settings/".length);
	switch (tab) {
		case "data":
			return disabledApps.includes("backups") ? "providers" : "data";
		case "layout":
		case "extensions":
		case "general":
		case "appearance":
		case "devices":
		case "providers":
			return tab;
		default:
			return "providers";
	}
}
