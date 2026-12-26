import { createContext } from "react";
import type { Values } from "./expression.js";

// Streaming and saved replies remount the panel. Only retain values the reader changed.
export function createAnswerMemory() {
	const edits = new Map<string, Values>();
	let focused: { key: string; index: number } | undefined;
	return {
		get: (key: string) => edits.get(key),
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
			edits.delete(key);
			if (!values.size) return;
			if (edits.size >= 128) {
				const oldest = edits.keys().next();
				if (!oldest.done) edits.delete(oldest.value);
			}
			edits.set(key, values);
		},
	};
}

export const AnswerMemory = createContext<ReturnType<typeof createAnswerMemory> | null>(null);
// The previous entry identifies the same turn even when older messages load.
export const AnswerTurn = createContext("");
