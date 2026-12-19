import { previewTool } from "../../plugins/preview/server/preview-tool.js";
import { publishOutput } from "../../plugins/preview/server/output-watcher.js";
import { onMachine } from "../../plugins/execution/server/remote-workspace.js";
import { subagentReplies } from "../../plugins/subagents/server/replies.js";
import { subagentControl } from "../../plugins/subagents/server/messages.js";
import { defineExtension, defineTool, type Extension, type ToolRegistration } from "@tome/agent";
import { codeMode } from "../../plugins/coding/server/code-mode.js";
import { type Builtin, AppearanceProposalSchema, readSchema } from "@tome/shared";
import { AgentContextState } from "../agent-context.js";
import { hasTmux, terminalExtension } from "../../plugins/execution/server/terminals.js";
import { machines, remoteExtension } from "../../plugins/execution/server/machines.js";
import { historyExtension } from "../../plugins/workspace/server/history-tool.js";
import { createCoreExtension } from "../../plugins/chat/server/system-prompt.js";
import { skillsExtension, toolBuilderExtension } from "../../plugins/authoring/server/saved-tool-definitions.js";
import type { ExtensionHost } from "./host-context.js";
import { webFetchTool } from "../../plugins/tools/server/web-fetch.js";
import { delegationTools } from "../../plugins/subagents/server/delegation.js";
import { workspaceTools } from "../../plugins/coding/server/file-tools.js";
import { browserTools } from "../../plugins/computer/server/browser-tools.js";
import { workspaceInstructions, nestedInstructions } from "../../plugins/coding/server/project-instructions.js";

export function builtinExtensions(host: ExtensionHost, disabled: ReadonlySet<Builtin>) {
	const active: Extension<ToolRegistration>[] = [createCoreExtension(host)];
	if (!disabled.has("files") || !disabled.has("shell")) {
		const { bashTool, ...files } = workspaceTools(host.preview, host.db, host.resolveToolContext, host.git);
		if (!disabled.has("shell"))
			active.push(
				defineExtension({
					name: "tome-shell",
					tools: [bashTool, ...(host.preview?.open ? [previewTool(host, host.preview.open)] : [])],
				}),
			);
		if (!disabled.has("files"))
			active.push(
				defineExtension({
					name: "tome-files",
					tools: Object.values(files),
					hooks: {
						afterTool: async (call, result, api) => {
							if (
								!["read", "write", "edit", "send_file"].includes(call.name) ||
								result.isError ||
								!call.arguments ||
								typeof call.arguments !== "object" ||
								!("path" in call.arguments) ||
								typeof call.arguments.path !== "string"
							)
								return result;
							const { agent, ctx, workspaceDir } = await host.resolveToolContext(api);
							if (!agent) return result;
							if (call.name !== "read") {
								if (host.preview && !ctx.machine && !agent.projectMachine) {
									const attachment =
										call.name === "send_file"
											? (result.details as { attachment?: { id?: string } } | undefined)?.attachment
											: undefined;
									publishOutput(
										host.preview,
										ctx.channelId,
										workspaceDir,
										call.arguments.path,
										attachment?.id,
									);
								}
								return result;
							}
							const rules = await nestedInstructions(
								host.db,
								onMachine(agent, ctx.machine),
								ctx.channelId,
								call.arguments.path,
								api.env,
							);
							return rules
								? { ...result, output: [...(result.output ?? []), { type: "text", text: rules }] }
								: result;
						},
					},
					sections: [
						{
							key: "tome-project",
							async render(input) {
								const ctx = await input.readState(AgentContextState);
								if (!ctx.channelId || !input.agent.tools.some((t) => t.name === "read")) return;
								const agent = await host.db.getAgent(ctx.agentId, ctx.channelId);
								if (agent)
									return workspaceInstructions(
										host.db,
										onMachine(agent, ctx.machine),
										ctx.channelId,
										"",
										input.env,
									);
								return undefined;
							},
						},
					],
				}),
			);
	}
	if (!host.db.isolateWorkspaces) {
		if (!disabled.has("terminals") && hasTmux()) active.push(terminalExtension(host));
		if (!disabled.has("machines")) {
			const targets = machines();
			if (targets.size) active.push(remoteExtension(host, targets));
		}
	}
	if (!disabled.has("browser"))
		active.push(
			defineExtension({
				name: "tome-browser",
				tools: browserTools(host.computer, async (api) => {
					const { ctx, agent, workspaceDir } = await host.resolveToolContext(api);
					if (!agent?.projectMachine) return { ctx, workspaceDir };
					const owner = await host.db.getAgent(ctx.agentId);
					if (!owner) throw new Error("Browser workspace unavailable.");
					return { ctx, workspaceDir: owner.workspaceDir };
				}),
			}),
		);
	if (!disabled.has("web")) active.push(defineExtension({ name: "tome-web", tools: [webFetchTool] }));
	if (!disabled.has("history") && !host.db.isolateWorkspaces) active.push(historyExtension(host.db));
	if (!disabled.has("skills")) active.push(skillsExtension(host));
	if (!disabled.has("tools")) active.push(toolBuilderExtension(host));
	if (!disabled.has("appearance"))
		active.push(
			defineExtension({
				name: "tome-appearance",
				tools: [
					defineTool({
						name: "propose_appearance",
						description:
							"Preview only requested appearance changes. Choose a custom palette with six-digit hex colors. For the built-in themes use dark mode with Plain for Black or Nocturne for animated silver folds. Use Gradient with sky and horizon for custom colors. Still stops motion. The user decides whether to apply it. For a custom scene offer a standalone .mjs workspace module exporting a factory. Its Backdrop receives surface, busy and replyId. The owner installs reviewed code through Settings → Plugins → Chat workspace.",
						parameters: AppearanceProposalSchema,
						execute: async (args) => ({
							details: { appearance: readSchema(AppearanceProposalSchema, args) },
							output: [{ type: "text", text: "Preview ready in chat. The user decides whether to apply it." }],
						}),
					}),
				],
			}),
		);
	if (!disabled.has("delegation")) {
		const { a2aCallAgentTool, ...tools } = delegationTools({
			db: host.db,
			...(!disabled.has("connections") && { peers: host.a2a }),
			resolveContext: host.resolveToolContext,
			launch: host.launchSubagent,
			wait: host.waitForSubagent,
		});
		active.push(
			defineExtension({
				name: "tome-delegation",
				hooks: subagentReplies(host.db),
				tools: [
					...Object.values(tools),
					subagentControl(host),
					...(disabled.has("connections") ? [] : [a2aCallAgentTool]),
				],
			}),
		);
	}
	if (!disabled.has("codemode")) active.push(codeMode());
	return active;
}
