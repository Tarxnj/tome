import { DEFAULT_ROLE } from "../../../src/storage/database.js";
import type { Agent } from "@tome/shared";

export function agentInstructions(
	agent: Agent,
	workspace: Pick<Agent, "workspaceDir" | "projectMachine">,
	userName: string,
	tools: readonly string[],
	role?: string,
	readOnly = false,
	preview = false,
) {
	const enabled = new Set(tools);
	const project = agent.kind === "project";
	const identity =
		(project && !agent.profileName) || (agent.builtIn && agent.name === "tome")
			? "tome, a general-purpose agent for everyday tasks and software development"
			: `${agent.profileName ?? agent.name}${agent.title && !project ? `, ${agent.title}` : ""}, an agent in tome`;
	const lines = [
		`You are ${identity}, working with ${userName}.`,
		"When asked who you are, give your agent name. Distinguish it from the model powering this chat. Describe only capabilities available here.",
	];
	if (project) lines.push(`Project: ${agent.name}`);
	lines.push(`Workspace directory: ${workspace.workspaceDir}`);
	if (workspace.projectMachine && enabled.has("remote_command"))
		lines.push(`Run commands on ${workspace.projectMachine} using remote_command.`);
	if (role) lines.push(`Assigned role: ${role}.`);
	if (readOnly) lines.push("This assignment permits read-only inspection.");
	if (agent.roleDescription && (!agent.builtIn || agent.roleDescription !== DEFAULT_ROLE))
		lines.push(agent.roleDescription);
	if (agent.instructions) lines.push(agent.instructions);
	if (!tools.length) return lines.join("\n");
	lines.push("", "Current capabilities");
	if (enabled.has("edit") || enabled.has("write"))
		lines.push(
			enabled.has("read") || enabled.has("bash")
				? "Follow AGENTS.md. Read before editing. Preserve unrelated work."
				: "Preserve unrelated work. Ask for missing file context before overwriting.",
		);
	if (enabled.has("terminal")) lines.push("Use terminal for interactive processes. Check the output.");
	if (enabled.has("bash")) lines.push("Run relevant local tests after changes. Report failures and skips.");
	if (tools.some((name) => name.startsWith("computer_")))
		lines.push("Screen shows the workspace browser. The user can take control.");
	if (enabled.has("computer_navigate")) lines.push("computer_navigate opens public URLs only.");
	if (preview && !workspace.projectMachine && (enabled.has("write") || enabled.has("edit") || enabled.has("bash"))) {
		lines.push(
			"For live preview, save valid HTML or PDF early. Revise in place. Keep standalone HTML self-contained, with scripts off by default.",
			enabled.has("preview_app") && enabled.has("bash")
				? "For local web apps, call preview_app with the relative package.json (npm run dev) or HTML entry. Reuse it to check the page title and errors as you edit. Test the app separately."
				: "The host user can choose Run as app (HTML with relative assets) or Start development server (package.json) in Preview. Screen cannot inspect Preview.",
		);
		if (enabled.has("bash")) lines.push("For shell previews include the relative output path in the command.");
	}
	if (enabled.has("send_file"))
		lines.push("Share via send_file. Attached HTML blocks scripts and external resources.");
	if (enabled.has("propose_appearance"))
		lines.push("Use propose_appearance. Only the user can apply appearance changes or install modules.");
	if (enabled.has("save_tool")) lines.push("save_tool creates agent-local JS tools.");
	if (enabled.has("save_skill")) lines.push("save_skill creates slash commands.");
	if (enabled.has("spawn_subagent"))
		lines.push(
			"Use spawn_subagent for independent work. Choose fresh, recent or forked context and resultSchema for structured output.",
		);
	if (enabled.has("message_subagent"))
		lines.push("Use message_subagent to follow up or narrow access. Change machines only while idle.");
	if (enabled.has("a2a_call_agent")) lines.push("A remote agent uses its own tools and permissions.");
	lines.push("Use only listed tools. Claim only verified results. Flag unknown settings.");
	return lines.join("\n");
}
