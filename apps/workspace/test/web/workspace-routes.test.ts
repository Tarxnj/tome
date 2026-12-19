import { describe, expect, it } from "vitest";
import { channelIdFromPath, channelPath, settingsTabFromPath } from "../../web/src/lib/workspace-routes.ts";

describe("workspace navigation", () => {
	it("keeps the channel ID within one path segment and decodes it only once", () => {
		for (const id of ["first", "notes/2026", "work #1?", "50%", "résumé", "a%2Fb"]) {
			const path = channelPath(id);
			expect(path.split("/")).toHaveLength(3);
			expect(channelIdFromPath(path)).toBe(id);
		}
	});
	it("preserves malformed escapes without opening a partial chat path", () => {
		expect(channelIdFromPath("/channel/bad%escape")).toBe("bad%escape");
		for (const path of ["/", "/channel/", "/channel/one/two", "/channels/news"]) {
			expect(channelIdFromPath(path)).toBeUndefined();
		}
	});
	it("only resolves settings paths and respects disabled backups", () => {
		expect(settingsTabFromPath("/settings")).toBe("providers");
		expect(settingsTabFromPath("/settings/next")).toBe("providers");
		expect(settingsTabFromPath("/settings/devices")).toBe("devices");
		expect(settingsTabFromPath("/settings/data")).toBe("data");
		expect(settingsTabFromPath("/settings/data", ["backups"])).toBe("providers");
		expect(settingsTabFromPath("/settings-other")).toBeUndefined();
	});
});
