import { useMemo, useSyncExternalStore } from "react";
import { readPreference, persistPreference } from "./device-preferences";
import {
	type KeyStroke,
	type ShortcutAction,
	type ShortcutOverrides,
	type ShortcutPlatform,
	type ShortcutProblem,
	formatShortcut,
	matchShortcut,
	parseShortcutPreferences,
	shortcutActions,
	shortcutBindings,
	shortcutChange,
	shortcutConflict,
	shortcutDefinition,
} from "./keyboard-shortcuts";

const prefix = "tome.shortcuts.v1.";
const listeners = new Set<() => void>();

function read() {
	const values: Record<string, unknown> = {};
	for (const action of shortcutActions) {
		const stored = readPreference(prefix + action.id);
		if (stored === null) continue;
		try {
			values[action.id] = JSON.parse(stored);
		} catch {
			values[action.id] = undefined;
		}
	}
	return parseShortcutPreferences(values);
}

let current = read();
function refresh() {
	const next = read();
	if (JSON.stringify(next) === JSON.stringify(current)) return;
	current = next;
	for (const listener of listeners) listener();
}
function storage(event: StorageEvent) {
	if (event.key === null || event.key.startsWith(prefix)) refresh();
}
function subscribe(listener: () => void) {
	if (!listeners.size) {
		window.addEventListener("storage", storage);
		window.addEventListener("pageshow", refresh);
		refresh();
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (!listeners.size) {
			window.removeEventListener("storage", storage);
			window.removeEventListener("pageshow", refresh);
		}
	};
}

function shortcutPlatform(): ShortcutPlatform {
	return /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "mac" : "other";
}

function isShortcutInput(target: EventTarget | null) {
	return (
		target instanceof Element &&
		!!target.closest(
			"input,textarea,select,canvas,.xterm,[contenteditable]:not([contenteditable=false]),[role=textbox]",
		)
	);
}

function accepts(
	id: ShortcutAction,
	event: KeyStroke & { target?: EventTarget | null },
	overrides: ShortcutOverrides,
	platform: ShortcutPlatform,
	allowRepeat = false,
) {
	const definition = shortcutDefinition(id);
	if (definition.scope === "reference") return false;
	if (event.target instanceof Element && event.target.closest("[data-shortcut-recorder]")) return false;
	if (definition.scope === "approval" && (!(event.target instanceof Element) || isShortcutInput(event.target)))
		return false;
	return shortcutBindings(id, overrides).some((binding) => {
		if (
			(definition.scope === "global" || definition.scope === "chat") &&
			isShortcutInput(event.target ?? null) &&
			!/[+]/.test(binding)
		)
			return false;
		return (
			matchShortcut(binding, event, platform, allowRepeat) && !shortcutConflict(id, binding, overrides, platform)
		);
	});
}

export function useShortcuts() {
	const overrides = useSyncExternalStore(subscribe, () => current);
	const platform = shortcutPlatform();
	return useMemo(
		() => ({
			overrides,
			platform,
			matches: (id: ShortcutAction, event: KeyStroke & { target?: EventTarget | null }) =>
				accepts(id, event, overrides, platform),
			local: (event: KeyStroke & { target?: EventTarget | null }) =>
				shortcutActions.some(
					(action) =>
						(action.scope === "global" || action.scope === "chat") &&
						accepts(action.id, event, overrides, platform, true),
				),
			text: (id: ShortcutAction) =>
				shortcutBindings(id, overrides)
					.map((key) => formatShortcut(key, platform))
					.join(" / "),
			aria: (id: ShortcutAction) =>
				shortcutBindings(id, overrides)
					.map((key) => formatShortcut(key, platform, true))
					.join(" ") || undefined,
			change(
				id: ShortcutAction,
				binding: string | null | undefined,
			): { kind: "valid"; persisted: boolean } | ShortcutProblem {
				const result = shortcutChange(id, binding, read(), platform);
				if (result.kind !== "valid") return result;
				const next = result.overrides[id];
				const persisted = persistPreference(prefix + id, next === undefined ? null : JSON.stringify(next));
				refresh();
				return { kind: "valid", persisted };
			},
			reset() {
				let persisted = true;
				for (const action of shortcutActions)
					if (!shortcutDefinition(action.id).fixed)
						persisted = persistPreference(prefix + action.id, null) && persisted;
				refresh();
				return persisted;
			},
		}),
		[overrides, platform],
	);
}
