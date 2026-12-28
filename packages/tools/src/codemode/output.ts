import { errorMessage } from "@tome/agent";
import type { ImageContent, TextContent } from "@tome/ai";
import type { CodemodeOutputItem, CodemodeResult } from "@tome/codemode/portable";
import { fromBase64 } from "@tome/images";

type OutputContent = TextContent | ImageContent;
type OutputLimits = { readonly maxBytes: number; readonly maxLines: number };
export type OutputFile = (
	name: string,
	data: string | Uint8Array,
) => Promise<{ readonly kind: "saved"; readonly path: string } | { readonly kind: "failed"; readonly error: string }>;
export const DEFAULT_MAX_OUTPUT_TOKENS = 10_000;

function layout(output: readonly CodemodeOutputItem[]): OutputContent[] {
	const count = output.filter((item) => item.type === "text" && !item.console).length;
	const items: OutputContent[] = [];
	const logs: string[] = [];
	let index = 0;
	for (const item of output) {
		if (item.type === "image") items.push(item);
		else if (item.console) logs.push(item.text);
		else items.push({ type: "text", text: count > 1 ? `==> text ${++index}/${count} <==\n${item.text}` : item.text });
	}
	if (logs.length) items.push({ type: "text", text: `<console_output>\n${logs.join("\n")}\n</console_output>` });
	return items;
}

function mergeText(items: readonly OutputContent[]): OutputContent[] {
	const output: OutputContent[] = [];
	let text: string[] = [];
	let last = "";
	const flush = () => {
		if (text.length) output.push({ type: "text", text: text.join("") });
		text = [];
		last = "";
	};
	for (const item of items) {
		if (item.type === "image") {
			flush();
			output.push(item);
			continue;
		}
		if (last && !last.endsWith("\n")) {
			text.push("\n");
			last = "\n";
		}
		text.push(item.text);
		if (item.text !== "") last = item.text;
	}
	flush();
	return output;
}

async function bound(
	items: OutputContent[],
	maxTokens: number,
	limits: OutputLimits,
	write: OutputFile,
): Promise<{ items: OutputContent[]; fullOutputPath?: string }> {
	const texts = items.flatMap((item) => (item.type === "text" ? [item.text] : []));
	const combined = texts.join("\n");
	const chars = Math.max(0, Math.min(maxTokens * 4, Math.floor(limits.maxBytes / 4)));
	const halfLines = Math.max(1, Math.floor((limits.maxLines - 100) / 2));
	let lines = 1;
	for (let at = combined.indexOf("\n"); at >= 0; at = combined.indexOf("\n", at + 1)) lines++;
	if (combined.length <= chars && lines <= halfLines * 2) return { items };
	let headChars = Math.floor(chars / 2);
	let tailChars = chars - headChars;
	if (headChars > 0 && headChars < combined.length) {
		const code = combined.charCodeAt(headChars - 1);
		if (code >= 0xd800 && code <= 0xdbff) headChars--;
	}
	if (tailChars > 0 && tailChars < combined.length) {
		const code = combined.charCodeAt(combined.length - tailChars);
		if (code >= 0xdc00 && code <= 0xdfff) tailChars--;
	}
	const head = combined.slice(0, headChars).split("\n").slice(0, halfLines).join("\n");
	const tail = tailChars ? combined.slice(-tailChars).split("\n").slice(-halfLines).join("\n") : "";
	const omitted = combined.length - head.length - tail.length;
	let text = `Truncated output · ${lines} lines · ${Math.ceil(combined.length / 4)} estimated tokens\n\n${head}…about ${Math.ceil(omitted / 4)} tokens omitted…${tail}`;
	const saved = await write("output.txt", combined);
	text +=
		saved.kind === "saved"
			? `\n\n[Full output: ${saved.path} (read with offset/limit)]`
			: `\n\n[Could not save the full output: ${saved.error}]`;
	return {
		items: [{ type: "text", text }, ...items.filter((item) => item.type === "image")],
		...(saved.kind === "saved" ? { fullOutputPath: saved.path } : {}),
	};
}

async function imageFiles(items: OutputContent[], write: OutputFile): Promise<OutputContent[]> {
	const files = new Map<string, Promise<OutputContent[]>>();
	const extensions: Record<string, string> = {
		"image/png": ".png",
		"image/jpeg": ".jpg",
		"image/gif": ".gif",
		"image/webp": ".webp",
	};
	const save = async (image: ImageContent, index: number): Promise<OutputContent[]> => {
		let bytes: Uint8Array;
		try {
			bytes = fromBase64(image.data);
		} catch (error) {
			return [{ type: "text", text: `[Image (${image.mimeType}) could not be saved: ${errorMessage(error)}]` }];
		}
		const extension = Object.hasOwn(extensions, image.mimeType) ? extensions[image.mimeType] : ".bin";
		const result = await write(`image-${index}${extension}`, bytes);
		const kind = `${image.mimeType}, ${bytes.length} bytes`;
		const text =
			result.kind === "saved"
				? `[Image saved to ${result.path} (${kind})]`
				: `[Image (${kind}) could not be saved: ${result.error}]`;
		return [{ type: "text", text }, image];
	};
	return (
		await Promise.all(
			items.map(async (item): Promise<OutputContent[]> => {
				if (item.type === "text") return [item];
				const key = `${item.mimeType}:${item.data}`;
				let file = files.get(key);
				if (!file) {
					file = save(item, files.size + 1);
					files.set(key, file);
				}
				return file;
			}),
		)
	).flat();
}

function errorText(
	result: Extract<CodemodeResult, { ok: false }>,
	calls: readonly { name: string; status: string }[],
): string {
	const { error } = result;
	const message =
		error.kind === "script"
			? (error.stack ?? `${error.name ?? "Error"}: ${error.message}`)
			: `${error.kind === "timeout" ? "Script timed out" : error.kind === "aborted" ? "Script aborted" : "Script sandbox failed"}: ${error.message}`;
	return `${message}\n\n${calls.length ? `Tool calls made before the failure (they are not undone): ${calls.map((call) => `${call.name} (${call.status})`).join(", ")}` : "No tool calls were made."}`;
}

export async function formatResult(
	result: CodemodeResult,
	options: {
		readonly generatedImages: number;
		readonly wallMs: number;
		readonly maxOutputTokens: number;
		readonly calls: readonly { name: string; status: string }[];
		readonly limits: OutputLimits;
		readonly write: OutputFile;
	},
): Promise<{ content: OutputContent[]; fullOutputPath?: string }> {
	const output = [...result.output];
	if (result.ok && result.value !== undefined)
		output.push({
			type: "text",
			text: typeof result.value === "string" ? result.value : (JSON.stringify(result.value) ?? String(result.value)),
		});
	const items = layout(output);
	if (!result.ok) items.push({ type: "text", text: `Script error:\n${errorText(result, options.calls)}` });
	if (options.generatedImages > 0 && !items.some((item) => item.type === "image"))
		items.push({
			type: "text",
			text: `The script generated ${options.generatedImages} image${options.generatedImages === 1 ? "" : "s"} but displayed none. Call image(block) on each image in result.output.`,
		});
	const bounded = await bound(mergeText(items), options.maxOutputTokens, options.limits, options.write);
	return {
		content: [
			{
				type: "text",
				text: `${result.ok ? "Script completed" : "Script failed"}\nWall time ${(options.wallMs / 1000).toFixed(1)} seconds\nOutput:\n`,
			},
			...mergeText(await imageFiles(bounded.items, options.write)),
		],
		...(bounded.fullOutputPath === undefined ? {} : { fullOutputPath: bounded.fullOutputPath }),
	};
}
