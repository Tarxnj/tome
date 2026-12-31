import { projectAccess, projectPaths } from "../../projects/server/inheritance.js";
import { HttpError } from "@tome/kit/http";
import type { HostSession } from "../../../src/extensions/app-registry.js";
import {
	defaultMachineAccess,
	MachineAccessSchema,
	type MachineAccess,
	ProjectAccessSchema,
	AgentWorkSchema,
	readSchema,
	type MachineList,
} from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { WorkspaceUnavailable } from "./remote-workspace.js";

export async function workRules(db: TomeDb, includeAccess = true): Promise<MachineList["work"]> {
	const rows = await db.sqlite.all<{
		machine: string;
		agents: string;
		projects: string | null;
		access?: string | null;
		revision: number;
	}>(`SELECT machine,agents,projects,revision${includeAccess ? ",access" : ""} FROM tome_app_ssh_work`);
	return Object.fromEntries(
		rows.map(({ machine, agents, projects, access, revision }) => [
			machine,
			{
				agents: readSchema(AgentWorkSchema, JSON.parse(agents)),
				revision,
				...(access ? { access: readSchema(MachineAccessSchema, JSON.parse(access)) } : {}),
				...(projects ? { projects: readSchema(ProjectAccessSchema, JSON.parse(projects)) } : {}),
			},
		]),
	);
}

export async function assignedMachines(db: TomeDb, agentId: string, names: string[]) {
	if (!names.length) return [];
	const rules = await workRules(db, false);
	const path = Object.values(rules).some((rule) => rule.projects)
		? (await projectPaths(db.sqlite, agentId)).get(agentId)
		: undefined;
	return names.filter((name) => {
		const rule = Object.hasOwn(rules, name) ? rules[name] : undefined;
		return rule
			? projectAccess(rule.projects, path, rule.agents === "all" || rule.agents.includes(agentId))
			: !db.ssh.managed(name);
	});
}

export async function requireWork(db: TomeDb, agentId: string, machine: string) {
	if (!(await assignedMachines(db, agentId, [machine])).length)
		throw new WorkspaceUnavailable(`This agent does not have access to ${machine}. Check Settings → Devices.`);
}

export async function machineAccess(db: TomeDb, agentId: string, machine: string, session: HostSession = {}) {
	const row = await db.sqlite.get<{ access: string | null }>(
		"SELECT access FROM tome_app_ssh_work WHERE machine=?",
		machine,
	);
	const rules = row?.access ? readSchema(MachineAccessSchema, JSON.parse(row.access)) : defaultMachineAccess;
	const path = Object.values(rules).some((rule) => rule.projects)
		? (await projectPaths(db.sqlite, agentId)).get(agentId)
		: undefined;
	let administrator = session.device === undefined;
	if (session.device !== undefined) {
		const device = await db.sqlite.get<{ administration: number }>(
			"SELECT administration FROM tome_app_devices WHERE id=? AND expires>? AND pending_until IS NULL",
			session.device,
			Date.now(),
		);
		if (!device) throw new HttpError(403, "Pair this device again.");
		administrator = session.administration === true && device.administration === 1;
	}
	const allows = ({ all, adminsOnly, projects }: MachineAccess[keyof MachineAccess]) =>
		(!adminsOnly || administrator) && projectAccess(projects, path, all);
	return {
		read: allows(rules.read),
		upload: allows(rules.upload),
		write: allows(rules.write),
		terminal: allows(rules.terminal),
	};
}

export async function requireMachineAccess(
	db: TomeDb,
	agentId: string,
	machine: string,
	operation: keyof MachineAccess,
	session?: HostSession,
) {
	const access = await machineAccess(db, agentId, machine, session);
	if (!access[operation] || (operation === "write" && !access.read))
		throw new HttpError(403, "Check SSH permissions in Settings → Devices.");
	return access;
}

const changes = new WeakMap<TomeDb, Map<string, Set<() => void>>>();
export function watchMachineAccess(db: TomeDb, machine: string, check: () => void) {
	const machines = changes.get(db) ?? new Map<string, Set<() => void>>();
	changes.set(db, machines);
	const listeners = machines.get(machine) ?? new Set<() => void>();
	machines.set(machine, listeners);
	listeners.add(check);
	return () => {
		listeners.delete(check);
		if (!listeners.size && machines.get(machine) === listeners) machines.delete(machine);
	};
}

export function machineAccessChanged(db: TomeDb, machine: string) {
	for (const check of changes.get(db)?.get(machine) ?? []) check();
}
