import { projectSkills } from "../../skills/server/project-skills.js";
import { defineExtension, defineTool } from "@tome/agent";
import { readSchema, CreateSkillSchema, SavedToolSchema } from "@tome/shared";
import { Type } from "typebox";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { restrictTools, AgentContextState } from "../../../src/agent-context.js";
import { runSavedTool, saveTool } from "./saved-tools.js";
export function skillsExtension(host: ExtensionHost) {
	const saveSkillTool = defineTool({
		name: "save_skill",
		description:
			"Save reusable instructions as a slash command for this agent. The user can attach the skill in a future chat.",
		parameters: Type.Object({
			slug: Type.String(),
			title: Type.String(),
			instructions: Type.String(),
			summary: Type.Optional(Type.String()),
		}),
		execute: async (args, api) => {
			const { agentId } = await api.readState(AgentContextState);
			if (!agentId) throw new Error("An agent is required to save a skill.");
			const skill = await host.db.skills.upsert(readSchema(CreateSkillSchema, args), agentId);
			host.events.emit({ type: "skills.updated" });
			return { output: [{ type: "text", text: `Saved /${skill.slug}. Select it in the chat message input.` }] };
		},
	});

	const loadSkillTool = defineTool({
		name: "load_skill",
		description: "Read the instructions of a listed skill when it matches the task. Use its slug without the slash.",
		parameters: Type.Object({ slug: Type.String() }),
		execute: async ({ slug }, api) => {
			const ctx = await api.readState(AgentContextState);
			const skill = ctx.startedBy === "user" ? await host.db.skills.get(slug) : undefined;
			if (!skill) {
				const [file] = await projectSkills(host.db, ctx, (await api.agent()).tools, slug, api.env);
				if (file) return { output: [{ type: "text", text: file.instructions }] };
			}
			if (!skill?.discoverable || (skill.agentIds.length && !skill.agentIds.includes(ctx.agentId)))
				throw new Error("This skill is unavailable.");
			return { output: [{ type: "text", text: skill.instructions }] };
		},
	});
	return defineExtension({
		name: "tome-skills",
		tools: [saveSkillTool, loadSkillTool],
		sections: [
			{
				key: "tome-skills",
				async render(input) {
					if (!input.agent.tools.some((tool) => tool.name === "load_skill")) return;
					const ctx = await input.readState(AgentContextState);
					if (ctx.startedBy !== "user") return;
					const skills = await host.db.skills.discoverable(ctx.agentId);
					skills.push(...(await projectSkills(host.db, ctx, input.agent.tools, undefined, input.env)));
					if (!skills.length) return;
					return (
						"Use load_skill for matching instructions. Available skills (slug, description):\n" +
						skills.map((skill) => `${skill.slug} ${JSON.stringify(skill.summary || skill.title)}`).join("\n")
					);
				},
			},
		],
	});
}
export function toolBuilderExtension(host: ExtensionHost) {
	const saveToolDefinition = defineTool({
		name: "save_tool",
		description:
			"Create or update an agent-local JavaScript tool. Supply its name without the custom_ prefix, describe its JSON input, and provide a function body that returns a JSON value using the variable input. It runs in QuickJS without network, filesystem or host tools. The example input is executed before saving.",
		parameters: Type.Object({
			name: Type.String({ pattern: "^[a-z][a-z0-9_]{0,39}$" }),
			description: Type.String(),
			code: Type.String(),
			example: Type.Unknown(),
		}),
		execute: async (args, api) => {
			const { agentId, channelId, allowedTools, readOnly, startedBy, assignedDocument } =
				await api.readState(AgentContextState);
			if (!agentId) throw new Error("An agent is required to save a tool.");
			const tool = readSchema(SavedToolSchema, {
				name: `custom_${args.name}`,
				agentId,
				description: args.description,
				code: args.code,
			});
			const example = await runSavedTool(tool.code, args.example, api.signal);
			if (host.extensionTools().includes(tool.name))
				throw new Error("A host tool uses that name. Choose a different name.");
			const enabled = await host.registerSavedTool(tool, () => saveTool(host.db.sqlite, tool));
			const owner = await host.db.getAgent(agentId, channelId);
			const conversation = await host.runtime().openConversation(api.conversationId);
			const activeTools = owner
				? restrictTools(
						await host.availableTools(owner, readOnly, startedBy === "user", assignedDocument, channelId),
						allowedTools,
					)
				: [];
			if (conversation) await conversation.configure({ activeTools });
			return {
				output: [
					{
						type: "text",
						text: `Saved ${tool.name}. Example output: ${example}. ${enabled && activeTools.includes(tool.name) ? "Available on the next model call." : "Unavailable under the current tool permissions."}`,
					},
				],
			};
		},
	});

	return defineExtension({ name: "tome-tools", tools: [saveToolDefinition] });
}
