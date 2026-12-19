import {
	requireConversation,
	type AgentBlueprint,
	type AgentRuntime,
	type ConversationId,
	type EntryId,
	type ToolRegistration,
} from "../src/index.ts";

type SearchTool = ToolRegistration & { readonly name: "search" };
type DrawTool = ToolRegistration & { readonly name: "draw" };

export async function checkConversationTools(
	runtime: AgentRuntime<SearchTool>,
	id: ConversationId,
	entry: EntryId,
	search: AgentBlueprint<SearchTool>,
	draw: AgentBlueprint<DrawTool>,
) {
	const conversation = await requireConversation(runtime, id);
	await conversation.reloadAgent(search);
	const child = await conversation.spawnSubagent({ agent: search, input: "find" });
	const childConversation = await child.conversation();
	await childConversation?.runTaskGraph([{ id: "search", input: "find", agent: search }]);
	// @ts-expect-error The child inherits the tool type of the runtime that created it.
	await childConversation?.reloadAgent(draw);
	const fork = await conversation.fork(entry);
	// @ts-expect-error A fork retains the same registered tool type.
	await fork.spawnSubagent({ agent: draw, input: "draw" });
}
