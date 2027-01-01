import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { machineAccessChanged, workRules, checkMembers, machineMembers } from "./machine-work.js";
import { sshSetup } from "./ssh-setup.js";
import type { SshMachine } from "@tome/environments/node";
import { MachineWorkSchema, OpenForwardSchema, RenameForwardSchema, type MachineList } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";

import { remoteTerminalsEnabled, WorkspaceUnavailable } from "./remote-workspace.js";
import {
	authorizeRemoteTerminal,
	chatTerminals,
	hasNamedTerminals,
	remoteChatTerminals,
	namedRemoteBackend,
} from "./terminals.js";
import { requirePortAccess } from "./agent-ports.js";
import { listenForwards } from "./port-forwards.js";

export const executionApp: AppExtension = {
	name: "execution",
	toolGroups: ["terminals", "machines"],
	start({ db, options, runtime, events }) {
		const enabled = !db.isolateWorkspaces && !options.disabledExtensions?.includes("machines");
		const changed = () => events.emit({ type: "forwards.updated" });
		const forwards = enabled ? listenForwards(db, changed) : undefined;
		const unwatch =
			forwards &&
			events.observe((event) => {
				if (
					event.type !== "channel.deleted" &&
					event.type !== "agents.updated" &&
					event.type !== "discussion.updated"
				)
					return;
				for (const forward of forwards.list()) {
					if (!forward.channel || (event.type !== "agents.updated" && event.channelId !== forward.channel))
						continue;
					if (event.type === "channel.deleted") forward.close();
					else void requirePortAccess(db, forward.channel, forward.machine).catch(forward.close);
				}
			});
		const setup = enabled ? sshSetup(db) : undefined;
		return {
			async handle(request) {
				const { req, res, url, method } = request;
				if (setup && (await setup.handle(request))) return true;
				if (url.pathname === "/api/terminals" && method === "GET") {
					const channel = url.searchParams.get("channelId") ?? "";
					const agent = await db.getAgent(url.searchParams.get("agentId") ?? "", channel);
					if (!agent || db.isolateWorkspaces || (await db.getChannel(channel))?.agentId !== agent.id) {
						sendJson(res, 200, []);
						return true;
					}
					const remote = await runtime.remoteWorkspace(agent, channel);
					const enabled =
						!options.disabledExtensions?.includes("terminals") &&
						hasNamedTerminals() &&
						agent.enabledTools.includes("terminal");
					if (remote) {
						const named =
							enabled &&
							remote.env.id === `ssh:${agent.projectMachine}` &&
							remoteTerminalsEnabled(agent, remote.env.cwd);
						try {
							await authorizeRemoteTerminal(db, agent, remote.env, named, request);
						} catch (error) {
							if (!(error instanceof WorkspaceUnavailable)) throw error;
							// The owner can still use a personal shell when only agent work is disabled.
							sendJson(res, 200, []);
							return true;
						}
						const sessions = named ? remoteChatTerminals(db, channel, remote.env) : undefined;
						sendJson(res, 200, sessions && (await namedRemoteBackend(sessions)) ? await sessions.list() : []);
					} else
						sendJson(
							res,
							200,
							enabled ? await chatTerminals(db.dataDir, channel, agent.workspaceDir).list() : [],
						);
					return true;
				}
				if (url.pathname !== "/api/machines" && url.pathname !== "/api/machines/work") return false;
				if (!canAdministerWorkspace(request)) throw new HttpError(403, "Manage machines on the host.");
				const targets = enabled ? db.ssh.targets() : new Map<string, SshMachine>();
				if (url.pathname === "/api/machines/work") {
					if (method !== "PUT") return false;
					const { machine, agents, projects, access, revision } = parseSchema(
						MachineWorkSchema,
						await readJsonBody(req),
					);
					if (!targets.has(machine)) throw new HttpError(404, "Unknown machine.");
					await checkMembers(db, machine, access, request);
					const json = JSON.stringify(agents);
					const permissions = access ? JSON.stringify(access) : null;
					const scopes = projects && Object.keys(projects).length ? JSON.stringify(projects) : null;
					const updated = revision
						? await db.sqlite.runCounted(
								"UPDATE tome_app_ssh_work SET agents=?,projects=?,access=coalesce(?,access),revision=revision+1 WHERE machine=? AND revision=?",
								json,
								scopes,
								permissions,
								machine,
								revision,
							)
						: await db.sqlite.runCounted(
								"INSERT OR IGNORE INTO tome_app_ssh_work(machine,agents,projects,access,revision) VALUES (?,?,?,?,1)",
								machine,
								json,
								scopes,
								permissions,
							);
					if (!updated) throw new HttpError(409, "Machine access changed. Reload Devices before saving.");
					machineAccessChanged(db, machine);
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
						...(request.device === undefined && targets.size > 0 ? { members: await machineMembers(db) } : {}),
						work: Object.fromEntries(Object.entries(rules).filter(([machine]) => targets.has(machine))),
						machines: [...targets.keys()],
						workspaces: [...targets.keys()].filter((name) => db.ssh.root(name)),
						...(connections && { connections }),
						forwards: (forwards?.list() ?? []).map(({ port, machine, remote, name }) => ({
							port,
							machine,
							remote,
							name,
						})),
					} satisfies MachineList);
					return true;
				}
				if (method === "POST") {
					const { machine, port, name = "" } = parseSchema(OpenForwardSchema, await readJsonBody(req));
					const target = targets.get(machine);
					if (!target || !forwards) throw new HttpError(404, "Unknown machine.");
					const { forward, reused } = await forwards.open(target, machine, port, name);
					sendJson(res, reused ? 200 : 201, { port: forward.port, ...(reused && { reused }) });
					return true;
				}
				if (method === "DELETE" || method === "PATCH") {
					const port = Number(url.searchParams.get("port"));
					const update =
						method === "PATCH" ? parseSchema(RenameForwardSchema, await readJsonBody(req)) : undefined;
					const handle = forwards?.get(port);
					if (!handle) throw new HttpError(404, "Unknown forward.");
					if (update) {
						handle.name = update.name.trim();
						changed();
					} else handle.close();
					sendJson(res, 200, { ok: true });
					return true;
				}
				return false;
			},
			async close() {
				unwatch?.();
				setup?.close();
				await forwards?.close();
			},
		};
	},
};
