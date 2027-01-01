import { restrictTools } from "../../../src/agent-context.js";
import { type Agent, projectApprovalDefault } from "@tome/shared";
import { HttpError } from "@tome/kit/http";

export const DEFAULT_ROLE = "Answers questions, writes code, browses the web and runs commands.";

export function agentIdentity(agent: Agent) {
	const name = agent.kind === "project" ? agent.profileName : agent.name;
	const role = agent.builtIn && agent.roleDescription === DEFAULT_ROLE ? "" : agent.roleDescription;
	return { name: agent.builtIn && name === "tome" ? undefined : name, role };
}

export function bindProfile(project: Agent, profile: Agent | undefined): Agent {
	if (profile?.kind !== "profile" || project.kind !== "project")
		throw new HttpError(400, "Choose a profile and a project.");
	const { name, role } = agentIdentity(profile);
	const instructions = [profile.instructions, project.instructions].filter(Boolean);
	return {
		...project,
		profileId: profile.id,
		...((profile.instructionFiles === "off" ||
			(profile.instructionFiles === "root" && project.instructionFiles !== "off")) && {
			instructionFiles: profile.instructionFiles,
		}),
		...(name && { profileName: name }),
		instructions: [...new Set(instructions)].join("\n\n"),
		roleDescription: [role, project.roleDescription].filter(Boolean).join("\n"),
		avatarSeed: profile.avatarSeed,
		...(!profile.builtIn &&
			profile.provider && {
				provider: profile.provider,
				modelId: profile.modelId,
				thinkingLevel: profile.thinkingLevel,
			}),
		toolPolicy: projectApprovalDefault(profile.toolPolicy, project.toolPolicy),
		enabledTools: restrictTools(project.enabledTools, profile.enabledTools),
		allowDelegation: project.allowDelegation && profile.allowDelegation,
		allowSubagents: project.allowSubagents && profile.allowSubagents,
		paused: project.paused || profile.paused || profile.hidden,
	};
}

export function delegationTarget(agents: readonly Agent[], input: string, source: "request" | "approved" | "peer") {
	const key = input.trim().toLowerCase();
	const available = (agent: Agent) => !agent.hidden && (source !== "peer" || (agent.a2aExposed && !agent.paused));
	if (source === "peer" && !key) return agents.find(available);
	const byId = agents.find((agent) => agent.id.toLowerCase() === key);
	// A name must never take over if the approved destination disappears.
	if (byId || source === "approved") return byId && available(byId) ? byId : undefined;
	const named = agents.filter((agent) => available(agent) && agent.name.toLowerCase() === key);
	return named.length === 1 ? named[0] : undefined;
}
