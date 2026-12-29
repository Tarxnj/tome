import { commandName, commandDirectory, projectCommands, commandFields } from "./project-commands.js";
import { join } from "node:path";
import { HttpError } from "@tome/kit/http";
import type { Agent, Skill } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { sha256Hex } from "../../../src/security.js";
import { readWorkspaceText } from "../../coding/server/read-text.js";

function promptFile(slug: string, raw: string) {
	let instructions = raw.replaceAll("\r\n", "\n").trim();
	let title = slug;
	let summary = "";
	if (instructions.startsWith("---\n")) {
		const end = instructions.indexOf("\n---\n", 4);
		if (end < 0) return;
		const fields = commandFields(instructions.slice(4, end), "prompts");
		if (!fields) return;
		title = fields.get("title") ?? slug;
		summary = fields.get("description") ?? "";
		instructions = instructions.slice(end + 5).trim();
	}
	if (!title || title.length > 80 || summary.length > 240 || !instructions || instructions.length > 16_000) return;
	return { title, summary, instructions };
}

async function readPrompt(
	db: TomeDb,
	agent: Agent,
	channelId: string | null,
	slug: string,
): Promise<Skill | undefined> {
	if (!commandName.test(slug) || agent.projectMachine || (db.isolateWorkspaces && !channelId)) return;
	const path = join(commandDirectory(agent, "prompts"), `${slug}.md`);
	const raw = await readWorkspaceText(db, agent, channelId, path, 16_384);
	if (!raw) return;
	const parsed = promptFile(slug, raw);
	if (!parsed) return;
	return {
		slug,
		...parsed,
		template: { revision: sha256Hex(JSON.stringify([path, raw])) },
		agentIds: [agent.id],
		discoverable: false,
		shareWithPeers: false,
		createdAt: "",
		updatedAt: "",
	};
}

export async function listPromptTemplates(db: TomeDb, agent: Agent, channelId: string | null): Promise<Skill[]> {
	const slugs = await projectCommands(db, agent, "prompts", channelId);
	if (!slugs.length) return [];
	const saved = new Set((await db.skills.list()).map((skill) => skill.slug));
	const prompts: Skill[] = [];
	for (const slug of slugs) {
		if (saved.has(slug)) continue;
		const prompt = await readPrompt(db, agent, channelId, slug);
		if (prompt) prompts.push(prompt);
	}
	return prompts;
}

export async function selectedPromptTemplate(
	db: TomeDb,
	agent: Agent,
	channelId: string,
	slug: string,
	revision: string,
) {
	if (await db.skills.get(slug)) throw new HttpError(409, `/${slug} is now a saved skill. Select the command again.`);
	const prompt = await readPrompt(db, agent, channelId, slug);
	if (!prompt?.template) throw new HttpError(403, `/${slug} is unavailable. Check the template file and read access.`);
	if (prompt.template.revision !== revision)
		throw new HttpError(409, `/${slug} changed. Remove it and select the command again to review the new prompt.`);
	return prompt;
}
