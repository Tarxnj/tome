import { isCommandTool, type TranscriptToolCall } from "@tome/shared";

type Arguments = TranscriptToolCall["arguments"];
type ToolDraft = TranscriptToolCall["draft"];

const excerptLength = 1024;

function excerpt(value: unknown) {
	if (typeof value !== "string") return;
	if (value.length <= excerptLength) return value;
	const start = value.length - excerptLength;
	return `…${value.slice(start + (/[\uDC00-\uDFFF]/.test(value[start] ?? "") ? 1 : 0))}`;
}

// Supply only the grammar at the cut. The omitted source and tag attributes stay off the wire.
function embeddedContext(path: unknown, text: unknown) {
	if (typeof text !== "string" || text.length <= excerptLength || typeof path !== "string" || !/\.html?$/i.test(path))
		return;
	const cut = text.length - excerptLength;
	let context: "style" | "script" | undefined;
	for (const tag of text.matchAll(/<(\/?)(style|script)(?=[\s>])/gi)) {
		if (tag.index >= cut) break;
		const [, end, element] = tag;
		const name = element?.toLowerCase();
		if (end && context === name) context = undefined;
		else if (!end && !context && (name === "style" || name === "script")) context = name;
	}
	return context;
}

// Only show the latest replacement. These are model suggestions, never a disk diff.
export function fileDraft(name: string, args: Arguments): ToolDraft {
	if (name === "write") {
		const after = excerpt(args.content);
		const afterContext = embeddedContext(args.path, args.content);
		return after ? { after, ...(afterContext && { afterContext }) } : undefined;
	}
	if (name !== "edit") return;
	const changes = args.edits;
	const item = Array.isArray(changes) ? changes.at(-1) : args;
	if (!item || typeof item !== "object") return;
	const oldText = "oldText" in item ? item.oldText : undefined;
	const newText = "newText" in item ? item.newText : undefined;
	const before = excerpt(oldText);
	const after = excerpt(newText);
	if (before === undefined && after === undefined) return;
	const beforeContext = embeddedContext(args.path, oldText);
	const afterContext = embeddedContext(args.path, newText);
	return {
		...(before !== undefined && { before }),
		...(after !== undefined && { after }),
		...(beforeContext && { beforeContext }),
		...(afterContext && { afterContext }),
		change: Array.isArray(changes) ? changes.length : 1,
	};
}

export function liveTarget(name: string, args: Arguments): Arguments {
	if (isCommandTool(name) && typeof args.command === "string") return { command: excerpt(args.command) };
	if (name !== "read" && name !== "write" && name !== "edit") return {};
	const path = typeof args.path === "string" ? excerpt(args.path) : undefined;
	return {
		...(path && { path }),
		...(name === "read" && Number.isSafeInteger(args.offset) && { offset: args.offset }),
		...(name === "read" && Number.isSafeInteger(args.limit) && { limit: args.limit }),
	};
}
