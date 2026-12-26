import { readSchema } from "@tome/shared";
import { parseMcpToolResult, type McpRequestOptions, type McpClient, type McpToolDefinition } from "@tome/mcp/client";
import { isRecord } from "@tome/spine/json";
import { Type, type Static } from "typebox";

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
export const googleCheckpoint = Type.Object({
	serverId: Type.String(),
	requestState: Type.String(),
	prompt: Type.String(),
});
export type GoogleCheckpoint = Static<typeof googleCheckpoint>;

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
	options: McpRequestOptions,
	answer?: { requestState: string; allow: boolean },
) {
	const raw = await client.request(
		"tools/call",
		{
			name,
			arguments: args,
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
		options,
	);
	if (!isRecord(raw) || raw.resultType !== "input_required")
		return { kind: "complete" as const, reply: parseMcpToolResult(raw) };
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
