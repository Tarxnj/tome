/** Arguments supplied by an application. Values never come from the environment. */
export interface PromptArguments {
	readonly positional: readonly string[];
	/** Keys start with an ASCII letter and contain up to 64 letters, digits, underscores or hyphens. */
	readonly named: Readonly<Record<string, string>>;
	/** Input order when named values precede positional arguments. List each one-based position and name exactly once. */
	readonly order?: readonly string[];
	/** Parameters with selected text must be used when rendering. */
	readonly selected?: Readonly<Record<string, string>>;
}

export class PromptTemplateError extends Error {
	readonly code: "invalid-arguments" | "invalid-template" | "missing-argument" | "limit-exceeded";
	readonly parameter: string | undefined;
	constructor(code: PromptTemplateError["code"], message: string, parameter?: string) {
		super(message);
		this.name = "PromptTemplateError";
		this.code = code;
		this.parameter = parameter;
	}
}

const inputLimit = 16_384;
const outputLimit = 32_768;
const name = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;

/**
 * Split a slash command's arguments. Quotes group words and a backslash quotes one character.
 * Pass literal selections in text order with their UTF-16 offsets to keep each intact within a value.
 */
export function parsePromptArguments(
	input: string,
	literals: readonly { readonly start: number; readonly text: string }[] = [],
): PromptArguments {
	if (input.length > inputLimit)
		throw new PromptTemplateError("limit-exceeded", "Use up to 16,384 argument characters.");
	const positional: string[] = [];
	const named: Record<string, string> = Object.create(null);
	const order: string[] = [];
	let interleaved = false;
	let selection = 0;
	const selected: Record<string, string> = Object.create(null);
	let label: string | undefined;
	let canAssign = true;
	let word = "";
	let started = false;
	let quote: "'" | '"' | undefined;
	function finishWord() {
		if (!started) return;
		if (order.length >= 64) throw new PromptTemplateError("limit-exceeded", "Use up to 64 prompt arguments.");
		const assignment = canAssign ? /^(?:--)?([a-zA-Z][a-zA-Z0-9_-]{0,63})=([\s\S]*)$/.exec(word) : null;
		if (assignment?.[1] !== undefined && assignment[2] !== undefined) {
			const key = assignment[1];
			if (Object.hasOwn(named, key)) throw new PromptTemplateError("invalid-arguments", `Supply ${key} once.`, key);
			named[key] = assignment[2];
		} else {
			interleaved ||= order.length > positional.length;
			positional.push(word);
		}
		const parameter = assignment?.[1] ?? String(positional.length);
		order.push(parameter);
		if (label) selected[parameter] = label;
		label = undefined;
		word = "";
		started = false;
		canAssign = true;
	}
	const invalid = () => new PromptTemplateError("invalid-arguments", "Check the selected text in the arguments.");
	for (let index = 0; index < input.length; index++) {
		const literal = literals[selection];
		const char = input[index];
		if (literal?.start === index) {
			if (!literal.text || !input.startsWith(literal.text, index)) throw invalid();
			label ??= literal.text;
			canAssign &&= word.includes("=");
			word += literal.text;
			started = true;
			index += literal.text.length - 1;
			selection++;
		} else if (char === "\\" && quote !== "'") {
			if (literal?.start === index + 1) continue;
			const next = input[++index];
			if (next === undefined) throw new PromptTemplateError("invalid-arguments", "Finish the escaped argument.");
			word += next;
			started = true;
		} else if (quote) {
			if (char === quote) quote = undefined;
			else word += char;
		} else if (char === '"' || (char === "'" && (!started || word.endsWith("=")))) {
			quote = char;
			started = true;
		} else if (char !== undefined && /\s/u.test(char)) {
			finishWord();
		} else {
			word += char;
			started = true;
		}
	}
	if (quote) throw new PromptTemplateError("invalid-arguments", "Close the quoted argument.");
	if (selection !== literals.length) throw invalid();
	finishWord();
	return { positional, named, ...(interleaved ? { order } : {}), ...(selection && { selected }) };
}

/**
 * Render {{1}}, {{name}}, {{name|default}}, {{*}}, and inclusive {{2..4}} slices.
 * Prefix an opening marker with a backslash to keep it literal. Substitution is one pass.
 */
export function renderPromptTemplate(template: string, input: string | PromptArguments): string {
	return previewPromptTemplate(template, input).text;
}

export type UnusedPromptArgument =
	| { readonly kind: "positional"; readonly index: number; readonly value: string }
	| { readonly kind: "named"; readonly name: string; readonly value: string };

/** Report unused arguments in input order. Selected parameters must occur in the template itself. */
export function previewPromptTemplate(
	template: string,
	input: string | PromptArguments,
	extras: "omit" | "include" = "omit",
): { text: string; unused: UnusedPromptArgument[] } {
	if (template.length > inputLimit)
		throw new PromptTemplateError("limit-exceeded", "Use a template up to 16,384 characters.");
	const args = typeof input === "string" ? parsePromptArguments(input) : input;
	const used = new Set<string>();
	function slice(first: number, last: number) {
		for (let index = first; index <= Math.min(last, args.positional.length); index++) used.add(String(index));
		return args.positional.slice(first - 1, last).join(" ");
	}
	let output = "";
	for (let cursor = 0; cursor < template.length; ) {
		const opening = template.indexOf("{{", cursor);
		if (opening < 0) {
			output += template.slice(cursor);
			break;
		}
		if (opening > cursor && template[opening - 1] === "\\") {
			output += `${template.slice(cursor, opening - 1)}{{`;
			cursor = opening + 2;
			continue;
		}
		output += template.slice(cursor, opening);
		const closing = template.indexOf("}}", opening + 2);
		if (closing < 0) throw new PromptTemplateError("invalid-template", "Close the prompt parameter with }}.");
		const expression = template.slice(opening + 2, closing);
		const divider = expression.indexOf("|");
		const key = (divider < 0 ? expression : expression.slice(0, divider)).trim();
		const fallback = divider < 0 ? undefined : expression.slice(divider + 1);
		let value: string | undefined;
		used.add(key);
		if (key === "*") value = slice(1, args.positional.length);
		else if (/^[1-9]\d{0,2}$/.test(key)) value = args.positional[Number(key) - 1];
		else if (/^[1-9]\d{0,2}\.\.(?:[1-9]\d{0,2})?$/.test(key)) {
			const [first, last] = key.split("..");
			const start = Number(first);
			const end = last ? Number(last) : args.positional.length;
			if (last && end < start)
				throw new PromptTemplateError("invalid-template", `Invalid argument range ${key}.`, key);
			if (start <= args.positional.length) value = slice(start, end);
		} else if (name.test(key)) value = Object.hasOwn(args.named, key) ? args.named[key] : undefined;
		else throw new PromptTemplateError("invalid-template", `Invalid prompt parameter ${JSON.stringify(key)}.`, key);
		value ??= fallback;
		if (value === undefined)
			throw new PromptTemplateError("missing-argument", `Supply the prompt parameter ${key}.`, key);
		output += value;
		if (output.length > outputLimit)
			throw new PromptTemplateError("limit-exceeded", "The rendered prompt exceeds 32,768 characters.");
		cursor = closing + 2;
	}
	for (const [key, label] of Object.entries(args.selected ?? {})) {
		if (!used.has(key))
			throw new PromptTemplateError(
				"invalid-arguments",
				`This template omits “${label}”. Include parameter ${key} or remove the selection.`,
				key,
			);
	}
	const unused: UnusedPromptArgument[] = [];
	const supplied = new Map(args.positional.map((value, i) => [String(i + 1), value]));
	for (const [key, value] of Object.entries(args.named)) {
		if (!name.test(key)) throw new PromptTemplateError("invalid-arguments", "Invalid prompt argument name.", key);
		supplied.set(key, value);
	}
	const invalidOrder = () =>
		new PromptTemplateError("invalid-arguments", "List each argument once in the input order.");
	for (const key of args.order ?? supplied.keys()) {
		const value = supplied.get(key);
		if (value === undefined) throw invalidOrder();
		supplied.delete(key);
		if (used.has(key)) continue;
		const index = Object.hasOwn(args.named, key) ? 0 : Number(key);
		unused.push(index ? { kind: "positional", index, value } : { kind: "named", name: key, value });
		if (extras === "include") output += (output ? " " : "") + (index ? value || '""' : `${key}=${value}`);
	}
	if (supplied.size) throw invalidOrder();
	if (output.length > outputLimit)
		throw new PromptTemplateError("limit-exceeded", "The rendered prompt exceeds 32,768 characters.");
	return { text: output, unused };
}
