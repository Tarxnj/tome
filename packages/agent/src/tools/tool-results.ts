import type { ImageContent, TextContent, ToolCall, ToolResultMessage } from "@tome/ai";
import type { Context } from "@tome/kit/context";
import { copyJson, type JsonValue } from "@tome/kit/json";
import {
	boundOutput,
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_LINES,
	type BoundedOutput,
	type OutputLimits,
} from "@tome/kit/output";
import type { ExecutionEnv } from "@tome/environments";
import { Compile } from "typebox/compile";
import { toolExtension } from "../agents/resolve-agent.ts";
import type { ResolvedAgent } from "../extensions/agent-extension.ts";
import type { EntryRecord } from "../conversations/conversation-records.ts";
import { readToolRecord, assertToolControl } from "./tool-receipts.ts";
import type { ExecToolResult } from "../execution/workflow-steps.ts";
import { ToolResultEntry } from "../conversations/entries.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { ToolDiagnostic, ToolExecutionResult, ToolHookCall, ToolRegistration } from "./tool-execution.ts";
import { runEachHook, type ActivityHost } from "../runtime/activity-host.ts";

type ToolContent = ToolResultMessage["content"];

const structuredValidators = new WeakMap<object, ReturnType<typeof Compile>>();

export function runtimeToolError(code: string, message: string): ToolExecutionResult {
	return {
		output: [],
		isError: true,
		diagnostics: [{ severity: "error", code, message }],
	};
}

export async function buildInterruptedToolResult(
	host: ActivityHost,
	conversationId: ConversationId,
	runId: string,
	progressKey: string,
	toolName: string,
	context: Context,
	options?: { readonly code?: string; readonly baseMessage?: string; readonly retain?: "head" | "tail" },
): Promise<ToolExecutionResult> {
	const code = options?.code ?? "interrupted";
	const baseMessage =
		options?.baseMessage ??
		`Tool ${toolName} was interrupted during a previous attempt and may have partially or fully executed. Verify the outcome before retrying`;
	const saved = await host.store.getProgress?.(conversationId, runId, progressKey, context);
	if (saved?.payload.kind !== "tool") {
		return runtimeToolError(code, baseMessage);
	}
	const partial = saved.payload;
	const hasPartialOutput = partial.output.length > 0;
	const diagnostics: ToolDiagnostic[] = [...(partial.diagnostics ?? [])];
	if (partial.droppedBytes > 0 || partial.droppedLines > 0) {
		diagnostics.push(truncationDiagnostic(partial, options?.retain));
	}
	diagnostics.push({
		severity: "error",
		code,
		message: hasPartialOutput
			? `${baseMessage}. The partial output before interruption is included above.`
			: baseMessage,
	});
	const details: JsonValue | undefined =
		hasPartialOutput || partial.details !== undefined
			? {
					interrupted: true,
					partialOutput: partial.output,
					droppedBytes: partial.droppedBytes,
					droppedLines: partial.droppedLines,
					...(partial.details === undefined ? {} : { toolDetails: copyJson(partial.details) }),
				}
			: undefined;
	return {
		output: hasPartialOutput ? [{ type: "text", text: partial.output }] : [],
		isError: true,
		...(details === undefined ? {} : { details }),
		diagnostics,
	};
}

export function resolveOutputLimits(tool: ToolRegistration | undefined): OutputLimits {
	return {
		maxBytes: tool?.outputLimits?.maxBytes ?? DEFAULT_MAX_BYTES,
		maxLines: tool?.outputLimits?.maxLines ?? DEFAULT_MAX_LINES,
		retain: tool?.outputLimits?.retain ?? "head",
	};
}

export function truncationDiagnostic(
	counts: { readonly droppedBytes: number; readonly droppedLines: number },
	retain?: "head" | "tail",
): ToolDiagnostic {
	const where = retain === undefined ? "" : ` to its ${retain === "head" ? "beginning" : "end"}`;
	return {
		severity: "warn",
		code: "truncated",
		message: `Output truncated${where}: ${counts.droppedLines} lines, ${counts.droppedBytes} bytes dropped`,
	};
}

export function boundContent(
	content: ToolContent,
	limits: OutputLimits,
): { readonly content: ToolContent; readonly droppedBytes: number; readonly droppedLines: number } {
	const texts = content.filter((item): item is TextContent => item.type === "text");
	const text = texts.map((item) => item.text).join("");
	const bounded = boundOutput(text, limits);
	if (bounded.droppedBytes === 0 && bounded.droppedLines === 0) {
		return { content, droppedBytes: 0, droppedLines: 0 };
	}
	// Slice the retained text back into its original positions around images.
	const first = limits.retain === "head" ? 0 : text.length - bounded.text.length;
	let offset = -first;
	const result: (TextContent | ImageContent)[] = [];
	for (const item of content) {
		if (item.type !== "text") {
			result.push(item);
			continue;
		}
		const start = Math.max(0, offset);
		offset += item.text.length;
		if (offset > start && start < bounded.text.length)
			result.push({ ...item, text: bounded.text.slice(start, offset) });
	}
	return { content: result, droppedBytes: bounded.droppedBytes, droppedLines: bounded.droppedLines };
}

function outputValue(content: ToolContent): string | ImageContent | ToolContent {
	if (!content.length) return "";
	const [first] = content;
	if (content.length !== 1 || !first) return content;
	return first.type === "text" ? first.text : first;
}

function structuredOutputError(tool: ToolRegistration, result: ToolExecutionResult): string | undefined {
	const schema = tool.structuredOutputSchema;
	const output = result.structuredOutput;
	if (schema === undefined) {
		return output === undefined
			? undefined
			: `Tool ${tool.name} returned structuredOutput but declares no structuredOutputSchema`;
	}
	if (output === undefined) {
		return result.isError === true ? undefined : `Tool ${tool.name} returned no structuredOutput`;
	}
	let validator = structuredValidators.get(schema);
	if (validator === undefined) {
		validator = Compile(schema);
		structuredValidators.set(schema, validator);
	}
	if (validator.Check(output)) return undefined;
	const first = validator.Errors(output)[0];
	const path =
		first?.instancePath
			.slice(1)
			.split("/")
			.map((part) => part.replace(/~[01]/g, (token) => (token === "~1" ? "/" : "~")))
			.join(".") || "root";
	return `Tool ${tool.name} returned structuredOutput that does not match its schema: ${path}: ${first?.message ?? "invalid"}`;
}

function formatToolResultContent(output: ToolContent | undefined, diagnostics: readonly ToolDiagnostic[]): ToolContent {
	const content: (TextContent | ImageContent)[] = [...(output ?? [])];
	if (diagnostics.length > 0) {
		content.push({
			type: "text",
			text: `<runtime>\n${diagnostics.map((item) => `[${item.severity}] ${item.message}`).join("\n")}\n</runtime>`,
		});
	}
	return content;
}

export async function prepareToolResult(params: {
	readonly host: ActivityHost;
	readonly agent: ResolvedAgent;
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly signal: AbortSignal;
	readonly env: ExecutionEnv | undefined;
	readonly call: ToolHookCall;
	readonly tool: ToolRegistration | undefined;
	readonly result: ToolExecutionResult;
	readonly retained?: BoundedOutput;
	readonly reportedDiagnostics?: readonly ToolDiagnostic[];
	readonly reportedDetails?: JsonValue;
	readonly nested: boolean;
	readonly skipAfterTool?: boolean;
	readonly context: Context;
}): Promise<ToolExecutionResult & { readonly diagnostics: readonly ToolDiagnostic[] }> {
	const {
		host,
		conversationId,
		runId,
		signal,
		env,
		call,
		tool,
		result,
		retained,
		reportedDiagnostics = [],
		reportedDetails,
		nested,
		context,
	} = params;
	const limits = resolveOutputLimits(tool);
	const useRetained = result.output === undefined && retained !== undefined;
	const initialOutput: ToolContent = useRetained
		? retained.text === ""
			? []
			: [{ type: "text", text: retained.text }]
		: (result.output ?? []);
	let final: ToolExecutionResult = {
		...result,
		output: initialOutput,
		...(result.details === undefined && reportedDetails !== undefined ? { details: reportedDetails } : {}),
		diagnostics: [...reportedDiagnostics, ...(result.diagnostics ?? [])],
	};

	if (!params.skipAfterTool) {
		const agent = await host.resolveAgent(conversationId, context);
		const hookApi = host.makeHookApi(conversationId, runId, signal, env);
		await runEachHook(
			agent,
			"afterTool",
			async (hook) => {
				const next = await hook(call, final, hookApi, context);
				if (next !== undefined) final = next;
			},
			host,
			signal,
			context,
		);
	}

	const extras: ToolDiagnostic[] = [];
	if (useRetained && (retained.droppedBytes > 0 || retained.droppedLines > 0) && final.output === initialOutput) {
		extras.push(truncationDiagnostic(retained, limits.retain));
	}
	const bounded = boundContent(final.output ?? [], limits);
	if (bounded.droppedBytes > 0 || bounded.droppedLines > 0) {
		extras.push(truncationDiagnostic(bounded, limits.retain));
	}

	if (tool !== undefined) {
		const broken = structuredOutputError(tool, final);
		if (broken !== undefined) {
			const { structuredOutput: _, ...rest } = final;
			if (nested) {
				final = { ...rest, isError: true };
				extras.push({ severity: "error", code: "invalid_structured_output", message: broken });
			} else {
				final = rest;
				const extName = toolExtension(params.agent, tool.name);
				host.report(
					new Error(broken),
					{ kind: "extension_error", ...(extName === undefined ? {} : { extension: extName }) },
					context,
				);
			}
		}
	}

	const mergedDiagnostics = [...(final.diagnostics ?? []), ...extras];
	if (nested) {
		if (tool?.structuredOutputSchema === undefined) {
			if (tool !== undefined || final.isError !== true) {
				final = {
					...final,
					structuredOutput: copyJson(outputValue(bounded.content), { omitUndefinedProperties: true }),
				};
			}
		} else if (
			final.isError === true &&
			final.structuredOutput === undefined &&
			!mergedDiagnostics.some((item) => item.severity === "error")
		) {
			const text = bounded.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n");
			if (text !== "") mergedDiagnostics.push({ severity: "error", code: "tool_error", message: text });
		}
	}

	return {
		...final,
		output: bounded.content,
		diagnostics: mergedDiagnostics,
	};
}

export async function commitToolResultEntry(
	host: ActivityHost,
	conversationId: ConversationId,
	call: ToolCall,
	result: ToolExecutionResult,
	idempotencyKey: string,
	context: Context,
	options?: {
		readonly doneMemoScopeKey?: string;
		readonly durationMs?: number;
		readonly execution?: { readonly assistantEntryId: EntryId; readonly runId: string };
	},
): Promise<Extract<ExecToolResult, { kind: "done" }>> {
	const now = host.now();
	const diagnostics = [...(result.diagnostics ?? [])];
	const message: ToolResultMessage = {
		role: "toolResult",
		toolCallId: call.id,
		toolName: call.name,
		content: formatToolResultContent(result.output, diagnostics),
		isError: result.isError === true,
		...(result.details === undefined ? {} : { details: copyJson(result.details) }),
		...(result.usage === undefined ? {} : { usage: result.usage }),
		...(options?.durationMs === undefined ? {} : { durationMs: options.durationMs }),
		timestamp: now,
	};
	const savedResult = (entry: EntryRecord) => {
		const saved = entry.model?.find((item) => item.role === "toolResult");
		if (
			!saved ||
			!ToolResultEntry.is(entry) ||
			saved.toolCallId !== message.toolCallId ||
			saved.toolName !== message.toolName
		)
			throw new Error("Invalid saved tool result.");
		return { saved, diagnostics: entry.data?.diagnostics };
	};
	const execution = options?.execution && { ...options.execution };
	const control =
		result.control === undefined ? undefined : copyJson(result.control, { omitUndefinedProperties: true });
	assertToolControl(control);
	const scopeKey = options?.doneMemoScopeKey;
	const completion = (entryId: EntryId, saved: ToolResultMessage) => ({
		kind: "done" as const,
		entryId,
		isError: saved.isError,
		...(control === undefined ? {} : { control }),
	});
	const [entry] = await host.store.appendEntries(
		conversationId,
		[
			{
				kind: ToolResultEntry.kind,
				timestamp: now,
				data: { diagnostics },
				model: [message],
			},
		],
		{
			idempotencyKey,
			now,
			...(result.usage === undefined ? {} : { usage: { bucket: "tools", key: call.name, usage: result.usage } }),
			...(scopeKey === undefined
				? {}
				: {
						memo: {
							scopeKey,
							makeValue: ([committed]) => {
								if (!committed) throw new Error("Cannot commit a result without its tool entry.");
								return completion(committed.id, savedResult(committed).saved);
							},
						},
					}),
		},
		context,
	);
	if (!entry) throw new Error("Missing saved tool result.");
	const { saved, diagnostics: savedDiagnostics } = savedResult(entry);
	const receipt =
		scopeKey === undefined
			? completion(entry.id, saved)
			: readToolRecord("exec", await host.store.getMemo(scopeKey, context));
	if (receipt?.kind !== "done" || receipt.entryId !== entry.id || receipt.isError !== saved.isError)
		throw new Error("Missing or inconsistent tool completion.");
	host.stream.publish({ type: "entry_appended", conversationId, entries: [entry] });
	if (execution) {
		host.stream.publish({
			type: "tool_end",
			conversationId,
			...execution,
			...(savedDiagnostics?.length && { diagnostics: savedDiagnostics }),
			callId: saved.toolCallId,
			name: saved.toolName,
			isError: saved.isError,
		});
	}
	return receipt;
}
