import { type ProjectCommands, projectCommands, commandFields } from "./project-commands.js";
import type { ExecutionEnv } from "@tome/environments";
import { HttpError } from "@tome/kit/http";
import type { Agent, Skill } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";

function promptFile(slug: string, raw: string) {
	let instructions = raw.replaceAll("\r\n", "\n").trim();
	let title = slug;
	let summary = "";
	let positional = false;
	if (instructions.startsWith("---\n")) {
		const end = instructions.indexOf("\n---\n", 4);
		if (end < 0) return;
		const fields = commandFields(instructions.slice(4, end), "prompts");
		if (!fields) return;
		positional = fields.get("arguments") === "positional";
		if (fields.has("arguments") && !positional) return;
		title = fields.get("title") ?? slug;
		summary = fields.get("description") ?? "";
		instructions = instructions.slice(end + 5).trim();
	}
	if (!title || title.length > 80 || summary.length > 240 || !instructions || instructions.length > 16_000) return;
	return { title, summary, instructions, positional };
}

async function readPrompt(files: ProjectCommands, agent: Agent, slug: string): Promise<Skill | undefined> {
	const file = await files.read(slug);
	if (!file) return;
	const parsed = promptFile(slug, file.raw);
	if (!parsed) return;
	const { positional, ...prompt } = parsed;
	return {
		slug,
		...prompt,
		template: { revision: file.revision, ...(positional && { arguments: "positional" }) },
		agentIds: [agent.id],
		discoverable: false,
		shareWithPeers: false,
		createdAt: "",
		updatedAt: "",
	};
}

export async function listPromptTemplates(
	db: TomeDb,
	agent: Agent,
	channelId: string | null,
	env?: ExecutionEnv,
): Promise<Skill[]> {
	const files = await projectCommands(db, agent, "prompts", channelId, env);
	if (!files) return [];
	const slugs = await files.list();
	if (!slugs.length) return [];
	const saved = new Set((await db.skills.list()).map((skill) => skill.slug));
	const prompts: Skill[] = [];
	for (const slug of slugs) {
		if (saved.has(slug)) continue;
		const prompt = await readPrompt(files, agent, slug);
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
	env?: ExecutionEnv,
) {
	if (await db.skills.get(slug)) throw new HttpError(409, `/${slug} is now a saved skill. Select the command again.`);
	const files = await projectCommands(db, agent, "prompts", channelId, env);
	const prompt = files && (await readPrompt(files, agent, slug));
	if (!prompt?.template) throw new HttpError(403, `/${slug} is unavailable. Check the template file and read access.`);
	if (prompt.template.revision !== revision)
		throw new HttpError(409, `/${slug} changed. Remove it and select the command again to review the new prompt.`);
	return prompt;
}
