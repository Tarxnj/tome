import { clipTerminal, plain, terminalWidth } from "./terminal-text.ts";
import type { TerminalScreen } from "./terminal-runner.ts";

export interface TerminalChoice {
	readonly id: string;
	readonly label: string;
	readonly hint?: string;
}
/** Each option has a stable unique ID. Escape calls choose with null. */
export interface TerminalPicker {
	readonly items: readonly TerminalChoice[];
	readonly empty: string;
	readonly filterable?: boolean;
	choose(id: string | null, signal: AbortSignal): Promise<void>;
}

/** Display a confirmation with cancellation selected first. Escape never confirms. */
export function terminalConfirm(options: {
	title: string;
	message: string;
	confirm: string;
	cancel: string;
	choose: (accepted: boolean, signal: AbortSignal) => Promise<void>;
}): TerminalScreen {
	return {
		title: options.title,
		lines: [options.message],
		status: "↑↓  Select    Enter  Confirm    Esc  Cancel",
		picker: {
			items: [
				{ id: "cancel", label: options.cancel },
				{ id: "confirm", label: options.confirm },
			],
			empty: "No match",
			filterable: false,
			choose: (id, signal) => options.choose(id === "confirm", signal),
		},
	};
}

export function visibleChoices(picker: TerminalPicker, filter: string) {
	const needle = picker.filterable === false ? "" : filter.trim().toLowerCase();
	return needle
		? picker.items.filter((item) => plain([item.label, item.hint, item.id].join(" ")).toLowerCase().includes(needle))
		: picker.items;
}

export function choiceRows(
	choices: readonly TerminalChoice[],
	empty: string,
	focus: string | undefined,
	height: number,
	width: number,
) {
	if (!height) return [];
	if (!choices.length) return [clipTerminal(empty, width)];
	const selected = Math.max(
		0,
		choices.findIndex((item) => item.id === focus),
	);
	const start = Math.max(0, Math.min(choices.length - height, selected - Math.floor(height / 2)));
	return choices.slice(start, start + height).map((item, i) => {
		const mark = selected === start + i ? "› " : "  ";
		const hint = item.hint ? `  ${plain(item.hint)}` : "";
		const gap = terminalWidth(hint);
		if (!gap || width < gap + 9) return clipTerminal(mark + item.label, width);
		const label = clipTerminal(mark + item.label, width - gap);
		return label + " ".repeat(width - gap - terminalWidth(label)) + hint;
	});
}
