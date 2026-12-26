import { parseJsonStringArray } from "../../../src/storage/database-records.js";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import { type Agent, type ProjectAccess, parentAllowsTool } from "@tome/shared";

// A project may narrow its parent's tools. New parent grants never expand the original selection.
export function resolveProjects(agents: Agent[]): Agent[] {
	const byId = new Map(agents.map((agent) => [agent.id, agent]));
	const resolved = new Map<string, Agent>();
	function resolve(agent: Agent, seen: Set<string>): Agent {
		const link = agent.defaults;
		if (!link) return agent;
		const cached = resolved.get(agent.id);
		if (cached) return cached;
		const parent = byId.get(link.parentId);
		if (!parent || seen.has(agent.id)) return { ...agent, paused: true, enabledTools: [] };
		seen.add(agent.id);
		const from = resolve(parent, seen);
		const effective = {
			...agent,
			...(link.model ? { provider: from.provider, modelId: from.modelId, thinkingLevel: from.thinkingLevel } : {}),
			...(link.instructions && from.kind === "profile"
				? { defaults: { ...link, instructions: false }, instructions: "" }
				: link.instructions
					? { instructions: from.instructions }
					: {}),
			enabledTools: agent.enabledTools.filter((tool) => parentAllowsTool(agent, from, tool)),
			allowSubagents: agent.allowSubagents && from.allowSubagents,
			allowDelegation: agent.allowDelegation && from.allowDelegation,
			paused: agent.paused || from.paused,
		};
		resolved.set(agent.id, effective);
		return effective;
	}
	return agents.map((agent) => resolve(agent, new Set()));
}

// UNION visits each ancestor once, even if a damaged parent link forms a cycle.
export function projectLineage(scope: "single" | "all") {
	return `WITH RECURSIVE tree(project,ancestor) AS (
		SELECT id,id FROM tome_app_agents ${scope === "single" ? "WHERE id=?" : ""}
		UNION
		SELECT t.project,json_extract(a.defaults_json,'$.parentId') FROM tree t
		JOIN tome_app_agents a ON t.ancestor=a.id WHERE a.defaults_json IS NOT NULL
	) SELECT * FROM tree`;
}

export async function projectPaths(db: SqliteExecutor, project?: string) {
	const source = project === undefined ? "tome_app_lineage" : `(${projectLineage("single")})`;
	const rows = await db.all<{ project: string; path: string }>(
		`SELECT l.project, json_group_array(l.ancestor) AS path
		 FROM ${source} l JOIN tome_app_agents a ON a.id=l.ancestor
		 GROUP BY l.project HAVING max(a.defaults_json IS NULL)`,
		...(project === undefined ? [] : [project]),
	);
	return new Map(rows.map((row) => [row.project, parseJsonStringArray(row.path)]));
}

export function projectAccess(rules: ProjectAccess | undefined, path: string[] | undefined, direct: boolean) {
	if (!rules || !Object.keys(rules).length) return direct;
	if (!path) return false;
	return !path.some((id) => rules[id] === "block") && (direct || path.some((id) => rules[id] === "allow"));
}
