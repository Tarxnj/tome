import { onMachine, remoteRoot } from "../../execution/server/remote-workspace.js";
import { assignedMachines } from "../../execution/server/machine-work.js";
import { machines } from "../../execution/server/machines.js";
import { defineExtension, type PromptSection, type ToolRegistration } from "@tome/agent";
import { approvalLabels, type BootstrapData } from "@tome/shared";
import { appVersion } from "../../../src/app-paths.js";
import type { AppExtensions } from "../../../src/extensions/app-registry.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { AgentContextState } from "../../../src/agent-context.js";
import { recalledMemory } from "../../agents/server/memory.js";
import { agentInstructions } from "../../agents/server/instructions.js";

export function workspaceGuide(apps: AppExtensions, background: BootstrapData["backgroundHost"]) {
	return `${[
		`tome ${appVersion} user controls: /help, /model, /status, /compact, /fork`,
		apps.usesBuiltin("agents") && "/agent settings",
		apps.usesBuiltin("tools") && "/tools access",
		apps.usesBuiltin("inbox") && "/schedule on host",
		apps.usesBuiltin("connections") && "Apps & A2A for MCP",
		"Settings → Plugins (host switches apply to all devices, device views stay local)",
		apps.usesBuiltin("modules") && "Trusted host plugins",
		"Settings → Devices (own phone: sign in to the same Tailscale network on both devices, Connect Tailscale or use configured HTTPS, scan QR, then Get pairing code. On phone: More → Settings → Devices → Check connection. Guests: Enable invitations, then Share → Invite people. Select a joined guest in Share to grant steering or preview access. Only the owner can approve tools), Appearance, Layout, AI Providers",
		apps.usesBuiltin("backups") && "Data & Backup",
		background && `General → Background activity ${background === "service" ? "on" : "off"}`,
	]
		.filter(Boolean)
		.join(", ")}.`;
}

export function createCoreExtension(host: ExtensionHost) {
	const agentInstructionsSection: PromptSection<ToolRegistration> = {
		key: "tome-agent-instructions",
		render: async (input) => {
			const ctx = await input.readState(AgentContextState);
			if (!ctx.agentId) return;
			const [agent, settings, chat] = await Promise.all([
				host.db.getAgent(ctx.agentId, ctx.channelId),
				host.db.getSettings(),
				ctx.startedBy === "user" ? host.db.getChannel(ctx.channelId) : undefined,
			]);
			if (!agent) return undefined;
			const tools = input.agent.tools.map((tool) => tool.name);
			const assigned = onMachine(agent, ctx.machine);
			const choices =
				tools.includes("spawn_subagent") && tools.includes("remote_command") && !assigned.projectMachine
					? await assignedMachines(host.db, agent.id, [...machines().keys()])
					: [];
			let instructions =
				agentInstructions(
					agent,
					assigned,
					settings.userName,
					tools,
					ctx.subagentRole,
					ctx.readOnly,
					!!host.preview,
				) +
				(choices.length
					? `\nConfigured helper machines: ${choices.join(", ")}. Set machine on spawn_subagent.`
					: "") +
				(assigned.projectMachine && remoteRoot(assigned.projectMachine)
					? `\nAll file tools and bash use the remote workspace on ${assigned.projectMachine}.`
					: "");
			if (chat?.startedBy === "user" && chat.agentId === agent.id) {
				if (host.memory && agent.kind === "profile" && !ctx.machine && !ctx.readOnly) {
					instructions +=
						"\nUse /memory to view, edit or clear preferences for this agent’s personal chats. Only the user can save preferences there.";
					instructions += await recalledMemory(host.db.sqlite, agent.id, chat.id);
				}
				if (chat.modelId) instructions += `\nSelected model: ${chat.modelId}`;
				if (host.workspaceGuide) instructions += `\n${host.workspaceGuide}`;
				const policy = chat.approvalMode
					? approvalLabels[chat.approvalMode]
					: agent.toolPolicy === "ask_destructive"
						? "Use workspace setting"
						: agent.toolPolicy === "auto_approve"
							? "Auto-approve workspace"
							: "Ask each time";
				instructions += `\nGeneral → Ask before acting ${settings.askFirst ? "on" : "off"}. /permissions: ${policy}. Rules and required confirmations still apply.`;
				const visible = new Set(tools);
				const custom = new Set(host.extensionTools().filter((name) => visible.has(name)));
				const extensions = input.agent.extensions.filter(
					(ext) => ext.tools?.some((tool) => custom.has(tool.name)) && /^[\w.-]{1,64}$/.test(ext.name),
				);
				if (extensions.length)
					instructions += `\nEnabled tool extensions: ${extensions.map((ext) => ext.name).join(", ")}.`;
			}
			return host.db.isolateWorkspaces
				? instructions +
						"\nThis chat has a private folder and terminal. Delegated chats start with separate files. The browser and connected apps are shared."
				: instructions;
		},
	};
	return defineExtension<ToolRegistration>({
		name: "tome-core",
		sections: [
			agentInstructionsSection,
			{
				key: "tome-tools",
				render: ({ agent }) =>
					agent.tools.length
						? `Available tools: ${agent.tools.map((t) => t.name).join(", ")}.`
						: "This chat has no action tools enabled.",
			},
		],
	});
}
