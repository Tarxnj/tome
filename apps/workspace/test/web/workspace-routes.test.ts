import { describe, expect, it } from "vitest";
import { channelIdFromPath, channelPath, settingsTabFromPath } from "../../web/src/lib/workspace-routes.ts";

describe("workspace navigation", () => {
	it("keeps the channel ID within one path segment and decodes it only once", () => {
		for (const id of ["first", "notes/2026", "work #1?", "50%", "résumé", "a%2Fb"]) {
			const path = channelPath(id);
			expect(path.split("/")).toHaveLength(3);
			expect(channelIdFromPath(path)).toBe(id);
			expect(channelIdFromPath(`${path}/settings`)).toBe(id);
			expect(channelIdFromPath(`${path}/settings/extra`)).toBeUndefined();
		}
	});
	it("preserves malformed escapes without opening a partial chat path", () => {
		expect(channelIdFromPath("/channel/bad%escape")).toBe("bad%escape");
		for (const path of ["/", "/channel/", "/channel/one/two", "/channels/news"]) {
			expect(channelIdFromPath(path)).toBeUndefined();
		}
	});
	it("only resolves settings paths and keeps disabled features out of direct links", () => {
		expect(settingsTabFromPath("/settings")).toBe("overview");
		for (const route of ["preferences", "shortcuts", "permissions", "apps", "skills", "tools", "general"]) {
			expect(settingsTabFromPath(`/settings/${route}`)).toBe(route);
		}
		expect(settingsTabFromPath("/settings/apps", ["connections"])).toBe("overview");
		expect(settingsTabFromPath("/settings/skills", ["skills"])).toBe("overview");
		expect(settingsTabFromPath("/settings/tools", ["agents"])).toBe("overview");
		expect(settingsTabFromPath("/settings/next")).toBe("overview");
		expect(settingsTabFromPath("/settings/devices")).toBe("devices");
		expect(settingsTabFromPath("/settings/data")).toBe("data");
		expect(settingsTabFromPath("/settings/data", ["backups"])).toBe("overview");
		expect(settingsTabFromPath("/settings-other")).toBeUndefined();
	});
});
