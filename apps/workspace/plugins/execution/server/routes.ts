import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { workRules } from "./machine-work.js";
import { sshSetup } from "./ssh-setup.js";
import type { SshMachine } from "@tome/environments/node";
import { MachineWorkSchema, OpenForwardSchema, RenameForwardSchema, type MachineList } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";

import { chatTerminals, hasNamedTerminals } from "./terminals.js";
type Forward = { machine: string; remote: number; name: string; close(): void };
const activeForwards = new WeakMap<object, Map<number, Forward>>();
export function forwardForPreview(db: object, port: number) {
	return activeForwards.get(db)?.get(port);
}

export const executionApp: AppExtension = {
	name: "execution",
	toolGroups: ["terminals", "machines"],
	start({ db, options, runtime }) {
		const enabled = !db.isolateWorkspaces && !options.disabledExtensions?.includes("machines");
		const forwards = new Map<number, Forward>();
		activeForwards.set(db, forwards);
		const ports = new Map<string, Promise<number>>();
		const setup = enabled ? sshSetup(db) : undefined;
		return {
			async handle(request) {
				const { req, res, url, method } = request;
				if (setup && (await setup.handle(request))) return true;
				if (url.pathname === "/api/terminals" && method === "GET") {
					const channel = url.searchParams.get("channelId") ?? "";
					const agent = await db.getAgent(url.searchParams.get("agentId") ?? "", channel);
					if (
						db.isolateWorkspaces ||
						options.disabledExtensions?.includes("terminals") ||
						!hasNamedTerminals() ||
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
				if (!canAdministerWorkspace(request)) throw new HttpError(403, "Manage machines on the host.");
				const targets = enabled ? db.ssh.targets() : new Map<string, SshMachine>();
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
					const connections = enabled ? db.ssh.summaries() : undefined;
					for (const { machine } of connections ?? []) {
						if (!Object.hasOwn(rules, machine)) rules[machine] = { agents: [], revision: 0 };
					}
					sendJson(res, 200, {
						work: Object.fromEntries(Object.entries(rules).filter(([machine]) => targets.has(machine))),
						machines: [...targets.keys()],
						workspaces: [...targets.keys()].filter((name) => db.ssh.root(name)),
						...(connections && { connections }),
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
					const opened = target
						.forward(port)
						.then((handle) => {
							const close = () => {
								target.signal?.removeEventListener("abort", close);
								handle.close();
								forwards.delete(handle.port);
								ports.delete(key);
							};
							if (target.signal?.aborted) {
								handle.close();
								throw new HttpError(409, "This machine was disconnected.");
							}
							target.signal?.addEventListener("abort", close, { once: true });
							forwards.set(handle.port, { machine, remote: port, name: name.trim(), close });
							return handle.port;
						})
						.catch((error) => {
							ports.delete(key);
							throw error;
						});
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
					else handle.close();
					sendJson(res, 200, { ok: true });
					return true;
				}
				return false;
			},
			async close() {
				setup?.close();
				await Promise.allSettled(ports.values());
				ports.clear();
				for (const forward of forwards.values()) forward.close();
				forwards.clear();
			},
		};
	},
};
