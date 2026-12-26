import type { TomeServerInstance } from "../../src/http/http-server.js";
import type { ConnectedCall } from "../../plugins/connections/server/mcp-connections.js";

export async function chatAppCaller(host: TomeServerInstance, agentId = "agent-tome") {
	const { runtimeConversationId: conversationId } = await host.runtime.createChannel({ agentId });
	return (serverId: string, toolName: string, args: Record<string, unknown>, answer?: ConnectedCall["answer"]) =>
		host.mcp.invoke({
			serverId,
			toolName,
			args,
			...(answer && { answer }),
			actor: {
				conversationId,
				connectionId: host.mcp.sources.find((source) => source.id === serverId)?.connectionId ?? "disconnected",
			},
		});
}
