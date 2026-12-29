import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { HttpError } from "@tome/kit/http";
import type { Agent } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { assertWithinWorkspace } from "../../../src/security.js";

type Folder = "skills" | "prompts";
export const commandName = /^[a-z0-9][a-z0-9-]{1,39}$/;

export function commandDirectory(agent: Agent, folder: Folder) {
	return join(agent.workspaceDir, folder === "skills" ? ".agents" : ".tome", folder);
}

export async function projectCommands(db: TomeDb, agent: Agent, folder: Folder, channelId?: string | null) {
	if (agent.projectMachine || !agent.enabledTools.includes("read") || (db.isolateWorkspaces && !channelId)) return [];
	const root = commandDirectory(agent, folder);
	try {
		if (assertWithinWorkspace(agent.workspaceDir, root, db.sensitiveInternalPaths(), db) !== root) return [];
	} catch {
		return [];
	}
	const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
		throw new HttpError(503, `Could not list project ${folder}. Check the folder and try again.`);
	});
	const skills = folder === "skills";
	return entries
		.filter((file) => (skills ? file.isDirectory() : file.isFile() && file.name.endsWith(".md")))
		.filter((file) => commandName.test(skills ? file.name : file.name.slice(0, -3)))
		.sort((a, b) => a.name.localeCompare(b.name))
		.slice(0, skills ? 64 : 32)
		.map((file) => (skills ? file.name : file.name.slice(0, -3)));
}

export function commandFields(header: string, folder: Folder) {
	const fields = new Map<string, string>();
	for (const line of header.split("\n")) {
		if (!line.trim() || line.trimStart().startsWith("#")) continue;
		const field = /^([a-zA-Z0-9_-]+):[ \t]*(.*)$/.exec(line);
		if (!field?.[1] || field[2] === undefined || fields.has(field[1])) return;
		if (folder === "prompts" && field[1] !== "title" && field[1] !== "description") return;
		fields.set(field[1], field[2].trim().replace(/^(["'])(.*)\1$/, "$2"));
	}
	return fields;
}
