import { afterEach, describe, expect, it, vi } from "vitest";
import {
	persistPreference,
	readPreference,
	writePreference,
	tabStorage,
} from "../../../web/src/lib/device-preferences.js";

afterEach(() => vi.unstubAllGlobals());

describe("shortcut preference persistence", () => {
	it("reports a failed durable write while retaining the current-page choice and preserving existing write APIs", () => {
		const denied = () => {
			throw new DOMException("Denied", "SecurityError");
		};
		vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
		expect(persistPreference("shortcut-failed-write", '"Mod+J"')).toBe(false);
		expect(readPreference("shortcut-failed-write")).toBe('"Mod+J"');
		expect(writePreference("shortcut-original-write", "value")).toBeUndefined();
		expect(tabStorage.write("shortcut-tab-write", "draft")).toBeUndefined();
		expect(persistPreference("shortcut-failed-write", null)).toBe(false);
		expect(readPreference("shortcut-failed-write")).toBeNull();
	});

	it("writes and resets the durable preference without changing another action, and recovers from a previous failure", () => {
		const denied = () => {
			throw new DOMException("Denied", "SecurityError");
		};
		vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
		persistPreference("shortcut-recovered", '"Mod+J"');
		const values = new Map<string, string>([["shortcut-other-action", '"Alt+N"']]);
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => {
				values.set(key, value);
			},
			removeItem: (key: string) => {
				values.delete(key);
			},
		});
		expect(persistPreference("shortcut-recovered", '"Mod+K"')).toBe(true);
		expect(values.get("shortcut-recovered")).toBe('"Mod+K"');
		values.set("shortcut-recovered", '"Mod+Shift+K"');
		expect(readPreference("shortcut-recovered")).toBe('"Mod+Shift+K"');
		expect(persistPreference("shortcut-recovered", null)).toBe(true);
		expect(readPreference("shortcut-recovered")).toBeNull();
		expect(values.get("shortcut-other-action")).toBe('"Alt+N"');
	});
});
