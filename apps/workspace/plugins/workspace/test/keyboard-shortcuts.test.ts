import { describe, expect, it } from "vitest";
import {
	captureShortcut,
	formatShortcut,
	matchShortcut,
	parseShortcutPreferences,
	previewShortcutImport,
	readShortcutFile,
	resolveShortcuts,
	shortcutBindings,
	shortcutChange,
	shortcutConflict,
} from "@tome/shared";

describe("keyboard shortcuts", () => {
	it("preserves default command bindings and resolves the platform primary modifier", () => {
		expect(shortcutBindings("palette", {})).toEqual(["Mod+K"]);
		expect(matchShortcut("Mod+K", { key: "k", ctrlKey: true }, "other")).toBe(true);
		expect(matchShortcut("Mod+K", { key: "k", metaKey: true }, "mac")).toBe(true);
		expect(matchShortcut("Mod+K", { key: "k", ctrlKey: true }, "mac")).toBe(false);
		expect(matchShortcut("Mod+K", { key: "k", ctrlKey: true, shiftKey: true }, "other")).toBe(false);
		expect(matchShortcut("Ctrl+`", { key: "`", ctrlKey: true }, "mac")).toBe(true);
	});

	it("records canonical alternatives, including platform modifiers and Option letters", () => {
		expect(captureShortcut({ key: "J", ctrlKey: true, shiftKey: true }, "other")).toBe("Mod+Shift+J");
		expect(captureShortcut({ key: "j", metaKey: true }, "mac")).toBe("Mod+J");
		expect(captureShortcut({ key: "œ", code: "KeyQ", altKey: true }, "mac")).toBe("Alt+Q");
		expect(matchShortcut("Alt+Q", { key: "œ", code: "KeyQ", altKey: true }, "mac")).toBe(true);
		expect(matchShortcut("?", { key: "?", shiftKey: true }, "other")).toBe(true);
		expect(captureShortcut({ key: "Control", ctrlKey: true }, "other")).toBeUndefined();
	});

	it.each([
		{ key: "k", ctrlKey: true, repeat: true },
		{ key: "k", ctrlKey: true, defaultPrevented: true },
		{ key: "k", ctrlKey: true, isComposing: true },
		{ key: "k", ctrlKey: true, keyCode: 229 },
		{ key: "Dead", code: "KeyN", altKey: true },
		{ key: "Process", ctrlKey: true },
		{ key: "k", ctrlKey: true, altKey: true, getModifierState: () => true },
	])("leaves repeats, consumed keys and IME/AltGr input alone: %#", (event) => {
		expect(matchShortcut("Mod+K", event, "other")).toBe(false);
		expect(captureShortcut(event, "other")).toBeUndefined();
	});

	it("formats the configured binding consistently for human and accessibility hints", () => {
		expect(formatShortcut("Mod+Shift+K", "mac")).toBe("Cmd + Shift + K");
		expect(formatShortcut("Mod+Shift+K", "mac", true)).toBe("Meta+Shift+K");
		expect(formatShortcut("Mod+K", "other", true)).toBe("Control+K");
		expect(formatShortcut("Ctrl+`", "mac")).toBe("Ctrl + `");
		expect(captureShortcut({ key: " ", ctrlKey: true }, "other")).toBe("Mod+Space");
		expect(formatShortcut("not a binding", "other")).toBe("not a binding");
	});

	it("retains ownership of a held local binding while suppressing repeated command execution", () => {
		const held = { key: "k", ctrlKey: true, repeat: true };
		expect(matchShortcut("Mod+K", held, "other")).toBe(false);
		expect(captureShortcut(held, "other")).toBeUndefined();
		expect(matchShortcut("Mod+K", held, "other", true)).toBe(true);
		expect(matchShortcut("Mod+K", { ...held, isComposing: true }, "other", true)).toBe(false);
	});

	it("roundtrips a recorded Unicode key without expanding it into multiple keys", () => {
		const binding = captureShortcut({ key: "ß", ctrlKey: true }, "other");
		expect(binding).toBe("Mod+ß");
		expect(shortcutChange("palette", binding, {}, "other").kind).toBe("valid");
		expect(matchShortcut("Mod+ß", { key: "ß", ctrlKey: true }, "other")).toBe(true);
	});

	it("replaces and disables an action without mutating other assignments, and safely resets", () => {
		const result = shortcutChange("palette", "Ctrl+Shift+J", {}, "other");
		expect(result).toEqual({ kind: "valid", overrides: { palette: "Ctrl+Shift+J" } });
		const overrides = { palette: "Mod+J", terminal: null };
		expect(shortcutBindings("palette", overrides)).toEqual(["Mod+J"]);
		expect(shortcutBindings("terminal", overrides)).toEqual([]);
		expect(shortcutChange("palette", undefined, overrides, "other")).toEqual({
			kind: "valid",
			overrides: { terminal: null },
		});
		expect(overrides).toEqual({ palette: "Mod+J", terminal: null });
	});

	it("detects conflicts after platform aliases, including reset collisions", () => {
		expect(shortcutChange("newChat", "Ctrl+K", {}, "other")).toMatchObject({ kind: "conflict", action: "palette" });
		expect(shortcutChange("newChat", "Meta+K", {}, "mac")).toMatchObject({ kind: "conflict", action: "palette" });
		expect(shortcutConflict("newChat", "Mod+K", {}, "other")).toBe("palette");
		expect(shortcutChange("palette", undefined, { palette: "Mod+J", newChat: "Mod+K" }, "other")).toMatchObject({
			kind: "conflict",
			action: "newChat",
		});
	});

	it.each(["Escape", "Tab", "Shift+Enter", "Mod+L", "Mod+C", "Mod+R", "Alt+F4", "F5", "Meta+Space"])(
		"protects text editing and browser/system shortcuts: %s",
		(binding) => {
			expect(shortcutChange("newChat", binding, {}, "other").kind).toBe("reserved");
		},
	);

	it.each(["a", "Shift+A", "Ctrl+Ctrl+K", "Ctrl+<script>", "Ctrl+", "Ctrl+K+J", "Ctrl+Dead", "x".repeat(100)])(
		"rejects malformed or typing-only global shortcuts: %s",
		(binding) => {
			expect(shortcutChange("newChat", binding, {}, "other").kind).toBe("invalid");
		},
	);

	it("handles combinations of platform and device modifiers without duplicate keys or hidden conflicts", () => {
		expect(shortcutChange("newChat", "Mod+Ctrl+K", {}, "other")).toEqual({ kind: "conflict", action: "palette" });
		expect(shortcutChange("newChat", "Mod+Ctrl+K", {}, "mac").kind).toBe("valid");
		expect(matchShortcut("MOD+ctrl+j", { key: "j", ctrlKey: true }, "other")).toBe(true);
		expect(matchShortcut("mod+CTRL+J", { key: "j", ctrlKey: true, metaKey: true }, "mac")).toBe(true);
		expect(matchShortcut("ctrl+mod+j", { key: "j", metaKey: true }, "mac")).toBe(false);
		expect(formatShortcut("Mod+Ctrl+J", "other", true)).toBe("Control+J");
		expect(formatShortcut("Mod+Super+J", "mac")).toBe("Cmd + J");
		expect(formatShortcut("super+j", "other")).toBe("Super + J");
		expect(parseShortcutPreferences({ home: "super+meta+b", settings: "Shift+shift+F3" })).toEqual({});
	});

	it("accepts named navigation keys, keypad positions and international keys", () => {
		const bindings = {
			home: "alt+pageup",
			newChat: "mod+right",
			settings: "sUPER+[IntlBackslash]",
			terminal: "Alt+[Numpad2]",
		};
		expect(parseShortcutPreferences(bindings)).toEqual({
			home: "Alt+PageUp",
			newChat: "Mod+Right",
			settings: "Meta+[IntlBackslash]",
			terminal: "Alt+[Numpad2]",
		});
		expect(matchShortcut("super+pageup", { key: "PageUp", metaKey: true }, "other")).toBe(true);
		expect(matchShortcut("Mod+Right", { key: "ArrowRight", metaKey: true }, "mac")).toBe(true);
		expect(formatShortcut("Mod+Right", "mac", true)).toBe("Meta+ArrowRight");
		expect(matchShortcut("alt+[Numpad2]", { key: "2", altKey: true, code: "Numpad2" }, "other")).toBe(true);
		expect(matchShortcut("alt+[Numpad2]", { key: "2", altKey: true, code: "Digit2" }, "other")).toBe(false);
		expect(shortcutChange("home", "Ctrl+alt+delete", {}, "other").kind).toBe("reserved");
		expect(shortcutChange("home", "Alt+Left", {}, "other").kind).toBe("reserved");
	});

	it("keeps contextual Enter available only for sending, and leaves fixed safety controls unchanged", () => {
		expect(shortcutChange("sendMessage", "Enter", {}, "other").kind).toBe("valid");
		expect(shortcutChange("newChat", "Enter", {}, "other").kind).toBe("reserved");
		expect(shortcutChange("approvalAllow", "Mod+J", {}, "other").kind).toBe("invalid");
	});

	it("validates stored preferences at the boundary and ignores unknown, unsafe and oversized values", () => {
		expect(parseShortcutPreferences({ palette: "Ctrl+Shift+J", terminal: null, sendMessage: "Mod+Enter" })).toEqual({
			palette: "Ctrl+Shift+J",
			terminal: null,
			sendMessage: "Mod+Enter",
		});
		expect(
			parseShortcutPreferences({
				palette: "Mod+L",
				terminal: 4,
				newChat: "a",
				approvalAllow: "Mod+J",
				unknown: "Mod+U",
			}),
		).toEqual({});
		for (const value of [null, [], "bad", 4, { palette: "x".repeat(1000) }])
			expect(parseShortcutPreferences(value)).toEqual({});
	});
});

it.each(["mac", "other"] as const)("matches physical key positions and characters independently on %s", (platform) => {
	const event = { key: "é", code: "KeyA", ctrlKey: platform === "other", metaKey: platform === "mac" };
	expect(shortcutChange("home", "Mod+[KeyA]", {}, platform)).toEqual({
		kind: "valid",
		overrides: { home: "Mod+[KeyA]" },
	});
	expect(matchShortcut("Mod+[KeyA]", event, platform)).toBe(true);
	expect(matchShortcut("Mod+[KeyA]", { ...event, key: "a" }, platform)).toBe(true);
	expect(matchShortcut("Mod+[KeyA]", { ...event, getModifierState: () => true }, platform)).toBe(false);
	expect(matchShortcut("Mod+[Comma]", { ...event, code: "Comma", key: ";" }, platform)).toBe(true);
	expect(matchShortcut("Mod+[KeyA]", { ...event, code: "" }, platform)).toBe(false);
	expect(shortcutChange("sendMessage", "Mod+[KeyA]", {}, platform).kind).toBe("reserved");
	expect(matchShortcut("Mod+[KeyA]", { ...event, code: "KeyQ", key: "a" }, platform)).toBe(false);
	expect(matchShortcut("Mod+É", event, platform)).toBe(true);
	expect(matchShortcut("Mod+[KeyA]", { ...event, isComposing: true }, platform)).toBe(false);
	expect(matchShortcut("Mod+[KeyA]", { ...event, keyCode: 229 }, platform)).toBe(false);
	expect(matchShortcut("Mod+[KeyA]", { ...event, key: "Dead" }, platform)).toBe(false);
	expect(matchShortcut("Mod+[KeyA]", { ...event, repeat: true }, platform)).toBe(false);
	expect(formatShortcut("Mod+[KeyA]", platform, true)).toBe("");
	expect(shortcutChange("home", "Mod+[KeyK]", {}, platform)).toEqual({ kind: "conflict", action: "palette" });
	expect(shortcutChange("home", ["Alt+[KeyJ] [Digit5]", "Alt+J 5"], {}, platform).kind).toBe("conflict");
	for (const binding of ["Mod+Mod+[KeyA]", "Mod+[Bogus]", "Mod+[Keyaa]", "[KeyA]", "Alt+[KeyJ] [Digit1]"]) {
		expect(shortcutChange("home", binding, {}, platform).kind).toBe("invalid");
	}
	for (const binding of ["Mod+A", "Mod+[KeyC]", "Alt+[F4]", "Shift+[Enter]", "Mod+[Tab]"]) {
		expect(shortcutChange("home", binding, {}, platform).kind).toBe("reserved");
	}
	const preferences = { home: ["Mod+[KeyA]", "Alt+[KeyJ] [Digit5]"], settings: "Alt+é" };
	expect(parseShortcutPreferences(preferences)).toEqual({ ...preferences, settings: "Alt+É" });
	const file = readShortcutFile({ version: 1, bindings: preferences });
	expect(readShortcutFile(JSON.parse(JSON.stringify({ version: 1, bindings: file })))).toEqual(file);
	const locked = resolveShortcuts({ personal: file, locks: { palette: "Alt+J 5" } }, platform);
	expect(locked.fields.home?.blockedBy).toBe("palette");
	expect(shortcutBindings("home", locked.active)).toEqual(["Mod+[KeyA]"]);
});

it("reviews every imported action against both platforms and current locks without editing preferences", () => {
	const bindings = {
		home: "Mod+[KeyA]",
		settings: "Alt+G",
		newChat: "Meta+[KeyJ]",
		terminal: ["Alt+B", "Alt+[KeyB]"],
		palette: null,
		quote: "Mod+[NoKey]",
		saveFile: "Mod+L",
		approvalAllow: "Alt+U",
		unknown: "Alt+X",
	};
	const layers = {
		installation: { focusMessage: "Mod+J" },
		locks: { palette: "Alt+G" },
		personal: { quote: "Alt+H" },
	};
	const review = previewShortcutImport({ version: 1, bindings }, layers);
	expect(review.replace).toBe(false);
	expect(review.changes).toEqual({ home: "Mod+[KeyA]" });
	expect(review.rows.map((row) => [row.name, row.issue])).toEqual([
		["home", undefined],
		["settings", { kind: "conflict", action: "palette" }],
		["newChat", { kind: "conflict", action: "focusMessage" }],
		["terminal", { kind: "conflict", action: "terminal" }],
		["palette", { kind: "locked" }],
		["quote", { kind: "invalid" }],
		["saveFile", { kind: "reserved" }],
		["approvalAllow", { kind: "locked" }],
		["unknown", { kind: "invalid" }],
	]);
	expect(layers.personal).toEqual({ quote: "Alt+H" });
	expect(() => readShortcutFile({ version: 1, bindings })).toThrow();
	expect(() => previewShortcutImport({ version: 2, bindings }, layers)).toThrow();
});

it("keeps clean replacements and rechecks dependent conflicts after skipping an action", () => {
	const file = { version: 1, bindings: { home: "Alt+U", settings: "Alt+Y", terminal: null } };
	const layers = { personal: { home: "Alt+Y", settings: "Alt+R", newChat: "Alt+H" } };
	expect(previewShortcutImport(file, layers)).toMatchObject({ replace: true, changes: file.bindings });
	const selected = previewShortcutImport(file, layers, new Set(["home"]));
	expect(selected).toMatchObject({ replace: false, changes: { terminal: null } });
	expect(selected.rows[1]?.issue).toEqual({ kind: "conflict", action: "home" });
	expect(previewShortcutImport(file, { ...layers, locks: { home: "Alt+Y" } })).toMatchObject({
		replace: false,
		changes: { terminal: null },
	});
});

it("can preserve the binding that frees a key a full replacement would occupy", () => {
	const file = { version: 1, bindings: { home: "Mod+[KeyK]" } };
	expect(previewShortcutImport(file, { personal: { palette: "Alt+U" } })).toMatchObject({
		replace: false,
		changes: file.bindings,
	});
});
