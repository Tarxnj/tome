import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { safeDecodeParam, HttpError, sendJson } from "@tome/spine/http";
import { WorkspaceUnavailable } from "../../execution/server/remote-workspace.js";
export const toolsApp: AppExtension = {
	name: "tools",
	toolGroups: ["tools"],
	start({ db, runtime, options }) {
		return {
			async handle({ res, method, url }) {
				const path = url.pathname;
				if (method === "GET" && path === "/api/tools") {
					const agents = await db.listAgents(false);
					sendJson(res, 200, {
						disabledExtensions: options.disabledExtensions ?? [],
						extensionTools: runtime.extensionTools,
						agents: await Promise.all(
							agents.map(async (agent) => {
								let available: string[] = [];
								try {
									if (!agent.paused) available = await runtime.availableTools(agent, false, true);
								} catch (error) {
									if (!(error instanceof WorkspaceUnavailable)) throw error;
								}
								return { id: agent.id, selected: agent.enabledTools, available };
							}),
						),
					});
					return true;
				}
				const savedToolMatch = path.match(/^\/api\/agents\/([^/]+)\/tools\/(custom_[a-z][a-z0-9_]{0,39})$/);
				if (method === "DELETE" && savedToolMatch?.[2]) {
					const removed = await runtime.removeSavedTool(safeDecodeParam(savedToolMatch[1]), savedToolMatch[2]);
					if (!removed) throw new HttpError(404, "Saved tool not found.");
					sendJson(res, 200, { ok: true });
					return true;
				}

				return false;
			},
		};
	},
};
