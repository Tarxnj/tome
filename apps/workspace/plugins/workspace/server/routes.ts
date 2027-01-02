import { interfacePreferences } from "../../appearance/server/preferences.js";
import { sessionGuide } from "../../home/server/guide-progress.js";
import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { PolicyLocked } from "@tome/kit/policy";
import { workspaceFolders } from "./folders.js";
import { pendingWork } from "./pending-work.js";
import { Guard } from "typebox/guard";
import { maxSearchCharacters } from "./search.js";
import { workerReport } from "./worker-activity.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, objectRoute, sendJson, readJsonBody, parseSchema } from "@tome/kit/http";
import { assertSafeWorkspaceDir } from "../../../src/security.js";
import { sendAppearance } from "../../../src/http/web-assets.js";
import {
	DiagnosticsChangeSchema,
	TaskPageSchema,
	readSchema,
	UpdateSettingsSchema,
	UserSettingsSchema,
} from "@tome/shared";
export const workspaceApp: AppExtension = {
	name: "workspace",
	toolGroups: ["history", "manuals"],
	start({ db, runtime, events }) {
		const activity = workerReport(runtime);
		const workers = objectRoute(activity, { limit: 0, defaultVersion: 1 });
		return {
			objects: [activity],
			async handle(request) {
				const { req, res, url, method } = request;
				const path = url.pathname;
				if (path === "/api/preferences" || path === "/api/preferences/photo") {
					if (await interfacePreferences(db, request)) events.emit({ type: "preferences.updated" });
					return true;
				}
				if (path === "/api/session-guide") {
					await sessionGuide(db, request);
					return true;
				}
				if (path === "/api/diagnostics/tasks") {
					if (!canAdministerWorkspace(request)) throw new HttpError(403, "Inspect tasks on the host.");
					if (method !== "GET") throw new HttpError(405, "Task inspection is read-only.");
					const page = parseSchema(TaskPageSchema, Object.fromEntries(url.searchParams));
					if (
						(page.focus && (page.after || page.related)) ||
						(page.waitFrom && !page.focus) ||
						(page.stepBefore && (!page.focus || page.waitFrom)) ||
						new Set(url.searchParams.keys()).size !== url.searchParams.size
					)
						throw new HttpError(400, "Choose a single task filter.");
					sendJson(res, 200, await pendingWork(db, await runtime.taskGraph(), page));
					return true;
				}
				if (path === "/api/diagnostics/workers") {
					if (method !== "GET") throw new HttpError(405, "Worker activity is read-only.");
					await workers(request, request, "local", "host");
					return true;
				}
				if (path === "/api/diagnostics" || path === "/api/diagnostics/traces") {
					if (!canAdministerWorkspace(request)) throw new HttpError(403, "Manage diagnostics on the host.");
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

				if (path === "/api/managed-policy" || path === "/api/managed-policy/reload") {
					if (path.endsWith("/reload")) {
						if (!canAdministerWorkspace(request))
							throw new HttpError(403, "Reload managed settings on the host.");
						if (method !== "POST") throw new HttpError(405, "Use POST to reload managed settings.");
						db.policy.reload();
						events.emit({ type: "settings.updated" });
					} else if (method !== "GET") throw new HttpError(405, "Managed settings are read-only.");
					sendJson(res, 200, await db.managedPolicy());
					return true;
				}

				const pluginSettings = /^\/api\/plugin-settings\/([a-z][a-z0-9-]{0,63})$/.exec(path);
				if (pluginSettings?.[1]) {
					if (method !== "PATCH") throw new HttpError(405, "Use PATCH to update plugin preferences.");
					if (!canAdministerWorkspace(request))
						throw new HttpError(403, "Change plugin settings on the host or an authorized device.");
					try {
						await db.updatePluginSettings(pluginSettings[1], await readJsonBody(req, 32768));
					} catch (error) {
						if (error instanceof PolicyLocked) throw new HttpError(403, error.message);
						throw error;
					}
					events.emit({ type: "settings.updated" });
					sendJson(res, 200, await db.managedPolicy());
					return true;
				}

				if (method === "GET" && path === "/api/settings") {
					sendJson(res, 200, readSchema(UserSettingsSchema, await db.getSettings()));
					return true;
				}

				if (method === "PATCH" && path === "/api/settings") {
					const patch = parseSchema(UpdateSettingsSchema, await readJsonBody(req));
					if (
						(patch.codeSeconds !== undefined || patch.codeMemoryMiB !== undefined) &&
						!canAdministerWorkspace(request)
					)
						throw new HttpError(403, "Change Code Mode limits on the host or an authorized device.");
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
					let saved: Awaited<ReturnType<typeof db.updateSettings>>;
					try {
						saved = await db.updateSettings(patch);
					} catch (error) {
						if (error instanceof PolicyLocked) throw new HttpError(403, error.message);
						throw error;
					}
					events.emit({ type: patch.defaultWorkspaceDir ? "agents.updated" : "settings.updated" });
					sendJson(res, 200, readSchema(UserSettingsSchema, saved));
					return true;
				}

				return false;
			},
		};
	},
};
