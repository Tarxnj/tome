import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { Type } from "typebox";
import { builtins } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { parseSchema, readJsonBody, sendJson, HttpError } from "@tome/kit/http";
import { assertSafeWorkspaceDir } from "../../../src/security.js";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import { systemErrorCode } from "../../../src/system-error.js";
import { isAbsolute } from "node:path";

const Project = Type.Object(
	{
		name: Type.String({ trim: true, minLength: 1, maxLength: 80 }),
		inherit: Type.Optional(Type.Boolean()),
		profileId: Type.Optional(Type.String({ minLength: 1 })),
		base: Type.String({ minLength: 1 }),
		directory: Type.Optional(Type.String({ trim: true, maxLength: 500 })),
		machine: Type.Optional(Type.String()),
		instructions: Type.Optional(Type.String({ maxLength: 12000 })),
	},
	{ additionalProperties: false },
);

export const projectsApp: AppExtension = {
	name: "projects",
	start({ db, options, events }) {
		return {
			async handle(request) {
				const { req, res, url, method } = request;
				if (url.pathname !== "/api/projects" || method !== "POST") return false;
				if (db.isolateWorkspaces) throw new HttpError(409, "Private chat folders cannot share a project.");
				const { inherit, base, name, directory, machine, instructions, profileId } = parseSchema(
					Project,
					await readJsonBody(req),
				);
				const profile = await db.getAgent(base);
				if (profileId && (await db.getAgent(profileId))?.kind !== "profile")
					throw new HttpError(400, "Unknown profile.");
				if (!profile || profile.paused || profile.hidden) throw new HttpError(404, "Choose an active agent.");
				let workspaceDir: string | undefined;
				if (machine) {
					if (
						!canAdministerWorkspace(request) ||
						options.disabledApps?.includes("execution") ||
						options.disabledExtensions?.includes("machines") ||
						!db.ssh.targets().has(machine)
					)
						throw new HttpError(403, "Choose a configured machine on the host.");
				} else {
					if (!directory || !isAbsolute(directory)) throw new HttpError(400, "Choose an absolute project folder.");
					try {
						workspaceDir = assertSafeWorkspaceDir(
							directory,
							db.dataDir,
							db.sensitiveInternalPaths(),
							db.workspacesDir,
						);
					} catch (error) {
						throw new HttpError(400, error instanceof Error ? error.message : "Invalid project folder.");
					}
				}
				const local = new Set<string>([
					...(db.ssh.root(machine) ? ["send_file", "powershell"] : [...builtins.files, ...builtins.shell]),
					...builtins.terminals,
					...builtins.machines,
				]);
				const enabledTools = profile.enabledTools.filter((tool) =>
					machine ? !local.has(tool) : !builtins.machines.some((name) => name === tool),
				);
				if (machine) enabledTools.push("remote_command");
				const creating = db.createProject({
					name,
					title: "Project",
					ownerProfileId:
						profileId ?? (profile.kind === "profile" ? profile.id : (profile.ownerProfileId ?? DEFAULT_AGENT_ID)),
					...(inherit && {
						defaults: {
							parentId: base,
							model: true,
							instructions: profile.kind === "project" && instructions === undefined,
						},
					}),
					provider: profile.provider,
					modelId: profile.modelId,
					thinkingLevel: profile.thinkingLevel,
					...(workspaceDir !== undefined && { workspaceDir }),
					projectMachine: machine || "",
					enabledTools,
					instructions: instructions ?? (profile.kind === "project" ? profile.instructions : ""),
					allowSubagents: profile.allowSubagents,
					allowDelegation: profile.allowDelegation,
					toolPolicy: "ask_destructive",
					a2aExposed: false,
				});
				const project = await creating.catch((error: unknown) => {
					const code = systemErrorCode(error);
					if (workspaceDir && (code === "EEXIST" || code === "ENOTDIR"))
						throw new HttpError(400, "Choose a project folder. Part of this path is a file.");
					throw error;
				});
				events.emit({ type: "agents.updated" });
				sendJson(res, 201, project);
				return true;
			},
		};
	},
};
