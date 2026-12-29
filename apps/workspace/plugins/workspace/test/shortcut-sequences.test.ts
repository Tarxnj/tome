import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import {
	checkShortcutConflicts,
	formatShortcut,
	maxShortcutBindings,
	matchShortcut,
	parseShortcutPreferences,
	readShortcutFile,
	resolveShortcuts,
	shortcutBindings,
	shortcutActions,
	shortcutChange,
	type ShortcutOverrides,
} from "@tome/shared";
import { WorkspacePolicy } from "../server/managed-policy.js";

it("keeps legacy settings and accepts ordered, canonical alternatives in version 1", () => {
	const bindings = { home: ["Alt+b", "Shift+Mod+g h"], newChat: null, palette: "Mod+j" };
	const expected: ShortcutOverrides = { home: ["Alt+B", "Mod+Shift+G H"], newChat: null, palette: "Mod+J" };
	expect(readShortcutFile({ version: 1, bindings })).toEqual(expected);
	expect(parseShortcutPreferences(bindings)).toEqual(expected);
	expect(shortcutBindings("home", expected)).toEqual(["Alt+B", "Mod+Shift+G H"]);
	expect(formatShortcut("Mod+Shift+G H", "mac")).toBe("Cmd + Shift + G → H");
	expect(matchShortcut("Mod+J H", { key: "j", ctrlKey: true }, "other")).toBe(false);
	expect(shortcutChange("home", bindings.home, {}, "mac")).toEqual({
		kind: "valid",
		overrides: { home: expected.home },
	});
	expect(bindings.home).toEqual(["Alt+b", "Shift+Mod+g h"]);
});

it("rejects a whole import but recovers unrelated local preferences if an alternative is invalid", () => {
	for (const home of [
		[],
		["Mod+J", 1],
		["Alt+B", "Q"],
		["Mod+J", "Ctrl+j"],
		["Mod+J", "Mod+J H"],
		["Alt+B", "Mod+G Q R"],
		["Alt+B", "Mod+G  H"],
		["Mod+J H", "Meta+J h"],
		"Enter H",
		"? H",
		"A B",
		"Mod+J 1",
		"Mod+J /",
		"Mod+J ?",
		"Mod+J Escape",
		"Mod+J Shift+Enter",
		"Mod+J Mod+C",
		"Mod+J Tab",
		"Mod+J Enter",
		"Mod+J Space",
	]) {
		const bindings = { home, palette: "Mod+J" };
		expect(() => readShortcutFile({ version: 1, bindings })).toThrow();
		expect(parseShortcutPreferences(bindings)).toEqual({ palette: "Mod+J" });
	}
	expect(shortcutChange("sendMessage", "Mod+J H", {}, "other").kind).toBe("invalid");
	expect(shortcutChange("saveFile", "Mod+J Mod+S", {}, "other").kind).toBe("valid");
	expect(shortcutChange("sendMessage", ["Enter", "Mod+J Mod+Enter"], {}, "other").kind).toBe("valid");
});

it("keeps a complete export within the file limit and rejects oversized lists", () => {
	const keys = Array.from({ length: maxShortcutBindings }, (_, i) => `Mod+Shift+G ${String.fromCharCode(65 + i)}`);
	const home = [...keys, "Alt+B"];
	expect(() => readShortcutFile({ version: 1, bindings: { home } })).toThrow();
	expect(parseShortcutPreferences({ home, terminal: null })).toEqual({ terminal: null });
	const editable = shortcutActions.filter((action) => !("fixed" in action));
	const bindings = Object.fromEntries(
		editable.map(({ id }, index) => [
			id,
			keys.map(
				(_, i) =>
					`Ctrl+Meta+Alt+Shift+${index < 10 ? index : "B"} Ctrl+Meta+Alt+Shift+${String.fromCharCode(0x4e00 + i)}`,
			),
		]),
	);
	const content = JSON.stringify({ version: 1, bindings }, null, 2);
	expect(Buffer.byteLength(content)).toBeLessThanOrEqual(16 * 1024);
	expect(readShortcutFile(JSON.parse(content))).toEqual(bindings);
	expect(() => checkShortcutConflicts(bindings)).not.toThrow();
});

it("allows distinct completions and rejects duplicated or ambiguous first steps on either platform", () => {
	const old = { home: ["Alt+B", "Mod+J H"], settings: "Mod+J S" };
	expect(() => checkShortcutConflicts(old)).not.toThrow();
	for (const palette of ["Ctrl+J", "Meta+J", "Mod+J S", "Ctrl+J H", "Alt+B G"]) {
		expect(() => checkShortcutConflicts({ ...old, palette })).toThrow(/conflict/);
	}
	expect(shortcutChange("newChat", ["Alt+N", "Ctrl+J H"], old, "other")).toMatchObject({
		kind: "conflict",
		action: "home",
	});
	expect(shortcutChange("settings", ["Mod+J S", "Alt+V"], old, "other").kind).toBe("valid");
	expect(shortcutChange("home", ["Alt+B", "Ctrl+K H"], {}, "other").kind).toBe("conflict");
});

it("suppresses only blocked alternatives and restores personal bindings after a policy change", () => {
	const personal = { home: ["Alt+B", "Mod+G H", "Mod+J H"] };
	const locks = { palette: ["Mod+G", "Ctrl+J H"] };
	const active = resolveShortcuts({ personal, locks }, "other");
	expect(active.fields.palette?.locked).toBe(true);
	expect(active.fields.home?.blockedBy).toBe("palette");
	expect(shortcutBindings("home", active.overrides)).toEqual(["Alt+B"]);
	expect(shortcutBindings("home", resolveShortcuts({ personal, locks }, "mac").overrides)).toEqual([
		"Alt+B",
		"Mod+J H",
	]);
	expect(resolveShortcuts({ personal }, "other").overrides).toEqual(personal);
	const previous = { ...personal, ...locks };
	expect(shortcutChange("home", [...personal.home, "Alt+U"], previous, "other").kind).toBe("valid");
	expect(shortcutChange("home", [...personal.home, "Ctrl+G P"], previous, "other")).toEqual({
		kind: "conflict",
		action: "palette",
	});
	expect(shortcutChange("home", "Mod+G H", previous, "other").kind).toBe("conflict");
	expect(personal.home).toHaveLength(3);
});

it("keeps unique alternatives usable when two stored actions share a key or ambiguous prefix", () => {
	const personal = { home: ["Alt+B", "Mod+G H", "Mod+J H"], settings: ["Alt+G", "Ctrl+G", "Ctrl+J H"] };
	const resolved = resolveShortcuts({ personal }, "other");
	expect(resolved.fields.home?.conflict).toBe("settings");
	expect(resolved.fields.settings?.conflict).toBe("home");
	expect(shortcutBindings("home", resolved.active)).toEqual(["Alt+B"]);
	expect(shortcutBindings("settings", resolved.active)).toEqual(["Alt+G"]);
	expect(resolved.overrides).toEqual(personal);
	expect(resolveShortcuts({ personal }, "mac").active).toEqual(personal);
});

it("preserves valid installation and policy arrays through rejected live replacements", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-key-sequences-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const installation = join(dir, "shortcuts.json");
	const file = join(dir, "policy.json");
	const change = (palette: string[]) =>
		writeFile(
			file,
			JSON.stringify({
				version: 1,
				scopes: { shortcuts: { defaults: { settings: ["Alt+D", "Mod+J S"] }, locks: { palette } } },
			}),
		);
	const home = ["Alt+B", "Mod+J H"];
	await writeFile(installation, JSON.stringify({ version: 1, bindings: { home } }));
	await change(["Alt+G", "Mod+J G"]);
	const policy = new WorkspacePolicy(file, installation);
	expect(policy.installation?.read()).toEqual({ home });
	for (const values of [["Mod+J"], ["Alt+G", "Ctrl+J H"], ["Alt+G", "Meta+J S"]]) {
		await change(values);
		policy.reload();
		expect(policy.file?.state.status).toBe("stale");
		expect(policy.document.scopes.shortcuts?.locks?.palette).toEqual(["Alt+G", "Mod+J G"]);
	}
	await change(["Mod+J K", "Alt+G"]);
	policy.reload();
	expect(policy.file?.state.status).toBe("current");
	expect(policy.document.scopes.shortcuts?.locks?.palette).toEqual(["Mod+J K", "Alt+G"]);
});
