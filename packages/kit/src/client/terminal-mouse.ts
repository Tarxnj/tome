export type TerminalMouseEvent = {
	readonly column: number;
	readonly row: number;
	readonly shift: boolean;
	readonly alt: boolean;
	readonly ctrl: boolean;
} & (
	| { readonly kind: "wheel"; readonly direction: "up" | "down" }
	| { readonly kind: "press" | "release" | "move"; readonly button: "left" | "middle" | "right" | "none" }
);

/** Parse an SGR 1006 report into zero-based cell coordinates. Other input is not a mouse event. */
export function parseTerminalMouse(sequence: string): TerminalMouseEvent | undefined {
	if (!sequence.startsWith("\x1b[<")) return;
	const match = /^(\d{1,3});(\d{1,5});(\d{1,5})([Mm])$/.exec(sequence.slice(3));
	if (!match) return;
	const code = Number(match[1]),
		column = Number(match[2]) - 1,
		row = Number(match[3]) - 1;
	if (code > 127 || column < 0 || row < 0 || column >= 65536 || row >= 65536) return;
	const shared = { column, row, shift: !!(code & 4), alt: !!(code & 8), ctrl: !!(code & 16) };
	if (code & 64) return code & 2 ? undefined : { ...shared, kind: "wheel", direction: code & 1 ? "down" : "up" };
	const button = (["left", "middle", "right"] as const)[code & 3] ?? "none";
	return { ...shared, kind: code & 32 ? "move" : match[4] === "m" ? "release" : "press", button };
}
