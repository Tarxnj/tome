import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	rolePolicy,
	pluginRoles,
	explainRoles,
	listResources,
	type RolePolicy,
	type RoleResource,
	type RoleSubject,
} from "@tome/kit/permissions";
import { HttpError } from "@tome/kit/http";
import { type SharingTarget, SharingTargetSchema } from "@tome/shared";
import { Check } from "typebox/value";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { available, canGrant, type GuestItem, type Resources } from "./resources.js";
import { assignmentStore } from "./management-schema.js";

export type SharingActor =
	{ readonly kind: "owner" } | { readonly kind: "guest"; readonly id: string; readonly sessionHash: string };
export const workspace = "workspace";
export const unavailable = () => new HttpError(404, "Sharing target unavailable.");
export const forbidden = () => new HttpError(403, "Administration has not been shared for this scope.");
const synced = new WeakMap<SqliteDatabase, string>();

export const delegatedAdministrators = [
	{ id: "admin-groups", delegation: { groups: true, links: false } },
	{ id: "admin-links", delegation: { groups: false, links: true } },
	{ id: "admin-access", delegation: { groups: true, links: true } },
] as const;

export function sharingRolePolicy(plugins: readonly AppExtension[] = []) {
	return rolePolicy([
		{ id: "viewer", label: "Viewer", permissions: ["discussion.read", "resource.read"] },
		{ id: "participant", label: "Participant", inherits: ["viewer"], permissions: ["discussion.post"] },
		{ id: "editor", label: "Editor", inherits: ["participant"], permissions: ["resource.edit"] },
		{ id: "admin", label: "Administrator", inherits: ["editor"], permissions: ["sharing.manage"] },
		...delegatedAdministrators.map(({ id }) => ({ id, label: "Administrator", inherits: ["admin"] })),
		...pluginRoles(plugins),
	]);
}

/** Mirror the signed-in host's current role definitions for the SQL guest views. */
export async function syncSharingRoles(db: SqliteDatabase, policy: RolePolicy) {
	const definitions = policy.definitions();
	const signature = JSON.stringify(definitions);
	if (synced.get(db) === signature) return;
	await db.transaction(async (tx) => {
		await tx.run("DELETE FROM tome_app_role_permissions");
		for (const role of definitions)
			for (const permission of policy.permissions(role.id))
				await tx.run("INSERT INTO tome_app_role_permissions VALUES(?,?)", role.id, permission);
	});
	synced.set(db, signature);
}

export async function projectOf(tx: SqliteExecutor, channel: string) {
	const row = await tx.get<{ project: string }>(
		"SELECT agent_id AS project FROM tome_app_channels WHERE id=? AND started_by='user'",
		channel,
	);
	if (!row) throw unavailable();
	return row.project;
}

export function resourceOf(channel: string, project: string, target: SharingTarget) {
	switch (target.scope) {
		case "workspace":
			return workspace;
		case "project":
			return `project:${project}`;
		case "conversation":
			return `conversation:${channel}`;
		case "resource":
			return JSON.stringify([channel, target.extension, target.id]);
	}
}
export function targetAt(resource: string, channel: string, project: string): SharingTarget | undefined {
	if (resource === workspace) return { scope: "workspace" };
	if (resource === `project:${project}`) return { scope: "project" };
	if (resource === `conversation:${channel}`) return { scope: "conversation" };
	if (!resource.startsWith("[")) return;
	let item: unknown;
	try {
		item = JSON.parse(resource);
	} catch {
		return undefined;
	}
	if (!Array.isArray(item) || item.length !== 3 || item[0] !== channel) return;
	const target: unknown = { scope: "resource", extension: item[1], id: item[2] };
	return Check(SharingTargetSchema, target) ? target : undefined;
}

export function actorId(actor: SharingActor) {
	return actor.kind === "owner" ? "owner" : (actor.id.split(":", 1)[0] ?? actor.id);
}
export async function audit(
	tx: SqliteExecutor,
	actor: SharingActor,
	action: string,
	resource: string,
	subject?: string,
	outcome: "allowed" | "denied" = "allowed",
) {
	await tx.run(
		"INSERT INTO tome_app_sharing_audit(actor,action,outcome,target,subject,at) VALUES(?,?,?,?,?,?)",
		actorId(actor),
		action,
		outcome,
		resource,
		subject ?? null,
		new Date().toISOString(),
	);
	await tx.run("DELETE FROM tome_app_sharing_audit WHERE id <= (SELECT max(id) FROM tome_app_sharing_audit)-5000");
}

export async function memberRoles(
	tx: SqliteExecutor,
	channel: string,
	project: string,
	member: string,
	policy: RolePolicy,
) {
	const readOnly = !!(await tx.get(
		"SELECT 1 FROM tome_app_chat_viewers WHERE channel=? AND member=?",
		channel,
		member,
	));
	const names = new Map(
		(
			await tx.all<{ id: string; name: string }>(
				"SELECT DISTINCT g.id,g.name FROM tome_app_sharing_group_members m JOIN tome_app_sharing_groups g ON g.id=m.group_id WHERE m.member=?",
				member,
			)
		).map((g) => [g.id, g.name]),
	);
	const groups = [...names.keys()];
	const subjects: RoleSubject[] = [
		{ kind: "member", id: member },
		...groups.map((id) => ({ kind: "group" as const, id })),
	];
	const assignments = await assignmentStore.list(tx, workspace, subjects);
	const projects = await tx.all<{ id: string; name: string; parent: string | null }>(
		"SELECT a.id,a.name,json_extract(a.defaults_json,'$.parentId') AS parent FROM tome_app_agents a JOIN tome_app_lineage t ON a.id=t.ancestor WHERE t.project=?",
		project,
	);
	const chat = `conversation:${channel}`;
	const tree: RoleResource[] = [
		{ workspace, id: workspace },
		...projects.map((a) => ({
			workspace,
			id: `project:${a.id}`,
			parent: a.parent ? `project:${a.parent}` : workspace,
		})),
		{ workspace, id: chat, parent: `project:${project}` },
	];
	function explain(target: SharingTarget) {
		const resource = resourceOf(channel, project, target);
		return explainRoles({
			policy,
			workspace,
			member,
			groups,
			resource,
			resources: target.scope === "resource" ? [...tree, { workspace, id: resource, parent: chat }] : tree,
			assignments,
			...(readOnly &&
				(target.scope === "conversation" || target.scope === "resource") && {
					permissionLimit: policy.permissions("viewer"),
				}),
		});
	}
	return { names, projects, assignments, explain, readOnly };
}

async function actorRoles(
	tx: SqliteExecutor,
	actor: Extract<SharingActor, { kind: "guest" }>,
	channel: string,
	project: string,
	policy: RolePolicy,
	items: readonly GuestItem[],
) {
	const row = await tx.get<{ principal: string; extension: string | null; item: string | null; can_edit: number }>(
		"SELECT principal,resource_extension AS extension,resource_id AS item,can_edit FROM tome_app_guest_access WHERE id=? AND channel_id=? AND session_hash=? AND expires>?",
		actor.id,
		channel,
		actor.sessionHash,
		Date.now(),
	);
	if (!row) throw new HttpError(401, "Access ended. Ask the owner for a new invitation.");
	const { principal: member, extension, item, can_edit: canEdit } = row;
	const { assignments, explain, readOnly } = await memberRoles(tx, channel, project, member, policy);
	if (!assignments.some((r) => r.kind === "role" && policy.allows(r.role, "sharing.manage"))) return;
	const grants = new Map(
		items.map(({ extension, id, editable }) => [
			resourceOf(channel, project, { scope: "resource", extension, id }),
			editable,
		]),
	);
	function capabilities(target: SharingTarget): readonly string[] {
		if (readOnly && (target.scope === "workspace" || target.scope === "project")) return [];
		if (extension && (target.scope !== "resource" || extension !== target.extension || item !== target.id)) return [];
		const resource = resourceOf(channel, project, target);
		const editable = target.scope === "resource" ? grants.get(resource) : true;
		if (editable === undefined) return [];
		const { permissions } = explain(target).access;
		return canEdit && editable
			? permissions
			: permissions.filter((p) => p !== "discussion.post" && p !== "resource.edit");
	}
	return { capabilities, assignments };
}

export async function canManageSharing(
	tx: SqliteExecutor,
	actor: SharingActor,
	channel: string,
	policy: RolePolicy,
	items: readonly GuestItem[],
) {
	if (actor.kind === "owner") return true;
	const project = await projectOf(tx, channel);
	const rights = await actorRoles(tx, actor, channel, project, policy, items);
	return (
		!!rights?.assignments.some((r) => {
			const target = targetAt(r.resource, channel, project);
			return !!target && rights.capabilities(target).includes("sharing.manage");
		}) || !!rights?.capabilities({ scope: "conversation" }).includes("sharing.manage")
	);
}

export async function authority(
	tx: SqliteExecutor,
	actor: SharingActor,
	channel: string,
	resources: Resources,
	policy: RolePolicy,
) {
	const project = await projectOf(tx, channel);
	const items =
		actor.kind === "guest"
			? (await available(tx, resources, { member: actor.id, sessionHash: actor.sessionHash })).items
			: [];
	const rights = actor.kind === "guest" ? await actorRoles(tx, actor, channel, project, policy, items) : undefined;
	const local = actor.kind === "owner";
	if (!local && !rights) throw forbidden();
	const canManage = (target: SharingTarget) => local || rights?.capabilities(target).includes("sharing.manage");
	function delegation(target: SharingTarget) {
		if (!rights || !canManage(target)) return undefined;
		const resource = resourceOf(channel, project, target);
		const direct = rights.assignments.find(
			(r) => r.resource === resource && r.subject.kind === "member" && r.source === "manual",
		);
		return direct?.kind === "role"
			? delegatedAdministrators.find((item) => item.id === direct.role)?.delegation
			: undefined;
	}
	function canShare(target: SharingTarget, role: string) {
		if (delegatedAdministrators.some((item) => item.id === role)) return false;
		if (!policy.has(role) || !policy.allows(role, target.scope === "resource" ? "resource.read" : "discussion.read"))
			return false;
		if (local) return true;
		const perms = rights?.capabilities(target);
		return (
			!!perms?.includes("sharing.manage") &&
			policy.permissions(role).every((p) => p !== "sharing.manage" && perms.includes(p))
		);
	}
	async function authorize(target: SharingTarget, role?: string) {
		if (!canManage(target) || (role && !canShare(target, role))) throw forbidden();
		if (target.scope === "resource" && !(await canGrant(tx, resources, channel, target.extension, target.id, "read")))
			throw unavailable();
		return resourceOf(channel, project, target);
	}
	async function targets() {
		const result: SharingTarget[] = [{ scope: "conversation" }, { scope: "project" }, { scope: "workspace" }];
		if (!local) {
			for (const { extension, id } of items) result.push({ scope: "resource", extension, id });
			return result.filter(canManage);
		}
		for (const [extension, { api }] of resources)
			for (const item of await listResources(api, tx, channel))
				result.push({ scope: "resource", extension, id: item.id });
		for (const file of await tx.all<{ id: string }>(
			"SELECT id FROM tome_app_attachments WHERE channel_id=?",
			channel,
		))
			result.push({ scope: "resource", extension: "file", id: file.id });
		return result.filter(canManage);
	}
	return { project, authorize, canShare, targets, delegation };
}
