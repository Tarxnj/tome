import { type ProjectCommands, projectCommands, commandFields } from "./project-commands.js";
import type { ExecutionEnv } from "@tome/environments";
import type { Agent, ProjectSkill } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import type { AgentContextValue } from "../../../src/agent-context.js";

function parseSkill(slug: string, text: string) {
	const match = /^---\n([\s\S]*?)\n---[ \t]*\n([\s\S]+)$/.exec(text.replaceAll("\r\n", "\n"));
	if (match?.[1] === undefined || match[2] === undefined) return;
	const fields = commandFields(match[1], "skills");
	if (!fields) return;
	const summary = fields.get("description");
	const instructions = match[2].trim();
	if (
		fields.get("name") !== slug ||
		!summary ||
		summary.length > 240 ||
		!instructions ||
		instructions.length > 16000 ||
		(fields.get("disable-model-invocation") ?? "false") !== "false"
	)
		return;
	return { summary, instructions };
}
async function projectFile(commands: ProjectCommands, slug: string) {
	const file = await commands.read(slug);
	if (!file) return;
	const parsed = parseSkill(slug, file.raw);
	return parsed && { ...parsed, slug, revision: file.revision };
}

export async function reviewSkills(
	db: TomeDb,
	agent: Agent,
	env?: ExecutionEnv,
	selected?: string,
): Promise<ProjectSkill[]> {
	const files = await projectCommands(db, agent, "skills", null, env);
	if (!files) return [];
	const slugs = await files.list();
	if (!slugs.length) return [];
	const grants = new Map((await approved(db, agent.id)).map((r) => [r.slug, r.revision]));
	const result: ProjectSkill[] = [];
	for (const slug of slugs) {
		if (selected && slug !== selected) continue;
		const skill = await projectFile(files, slug);
		if (skill) result.push({ ...skill, enabled: grants.get(slug) === skill.revision });
	}
	return result;
}

function approved(db: TomeDb, agent: string) {
	return db.sqlite.all<{ slug: string; revision: string }>(
		`SELECT slug,revision FROM tome_app_project_skills p WHERE agent=? AND NOT EXISTS
 (SELECT 1 FROM tome_app_skills s WHERE s.slug=p.slug) ORDER BY slug`,
		agent,
	);
}

export async function projectSkills(
	db: TomeDb,
	ctx: AgentContextValue,
	tools: readonly { name: string }[],
	slug?: string,
	env?: ExecutionEnv,
) {
	if (
		ctx.startedBy !== "user" ||
		db.isolateWorkspaces ||
		!tools.some((tool) => tool.name === "read") ||
		(ctx.allowedTools && !ctx.allowedTools.includes("read"))
	)
		return [];
	const grants = (await approved(db, ctx.agentId)).filter((g) => slug === undefined || g.slug === slug);
	if (!grants.length) return [];
	const agent = await db.getAgent(ctx.agentId, ctx.channelId);
	if (!agent || (ctx.machine && ctx.machine !== agent.projectMachine) || !agent.enabledTools.includes("load_skill"))
		return [];
	const files = await projectCommands(db, agent, "skills", ctx.channelId, env);
	if (!files) return [];
	const result = [];
	for (const grant of grants) {
		const file = await projectFile(files, grant.slug);
		if (file?.revision === grant.revision) result.push({ ...file, title: file.slug });
	}
	return result;
}
