import type { ReadContextSources } from "./context-sources.js";
import { modelImageByteLimit } from "../../providers/server/model-images.js";
import type { Conversation } from "@tome/agent";
import { renderMessagePrompt } from "../message-prompt.js";
import type { ExecutionEnv } from "@tome/environments";
import {
	modelImage,
	mentionLimit,
	type Agent,
	type ChannelSummary,
	type GuestAuthor,
	type SendMessageInput,
} from "@tome/shared";
import type { AgentContextValue } from "../../../src/agent-context.js";
import type { TomeDb, StoredAttachment } from "../../../src/storage/database.js";
import { HttpError } from "@tome/kit/http";
import { assertWithinWorkspace } from "../../../src/security.js";
import { messageWithAttachments, supportsWorkingCopy } from "../../attachments/server/message-content.js";
import { mentionedFiles } from "../../coding/server/project-instructions.js";
import { mentionContext } from "./context-mentions.js";
import { selectedPromptTemplate } from "../../skills/server/project-prompts.js";

interface MessageContext {
	db: TomeDb;
	channel: ChannelSummary;
	agent: Agent;
	ctx: AgentContextValue;
	input: SendMessageInput;
	reviewContext?: string;
	owner: boolean;
	guest?: GuestAuthor;
	requestId?: string;
	requestHash?: string;
	files: boolean;
	skills: boolean;
	permitted: readonly string[];
	readSources: ReadContextSources;
	remote(): Promise<ExecutionEnv | undefined>;
}

export async function prepareMessage({
	db,
	channel,
	agent,
	ctx,
	input,
	reviewContext,
	owner,
	guest,
	requestId,
	requestHash,
	files,
	skills,
	permitted,
	readSources,
	remote,
}: MessageContext) {
	const template = async (slug: string, revision: string) =>
		selectedPromptTemplate(db, agent, channel.id, slug, revision, agent.projectMachine ? await remote() : undefined);
	let skillPrefix = "";
	let renderedPrompt: string | undefined;
	let skillMeta: { slug: string; title: string } | undefined;
	if (input.templateExtras && !input.templateRevision)
		throw new HttpError(400, "Choose a prompt template before reviewing its arguments.");
	if (input.templateRevision) {
		if (!skills || !files || !owner || !input.skillSlug || (ctx.allowedTools && !ctx.allowedTools.includes("read")))
			throw new HttpError(403, "Prompt templates require owner access and workspace reading.");
		const prompt = await template(input.skillSlug, input.templateRevision);
		try {
			const preview = renderMessagePrompt(
				prompt.instructions,
				input.content,
				input.mentions,
				input.templateExtras,
				prompt.template?.arguments,
			);
			if (preview.unused.length && !input.templateExtras)
				throw new Error("Choose whether to include the unused prompt arguments.");
			renderedPrompt = preview.text;
			if (!renderedPrompt.trim()) throw new Error("Enter arguments that produce a non-empty prompt.");
		} catch (error) {
			throw new HttpError(400, error instanceof Error ? error.message : "The prompt arguments are invalid.");
		}
		skillMeta = { slug: prompt.slug, title: prompt.title };
	} else if (input.skillSlug) {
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

	let references: Awaited<ReturnType<typeof mentionContext>> | undefined;
	if (input.mentions?.length) {
		if (!owner || ctx.machine) throw new HttpError(403, "Attach context from an owner chat on this computer.");
		references = await mentionContext(db, channel, input.content.trim(), input.mentions, permitted, readSources);
	}
	// An extension lookup can outlast the current file grant or a reviewed template revision.
	const canRead =
		files &&
		(!ctx.allowedTools || ctx.allowedTools.includes("read")) &&
		(!references?.tools || references.tools.includes("read"));
	if (references?.tools && input.templateRevision && input.skillSlug) {
		if (!canRead) throw new HttpError(403, "Prompt templates require owner access and workspace reading.");
		await template(input.skillSlug, input.templateRevision);
	}
	if (canRead && input.content.includes("@")) {
		const env = agent.projectMachine ? await remote() : undefined;
		skillPrefix += await mentionedFiles(db, agent, channel.id, input.content, env);
	}
	if (references) skillPrefix += references.text;
	const contextImages = references?.images ?? [];
	const attachments: StoredAttachment[] = [];
	for (const attId of input.attachmentIds ?? []) {
		const att = await db.getAttachment(attId);
		if (!att) throw new HttpError(400, "An attachment is unavailable. Please reattach the file.");
		attachments.push(att);
	}

	if (contextImages.length) {
		const uploads = attachments.filter((att) => att.modality === "image" && modelImage(att.mimeType));
		const bytes =
			contextImages.reduce((size, image) => size + Buffer.byteLength(image.data, "base64"), 0) +
			uploads.reduce((size, att) => size + att.sizeBytes, 0);
		if (bytes > modelImageByteLimit || contextImages.length + uploads.length > mentionLimit)
			throw new HttpError(413, "Use up to six images totaling at most 20 MB with selected context.");
	}

	let content = reviewContext ?? renderedPrompt ?? input.content;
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
		contextImages,
	);

	const draft = {
		type: "input",
		...(requestId ? { requestId } : {}),
		entry: {
			kind: "workspace.user",
			data: {
				...(requestHash ? { requestHash } : {}),
				displayText: input.content.trim(),
				...(input.mentions?.length && { mentions: input.mentions }),
				...(owner && { owner: true }),
				...(guest ? { guest } : {}),
				...(skillMeta ? { skillSlug: skillMeta.slug, skillTitle: skillMeta.title } : {}),
				...(input.templateRevision && renderedPrompt !== undefined
					? {
							templateRevision: input.templateRevision,
							renderedPrompt,
							...(input.templateExtras && { templateExtras: input.templateExtras }),
						}
					: {}),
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
	return { draft, attachments, displayPreview, contextTools: references?.tools };
}
