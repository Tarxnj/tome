import { projectAccess, projectPaths } from "../../projects/server/inheritance.js";
import { ProjectAccessSchema, AgentWorkSchema, readSchema, type MachineList } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { WorkspaceUnavailable } from "./remote-workspace.js";

export async function workRules(db: TomeDb): Promise<MachineList["work"]> {
	const rows = await db.sqlite.all<{ machine: string; agents: string; projects: string | null; revision: number }>(
		"SELECT machine,agents,projects,revision FROM tome_app_ssh_work",
	);
	return Object.fromEntries(
		rows.map(({ machine, agents, projects, revision }) => [
			machine,
			{
				agents: readSchema(AgentWorkSchema, JSON.parse(agents)),
				revision,
				...(projects ? { projects: readSchema(ProjectAccessSchema, JSON.parse(projects)) } : {}),
			},
		]),
	);
}

export async function assignedMachines(db: TomeDb, agentId: string, names: string[]) {
	if (!names.length) return [];
	const rules = await workRules(db);
	const path = Object.values(rules).some((rule) => rule.projects)
		? (await projectPaths(db.sqlite, agentId)).get(agentId)
		: undefined;
	return names.filter((name) => {
		const rule = Object.hasOwn(rules, name) ? rules[name] : undefined;
		return rule
			? projectAccess(rule.projects, path, rule.agents === "all" || rule.agents.includes(agentId))
			: !db.ssh.managed(name);
	});
}

export async function requireWork(db: TomeDb, agentId: string, machine: string) {
	if (!(await assignedMachines(db, agentId, [machine])).length)
		throw new WorkspaceUnavailable(`This agent does not have access to ${machine}. Check Settings → Devices.`);
}
