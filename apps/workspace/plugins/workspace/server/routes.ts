import { workspaceFolders } from "./folders.js";
import { pendingWork } from "./pending-work.js";
import { Guard } from "typebox/guard";
import { maxSearchCharacters } from "./search.js";
import { provideObject } from "@tome/spine/objects";
import { sampleProcess } from "@tome/spine/workers";
import type { AppExtension, HostSession } from "../../../src/extensions/app-registry.js";
import { HttpError, objectRoute, sendJson, readJsonBody, parseSchema } from "@tome/spine/http";
import { assertSafeWorkspaceDir } from "../../../src/security.js";
import { sendAppearance } from "../../../src/http/web-assets.js";
import {
	workerActivity,
	DiagnosticsChangeSchema,
	readSchema,
	UpdateSettingsSchema,
	UserSettingsSchema,
} from "@tome/shared";
export const workspaceApp: AppExtension = {
	name: "workspace",
	toolGroups: ["history", "manuals"],
	start({ db, runtime, events }) {
		const activity = provideObject<typeof workerActivity, HostSession>(workerActivity, {
			allow: ({ principal }) => !principal.device,
			open: () => ({
				read: async (signal) => ({
					pool: await runtime.inspectWorkers(signal),
					host: sampleProcess(),
					at: Date.now(),
				}),
				methods: {},
			}),
		});
		const workers = objectRoute(activity, { limit: 0 });
		return {
			objects: [activity],
			async handle(request) {
				const { req, res, url, method, device } = request;
				const path = url.pathname;
				if (path === "/api/diagnostics/tasks") {
					if (device) throw new HttpError(403, "Inspect tasks on the host.");
					if (method !== "GET") throw new HttpError(405, "Task inspection is read-only.");
					sendJson(res, 200, await pendingWork(db, await runtime.taskGraph()));
					return true;
				}
				if (path === "/api/diagnostics/workers") {
					if (method !== "GET") throw new HttpError(405, "Worker activity is read-only.");
					await workers(request, request, "local", "host");
					return true;
				}
				if (path === "/api/diagnostics" || path === "/api/diagnostics/traces") {
					if (device) throw new HttpError(403, "Manage diagnostics on the host.");
					const recorder = runtime.diagnostics;
					if (!recorder) throw new HttpError(503, "Local diagnostics unavailable.");
					if (path === "/api/diagnostics/traces") {
						if (method !== "GET") return false;
						sendJson(res, 200, await recorder.traces(db, url.searchParams));
						return true;
					}
					if (method === "PATCH")
						recorder.setEnabled(parseSchema(DiagnosticsChangeSchema, await readJsonBody(req)).enabled);
					else if (method === "DELETE") recorder.clear();
					else if (method !== "GET") return false;
					sendJson(res, 200, recorder.snapshot());
					return true;
				}
				if (method === "GET" && path === "/api/workspace-folders") {
					sendJson(res, 200, await workspaceFolders(db, url.searchParams));
					return true;
				}
				if (method === "GET" && path === "/api/extension-views") {
					sendJson(res, 200, runtime.views);
					return true;
				}
				if (method === "GET" && path === "/api/tool-views") {
					sendJson(res, 200, runtime.views.tools);
					return true;
				}
				if (method === "GET" && path === "/api/ui-extensions") {
					sendJson(res, 200, runtime.views.ui);
					return true;
				}
				if (method === "GET" && path === "/api/appearance.css") {
					sendAppearance(res, db.dataDir);
					return true;
				}

				if (method === "GET" && path === "/api/search") {
					const q = url.searchParams.get("q") || "";
					if (!Guard.IsMaxLength(q, maxSearchCharacters))
						throw new HttpError(400, `Search up to ${maxSearchCharacters} characters.`);
					const rawLimit = url.searchParams.get("limit");
					const parsedLimit = rawLimit ? Number(rawLimit) : 15;
					const limit = Number.isFinite(parsedLimit) ? parsedLimit : 15;
					const results = await db.searchGlobal(q, limit, url.searchParams.get("profile"));
					sendJson(res, 200, results);
					return true;
				}

				if (method === "GET" && path === "/api/settings") {
					sendJson(res, 200, readSchema(UserSettingsSchema, await db.getSettings()));
					return true;
				}

				if (method === "PATCH" && path === "/api/settings") {
					const patch = parseSchema(UpdateSettingsSchema, await readJsonBody(req));
					if (patch.defaultWorkspaceDir !== undefined) {
						try {
							patch.defaultWorkspaceDir = assertSafeWorkspaceDir(
								patch.defaultWorkspaceDir,
								db.dataDir,
								db.sensitiveInternalPaths(),
								db.workspacesDir,
							);
						} catch (error) {
							throw new HttpError(400, error instanceof Error ? error.message : "Invalid workspace directory.");
						}
					}
					const saved = await db.updateSettings(patch);
					events.emit({ type: patch.defaultWorkspaceDir ? "agents.updated" : "settings.updated" });
					sendJson(res, 200, readSchema(UserSettingsSchema, saved));
					return true;
				}

				return false;
			},
		};
	},
};
