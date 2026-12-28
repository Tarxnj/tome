import { createContext } from "react";
import type { Values } from "./expression.js";

// Streaming and saved replies remount the panel. Only retain values the reader changed.
export function createAnswerMemory() {
	const panels = new Map<string, { values?: Values; drafts: Map<string, string> }>();
	let focused: { key: string; index: number } | undefined;
	function edit(key: string) {
		const panel = panels.get(key) ?? { drafts: new Map<string, string>() };
		panels.delete(key);
		if (panels.size >= 128) {
			const oldest = panels.keys().next();
			if (!oldest.done) panels.delete(oldest.value);
		}
		panels.set(key, panel);
		return panel;
	}
	return {
		get: (key: string) => panels.get(key)?.values,
		getDraft: (key: string, id: string) => panels.get(key)?.drafts.get(id),
		saveDraft(key: string, id: string, text: string) {
			edit(key).drafts.set(id, text);
		},
		attach(key: string, panel: HTMLFieldSetElement, live: boolean) {
			if (focused?.key === key) {
				const control = panel.elements.item(focused.index);
				focused = undefined;
				if (control instanceof HTMLElement && document.activeElement === document.body)
					control.focus({ preventScroll: true });
			}
			if (!live) return;
			return () => {
				const active = document.activeElement;
				if (active && panel.contains(active)) focused = { key, index: Array.from(panel.elements).indexOf(active) };
			};
		},
		save(key: string, values: Values) {
			if (values.size) edit(key).values = values;
			else panels.delete(key);
		},
	};
}

export const AnswerMemory = createContext<ReturnType<typeof createAnswerMemory> | null>(null);
// The previous entry identifies the same turn even when older messages load.
export const AnswerTurn = createContext("");
export const AnswerPanelKey = createContext("");
