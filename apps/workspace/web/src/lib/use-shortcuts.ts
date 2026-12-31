import { useMemo, useSyncExternalStore } from "react";
import { observeShortcutEvents, shortcutEvents } from "./shortcut-events";
import { useManagedPolicy } from "./use-managed-policy";
import { readPreference, persistPreference } from "./device-preferences";
import {
	resolveShortcuts,
	previewShortcutImport,
	type ShortcutBinding,
	type ShortcutAction,
	type ShortcutOverrides,
	type ShortcutPlatform,
	type ShortcutProblem,
	formatShortcut,
	parseShortcutPreferences,
	shortcutActions,
	shortcutChange,
	shortcutDefinition,
} from "@tome/shared";

const prefix = "tome.shortcuts.v1.";
const listeners = new Set<() => void>();
let stopEvents: (() => void) | undefined;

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
		stopEvents = observeShortcutEvents();
		window.addEventListener("storage", storage);
		window.addEventListener("pageshow", refresh);
		refresh();
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (!listeners.size) {
			stopEvents?.();
			window.removeEventListener("storage", storage);
			window.removeEventListener("pageshow", refresh);
		}
	};
}

function shortcutPlatform(): ShortcutPlatform {
	return /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "mac" : "other";
}

export function useShortcuts() {
	const personal = useSyncExternalStore(subscribe, () => current);
	const { policy } = useManagedPolicy();
	const managed = policy?.shortcuts;
	const platform = shortcutPlatform();
	return useMemo(() => {
		const { overrides, fields, active } = resolveShortcuts({ ...managed, personal }, platform);
		const editable = shortcutActions.filter((a) => !shortcutDefinition(a.id).fixed && !fields[a.id]?.locked);
		const portable: ShortcutOverrides = {};
		for (const { id } of editable) {
			const value = personal[id];
			if (value !== undefined) portable[id] = value;
		}
		function apply(bindings: ShortcutOverrides, replace = true) {
			let persisted = true;
			for (const { id } of editable) {
				const value = bindings[id];
				if (!replace && value === undefined) continue;
				persisted = persistPreference(prefix + id, value === undefined ? null : JSON.stringify(value)) && persisted;
			}
			refresh();
			return persisted;
		}
		function preview(id: ShortcutAction, binding: ShortcutBinding | undefined, current = personal) {
			if (fields[id]?.locked) return { kind: "invalid" } as const;
			const base: ShortcutOverrides = { ...managed?.installation, ...managed?.defaults };
			const candidate = { ...base, ...current, ...managed?.locks };
			return shortcutChange(id, binding === undefined ? base[id] : binding, candidate, platform);
		}
		function reviewImport(file: unknown, skip: ReadonlySet<string>, original = personal) {
			const plan = previewShortcutImport(file, { ...managed, personal: original }, skip);
			const canApply = plan.replace || Object.keys(plan.changes).length > 0;
			return {
				...plan,
				canApply,
				apply() {
					if (!canApply || JSON.stringify(original) !== JSON.stringify(read())) {
						refresh();
						return undefined;
					}
					return apply(plan.changes, plan.replace);
				},
			};
		}
		const events = shortcutEvents(active, platform, managed?.locks);
		return {
			personal,
			overrides,
			fields,
			portable,
			administrator: policy?.label,
			platform,
			bindings: events.bindings,
			preview,
			matches: events.matches,
			local: events.local,
			text: (id: ShortcutAction) =>
				events
					.bindings(id)
					.map((key) => formatShortcut(key, platform))
					.join(" / "),
			aria: (id: ShortcutAction) =>
				events
					.bindings(id)
					.map((key) => formatShortcut(key, platform, true))
					.filter(Boolean)
					.join(" ") || undefined,
			hint(id: ShortcutAction) {
				const [first, ...others] = events.bindings(id);
				if (!first) return "";
				const label = formatShortcut(first, platform).replaceAll(" + ", "+");
				return others.length ? `${label} +${others.length}` : label;
			},
			change(
				id: ShortcutAction,
				binding: ShortcutBinding | undefined,
			): { kind: "valid"; persisted: boolean } | ShortcutProblem {
				const result = preview(id, binding, read());
				if (result.kind !== "valid") return result;
				const next = binding === undefined ? undefined : result.overrides[id];
				const persisted = persistPreference(prefix + id, next === undefined ? null : JSON.stringify(next));
				refresh();
				return { kind: "valid", persisted };
			},
			reviewImport,
			reset: () => apply({}),
		};
	}, [managed, policy?.label, personal, platform]);
}
