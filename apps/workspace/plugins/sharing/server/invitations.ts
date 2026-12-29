import { randomUUID } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import type { RolePolicy } from "@tome/kit/permissions";
import { HttpError, parseSchema } from "@tome/kit/http";
import { InviteSchema, type Invite, type SharingManagement } from "@tome/shared";
import type { GuestLinks } from "./guest-links.js";
import { canGrant, type Resources } from "./resources.js";
import { assignmentStore, defaultSessionLifetimeMs, invitationStore } from "./management-schema.js";
import {
	actorId,
	audit,
	authority,
	forbidden,
	projectOf,
	targetAt,
	unavailable,
	workspace,
	type SharingActor,
} from "./sharing-roles.js";

export type InvitationRow = {
	id: string;
	channel: string;
	name: string;
	role: Invite["role"];
	access_role: string | null;
	resource: string;
	group_id: string | null;
	temporary: number;
	created_by: string;
	session_lifetime: number;
};
const reserved = (name: string) => /^(owner|tome)$/i.test(name);
const source = (id: string) => `invitation:${id}`;
const denied = () => new HttpError(401, "Access ended. Ask the owner for a new invitation.");

async function addMember(
	tx: SqliteExecutor,
	invite: InvitationRow,
	id: string,
	name: string,
	expires: number,
	sessionHash: string | null,
	policy: RolePolicy,
) {
	const target = targetAt(invite.resource, invite.channel, await projectOf(tx, invite.channel));
	if (!target) throw unavailable();
	const direct = target.scope === "conversation" && !invite.access_role;
	const resource = target.scope === "resource" ? target : undefined;
	const inserted = await tx.get(
		`INSERT INTO tome_app_members(id,channel_id,name,role,expires,session_hash,invitation_id,direct,resource_extension,resource_id)
	VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(channel_id,name) DO NOTHING RETURNING id`,
		id,
		invite.channel,
		name,
		invite.role,
		expires,
		sessionHash,
		invite.id,
		Number(direct),
		resource?.extension ?? null,
		resource?.id ?? null,
	);
	if (!inserted) throw new HttpError(409, "This name already has an invitation. Remove it or choose another name.");
	if (!direct) {
		const role = invite.access_role ?? (invite.role === "collaborator" ? "editor" : "viewer");
		if (!policy.allows(role, resource ? "resource.read" : "discussion.read")) throw unavailable();
		await assignmentStore.set(tx, {
			id: `${source(invite.id)}:${id}`,
			workspace,
			resource: invite.resource,
			subject: { kind: "member", id },
			source: source(invite.id),
			kind: "role",
			role,
		});
	}
	if (invite.group_id) {
		await tx.run("INSERT INTO tome_app_sharing_group_members VALUES(?,?,?)", invite.group_id, id, source(invite.id));
		await tx.run("UPDATE tome_app_sharing_groups SET revision=revision+1 WHERE id=?", invite.group_id);
	}
	if (invite.temporary) await tx.run("INSERT INTO tome_app_temporary_members(member) VALUES(?)", id);
}

export async function createSharingInvitation(
	db: SqliteDatabase,
	actor: SharingActor,
	channel: string,
	input: unknown,
	resources: Resources,
	policy: RolePolicy,
	endpoint: string,
	temporary = false,
	links?: GuestLinks,
) {
	const invite = parseSchema(InviteSchema, input);
	if (reserved(invite.name)) throw new HttpError(400, "Choose a different name.");
	const id = randomUUID();
	const target = invite.target ?? { scope: "conversation" };
	const requested = invite.accessRole ?? (invite.role === "collaborator" ? "editor" : "viewer");
	const result = await db.transaction(async (tx) => {
		const auth = await authority(tx, actor, channel, resources, policy);
		const resource = await auth.authorize(target, requested);
		if (invite.group) {
			if (actor.kind !== "owner") throw forbidden();
			const group = await tx.get(
				"SELECT 1 FROM tome_app_sharing_groups WHERE id=? AND resource=? AND channel=?",
				invite.group,
				resource,
				channel,
			);
			if (!group) throw unavailable();
		}
		const ticket = await invitationStore.issue(tx, {
			id,
			lifetimeMs: invite.expiresInMs ?? 86400_000,
			maxUses: invite.maxUses ?? 1,
		});
		const role = policy.allows(requested, "discussion.post") ? "collaborator" : "viewer";
		const inviteRow: InvitationRow = {
			id,
			channel,
			name: invite.name,
			role,
			access_role: invite.accessRole ?? null,
			resource,
			group_id: invite.group ?? null,
			created_by: actorId(actor),
			session_lifetime: invite.sessionLifetimeMs ?? defaultSessionLifetimeMs,
			temporary: Number(temporary),
		};
		await tx.run(
			`INSERT INTO tome_app_invitations(id,channel,name,role,access_role,resource,group_id,created_by,session_lifetime,temporary) VALUES(?,?,?,?,?,?,?,?,?,?)`,
			id,
			channel,
			invite.name,
			role,
			inviteRow.access_role,
			resource,
			inviteRow.group_id,
			inviteRow.created_by,
			inviteRow.session_lifetime,
			inviteRow.temporary,
		);
		await tx.run("DELETE FROM tome_app_members WHERE expires<=?", Date.now());
		if (ticket.maxUses === 1) await addMember(tx, inviteRow, id, invite.name, ticket.expires, null, policy);
		await audit(tx, actor, "invitation.create", resource, id);
		return ticket;
	});
	if (temporary) links?.invite(endpoint, id);
	return { url: `${endpoint}/share/${id}${result.maxUses === 1 ? "" : "?team=1"}#${result.token}` };
}

export async function joinSharingInvitation(
	db: SqliteDatabase,
	id: string,
	token: string,
	name: string | undefined,
	policy: RolePolicy,
	resources: Resources,
) {
	const saved = await db.get<{ session_lifetime: number }>(
		"SELECT session_lifetime FROM tome_app_invitations WHERE id=?",
		id,
	);
	if (!saved) return;
	return invitationStore.redeem(db, { id, token, sessionLifetimeMs: saved.session_lifetime }, async (tx, session) => {
		const invite = await tx.get<InvitationRow>("SELECT * FROM tome_app_invitations WHERE id=?", id);
		const ticket = await invitationStore.get(tx, id);
		if (!invite || !ticket || (invite.access_role && !policy.has(invite.access_role))) throw denied();
		const target = targetAt(invite.resource, invite.channel, await projectOf(tx, invite.channel));
		if (
			!target ||
			(target.scope === "resource" &&
				!(await canGrant(tx, resources, invite.channel, target.extension, target.id, "read")))
		)
			throw denied();
		if (invite.created_by !== "owner") {
			const issuer = await tx.get<{ id: string; hash: string }>(
				"SELECT id,session_hash AS hash FROM tome_app_guest_access WHERE channel_id=? AND principal=? AND expires>? AND session_hash IS NOT NULL",
				invite.channel,
				invite.created_by,
				Date.now(),
			);
			if (!issuer) throw denied();
			try {
				const access = await authority(
					tx,
					{ kind: "guest", id: issuer.id, sessionHash: issuer.hash },
					invite.channel,
					resources,
					policy,
				);
				if (!access.canShare(target, invite.access_role ?? (invite.role === "collaborator" ? "editor" : "viewer")))
					throw denied();
			} catch (error) {
				if (error instanceof HttpError) throw denied();
				throw error;
			}
		}
		const member = ticket.maxUses === 1 ? id : randomUUID();
		if (ticket.maxUses === 1) {
			const updated = await tx.get(
				"UPDATE tome_app_members SET session_hash=?,expires=? WHERE id=? AND expires>? AND session_hash IS NULL RETURNING id",
				session.hash,
				session.expires,
				id,
				Date.now(),
			);
			if (!updated) throw denied();
		} else {
			if (!name || reserved(name)) throw new HttpError(400, "Enter your name to join this team link.");
			await tx.run("DELETE FROM tome_app_members WHERE channel_id=? AND expires<=?", invite.channel, Date.now());
			await addMember(tx, invite, member, name, session.expires, session.hash, policy);
		}
		if (!(await tx.get("SELECT 1 FROM tome_app_guest_access WHERE id=?", member))) throw denied();
		await audit(tx, { kind: "guest", id: member, sessionHash: session.hash }, "invitation.join", invite.resource, id);
		return { member, channel: invite.channel, lifetime: saved.session_lifetime };
	});
}

export async function revokeInvitation(
	tx: SqliteExecutor,
	actor: SharingActor,
	invite: InvitationRow,
	remove: boolean,
	allowed: SharingManagement["invitations"] | undefined,
) {
	const { id } = invite;
	if (actor.kind !== "owner" && !allowed?.some((item) => item.id === id)) throw forbidden();
	await invitationStore.revoke(tx, id);
	await tx.run("DELETE FROM tome_app_members WHERE invitation_id=? AND session_hash IS NULL", id);
	if (remove) {
		await tx.run("UPDATE tome_app_invitations SET withdrawn=1 WHERE id=?", id);
		await assignmentStore.revokeSource(tx, workspace, source(id));
		await tx.run(
			"UPDATE tome_app_sharing_groups SET revision=revision+1 WHERE id IN (SELECT group_id FROM tome_app_sharing_group_members WHERE source=?)",
			source(id),
		);
		await tx.run("DELETE FROM tome_app_sharing_group_members WHERE source=?", source(id));
		await tx.run("UPDATE tome_app_members SET direct=0 WHERE invitation_id=?", id);
	}
	await audit(tx, actor, remove ? "invitation.revoke-access" : "invitation.revoke-link", invite.resource, id);
}
