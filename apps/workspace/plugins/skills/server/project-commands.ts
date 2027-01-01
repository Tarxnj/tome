import { readdir } from "node:fs/promises";
import path from "node:path";
import type { ExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { HttpError } from "@tome/kit/http";
import type { Agent } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { assertWithinWorkspace, sha256Hex } from "../../../src/security.js";
import { permitsWorkspaceRead, readWorkspaceText } from "../../coding/server/read-text.js";
import { assignedMachines } from "../../execution/server/machine-work.js";
import { isRemote, onMachine, remotePath, remotePaths } from "../../execution/server/remote-workspace.js";

type Folder = "skills" | "prompts";
const commandName = /^[a-z0-9][a-z0-9-]{1,39}$/;

async function entries(db: TomeDb, agent: Agent, root: string, folder: Folder, env?: ExecutionEnv) {
	const skills = folder === "skills";
	const failed = () => new HttpError(503, `Could not list project ${folder}. Check the folder and try again.`);
	if (env) {
		let directory: string;
		try {
			directory = await remotePath(env, root);
		} catch {
			return [];
		}
		const result = await env.listDir(directory, BACKGROUND_CONTEXT);
		if (!result.ok) {
			if (result.error.code === "not_found") return [];
			throw failed();
		}
		return result.value.filter((file) => file.kind === (skills ? "directory" : "file")).map((file) => file.name);
	}
	try {
		if (assertWithinWorkspace(agent.workspaceDir, root, db.sensitiveInternalPaths(), db) !== root) return [];
	} catch {
		return [];
	}
	const files = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
		throw failed();
	});
	return files.filter((file) => (skills ? file.isDirectory() : file.isFile())).map((file) => file.name);
}

export async function projectCommands(
	db: TomeDb,
	profile: Agent,
	folder: Folder,
	channel: string | null,
	environment?: ExecutionEnv,
) {
	const agent = onMachine(db, profile);
	if (!agent.enabledTools.includes("read") || (db.isolateWorkspaces && !channel)) return;
	const machine = agent.projectMachine;
	const env = isRemote(environment) ? environment : undefined;
	if (machine ? !env || env.id !== `ssh:${machine}` || env.cwd !== agent.workspaceDir : env) return;
	const registration = machine ? db.ssh.managed(machine)?.id : undefined;
	const authorized = async () =>
		!machine ||
		(registration === db.ssh.managed(machine)?.id &&
			agent.workspaceDir === db.ssh.root(machine) &&
			(await assignedMachines(db, agent.id, [machine])).length > 0);
	if (!(await authorized())) return;
	const { join } = env ? remotePaths(env.cwd) : path;
	const skills = folder === "skills";
	const root = join(agent.workspaceDir, skills ? ".agents" : ".tome", folder);
	return {
		async list() {
			if (!(await permitsWorkspaceRead(db, agent, channel, root)) || !(await authorized())) return [];
			const names = await entries(db, agent, root, folder, env);
			if (!(await authorized())) return [];
			return names
				.filter((name) => skills || name.endsWith(".md"))
				.filter((name) => commandName.test(skills ? name : name.slice(0, -3)))
				.sort((a, b) => a.localeCompare(b))
				.slice(0, skills ? 64 : 32)
				.map((name) => (skills ? name : name.slice(0, -3)));
		},
		async read(slug: string) {
			if (!commandName.test(slug) || !(await authorized())) return;
			const file = skills ? join(root, slug, "SKILL.md") : join(root, `${slug}.md`);
			const raw = await readWorkspaceText(db, agent, channel, file, skills ? 65_536 : 16_384, env);
			if (!raw || !(await authorized())) return;
			const revision = sha256Hex(JSON.stringify(machine ? [machine, registration, file, raw] : [file, raw]));
			return { raw, revision };
		},
	};
}

export type ProjectCommands = NonNullable<Awaited<ReturnType<typeof projectCommands>>>;

export function commandFields(header: string, folder: Folder) {
	const fields = new Map<string, string>();
	for (const line of header.split("\n")) {
		if (!line.trim() || line.trimStart().startsWith("#")) continue;
		const field = /^([a-zA-Z0-9_-]+):[ \t]*(.*)$/.exec(line);
		if (!field?.[1] || field[2] === undefined || fields.has(field[1])) return;
		if (folder === "prompts" && field[1] !== "title" && field[1] !== "description" && field[1] !== "arguments")
			return;
		fields.set(field[1], field[2].trim().replace(/^(["'])(.*)\1$/, "$2"));
	}
	return fields;
}
