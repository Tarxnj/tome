import type { SqliteExecutor } from "@tome/kit/sqlite";
import { parseSchema } from "@tome/kit/http";
import { type MachineGrants, MachineGrantsSchema } from "@tome/shared";
import { projectAccess, projectPaths } from "../../projects/server/inheritance.js";

export const noAccess: MachineGrants = { chats: [], reply: false, run: false, imports: false };
export async function localGrants(sql: SqliteExecutor, peer: string) {
	const stored = await sql.get<{ grants: string }>(
		"SELECT grants FROM tome_app_machine_access WHERE access_id=?",
		peer,
	);
	return stored ? parseSchema(MachineGrantsSchema, JSON.parse(stored.grants)) : noAccess;
}

export async function readableChats(sql: SqliteExecutor, peer: string, grants: MachineGrants) {
	const paths = grants.projects && Object.keys(grants.projects).length ? await projectPaths(sql) : undefined;
	let allowed: Set<string> | undefined;
	if (grants.chats !== "all") {
		allowed = new Set(grants.chats);
		const created = await sql.all<{ channel: string; origin: string }>(
			"SELECT channel,origin FROM tome_app_machine_chats WHERE access_id=?",
			peer,
		);
		for (const row of created) if (row.origin === "run" ? grants.run : grants.imports) allowed.add(row.channel);
	}
	return (id: string, agentId: string) =>
		projectAccess(grants.projects, paths?.get(agentId), !allowed || allowed.has(id));
}
