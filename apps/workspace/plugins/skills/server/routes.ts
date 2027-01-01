import type { ExecutionEnv } from "@tome/environments";
import type { Agent } from "@tome/shared";
import { requireMachineAccess } from "../../execution/server/machine-work.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "@tome/kit/http";
import { conversationId } from "@tome/agent";
import { AgentContextState, type AgentContextValue } from "../../../src/agent-context.js";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import { bindProfile } from "../../agents/server/profile.js";
import { reviewSkills } from "./project-skills.js";
import { listPromptTemplates } from "./project-prompts.js";
import { ProjectSkillChoice, CreateSkillSchema, UpdateSkillSchema } from "@tome/shared";
export const skillsApp: AppExtension = {
	name: "skills",
	toolGroups: ["skills"],
	start({ db, events, runtime, options }) {
		const changed = () => events.emit({ type: "skills.updated" });
		const filesEnabled = !options.disabledExtensions?.includes("files");
		return {
			async handle(request) {
				const { req, res, method, url } = request;
				async function readProject<T>(
					agent: Agent,
					channel: string | null,
					read: (env?: ExecutionEnv) => Promise<T[]>,
				) {
					const machine = agent.projectMachine;
					if (!machine) return read();
					if (
						!agent.enabledTools.includes("read") ||
						!db.ssh.root(machine) ||
						options.disabledExtensions?.includes("machines") ||
						options.disabledApps?.includes("execution")
					)
						return [];
					const check = () => requireMachineAccess(db, agent.id, machine, "read", request);
					await check();
					const remote = await runtime.remoteWorkspace(agent, channel ?? "");
					if (!remote) return [];
					const result = await read(remote.env);
					await check();
					return result;
				}
				const reviewed = (agent: Agent, slug?: string) =>
					readProject(agent, null, (env) => reviewSkills(db, agent, env, slug));
				const path = url.pathname;
				const templates = /^\/api\/skills\/templates\/([^/]+)$/.exec(path);
				if (method === "GET" && templates) {
					const channelId = url.searchParams.get("channelId");
					const id = safeDecodeParam(templates[1]);
					const profileId = url.searchParams.get("profileId");
					let readable = filesEnabled;
					if (channelId !== null) {
						const channel = await db.getChannel(channelId);
						if (!channel || channel.agentId !== id || (profileId && channel.profileId !== profileId))
							throw new HttpError(403, "Choose the conversation's workspace.");
						const context = await runtime.store.getState<AgentContextValue>(
							conversationId(channel.runtimeConversationId),
							AgentContextState.namespace,
						);
						readable =
							readable &&
							!!context &&
							!context.machine &&
							(!context.allowedTools || context.allowedTools.includes("read"));
					}
					let agent = await db.getAgent(id, channelId ?? undefined);
					if (agent?.kind === "profile" && profileId && profileId !== agent.id)
						throw new HttpError(403, "Choose a valid profile.");
					if (agent?.kind === "project" && !channelId)
						agent = bindProfile(agent, await db.getAgent(profileId ?? DEFAULT_AGENT_ID));
					if (!agent || agent.hidden || agent.paused) throw new HttpError(404, "Workspace unavailable.");
					const project = agent;
					sendJson(
						res,
						200,
						readable
							? await readProject(project, channelId, (env) => listPromptTemplates(db, project, channelId, env))
							: [],
					);
					return true;
				}
				if (method === "GET" && path === "/api/skills") {
					sendJson(res, 200, await db.skills.list());
					return true;
				}

				if (method === "POST" && path === "/api/skills") {
					const input = parseSchema(CreateSkillSchema, await readJsonBody(req));
					const saved = await db.skills.create(input);
					if (!saved)
						throw new HttpError(
							409,
							"That command already exists. Edit the saved skill or choose a different name.",
						);
					changed();
					sendJson(res, 201, saved);
					return true;
				}

				const project = /^\/api\/skills\/project\/([^/]+)$/.exec(path);
				if (project && (method === "GET" || method === "PUT")) {
					const agent = await db.getAgent(safeDecodeParam(project[1]));
					if (!agent || agent.hidden) throw new HttpError(404, "Project unavailable.");
					if (method === "GET") sendJson(res, 200, filesEnabled ? await reviewed(agent) : []);
					else {
						const choice = parseSchema(ProjectSkillChoice, await readJsonBody(req, 512));
						if (choice.enabled) {
							if (!filesEnabled) throw new HttpError(403, "Project skills require file access.");
							if (await db.skills.get(choice.slug))
								throw new HttpError(409, "A saved skill already uses this name.");
							const [file] = await reviewed(agent, choice.slug);
							if (file?.revision !== choice.revision)
								throw new HttpError(409, "The skill changed. Refresh and review it again.");
							await db.sqlite.run(
								"INSERT INTO tome_app_project_skills(agent,slug,revision) VALUES(?,?,?) ON CONFLICT(agent,slug) DO UPDATE SET revision=excluded.revision",
								agent.id,
								choice.slug,
								choice.revision,
							);
						} else
							await db.sqlite.run(
								"DELETE FROM tome_app_project_skills WHERE agent=? AND slug=?",
								agent.id,
								choice.slug,
							);
						changed();
						sendJson(res, 200, { ok: true });
					}
					return true;
				}
				const skillMatch = path.match(/^\/api\/skills\/([^/]+)$/);
				if (skillMatch) {
					const slug = safeDecodeParam(skillMatch[1]);
					if (method === "GET") {
						const skill = await db.skills.get(slug);
						if (!skill) throw new HttpError(404, "Skill not found.");
						sendJson(res, 200, skill);
						return true;
					}
					if (method === "PATCH") {
						const patch = parseSchema(UpdateSkillSchema, await readJsonBody(req));
						const saved = await db.skills.update(slug, patch);
						if (!saved) throw new HttpError(404, "Skill not found.");
						changed();
						sendJson(res, 200, saved);
						return true;
					}
					if (method === "DELETE") {
						const ok = await db.skills.delete(slug);
						if (!ok) throw new HttpError(404, "Skill not found.");
						changed();
						sendJson(res, 200, { ok: true });
						return true;
					}
				}

				return false;
			},
		};
	},
};
