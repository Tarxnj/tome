import type { Registry, ToolRegistration } from "@tome/agent";
import { builtins, isManagementTool, managementTools, type Agent, type SavedTool } from "@tome/shared";
import { onMachine } from "../../plugins/execution/server/remote-workspace.js";
import { assignedMachines, machineAccess, requireWork } from "../../plugins/execution/server/machine-work.js";
import { hasGuestAccess } from "../../plugins/sharing/server/inherited-access.js";
import { READ_ONLY_TOOLS } from "../../plugins/approvals/server/policy.js";
import type { Management } from "../../plugins/extension-manager/server/management-tools.js";
import type { McpManager } from "../../plugins/connections/server/mcp-connections.js";
import type { A2aManager } from "../../plugins/a2a/server/agent-bridge.js";
import type { TomeDb } from "../storage/database.js";
import type { DocumentAssignment } from "../agent-context.js";

export function createToolSelector(host: {
	db: TomeDb;
	registry: Registry<ToolRegistration>;
	signal: AbortSignal;
	management: Management | undefined;
	mcp: McpManager;
	a2a: A2aManager;
	connectionsEnabled(): boolean;
	savedTools(): readonly SavedTool[];
}) {
	const { db, registry, mcp, a2a, management } = host;
	async function canOfferPrivateTools(channelId: string) {
		try {
			return !(await hasGuestAccess(db.sqlite, channelId));
		} catch {
			host.signal.throwIfAborted();
			process.emitWarning("Could not verify chat permissions. Private tools were omitted.");
			return false;
		}
	}

	return async function availableTools(
		agent: Agent,
		readOnly: boolean,
		ownerChat = false,
		assignedDocument?: DocumentAssignment,
		channelId?: string,
	): Promise<string[]> {
		agent = onMachine(db, agent);
		if (agent.projectMachine) await requireWork(db, agent.id, agent.projectMachine);
		const tools = registry.snapshot().tools();
		const registered = new Set(tools.map(({ tool }) => tool.name));
		const selected = new Set(
			agent.enabledTools.filter(
				(name) =>
					registered.has(name) &&
					!name.startsWith("mcp__") &&
					!isManagementTool(name) &&
					(!readOnly || READ_ONLY_TOOLS.has(name)),
			),
		);
		if (
			agent.projectMachine &&
			selected.has("terminal") &&
			!(await machineAccess(db, agent.id, agent.projectMachine)).terminal
		)
			selected.delete("terminal");
		if (!ownerChat) {
			for (const name of builtins.documents) {
				if (assignedDocument) {
					const type = assignedDocument.kind ?? "document";
					if (name === `read_${type}` || (name === `edit_${type}` && assignedDocument.access === "edit")) continue;
				}
				selected.delete(name);
			}
		}
		if (agent.projectMachine || db.isolateWorkspaces) selected.delete("search_history");
		if (!ownerChat || agent.projectMachine !== "" || db.isolateWorkspaces || !selected.has("read"))
			selected.delete("git_review");
		if (!ownerChat || agent.projectMachine || !selected.has("bash")) selected.delete("preview_app");
		if (!ownerChat || agent.projectMachine) selected.delete("widget_action");
		if (!agent.allowSubagents) {
			selected.delete("spawn_subagent");
			selected.delete("message_subagent");
		}
		if (!agent.allowDelegation) selected.delete("delegate_to_agent");

		const connected =
			!readOnly && host.connectionsEnabled() && tools.some(({ tool }) => tool.name.startsWith("mcp__"));
		const [apps, peers, skills, remote, privateTools] = await Promise.all([
			connected ? db.listMcpServersRaw() : [],
			selected.has("a2a_call_agent") ? a2a.listPeers() : [],
			ownerChat && selected.has("load_skill") ? db.skills.hasDiscoverable(agent.id, selected.has("read")) : false,
			selected.has("remote_command") ? assignedMachines(db, agent.id, [...db.ssh.targets().keys()]) : [],
			ownerChat && (!channelId || canOfferPrivateTools(channelId)),
		]);
		if (!privateTools) {
			selected.delete("app_access");
			selected.delete("search_history");
			selected.delete("git_review");
		}
		if (!skills) selected.delete("load_skill");
		if (!peers.some((peer) => peer.enabled)) selected.delete("a2a_call_agent");
		if (agent.kind === "profile" ? !remote.length : !remote.some((machine) => machine === agent.projectMachine))
			selected.delete("remote_command");
		if (!privateTools || !agent.projectMachine || agent.kind !== "project" || !selected.has("remote_command"))
			selected.delete("remote_port");
		for (const tool of host.savedTools()) if (tool.agentId !== agent.id) selected.delete(tool.name);

		if (channelId && privateTools && !readOnly && !agent.projectMachine && (await management?.allowed(channelId)))
			for (const name of managementTools) if (registered.has(name)) selected.add(name);
		if (apps.length)
			for (const name of [...mcp.allowedMcpTools(agent, apps).keys()].sort())
				if (registered.has(name)) selected.add(name);
		return [...selected];
	};
}
