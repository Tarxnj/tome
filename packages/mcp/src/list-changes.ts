import { isRecord } from "@tome/spine/json";
import type { JsonRpcNotification, McpServerCapabilities } from "./mcp-messages.ts";

const filters = {
	"notifications/tools/list_changed": ["toolsListChanged", "tools"],
	"notifications/prompts/list_changed": ["promptsListChanged", "prompts"],
	"notifications/resources/list_changed": ["resourcesListChanged", "resources"],
} as const;
export type McpCatalog = (typeof filters)[keyof typeof filters][1];
export function catalogName(method: string) {
	return Object.entries(filters).find(([name]) => method === name)?.[1][1];
}

export function listChanges(capabilities: McpServerCapabilities) {
	return {
		...(capabilities.tools?.listChanged && { toolsListChanged: true }),
		...(capabilities.prompts?.listChanged && { promptsListChanged: true }),
		...(capabilities.resources?.listChanged && { resourcesListChanged: true }),
	};
}

export function subscriptionFilter(
	subscriptionId: number,
	requested: ReturnType<typeof listChanges>,
	onResume?: () => void,
) {
	const allowed = new Set<string>();
	let acknowledged = false;
	return ({ method, params }: JsonRpcNotification) => {
		const meta = params?._meta;
		const id = isRecord(meta) ? meta["io.modelcontextprotocol/subscriptionId"] : undefined;
		if (id !== subscriptionId)
			return (
				id === undefined && !Object.hasOwn(filters, method) && method !== "notifications/subscriptions/acknowledged"
			);
		if (method === "notifications/subscriptions/acknowledged" && !acknowledged) {
			acknowledged = true;
			const accepted = params?.notifications;
			if (isRecord(accepted)) {
				for (const [key, [flag]] of Object.entries(filters))
					if (requested[flag] && accepted[flag] === true) allowed.add(key);
				if (allowed.size) onResume?.();
			}
		}
		return allowed.has(method);
	};
}
