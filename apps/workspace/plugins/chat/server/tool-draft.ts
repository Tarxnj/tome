import type { TranscriptToolCall } from "@tome/shared";

type Arguments = TranscriptToolCall["arguments"];
type ToolDraft = TranscriptToolCall["draft"];

function excerpt(value: unknown) {
	if (typeof value !== "string") return;
	if (value.length <= 1024) return value;
	const start = value.length - 1024;
	return `…${value.slice(start + (/[\uDC00-\uDFFF]/.test(value[start] ?? "") ? 1 : 0))}`;
}

// Only show the latest replacement. These are model suggestions, never a disk diff.
export function fileDraft(name: string, args: Arguments): ToolDraft {
	if (name === "write") {
		const after = excerpt(args.content);
		return after ? { after } : undefined;
	}
	if (name !== "edit") return;
	const changes = args.edits;
	const item = Array.isArray(changes) ? changes.at(-1) : args;
	if (!item || typeof item !== "object") return;
	const before = excerpt("oldText" in item ? item.oldText : undefined);
	const after = excerpt("newText" in item ? item.newText : undefined);
	if (before === undefined && after === undefined) return;
	return {
		...(before !== undefined && { before }),
		...(after !== undefined && { after }),
		change: Array.isArray(changes) ? changes.length : 1,
	};
}

export function liveTarget(name: string, args: Arguments): Arguments {
	if (name === "bash" && typeof args.command === "string") return { command: excerpt(args.command) };
	if (name !== "read" && name !== "write" && name !== "edit") return {};
	const path = typeof args.path === "string" ? excerpt(args.path) : undefined;
	return {
		...(path && { path }),
		...(name === "read" && Number.isSafeInteger(args.offset) && { offset: args.offset }),
		...(name === "read" && Number.isSafeInteger(args.limit) && { limit: args.limit }),
	};
}
