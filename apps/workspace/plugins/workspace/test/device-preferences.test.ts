import { afterEach, expect, it, vi } from "vitest";
import { readPreference, writePreference, tabStorage } from "../../../web/src/lib/device-preferences.js";

afterEach(() => vi.unstubAllGlobals());

it("retains preferences across views when storage is denied and retries a later save", () => {
	const denied = () => {
		throw new DOMException("blocked", "SecurityError");
	};
	vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
	const key = "tome.theme";
	expect(readPreference(key)).toBeNull();
	writePreference(key, "light");
	expect(readPreference(key)).toBe("light");
	writePreference(key, null);
	vi.stubGlobal("localStorage", { getItem: () => "old", setItem: denied });
	expect(readPreference(key)).toBeNull();
	writePreference(key, "light");
	expect(readPreference(key)).toBe("light");
	const storage = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: storage.set.bind(storage),
		removeItem: storage.delete.bind(storage),
	});
	writePreference(key, "dark");
	expect(storage.get(key)).toBe("dark");
	storage.set(key, "system");
	expect(readPreference(key)).toBe("system");
	writePreference(key, null);
	expect(readPreference(key)).toBeNull();
});

it("keeps tab data separate from device preferences even when both stores fail", () => {
	const key = "tab-scope";
	const deny = () => {
		throw new DOMException("Storage denied", "SecurityError");
	};
	for (const name of ["sessionStorage", "localStorage"]) {
		vi.stubGlobal(name, { getItem: deny, setItem: deny, removeItem: deny });
	}
	writePreference(key, "installed");
	tabStorage.write(key, "private");
	expect(tabStorage.read(key)).toBe("private");
	tabStorage.write(key, null);
	expect(tabStorage.read(key)).toBeNull();
	expect(readPreference(key)).toBe("installed");
});
