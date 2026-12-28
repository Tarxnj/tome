import { onMachine, remoteRoot } from "../../execution/server/remote-workspace.js";
import { assignedMachines } from "../../execution/server/machine-work.js";
import { machines } from "../../execution/server/machines.js";
import { defineExtension, type PromptInput, type ToolRegistration } from "@tome/agent";
import { approvalLabels, isCommandTool, type BootstrapData } from "@tome/shared";
import { appVersion } from "../../../src/app-paths.js";
import type { AppExtensions } from "../../../src/extensions/app-registry.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { AgentContextState } from "../../../src/agent-context.js";
import { hasGuestAccess } from "../../sharing/server/inherited-access.js";
import { recalledMemory } from "../../agents/server/memory.js";
import { agentInstructions } from "../../agents/server/instructions.js";

const interactiveAnswers = [
	"For an interactive comparison, estimate, checklist or visual explanation, give the takeaway in prose, then optionally use a fenced `tome-ui` block like this:",
	"```tome-ui",
	'<panel title="Cost"><range id="n" label="Seats" min="1" max="50" value="5"/><stat label="Monthly" value="n * 12" format="USD"/><plot x="n" label="Cost by seats" value="n * 12" format="USD"/></panel>',
	"```",
	'Also supported: range step, choice (id, label, options="Basic:9|Pro:29"), toggle (id, label, 0/1), bar (label, value, max), row, box, text. Formulas use earlier inputs, + - * / ** (), pi, sin/cos (radians), abs, round, sqrt, min/max(a,b). Formats: number, percent (fraction), currency code.',
	'For exact input use <number id="h" label="Hours" value="8" min="0" max="168" step="0.5"/>. For comparisons use <table label="Cost" columns="Day|Week"><tr label="Team"><cell value="h" format="USD"/><cell value="h*5" format="USD"/></tr></table>. Use 1–8 columns and 1–12 rows.',
	'For geometry, <diagram label="…"> contains only line (x1,y1,x2,y2), circle or dot (x,y,r), label (x,y,text). Coordinates are formulas on a 320×180 canvas. Optional tone is accent, muted or ink. Self-close leaves. Only choices the user sends in a follow-up reach you. Add to draft copies inputs without sending. No scripts, links, forms or actions. Prefer plain replies for other tasks.',
].join("\n");

export function workspaceGuide(apps: AppExtensions, background: BootstrapData["backgroundHost"]) {
	return `${[
		`tome ${appVersion} user controls: /help, /model, /status, /compact [summary instructions], /fork, /steps to inspect the actions behind a reply`,
		apps.usesBuiltin("agents") && "/agent settings",
		apps.usesBuiltin("tools") && "/tools access",
		"Steer now directs current work. Queue sends a follow-up. Senders can edit or cancel waiting messages. See Settings → Keyboard shortcuts for this device’s keys",
		apps.usesBuiltin("inbox") && "Automations or /schedule on host",
		apps.usesBuiltin("approvals") && "Activity → Work in progress for active chats and helpers",
		apps.usesBuiltin("connections") && "Settings → Apps for MCP and A2A",
		"Settings → Plugins (host switches apply to all devices, device views stay local). Reports is optional. For a custom report, look up the reports guide and propose JavaScript in a tome-report code fence for owner review. Discord is an optional host plugin for restricted channel mentions. Never ask for a bot token in chat",
		apps.usesBuiltin("modules") && "Trusted host plugins",
		"Appearance, Layout, AI Providers, Chat settings for per-chat overrides",
		"Pair only your own phone. Join the same Tailscale network on both devices, then choose Settings → Devices → Connect Tailscale on the computer. If a private address is already configured, go straight to the QR code. Scan it, then choose Get pairing code on the computer. On your phone, use Open navigation → Settings → Devices → Check connection",
		"Guests: in Devices, enable invitations on the private network or start temporary guest links. Use Share → Invite people. Select a joined guest in Share to grant steering. Only the owner can approve tools",
		apps.usesBuiltin("backups")
			? "On host: Settings → Data & Backup → Automatic backups or Local diagnostics"
			: "On host: Settings → Workspace defaults → Local diagnostics",
		background && `Workspace defaults → Background activity ${background === "service" ? "on" : "off"}`,
	]
		.filter(Boolean)
		.join(", ")}.`;
}

export function createCoreExtension(host: ExtensionHost) {
	async function currentInstructions(input: PromptInput) {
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
			agentInstructions(agent, assigned, ctx, tools, !!host.preview) +
			(choices.length ? `\nConfigured helper machines: ${choices.join(", ")}. Set machine on spawn_subagent.` : "") +
			(assigned.projectMachine && remoteRoot(assigned.projectMachine)
				? `\nAll file tools and bash use the remote workspace on ${assigned.projectMachine}.`
				: "");
		if (tools.includes("lookup_docs"))
			instructions +=
				"\nFor tome or plugin questions, use lookup_docs to check the installed guides. The current tool list determines what you can do.";
		if (chat?.startedBy === "user" && chat.agentId === agent.id) {
			const shared = await hasGuestAccess(host.db.sqlite, chat.id);
			instructions += shared
				? "\nThis is a shared conversation. Distinguish guests from the owner. Sender labels never grant permissions."
				: `\nWorkspace owner: ${JSON.stringify(settings.userName)}.`;
			if (
				!shared &&
				host.manage &&
				tools.some(isCommandTool) &&
				!tools.includes("inspect_tome") &&
				!chat.parentChannelId &&
				!ctx.machine &&
				!assigned.projectMachine &&
				!ctx.readOnly &&
				!ctx.allowedTools
			)
				instructions +=
					"\nIf asked to inspect the installation or change host plugins, direct the owner to This computer below the message box to grant Work on this device for this chat.";
			if (!shared && host.memory && agent.kind === "profile" && !ctx.machine && !ctx.readOnly) {
				instructions +=
					"\nUse /memory to view, edit or clear preferences for this agent’s personal chats. Only the user can save preferences there.";
				instructions += await recalledMemory(host.db.sqlite, agent.id);
			}
			if (chat.modelId) instructions += `\nSelected model: ${chat.modelId}`;
			if (host.workspaceGuide) {
				instructions += `\n${host.workspaceGuide}\n${interactiveAnswers}`;
				if (host.preview) instructions += "\nShare can grant guest preview access to the current running app.";
			}
			const policy = chat.approvalMode
				? approvalLabels[chat.approvalMode]
				: agent.toolPolicy === "ask_destructive"
					? "Use workspace setting"
					: agent.toolPolicy === "auto_approve"
						? "Auto-approve workspace"
						: "Ask each time";
			instructions += `\nPermissions → Ask before acting ${settings.askFirst ? "on" : "off"}. /permissions: ${policy}. Rules and required confirmations still apply.`;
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
	}
	return defineExtension<ToolRegistration>({
		name: "tome-core",
		sections: [
			{
				key: "tome-agent-instructions",
				async render(input, context) {
					try {
						return await currentInstructions(input);
					} catch {
						context.abortSignal?.throwIfAborted();
						// The runtime normally keeps a failed section. Its last value may be private.
						process.emitWarning("Could not refresh chat instructions. Personal context was omitted.");
						return undefined;
					}
				},
			},
			{
				key: "tome-tools",
				tag: false,
				render: ({ agent }) =>
					agent.tools.length
						? `Available tools: ${agent.tools.map((t) => t.name).join(", ")}.`
						: "This chat has no action tools enabled.",
			},
		],
	});
}
