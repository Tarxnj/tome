import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "../../../src/http/http-body.js";
import { reviewSkills } from "./project-skills.js";
import { ProjectSkillChoice, CreateSkillSchema, UpdateSkillSchema } from "@tome/shared";
export const skillsApp: AppExtension = {
	name: "skills",
	toolGroups: ["skills"],
	start({ db }) {
		return {
			async handle({ req, res, method, url }) {
				const path = url.pathname;
				if (method === "GET" && path === "/api/skills") {
					sendJson(res, 200, await db.skills.list());
					return true;
				}

				if (method === "POST" && path === "/api/skills") {
					const input = parseSchema(CreateSkillSchema, await readJsonBody(req));
					sendJson(res, 201, await db.skills.upsert(input));
					return true;
				}

				const project = /^\/api\/skills\/project\/([^/]+)$/.exec(path);
				if (project && (method === "GET" || method === "PUT")) {
					const agent = await db.getAgent(safeDecodeParam(project[1]));
					if (!agent || agent.hidden) throw new HttpError(404, "Project unavailable.");
					if (method === "GET") sendJson(res, 200, await reviewSkills(db, agent));
					else {
						const choice = parseSchema(ProjectSkillChoice, await readJsonBody(req, 512));
						if (choice.enabled) {
							if (await db.skills.get(choice.slug))
								throw new HttpError(409, "A saved skill already uses this name.");
							const file = (await reviewSkills(db, agent)).find((s) => s.slug === choice.slug);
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
						const existing = await db.skills.get(slug);
						if (!existing) throw new HttpError(404, "Skill not found.");
						const patch = parseSchema(UpdateSkillSchema, await readJsonBody(req));
						sendJson(
							res,
							200,
							await db.skills.upsert({
								slug,
								title: patch.title ?? existing.title,
								summary: patch.summary ?? existing.summary,
								instructions: patch.instructions ?? existing.instructions,
								agentIds: patch.agentIds ?? existing.agentIds,
								discoverable: patch.discoverable ?? existing.discoverable,
								shareWithPeers: patch.shareWithPeers ?? existing.shareWithPeers,
							}),
						);
						return true;
					}
					if (method === "DELETE") {
						const ok = await db.skills.delete(slug);
						if (!ok) throw new HttpError(404, "Skill not found.");
						sendJson(res, 200, { ok: true });
						return true;
					}
				}

				return false;
			},
		};
	},
};
