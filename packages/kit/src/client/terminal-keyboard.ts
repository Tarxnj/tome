/** A Kitty keyboard report. Text belongs to a single press or repeat, even when it contains several code points. */
export interface TerminalKey {
	readonly name: string;
	readonly phase: "press" | "repeat" | "release";
	readonly text?: string;
	readonly codePoint?: number;
	readonly shifted?: number;
	readonly base?: number;
	readonly shift: boolean;
	readonly alt: boolean;
	readonly ctrl: boolean;
	readonly super: boolean;
	readonly hyper: boolean;
	readonly meta: boolean;
	readonly capsLock: boolean;
	readonly numLock: boolean;
}

const navigation: Readonly<Record<string, string>> = {
	A: "up",
	B: "down",
	C: "right",
	D: "left",
	E: "begin",
	F: "end",
	H: "home",
	P: "f1",
	Q: "f2",
	R: "f3",
	S: "f4",
};
const numbered: Readonly<Record<number, string>> = {
	1: "home",
	2: "insert",
	3: "delete",
	4: "end",
	5: "pageup",
	6: "pagedown",
	7: "home",
	8: "end",
	11: "f1",
	12: "f2",
	13: "f3",
	14: "f4",
	15: "f5",
	17: "f6",
	18: "f7",
	19: "f8",
	20: "f9",
	21: "f10",
	23: "f11",
	24: "f12",
	57427: "begin",
};
const special: Readonly<Record<number, string>> = {
	9: "tab",
	13: "enter",
	27: "escape",
	127: "backspace",
	57414: "enter",
	57417: "left",
	57418: "right",
	57419: "up",
	57420: "down",
	57421: "pageup",
	57422: "pagedown",
	57423: "home",
	57424: "end",
	57425: "insert",
	57426: "delete",
};
function scalar(value: number) {
	return value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff);
}
function printable(value: number) {
	return scalar(value) && value >= 32 && (value < 127 || value > 159);
}
function keyName(code: number, suffix: string) {
	if (suffix === "~") return numbered[code];
	if (suffix !== "u") return code === 1 ? navigation[suffix] : undefined;
	if (special[code]) return special[code];
	if (code >= 57376 && code <= 57398) return `f${code - 57363}`;
	if (code >= 57344 && code <= 63743) return `key-${code}`;
	if (code === 0) return "text";
	return printable(code) ? String.fromCodePoint(code) : undefined;
}

// A bound also limits how much of a fragmented sequence the input stream retains.
export const maxReportLength = 1024;

/** Decode a single extended keyboard report. Other sequences, including paste markers, return undefined. */
export function parseTerminalKey(sequence: string): TerminalKey | undefined {
	if (sequence.length > maxReportLength || !sequence.startsWith("\x1b[")) return;
	const match =
		/^(\d{1,7})(?::(\d{0,7})(?::(\d{1,7}))?)?(?:;(\d{0,3})(?::([123]))?(?:;(\d{1,7}(?::\d{1,7})*))?)?([A-Z~u])$/.exec(
			sequence.slice(2),
		);
	if (!match) return;
	const [, value, shifted, base, modifiers, action, points, suffix] = match;
	const code = Number(value);
	const bits = Number(modifiers || 1) - 1;
	if (!suffix || bits < 0 || bits > 255 || (shifted && !scalar(Number(shifted))) || (base && !scalar(Number(base))))
		return;
	const name = keyName(code, suffix);
	if (!name) return;
	const phase = action === "3" ? "release" : action === "2" ? "repeat" : "press";
	const shift = !!(bits & 1);
	const capsLock = !!(bits & 64);
	let text: string | undefined;
	if (points) {
		const values = points.split(":").map(Number);
		if (phase === "release" || !values.every(printable)) return;
		text = String.fromCodePoint(...values);
	} else if (name === "text") return;
	else if (
		phase !== "release" &&
		suffix === "u" &&
		!(bits & 62) &&
		printable(code) &&
		!(code >= 57344 && code <= 63743)
	) {
		if (shift && shifted && printable(Number(shifted))) text = String.fromCodePoint(Number(shifted));
		else text = shift !== capsLock ? name.toUpperCase() : name;
	}
	return {
		name,
		phase,
		shift,
		capsLock,
		alt: !!(bits & 2),
		ctrl: !!(bits & 4),
		super: !!(bits & 8),
		hyper: !!(bits & 16),
		meta: !!(bits & 32),
		numLock: !!(bits & 128),
		...(suffix === "u" && { codePoint: code }),
		...(shifted && { shifted: Number(shifted) }),
		...(base && { base: Number(base) }),
		...(text && { text }),
	};
}
