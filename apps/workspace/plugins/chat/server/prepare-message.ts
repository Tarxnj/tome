import type { Conversation } from "@tome/agent";
import type { ExecutionEnv } from "@tome/environments";
import type { Agent, ChannelSummary, GuestAuthor, SendMessageInput } from "@tome/shared";
import type { AgentContextValue } from "../../../src/agent-context.js";
import type { TomeDb, StoredAttachment } from "../../../src/storage/database.js";
import { HttpError } from "@tome/spine/http";
import { assertWithinWorkspace } from "../../../src/security.js";
import { messageWithAttachments, supportsWorkingCopy } from "../../attachments/server/message-content.js";
import { mentionedFiles } from "../../coding/server/project-instructions.js";

interface MessageContext {
	db: TomeDb;
	channel: ChannelSummary;
	agent: Agent;
	ctx: AgentContextValue;
	input: SendMessageInput;
	owner: boolean;
	guest?: GuestAuthor;
	requestId?: string;
	requestHash?: string;
	files: boolean;
	skills: boolean;
	remote(): Promise<ExecutionEnv | undefined>;
}

export async function prepareMessage({
	db,
	channel,
	agent,
	ctx,
	input,
	owner,
	guest,
	requestId,
	requestHash,
	files,
	skills,
	remote,
}: MessageContext) {
	let skillPrefix = "";
	let skillMeta: { slug: string; title: string } | undefined;
	if (input.skillSlug) {
		const skill = skills && (await db.skills.get(input.skillSlug));
		if (
			!skill ||
			(channel.startedBy === "a2a" && !skill.shareWithPeers) ||
			(skill.agentIds.length && !skill.agentIds.includes(agent.id))
		)
			throw new Error("Skill is unavailable for this agent.");
		skillMeta = { slug: skill.slug, title: skill.title };
		skillPrefix = `<skill name="${skill.slug}" title="${skill.title}">\n${skill.instructions}\n</skill>\n\n`;
	}

	if (files && input.content.includes("@") && (!ctx.allowedTools || ctx.allowedTools.includes("read"))) {
		const env = agent.projectMachine ? await remote() : undefined;
		skillPrefix += await mentionedFiles(db, agent, channel.id, input.content, env);
	}
	const attachments: StoredAttachment[] = [];
	for (const attId of input.attachmentIds ?? []) {
		const att = await db.getAttachment(attId);
		if (!att) throw new HttpError(400, "An attachment is unavailable. Please reattach the file.");
		attachments.push(att);
	}

	let content = input.content;
	if (guest) content = `[Shared chat · guest ${JSON.stringify(guest.name)}]\n${content}`;
	else if (!owner && channel.startedBy === "user") content = `[Automation]\n${content}`;
	const userContent = await messageWithAttachments(
		content,
		skillPrefix,
		attachments,
		!ctx.readOnly &&
			!agent.projectMachine &&
			attachments.some((attachment) => supportsWorkingCopy(attachment.filename))
			? assertWithinWorkspace(agent.workspaceDir, ".", db.sensitiveInternalPaths(), db)
			: undefined,
	);

	const draft = {
		type: "input",
		...(requestId ? { requestId } : {}),
		entry: {
			kind: "workspace.user",
			data: {
				...(requestHash ? { requestHash } : {}),
				displayText: input.content.trim(),
				...(owner && { owner: true }),
				...(guest ? { guest } : {}),
				...(skillMeta ? { skillSlug: skillMeta.slug, skillTitle: skillMeta.title } : {}),
				...(attachments.length > 0
					? {
							attachments: attachments.map((a) => ({
								id: a.id,
								channelId: channel.id,
								filename: a.filename,
								mimeType: a.mimeType,
								sizeBytes: a.sizeBytes,
								modality: a.modality,
								url: a.url,
								createdAt: a.createdAt,
							})),
						}
					: {}),
			},
			model: [{ role: "user", content: userContent, timestamp: Date.now() }],
		},
		whenBusy: input.delivery ?? "followUp",
	} satisfies Parameters<Conversation["submit"]>[0];
	const displayPreview =
		input.content.trim() ||
		(skillMeta ? `/${skillMeta.slug}` : attachments[0] ? `Attached ${attachments[0].filename}` : "Message");
	return { draft, attachments, displayPreview };
}
