import { parseDocument, isMap } from "yaml";
import { type ProjectCommands, projectCommands } from "./project-commands.js";
import type { ExecutionEnv } from "@tome/environments";
import type { Agent, ProjectSkill, Skill } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import type { AgentContextValue } from "../../../src/agent-context.js";

function parseSkill(slug: string, text: string) {
	const match = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text.replaceAll("\r\n", "\n"));
	if (match?.[1] === undefined || match[2] === undefined) return;
	const header = parseDocument(match[1], { schema: "failsafe", strict: true, logLevel: "silent" });
	if (header.errors.length || header.warnings.length || !isMap(header.contents)) return;
	const summary = header.get("description");
	const compatibility = header.get("compatibility") ?? "";
	const manual = header.get("disable-model-invocation");
	if (
		header.get("name") !== slug ||
		typeof summary !== "string" ||
		!summary.trim() ||
		[...summary.trim()].length > 1024 ||
		typeof compatibility !== "string" ||
		(header.has("compatibility") && (!compatibility.trim() || [...compatibility].length > 500)) ||
		(manual !== undefined && manual !== "true" && manual !== "false")
	)
		return;
	return {
		frontmatter: match[1],
		compatibility: compatibility.trim(),
		summary: summary.trim(),
		instructions: match[2],
		...(manual === "true" && { manual: true }),
	};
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
		if (skill) {
			const { compatibility: _, ...entry } = skill;
			result.push({ ...entry, enabled: grants.get(slug) === skill.revision });
		}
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

async function enabledFiles(db: TomeDb, agent: Agent, channel: string | null, env?: ExecutionEnv, slug?: string) {
	if (db.isolateWorkspaces) return [];
	const grants = (await approved(db, agent.id)).filter((g) => slug === undefined || g.slug === slug);
	if (!grants.length) return [];
	const files = await projectCommands(db, agent, "skills", channel, env);
	if (!files) return [];
	const result = [];
	for (const grant of grants) {
		const file = await projectFile(files, grant.slug);
		if (file?.revision !== grant.revision) continue;
		const folder = `.agents/skills/${file.slug}`;
		const instructions = [
			`Skill file: ${folder}/SKILL.md`,
			...(file.compatibility ? [`Compatibility: ${file.compatibility}`] : []),
			`Resolve relative paths under ${folder}/ in this workspace. Read references, scripts and assets as needed. Use only permitted tools. Skill metadata grants no permissions.`,
			file.instructions,
		].join("\n\n");
		result.push({
			slug: file.slug,
			revision: file.revision,
			manual: file.manual,
			summary: file.summary,
			title: file.slug,
			instructions,
		});
	}
	return result;
}

export async function projectSkillCommands(
	db: TomeDb,
	agent: Agent,
	channel: string | null,
	env?: ExecutionEnv,
	slug?: string,
): Promise<Skill[]> {
	const skills = await enabledFiles(db, agent, channel, env, slug);
	return skills.map(({ slug, title, instructions, summary, revision }) => ({
		slug,
		title,
		summary,
		instructions,
		template: { revision, arguments: "skill" },
		agentIds: [agent.id],
		discoverable: false,
		shareWithPeers: false,
		createdAt: "",
		updatedAt: "",
	}));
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
		!tools.some((tool) => tool.name === "read") ||
		(ctx.allowedTools && !ctx.allowedTools.includes("read"))
	)
		return [];
	const agent = await db.getAgent(ctx.agentId, ctx.channelId);
	if (!agent || (ctx.machine && ctx.machine !== agent.projectMachine) || !agent.enabledTools.includes("load_skill"))
		return [];
	return (await enabledFiles(db, agent, ctx.channelId, env, slug)).filter((skill) => !skill.manual);
}
