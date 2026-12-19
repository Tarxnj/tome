import { appVersion } from "../../../src/app-paths.js";
import { readSchema, trySchema } from "@tome/shared";
import type { McpClient, McpToolDefinition } from "@tome/mcp/client";
import { Type, type Static } from "typebox";

export const GOOGLE_MCP_VERSION = "2026-07-28";

const meta = {
	"io.modelcontextprotocol/protocolVersion": GOOGLE_MCP_VERSION,
	"io.modelcontextprotocol/clientInfo": { name: "Agent", version: appVersion },
	"io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
};

const toolSchema = Type.Object({
	name: Type.String({ minLength: 1 }),
	description: Type.Optional(Type.String()),
	inputSchema: Type.Record(Type.String(), Type.Unknown()),
	annotations: Type.Optional(Type.Object({ readOnlyHint: Type.Optional(Type.Boolean()) })),
});
const toolPage = Type.Object({ tools: Type.Array(toolSchema), nextCursor: Type.Optional(Type.String()) });
const formRequest = Type.Object({
	method: Type.Literal("elicitation/create"),
	params: Type.Object({
		mode: Type.Literal("form"),
		message: Type.String(),
		requestedSchema: Type.Object({
			required: Type.Optional(Type.Array(Type.String())),
			properties: Type.Object({
				approval_choice: Type.Object({ title: Type.Optional(Type.String()), enum: Type.Array(Type.String()) }),
			}),
		}),
	}),
});
const confirmation = Type.Object({
	resultType: Type.Literal("input_required"),
	requestState: Type.String({ minLength: 1 }),
	inputRequests: Type.Object({ approval_choice: formRequest }, { additionalProperties: false }),
});
const complete = Type.Object({
	resultType: Type.Optional(Type.Literal("complete")),
	content: Type.Array(
		Type.Object({ type: Type.String(), text: Type.Optional(Type.String()) }, { additionalProperties: true }),
	),
	isError: Type.Optional(Type.Boolean()),
});

export const googleCheckpoint = Type.Object({
	serverId: Type.String(),
	requestState: Type.String(),
	prompt: Type.String(),
});
export type GoogleCheckpoint = Static<typeof googleCheckpoint>;

export async function listGoogleTools(client: McpClient): Promise<McpToolDefinition[]> {
	const tools: McpToolDefinition[] = [];
	const cursors = new Set<string>();
	let cursor: string | undefined;
	do {
		const page = readSchema(
			toolPage,
			await client.request("tools/list", { _meta: meta, ...(cursor ? { cursor } : {}) }),
		);
		tools.push(...page.tools);
		cursor = page.nextCursor;
		if (cursor && cursors.has(cursor)) throw new Error("Google returned a repeated tool-list cursor.");
		if (cursor) cursors.add(cursor);
	} while (cursor);
	return tools;
}

const mailActions = new Set(["create_draft", "update_draft", "send_message", "reply"]);
export function grantedGoogleTool(tool: McpToolDefinition, gmailCompose: boolean): boolean {
	return (
		(tool.annotations?.readOnlyHint ?? /^(get|list|search|export|download)_/.test(tool.name)) ||
		(gmailCompose && mailActions.has(tool.name))
	);
}

export async function callGoogleTool(
	client: McpClient,
	name: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
	answer?: { requestState: string; allow: boolean },
) {
	const raw = await client.request(
		"tools/call",
		{
			name,
			arguments: args,
			_meta: meta,
			...(answer
				? {
						requestState: answer.requestState,
						inputResponses: {
							approval_choice: answer.allow
								? { action: "accept", content: { approval_choice: "ALLOW_ONCE" } }
								: { action: "decline" },
						},
					}
				: {}),
		},
		{ ...(signal !== undefined && { signal }) },
	);
	const done = trySchema(complete, raw);
	if (done.success)
		return {
			kind: "complete" as const,
			text: done.data.content.map((block) => block.text ?? JSON.stringify(block)).join("\n") || "(no output)",
			isError: done.data.isError ?? false,
		};
	const form = readSchema(confirmation, raw);
	const request = form.inputRequests.approval_choice.params;
	const choice = request.requestedSchema.properties.approval_choice;
	if (
		!choice.enum.includes("ALLOW_ONCE") ||
		request.requestedSchema.required?.some((field) => field !== "approval_choice")
	) {
		throw new Error("This Google form cannot be answered by a one-time approval.");
	}
	return {
		kind: "confirmation" as const,
		requestState: form.requestState,
		prompt: [choice.title, request.message].filter(Boolean).join("\n\n"),
	};
}
