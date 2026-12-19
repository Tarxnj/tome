import type { Agent } from "@tome/shared";
import { HttpError } from "../../../src/http/http-body.js";

export function bindProfile(project: Agent, profile: Agent | undefined): Agent {
	if (profile?.kind !== "profile" || project.kind !== "project")
		throw new HttpError(400, "Choose a profile and a project.");
	const tools = new Set(profile.enabledTools);
	const instructions = [profile.instructions, project.instructions].filter(Boolean);
	const policy =
		project.toolPolicy === "ask_always" || profile.toolPolicy === "ask_always"
			? "ask_always"
			: project.toolPolicy === "ask_destructive" || profile.toolPolicy === "ask_destructive"
				? "ask_destructive"
				: "auto_approve";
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
		toolPolicy: policy,
		enabledTools: project.enabledTools.filter((name) => tools.has(name)),
		allowDelegation: project.allowDelegation && profile.allowDelegation,
		allowSubagents: project.allowSubagents && profile.allowSubagents,
		paused: project.paused || profile.paused || profile.hidden,
	};
}
