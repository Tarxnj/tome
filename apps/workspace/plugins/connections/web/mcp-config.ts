import { isMcpVariableName } from "@tome/shared";

export function parseArguments(raw: string): string[] {
	const args: string[] = [];
	let current = "";
	let quoted = false;
	let quote: '"' | "'" | null = null;
	let escaped = false;
	for (const ch of raw) {
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (ch === "\\" && quote !== "'") {
			escaped = true;
			continue;
		}
		if (quote) {
			if (ch === quote) quote = null;
			else current += ch;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			quoted = true;
			continue;
		}
		if (/\s/.test(ch)) {
			if (quoted || current.length > 0) {
				args.push(current);
				current = "";
				quoted = false;
			}
			continue;
		}
		current += ch;
	}
	if (quote) throw new Error("Unclosed quote in command arguments.");
	if (escaped) current += "\\";
	if (quoted || current.length > 0) args.push(current);
	return args;
}

export function formatArguments(values: string[]) {
	return values
		.map((value) => (value && !/[\s"'\\]/.test(value) ? value : `"${value.replace(/["\\]/g, "\\$&")}"`))
		.join(" ");
}

export function parseEnvironment(text: string) {
	const values: Record<string, string> = {};
	for (const line of text.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const i = line.indexOf("=");
		const key = i > 0 ? line.slice(0, i).trim() : "";
		if (!isMcpVariableName(key) || Object.hasOwn(values, key))
			throw new Error("Enter each environment variable once as NAME=value.");
		values[key] = line.slice(i + 1);
	}
	return values;
}
