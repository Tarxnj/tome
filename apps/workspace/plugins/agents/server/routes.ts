import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "@tome/kit/http";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import { assertSafeWorkspaceDir } from "../../../src/security.js";
import { removeWithTerminals } from "../../execution/server/terminals.js";
import { readMemory, saveMemory } from "./memory.js";
import {
	hasInstructionParent,
	CreateProfileSchema,
	AgentMemorySchema,
	ToolChangesSchema,
	UpdateAgentSchema,
} from "@tome/shared";
export const agentsApp: AppExtension = {
	name: "agents",
	start({ db, runtime, computer, events }) {
		return {
			async handle({ req, res, url, method }) {
				const path = url.pathname;
				if (method === "GET" && path === "/api/agents") {
					const includeHidden = url.searchParams.get("includeHidden") === "1";
					sendJson(res, 200, await db.listAgents(includeHidden));
					return true;
				}

				if (method === "POST" && path === "/api/agents") {
					const input = parseSchema(CreateProfileSchema, await readJsonBody(req, 65536));
					const profile = await db.createProfile(input);
					events.emit({ type: "agents.updated" });
					sendJson(res, 201, profile);
					return true;
				}
				const memory = path.match(/^\/api\/agents\/([^/]+)\/memory$/);
				if (memory && (method === "GET" || method === "PUT")) {
					const id = safeDecodeParam(memory[1]);
					const agent = await db.getAgent(id);
					if (agent?.kind !== "profile" || agent.hidden || db.isolateWorkspaces)
						throw new HttpError(404, "This agent has no shared memory.");
					const result =
						method === "GET"
							? await readMemory(db.sqlite, id)
							: await saveMemory(db.sqlite, id, parseSchema(AgentMemorySchema, await readJsonBody(req, 16384)));
					sendJson(res, 200, result);
					return true;
				}
				const toolAccess = path.match(/^\/api\/agents\/([^/]+)\/tools$/);
				if (method === "PATCH" && toolAccess) {
					const changes = parseSchema(ToolChangesSchema, await readJsonBody(req));
					if (!(await db.changeTools(safeDecodeParam(toolAccess[1]), changes)))
						throw new HttpError(404, "Agent not found.");
					events.emit({ type: "agents.updated" });
					sendJson(res, 200, { ok: true });
					return true;
				}

				const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
				if (agentMatch) {
					const agentId = safeDecodeParam(agentMatch[1]);
					if (method === "GET") {
						const agent = await db.getAgent(agentId);
						if (!agent) throw new HttpError(404, "Agent not found.");
						sendJson(res, 200, agent);
						return true;
					}
					if (method === "PATCH") {
						const patch = parseSchema(UpdateAgentSchema, await readJsonBody(req));
						if (patch.resumeDefaults === "instructions") {
							const parentId = (await db.getAgent(agentId))?.defaults?.parentId;
							if (parentId && (await db.getAgent(parentId))?.kind !== "project")
								throw new HttpError(400, "Only a parent project can provide project instructions.");
						}
						if (patch.workspaceDir !== undefined) {
							try {
								patch.workspaceDir = assertSafeWorkspaceDir(
									patch.workspaceDir,
									db.dataDir,
									db.sensitiveInternalPaths(),
									db.workspacesDir,
								);
							} catch (error) {
								throw new HttpError(
									400,
									error instanceof Error ? error.message : "Invalid workspace directory.",
								);
							}
						}
						if (patch.instructionFiles === "parents") {
							const current = await db.getAgent(agentId);
							if (!current) throw new HttpError(404, "Agent not found.");
							const parent = current.defaults && (await db.getAgent(current.defaults.parentId));
							if (db.isolateWorkspaces || !hasInstructionParent(current, parent, patch.workspaceDir))
								throw new HttpError(400, "Choose a local project inside its linked parent folder.");
						}
						const updated = await db.updateAgent(agentId, patch);
						if (!updated) throw new HttpError(404, "Agent not found.");
						events.emit({ type: "agents.updated" });
						sendJson(res, 200, updated);
						return true;
					}
					if (method === "DELETE") {
						if (agentId === DEFAULT_AGENT_ID) {
							throw new HttpError(400, "The default agent cannot be deleted.");
						}
						if ((await db.listAgents(true)).some((agent) => agent.defaults?.parentId === agentId))
							throw new HttpError(409, "Another project still inherits settings from this agent.");
						if (
							await db.sqlite.get(
								"SELECT 1 FROM tome_app_channels WHERE profile_id=? AND agent_id<>? LIMIT 1",
								agentId,
								agentId,
							)
						)
							throw new HttpError(
								409,
								"This profile still has project chats. Remove those chats before deleting it.",
							);
						await runtime.deleteAgentCleanup(agentId);
						await computer.closeAgent(agentId);
						await db.approvals.cancelForAgent(agentId);
						const removed = await removeWithTerminals(db, { agentId }, () => db.deleteAgent(agentId));
						if (!removed) throw new HttpError(404, "Agent not found.");
						for (const { id } of removed) events.emit({ type: "channel.deleted", channelId: id });
						events.emit({ type: "agents.updated" });
						await runtime.refreshSavedTools();
						sendJson(res, 200, { ok: true });
						return true;
					}
				}

				return false;
			},
		};
	},
};
