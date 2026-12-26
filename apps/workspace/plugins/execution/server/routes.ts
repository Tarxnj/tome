import { workRules } from "./machine-work.js";
import { remoteRoot } from "./remote-workspace.js";
import type { SshMachine } from "@tome/environments/node";
import { MachineWorkSchema, OpenForwardSchema, RenameForwardSchema, type MachineList } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/spine/http";

import { machines } from "./machines.js";
import { chatTerminals, hasTmux } from "./terminals.js";
type Forward = { machine: string; remote: number; name: string; close(): void };
const activeForwards = new WeakMap<object, Map<number, Forward>>();
export function forwardForPreview(db: object, port: number) {
	return activeForwards.get(db)?.get(port);
}

export const executionApp: AppExtension = {
	name: "execution",
	toolGroups: ["terminals", "machines"],
	start({ db, options, runtime }) {
		const targets =
			db.isolateWorkspaces || options.disabledExtensions?.includes("machines")
				? new Map<string, SshMachine>()
				: machines();
		const forwards = new Map<number, Forward>();
		activeForwards.set(db, forwards);
		const ports = new Map<string, Promise<number>>();
		return {
			async handle({ req, res, url, device, method }) {
				if (url.pathname === "/api/terminals" && method === "GET") {
					const channel = url.searchParams.get("channelId") ?? "";
					const agent = await db.getAgent(url.searchParams.get("agentId") ?? "", channel);
					if (
						db.isolateWorkspaces ||
						options.disabledExtensions?.includes("terminals") ||
						!hasTmux() ||
						!agent?.enabledTools.includes("terminal") ||
						(await db.getChannel(channel))?.agentId !== agent.id ||
						(await runtime.remoteWorkspace(agent, channel))
					) {
						sendJson(res, 200, []);
						return true;
					}
					sendJson(res, 200, await chatTerminals(db.dataDir, channel, agent.workspaceDir).list());
					return true;
				}
				if (url.pathname !== "/api/machines" && url.pathname !== "/api/machines/work") return false;
				if (device) throw new HttpError(403, "Manage machines on the host.");
				if (url.pathname === "/api/machines/work") {
					if (method !== "PUT") return false;
					const { machine, agents, projects, revision } = parseSchema(MachineWorkSchema, await readJsonBody(req));
					if (!targets.has(machine)) throw new HttpError(404, "Unknown machine.");
					const json = JSON.stringify(agents);
					const scopes = projects && Object.keys(projects).length ? JSON.stringify(projects) : null;
					const updated = revision
						? await db.sqlite.runCounted(
								"UPDATE tome_app_ssh_work SET agents=?,projects=?,revision=revision+1 WHERE machine=? AND revision=?",
								json,
								scopes,
								machine,
								revision,
							)
						: await db.sqlite.runCounted(
								"INSERT OR IGNORE INTO tome_app_ssh_work(machine,agents,projects,revision) VALUES (?,?,?,1)",
								machine,
								json,
								scopes,
							);
					if (!updated) throw new HttpError(409, "Machine access changed. Reload Devices before saving.");
					sendJson(res, 200, { ok: true });
					return true;
				}
				if (method === "GET") {
					const rules = await workRules(db);
					sendJson(res, 200, {
						work: Object.fromEntries(Object.entries(rules).filter(([machine]) => targets.has(machine))),
						machines: [...targets.keys()],
						workspaces: [...targets.keys()].filter((name) => remoteRoot(name)),
						forwards: [...forwards].map(([port, { machine, remote, name }]) => ({ port, machine, remote, name })),
					} satisfies MachineList);
					return true;
				}
				if (method === "POST") {
					const { machine, port, name = "" } = parseSchema(OpenForwardSchema, await readJsonBody(req));
					const target = targets.get(machine);
					if (!target) throw new HttpError(404, "Unknown machine.");
					const key = `${machine}:${port}`;
					const existing = ports.get(key);
					if (existing) {
						sendJson(res, 200, { port: await existing, reused: true });
						return true;
					}
					const opened = target.forward(port).then(
						(handle) => {
							forwards.set(handle.port, { machine, remote: port, name: name.trim(), close: handle.close });
							return handle.port;
						},
						(error) => {
							ports.delete(key);
							throw error;
						},
					);
					ports.set(key, opened);
					sendJson(res, 201, { port: await opened });
					return true;
				}
				if (method === "DELETE" || method === "PATCH") {
					const port = Number(url.searchParams.get("port"));
					const update =
						method === "PATCH" ? parseSchema(RenameForwardSchema, await readJsonBody(req)) : undefined;
					const handle = forwards.get(port);
					if (!handle) throw new HttpError(404, "Unknown forward.");
					if (update) handle.name = update.name.trim();
					else {
						handle.close();
						forwards.delete(port);
						ports.delete(`${handle.machine}:${handle.remote}`);
					}
					sendJson(res, 200, { ok: true });
					return true;
				}
				return false;
			},
			async close() {
				await Promise.allSettled(ports.values());
				ports.clear();
				for (const forward of forwards.values()) forward.close();
				forwards.clear();
			},
		};
	},
};
