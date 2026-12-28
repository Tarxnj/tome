import { describe, expect, it } from "vitest";
import {
	captureShortcut,
	formatShortcut,
	matchShortcut,
	parseShortcutPreferences,
	shortcutBindings,
	shortcutChange,
	shortcutConflict,
} from "../../../web/src/lib/keyboard-shortcuts.js";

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

	it.each([
		"a",
		"Shift+A",
		"Ctrl+Ctrl+K",
		"Mod+Ctrl+K",
		"Ctrl+<script>",
		"Ctrl+",
		"Ctrl+K+J",
		"Ctrl+Dead",
		"x".repeat(100),
	])("rejects malformed or typing-only global shortcuts: %s", (binding) => {
		expect(shortcutChange("newChat", binding, {}, "other").kind).toBe("invalid");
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
