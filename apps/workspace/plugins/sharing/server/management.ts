import { createHash, randomUUID } from "node:crypto";
import { stringifyOrderedJson } from "@tome/kit/json";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import type { RolePolicy } from "@tome/kit/permissions";
import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import {
	AssignSharingRoleSchema,
	MemberChangeSchema,
	SaveMemberChangeSchema,
	type MemberChange,
	type Member,
	SharingTargetSchema,
	RevokeInvitationSchema,
	SharingGroupSchema,
	type Invite,
	type SharingManagement,
} from "@tome/shared";
import type { GuestLinks } from "./guest-links.js";
import type { Resources } from "./resources.js";
import { memberAccess, updateMemberRole } from "./member-access.js";
import { assignmentStore } from "./management-schema.js";
import {
	actorId,
	audit,
	authority,
	delegatedAdministrators,
	forbidden,
	resourceOf,
	targetAt,
	unavailable,
	workspace,
	type SharingActor,
} from "./sharing-roles.js";
import { createSharingInvitation, revokeInvitation, type InvitationRow } from "./invitations.js";

type Authority = Awaited<ReturnType<typeof authority>>;
type GroupRow = { id: string; resource: string; name: string; revision: number };
type ManagementAccess = Omit<SharingManagement, "roles" | "audit">;

async function managementAccess(
	tx: SqliteExecutor,
	channel: string,
	actor: SharingActor,
	auth: Authority,
): Promise<ManagementAccess> {
	const { project } = auth;
	const targets = await auth.targets();
	if (!targets.length) throw forbidden();
	const allowed = new Map(targets.map((t) => [resourceOf(channel, project, t), t]));
	const local = actor.kind === "owner";
	const now = Date.now();
	const groupTargets: number[] = [];
	const groupScopes = new Set<string>();
	const linkScopes = new Set<string>();
	for (const [index, target] of targets.entries()) {
		const delegation = auth.delegation(target);
		if (delegation?.groups) {
			groupTargets.push(index);
			groupScopes.add(resourceOf(channel, project, target));
		}
		if (delegation?.links) linkScopes.add(resourceOf(channel, project, target));
	}
	const sharedScopes = [workspace, `project:${project}`].filter((scope) => local || linkScopes.has(scope));
	const members: SharingManagement["members"] = [];
	const roster = new Map<string, string>();
	if (local || groupScopes.size) {
		const rows = await tx.all<{
			id: string;
			name: string;
			role: Invite["role"];
			joined: number;
			resource: string | null;
		}>(
			`SELECT m.id,m.name,m.role,m.session_hash IS NOT NULL AS joined,i.resource
			FROM tome_app_members m LEFT JOIN tome_app_invitations i ON i.id=m.invitation_id AND NOT i.withdrawn
			WHERE m.channel_id=? AND m.expires>? ORDER BY m.name`,
			channel,
			now,
		);
		for (const { id, name, role, joined, resource } of rows) {
			if (local) members.push({ id, name, role, joined: !!joined });
			else if (joined && resource && groupScopes.has(resource)) {
				const target = allowed.get(resource);
				if (!target) continue;
				roster.set(id, resource);
				members.push({ id, name, role, joined: true, target });
			}
		}
	}
	const assignments: SharingManagement["assignments"] = [];
	const groups: SharingManagement["groups"] = [];
	const protectedGroups = new Set<string>();
	if (local || groupScopes.size || linkScopes.size) {
		const rows = await tx.all<GroupRow & { members: string; hasLinks: number }>(
			`WITH pending AS (
			SELECT DISTINCT i.group_id FROM tome_app_invitations i JOIN tome_app_invitation_tokens t ON t.id=i.id
			WHERE i.channel=? AND i.group_id IS NOT NULL AND NOT t.revoked AND t.uses<t.max_uses AND t.expires>?)
			SELECT g.id,g.name,g.resource,g.revision,json_group_array(DISTINCT m.id) FILTER(WHERE m.id IS NOT NULL) AS members,
			g.id IN (SELECT group_id FROM pending) AS hasLinks
			FROM tome_app_sharing_groups g LEFT JOIN tome_app_sharing_group_members gm ON gm.group_id=g.id
			LEFT JOIN tome_app_members m ON m.id=gm.member AND m.expires>? WHERE g.channel=? GROUP BY g.id ORDER BY g.name`,
			channel,
			now,
			now,
			channel,
		);
		const rules = await assignmentStore.list(
			tx,
			workspace,
			local
				? undefined
				: (
						await tx.all<{ id: string }>(
							"SELECT id FROM tome_app_sharing_groups WHERE channel=? OR resource IN (SELECT value FROM json_each(?))",
							channel,
							JSON.stringify(sharedScopes),
						)
					).map(({ id }) => ({ kind: "group", id })),
		);
		if (!local) {
			for (const rule of rules) {
				const target = allowed.get(rule.resource);
				if (!target || rule.kind === "block" || !auth.canShare(target, rule.role))
					protectedGroups.add(rule.subject.id);
			}
		}
		const visible = new Set<string>();
		for (const row of rows) {
			const target = allowed.get(row.resource);
			if (!target) continue;
			const ids: string[] = JSON.parse(row.members);
			if (
				!local &&
				(!groupScopes.has(row.resource) ||
					protectedGroups.has(row.id) ||
					ids.some((id) => roster.get(id) !== row.resource))
			)
				continue;
			visible.add(row.id);
			groups.push({
				id: row.id,
				name: row.name,
				target,
				revision: row.revision,
				members: ids,
				...(!local && { canDelete: !row.hasLinks }),
			});
		}
		for (const rule of rules) {
			const target = allowed.get(rule.resource);
			if (!target || (!local && !visible.has(rule.subject.id))) continue;
			const role = rule.kind === "block" ? "blocked" : rule.role;
			const admin = delegatedAdministrators.find((item) => item.id === role);
			assignments.push({
				id: rule.id,
				target,
				subject: rule.subject,
				source: rule.source,
				role: admin ? "admin" : role,
				...(admin && { delegation: admin.delegation }),
			});
		}
	}
	const invitations: SharingManagement["invitations"] = [];
	const links = await tx.all<
		InvitationRow & { expires: number; uses: number; maxUses: number; revoked: number; members: number }
	>(
		`SELECT i.*,t.expires,t.uses,t.max_uses AS maxUses,t.revoked,
		(SELECT count(*) FROM tome_app_members m WHERE m.invitation_id=i.id AND NOT i.withdrawn AND m.session_hash IS NOT NULL AND m.expires>?) AS members
		FROM tome_app_invitations i JOIN tome_app_invitation_tokens t ON i.id=t.id
		WHERE (i.channel=? AND (? OR i.created_by=?)) OR i.resource IN (SELECT value FROM json_each(?)) ORDER BY i.rowid DESC`,
		now,
		channel,
		Number(local || linkScopes.size > 0),
		actorId(actor),
		JSON.stringify(sharedScopes),
	);
	for (const i of links) {
		const target = targetAt(i.resource, channel, project);
		if (
			!local &&
			(i.channel !== channel || i.created_by !== actorId(actor)) &&
			(!target ||
				!linkScopes.has(i.resource) ||
				(i.group_id && protectedGroups.has(i.group_id)) ||
				!auth.canShare(target, i.access_role ?? (i.role === "collaborator" ? "editor" : "viewer")))
		)
			continue;
		const active = i.members > 0 || (!i.revoked && i.uses < i.maxUses && i.expires > now);
		if (i.channel !== channel && !active) continue;
		if (target && (allowed.has(i.resource) || (local && active)))
			invitations.push({
				id: i.id,
				name: i.name,
				role: i.role,
				target,
				expires: i.expires,
				uses: i.uses,
				maxUses: i.maxUses,
				revoked: !!i.revoked,
				members: i.members,
				sessionLifetimeMs: i.session_lifetime,
				...(i.channel !== channel && { otherChat: true }),
				...(i.access_role && { accessRole: i.access_role }),
				...(i.group_id && { group: i.group_id }),
			});
	}
	return { local, targets, ...(groupTargets.length && { groupTargets }), assignments, groups, invitations, members };
}

async function managementSnapshot(
	tx: SqliteExecutor,
	channel: string,
	actor: SharingActor,
	auth: Authority,
	policy: RolePolicy,
): Promise<SharingManagement> {
	const access = await managementAccess(tx, channel, actor, auth);
	const entries = await tx.all<SharingManagement["audit"][number]>(
		`SELECT * FROM tome_app_sharing_audit WHERE (? OR actor=?)
		AND target IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 100`,
		Number(access.local),
		actorId(actor),
		JSON.stringify(access.targets.map((target) => resourceOf(channel, auth.project, target))),
	);
	const roles = policy.definitions().flatMap((r) => {
		const scopes = access.targets.flatMap((t, i) => (auth.canShare(t, r.id) ? [i] : []));
		return scopes.length
			? [{ id: r.id, label: r.label, permissions: [...policy.permissions(r.id)], allowed: scopes }]
			: [];
	});
	return { ...access, roles, audit: entries };
}

async function checkMember(tx: SqliteExecutor, channel: string, id: string) {
	if (
		!(await tx.get(
			"SELECT 1 FROM tome_app_members WHERE channel_id=? AND id=? AND expires>?",
			channel,
			id,
			Date.now(),
		))
	)
		throw unavailable();
}

async function assign(
	tx: SqliteExecutor,
	actor: SharingActor,
	channel: string,
	auth: Authority,
	raw: unknown,
	view?: ManagementAccess,
) {
	const rule = parseSchema(AssignSharingRoleSchema, raw);
	const { subject, delegation } = rule;
	if (
		actor.kind !== "owner" &&
		(delegation ||
			subject.kind !== "group" ||
			rule.role === "blocked" ||
			!view?.groups.some((group) => group.id === subject.id))
	)
		throw forbidden();
	if (delegation && (subject.kind !== "member" || rule.role !== "admin"))
		throw new HttpError(400, "Only a named administrator can receive additional permissions.");
	const resource = await auth.authorize(
		rule.target,
		rule.role === "remove" || rule.role === "blocked" ? undefined : rule.role,
	);
	if (subject.kind === "member") await checkMember(tx, channel, subject.id);
	else if (
		!(await tx.get(
			"SELECT 1 FROM tome_app_sharing_groups WHERE id=? AND resource=? AND channel=?",
			subject.id,
			resource,
			channel,
		))
	)
		throw unavailable();
	const id = JSON.stringify([resource, subject.kind, subject.id]);
	const role =
		delegatedAdministrators.find(
			(item) => item.delegation.groups === delegation?.groups && item.delegation.links === delegation.links,
		)?.id ?? rule.role;
	if (role === "remove") await assignmentStore.remove(tx, workspace, id);
	else
		await assignmentStore.set(tx, {
			id,
			workspace,
			resource,
			subject,
			source: "manual",
			...(role === "blocked" ? { kind: "block" } : { kind: "role", role }),
		});
	await audit(tx, actor, `role.${role}`, resource, subject.id);
	return { ok: true };
}

async function saveGroup(
	tx: SqliteExecutor,
	actor: SharingActor,
	channel: string,
	auth: Authority,
	id: string | undefined,
	raw: unknown,
	view?: ManagementAccess,
) {
	const group = parseSchema(SharingGroupSchema, raw);
	const resource = await auth.authorize(group.target);
	if (actor.kind !== "owner") {
		if (!view || !auth.delegation(group.target)?.groups || (id && !view.groups.some((item) => item.id === id)))
			throw forbidden();
		const eligible = new Set(
			view.members
				.filter((m) => m.target && resourceOf(channel, auth.project, m.target) === resource)
				.map((m) => m.id),
		);
		if (group.members.some((member) => !eligible.has(member))) throw forbidden();
	}
	const groupId = id ?? randomUUID();
	for (const member of group.members) await checkMember(tx, channel, member);
	if (
		await tx.get(
			"SELECT 1 FROM tome_app_sharing_groups WHERE name=? AND resource=? AND id<>?",
			group.name,
			resource,
			groupId,
		)
	)
		throw new HttpError(409, "This group name is in use.");
	if (id) {
		if (!group.expected) throw new HttpError(409, "Refresh this group before saving.");
		const changed = await tx.get(
			"UPDATE tome_app_sharing_groups SET name=?,revision=revision+1 WHERE id=? AND channel=? AND resource=? AND revision=? RETURNING id",
			group.name,
			id,
			channel,
			resource,
			group.expected,
		);
		if (!changed) throw new HttpError(409, "This group changed. Refresh before saving.");
	} else
		await tx.run(
			"INSERT INTO tome_app_sharing_groups(id,channel,resource,created_by,name) VALUES(?,?,?,?,?)",
			groupId,
			channel,
			resource,
			actorId(actor),
			group.name,
		);
	const previous = await tx.all<{ member: string }>(
		"SELECT DISTINCT member FROM tome_app_sharing_group_members WHERE group_id=?",
		groupId,
	);
	for (const row of previous)
		if (!group.members.includes(row.member))
			await tx.run("DELETE FROM tome_app_sharing_group_members WHERE group_id=? AND member=?", groupId, row.member);
	for (const member of group.members)
		if (!previous.some((p) => p.member === member))
			await tx.run("INSERT INTO tome_app_sharing_group_members VALUES(?,?,?)", groupId, member, "manual");
	await audit(tx, actor, id ? "group.update" : "group.create", resource, groupId);
	return { ok: true, id: groupId };
}

async function changeMemberAccess(
	tx: SqliteExecutor,
	actor: Extract<SharingActor, { kind: "owner" }>,
	channel: string,
	member: string,
	auth: Authority,
	policy: RolePolicy,
	resources: Resources,
	previewId: string | undefined,
	change: MemberChange,
	expected?: string,
) {
	const target = change.kind === "role" ? change.target : { scope: "conversation" as const };
	const read = () => memberAccess(tx, channel, auth.project, member, policy, resources, target, previewId);
	const before = await read();
	const current = await tx.get<Required<Pick<Member, "role" | "control" | "history">> & { direct: number }>(
		`SELECT role,control,history,direct AND channel_id=? AS direct,expires,read_only,
		(SELECT max(id) FROM tome_app_sharing_audit WHERE subject=m.id AND outcome='allowed') AS last_change
		FROM tome_app_members m WHERE id=?`,
		channel,
		member,
	);
	if (!current) throw unavailable();
	const groups = await tx.all(
		`SELECT g.id,g.revision,m.source FROM tome_app_sharing_groups g
		 JOIN tome_app_sharing_group_members m ON g.id=m.group_id
		 WHERE m.member=? ORDER BY g.id,m.source`,
		member,
	);
	// Preview the real write against the guest views, including its effects on session grants.
	if (!expected) await tx.exec("SAVEPOINT preview_member");
	switch (change.kind) {
		case "role":
			await assign(tx, actor, channel, auth, { target, role: change.role, subject: { kind: "member", id: member } });
			break;
		case "direct":
			if (!current.direct) throw unavailable();
			await updateMemberRole(tx, channel, member, {
				role: change.role,
				control: current.control,
				history: current.history,
				expected: current,
			});
			break;
		case "limit":
			if (change.readOnly) await tx.run("INSERT OR IGNORE INTO tome_app_chat_viewers VALUES(?,?)", channel, member);
			else await tx.run("DELETE FROM tome_app_chat_viewers WHERE channel=? AND member=?", channel, member);
			await audit(tx, actor, change.readOnly ? "limit.viewer" : "limit.remove", `conversation:${channel}`, member);
			break;
	}
	const access = await read();
	const revision = createHash("sha256")
		.update(
			stringifyOrderedJson({
				channel,
				project: auth.project,
				member,
				current,
				groups,
				previewId: previewId ?? null,
				change,
				before,
				access,
			}),
		)
		.digest("hex");
	if (!expected) await tx.exec("ROLLBACK TO preview_member; RELEASE preview_member");
	else if (expected !== revision)
		throw new HttpError(409, "These permissions changed. Review the current settings and try again.");
	return { access, revision };
}

export async function sharingManagement(
	request: ApiRequest,
	db: SqliteDatabase,
	actor: SharingActor,
	channel: string,
	resources: Resources,
	policy: RolePolicy,
	endpoint: string | undefined,
	links?: GuestLinks,
	previewId?: string,
) {
	const { req, res, url, method } = request;
	const suffix = url.pathname.slice(url.pathname.indexOf("/management") + "/management".length);
	const match = /^\/(invitations|groups|access)(?:\/([a-f0-9-]{36}))?$/.exec(suffix);
	try {
		if (suffix === "/invitations" && method === "POST") {
			if (!endpoint) throw new HttpError(409, "Sharing changed. Refresh and choose a connection.");
			const result = await createSharingInvitation(
				db,
				actor,
				channel,
				await readJsonBody(req, 4096),
				resources,
				policy,
				endpoint,
				actor.kind === "owner" ? links?.origin === endpoint : !!links?.owns(url.pathname),
				links,
			);
			sendJson(res, 201, result);
			return channel;
		}
		const action = match?.[1];
		const id = match?.[2];
		const raw =
			method === "GET" || (method === "DELETE" && action === "groups") ? undefined : await readJsonBody(req, 65536);
		let affected = channel;
		const value = await db.transaction(async (tx) => {
			const auth = await authority(tx, actor, channel, resources, policy);
			if (!suffix && method === "GET") return managementSnapshot(tx, channel, actor, auth, policy);
			if (id && action === "access") {
				if (actor.kind !== "owner") throw forbidden();
				if (method === "POST" || method === "PUT") {
					const save = method === "PUT" ? parseSchema(SaveMemberChangeSchema, raw) : undefined;
					const change = save?.change ?? parseSchema(MemberChangeSchema, raw);
					return changeMemberAccess(
						tx,
						actor,
						channel,
						id,
						auth,
						policy,
						resources,
						previewId,
						change,
						save?.revision,
					);
				}
				if (method !== "GET") throw unavailable();
				const target = parseSchema(
					SharingTargetSchema,
					url.search ? Object.fromEntries(url.searchParams) : { scope: "conversation" },
				);
				await auth.authorize(target);
				return memberAccess(tx, channel, auth.project, id, policy, resources, target, previewId);
			}
			// Evaluate the same scoped roster and roles the guest sees, inside the write transaction.
			const view = actor.kind === "guest" ? await managementAccess(tx, channel, actor, auth) : undefined;
			if (id && action === "invitations" && method === "DELETE") {
				const access = parseSchema(RevokeInvitationSchema, raw);
				const invitation = await tx.get<InvitationRow>(
					"SELECT * FROM tome_app_invitations WHERE id=? AND (channel=? OR resource IN (?,?))",
					id,
					channel,
					workspace,
					`project:${auth.project}`,
				);
				const target = invitation && targetAt(invitation.resource, channel, auth.project);
				if (!invitation || !target) throw unavailable();
				if (actor.kind !== "owner") await auth.authorize(target);
				await revokeInvitation(tx, actor, invitation, access.removeAccess, view?.invitations);
				affected = invitation.channel;
				return { ok: true };
			}
			if (suffix === "/roles" && method === "PUT") return assign(tx, actor, channel, auth, raw, view);
			if (action === "groups" && ((method === "POST" && !id) || (method === "PUT" && id)))
				return saveGroup(tx, actor, channel, auth, id, raw, view);
			if (action === "groups" && method === "DELETE" && id) {
				if (actor.kind !== "owner" && !view?.groups.some((item) => item.id === id && item.canDelete))
					throw forbidden();
				await tx.run(
					`DELETE FROM tome_app_members WHERE session_hash IS NULL AND invitation_id IN
					(SELECT id FROM tome_app_invitations WHERE group_id=? AND channel=?)`,
					id,
					channel,
				);
				const removed = await tx.get<GroupRow>(
					"DELETE FROM tome_app_sharing_groups WHERE id=? AND channel=? RETURNING *",
					id,
					channel,
				);
				if (!removed) throw unavailable();
				await audit(tx, actor, "group.delete", removed.resource, id);
				return { ok: true };
			}
			throw unavailable();
		});
		sendJson(res, 200, value);
		return method === "GET" || (method === "POST" && action === "access") ? undefined : affected;
	} catch (error) {
		if (error instanceof HttpError && error.status === 403)
			await audit(
				db,
				actor,
				method === "GET" ? "management.read" : "management.change",
				`conversation:${channel}`,
				match?.[2],
				"denied",
			);
		throw error;
	}
}
