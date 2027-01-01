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

type Selection = { readonly start: number; readonly text: string };
interface PromptWord {
	value: string;
	canAssign: boolean;
	parts: { index: number; offset: number }[];
}

function promptWords(input: string, literals: readonly Selection[], syntax: "named" | "positional") {
	if (input.length > inputLimit)
		throw new PromptTemplateError("limit-exceeded", "Use up to 16,384 argument characters.");
	const words: PromptWord[] = [];
	const strict = syntax === "named";
	let selection = 0;
	let current: PromptWord | undefined;
	let quote: string | undefined;
	function finishWord() {
		if (!current) return;
		if (words.length >= 64) throw new PromptTemplateError("limit-exceeded", "Use up to 64 prompt arguments.");
		words.push(current);
		current = undefined;
	}
	function closesAfter(opening: number) {
		let part = selection;
		for (let i = opening + 1; i < input.length; i++) {
			const literal = literals[part];
			if (literal?.start === i) {
				i += literal.text.length - 1;
				part++;
			} else if (input[i] === input[opening]) return true;
			else if (input[i] === "\\" && input[i + 1] === input[opening] && literal?.start !== i + 1) i++;
		}
		return false;
	}
	const invalid = () => new PromptTemplateError("invalid-arguments", "Check the selected text in the arguments.");
	for (let index = 0; index < input.length; index++) {
		const literal = literals[selection];
		const char = input.charAt(index);
		if (!quote && literal?.start !== index && /\s/u.test(char)) {
			finishWord();
			continue;
		}
		const first = !current;
		current ??= { value: "", canAssign: true, parts: [] };
		if (literal?.start === index) {
			if (!literal.text || !input.startsWith(literal.text, index)) throw invalid();
			current.parts.push({ index: selection++, offset: current.value.length });
			current.canAssign &&= current.value.includes("=");
			current.value += literal.text;
			index += literal.text.length - 1;
		} else if (
			char === "\\" &&
			(strict ? quote !== "'" : quote && input[index + 1] === quote && literal?.start !== index + 1)
		) {
			if (literal?.start === index + 1) continue;
			const next = input[++index];
			if (next === undefined) throw new PromptTemplateError("invalid-arguments", "Finish the escaped argument.");
			current.value += next;
		} else if (quote) {
			if (char === quote) quote = undefined;
			else current.value += char;
		} else if (
			(char === '"' || char === "'") &&
			(strict ? char === '"' || first || current.value.endsWith("=") : first && closesAfter(index))
		) {
			quote = char;
		} else current.value += char;
	}
	if (quote) throw new PromptTemplateError("invalid-arguments", "Close the quoted argument.");
	if (selection !== literals.length) throw invalid();
	finishWord();
	return words;
}

/**
 * Split a slash command's arguments. Quotes group words and a backslash quotes one character.
 * Pass literal selections in text order with their UTF-16 offsets to keep each intact within a value.
 */
export function parsePromptArguments(input: string, literals: readonly Selection[] = []): PromptArguments {
	const positional: string[] = [];
	const named: Record<string, string> = Object.create(null);
	const order: string[] = [];
	let interleaved = false;
	const selected: Record<string, string> = Object.create(null);
	for (const { value, canAssign, parts } of promptWords(input, literals, "named")) {
		const assignment = canAssign ? /^(?:--)?([a-zA-Z][a-zA-Z0-9_-]{0,63})=([\s\S]*)$/.exec(value) : null;
		if (assignment?.[1] !== undefined && assignment[2] !== undefined) {
			const key = assignment[1];
			if (Object.hasOwn(named, key)) throw new PromptTemplateError("invalid-arguments", `Supply ${key} once.`, key);
			named[key] = assignment[2];
		} else {
			interleaved ||= order.length > positional.length;
			positional.push(value);
		}
		const parameter = assignment?.[1] ?? String(positional.length);
		order.push(parameter);
		const label = parts[0] && literals[parts[0].index];
		if (label) selected[parameter] = label.text;
	}
	return { positional, named, ...(interleaved ? { order } : {}), ...(literals.length && { selected }) };
}

function checkTemplate(template: string) {
	if (template.length > inputLimit)
		throw new PromptTemplateError("limit-exceeded", "Use a template up to 16,384 characters.");
}

/** Expand dollar parameters once. Keep unreferenced values on their own line and report each selection's first UTF-16 offset. */
export function expandPositionalPrompt(template: string, input: string, literals: readonly Selection[] = []) {
	checkTemplate(template);
	const words = promptWords(input, literals, "positional");
	const positions: number[] = [];
	const unused = new Set(words);
	let text = "";
	function append(value: string) {
		if (text.length + value.length > outputLimit)
			throw new PromptTemplateError("limit-exceeded", "The rendered prompt exceeds 32,768 characters.");
		text += value;
	}
	function insert(values: readonly PromptWord[], fallback?: string) {
		const empty = values.length === 0 || (values.length === 1 && !values[0]?.value);
		if (fallback !== undefined && empty) {
			if (values[0]) unused.delete(values[0]);
			append(fallback);
			return;
		}
		for (const [i, word] of values.entries()) {
			if (i) append(" ");
			if (unused.delete(word)) {
				for (const part of word.parts) positions[part.index] = text.length + part.offset;
			}
			append(word.value);
		}
	}
	const marker = /\$(?:(@|\d+|ARGUMENTS)|\{(?:(@|\d+|ARGUMENTS):-([^}]*)|@:(\d+)(?::(\d+))?)\})/g;
	let cursor = 0;
	for (const token of template.matchAll(marker)) {
		append(template.slice(cursor, token.index));
		cursor = token.index + token[0].length;
		const [, direct, target, fallback, offset, length] = token;
		if (offset !== undefined) {
			const start = Math.max(0, Number(offset) - 1);
			insert(words.slice(start, length === undefined ? undefined : start + Number(length)));
		} else {
			const key = direct ?? target;
			const single = words[Number(key) - 1];
			insert(key === "@" || key === "ARGUMENTS" ? words : single ? [single] : [], fallback);
		}
	}
	append(template.slice(cursor));
	if (unused.size) {
		append("\n");
		insert([...unused]);
	}
	return { text, positions };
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
	checkTemplate(template);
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
