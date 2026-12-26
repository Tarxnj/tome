import { defineTool } from "@tome/agent";
import type { FileError } from "@tome/environments";
import { type Static, Type } from "typebox";
import { applyEdits, generateDiffString, generateUnifiedPatch, stripBom } from "./edit-diff.ts";
import { requireEnv } from "./require-environment.ts";
import { withFileMutationQueue } from "./file-mutation-queue.ts";
import { displayToolPath } from "./tool-paths.ts";

const parameters = Type.Object({
	path: Type.String({ description: "File to change, relative to the workspace or absolute." }),
	edits: Type.Array(
		Type.Object({
			oldText: Type.String({
				description: "Copy a unique passage from the file, including spaces and line breaks.",
			}),
			newText: Type.String({ description: "Text to put in its place. Use an empty string to delete the passage." }),
		}),
		{
			description:
				"List disjoint changes against the same original contents. Combine adjacent or overlapping fixes.",
		},
	),
});
export type EditToolInput = Static<typeof parameters>;
export type EditToolDetails = { path: string; diff: string; patch: string; firstChangedLine?: number };

function singleEdit(value: unknown): boolean {
	return (
		value !== null &&
		typeof value === "object" &&
		!Array.isArray(value) &&
		typeof Reflect.get(value, "oldText") === "string" &&
		typeof Reflect.get(value, "newText") === "string"
	);
}
function prepareArguments(input: unknown): unknown {
	if (input === null || typeof input !== "object" || Array.isArray(input)) return input;
	const args: Record<string, unknown> = { ...input };
	if (typeof args.edits === "string") {
		try {
			args.edits = JSON.parse(args.edits);
		} catch (cause) {
			throw new Error("Invalid JSON in edits", { cause });
		}
	}
	if (singleEdit(args.edits)) args.edits = [args.edits];
	if (args.edits !== undefined && !Array.isArray(args.edits)) throw new Error("Expected an array of edits");
	if (typeof args.oldText === "string" && typeof args.newText === "string") {
		args.edits = [...(args.edits ?? []), { oldText: args.oldText, newText: args.newText }];
		delete args.oldText;
		delete args.newText;
	}
	return args;
}

export function createEditTool() {
	return defineTool<typeof parameters, EditToolDetails>({
		name: "edit",
		subject: ({ path }) => ({ path }),
		description:
			"Apply exact replacements to one file. Each oldText must occur once in the original. Use a single replacement for nearby changes and separate edits for distant ones. Keep unchanged context short.",
		parameters,
		prepareArguments,
		async execute({ path, edits }, api, context) {
			if (!Array.isArray(edits) || edits.length === 0)
				throw new Error("Edit tool input is invalid. edits must contain at least one replacement.");
			const env = requireEnv(api);
			const accessError = (error: FileError) =>
				new Error(`Could not edit file: ${path}. Error code: ${error.code}.`, { cause: error });
			const check = () => {
				if (context.abortSignal?.aborted) throw new Error("Operation aborted");
			};
			return withFileMutationQueue(
				env,
				path,
				async (absolute) => {
					const displayPath = await displayToolPath(env, absolute, context);
					check();
					const info = await env.fileInfo(absolute, context);
					if (!info.ok) throw accessError(info.error);
					if (info.value.kind !== "file" && info.value.kind !== "symlink")
						throw new Error(`Could not edit file: ${path}. Path is not a file.`);
					const read = await env.readBinaryFile(absolute, context);
					if (!read.ok) throw accessError(read.error);
					check();
					let source: string;
					try {
						source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(read.value);
					} catch (cause) {
						throw new Error(`Could not edit file: ${path}. Expected valid UTF-8 text.`, { cause });
					}
					const { bom, text } = stripBom(source);
					const newContent = applyEdits(text, edits, path);
					check();
					const written = await env.writeFile(absolute, bom + newContent, context);
					if (!written.ok) throw accessError(written.error);
					const { diff, firstChangedLine } = generateDiffString(text, newContent);
					return {
						output: [
							{
								type: "text",
								text: `Successfully replaced ${edits.length} ${edits.length === 1 ? "block" : "blocks"} in ${path}.`,
							},
						],
						details: {
							path: displayPath,
							diff,
							patch: generateUnifiedPatch(path, text, newContent),
							...(firstChangedLine === undefined ? {} : { firstChangedLine }),
						},
					};
				},
				context,
			);
		},
	});
}
