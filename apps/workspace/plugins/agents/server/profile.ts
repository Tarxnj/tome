import { restrictTools } from "../../../src/agent-context.js";
import { type Agent, projectApprovalDefault } from "@tome/shared";
import { HttpError } from "@tome/spine/http";

export function bindProfile(project: Agent, profile: Agent | undefined): Agent {
	if (profile?.kind !== "profile" || project.kind !== "project")
		throw new HttpError(400, "Choose a profile and a project.");
	const instructions = [profile.instructions, project.instructions].filter(Boolean);
	return {
		...project,
		profileId: profile.id,
		...(!profile.builtIn && { profileName: profile.name }),
		instructions: [...new Set(instructions)].join("\n\n"),
		roleDescription: [!profile.builtIn && profile.roleDescription, project.roleDescription]
			.filter(Boolean)
			.join("\n"),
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

export function delegationTarget(agents: readonly Agent[], input: string, source: "request" | "approved") {
	const key = input.trim().toLowerCase();
	const byId = agents.find((agent) => agent.id.toLowerCase() === key);
	// A name must never take over if the approved destination disappears.
	if (byId || source === "approved") return byId?.hidden ? undefined : byId;
	const named = agents.filter((agent) => !agent.hidden && agent.name.toLowerCase() === key);
	return named.length === 1 ? named[0] : undefined;
}
