import type { RolePolicy } from "@tome/kit/permissions";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { HttpError } from "@tome/kit/http";
import type { Static } from "typebox";
import type { Member, MemberAccess, SharingTarget, ChangeRoleSchema } from "@tome/shared";
import { available, type Resources } from "./resources.js";
import { delegatedAdministrators, memberRoles, resourceOf, unavailable, workspace } from "./sharing-roles.js";

type AccessRow = {
	id: string | null;
	session: string | null;
	direct: number;
	configured: string;
	role: string | null;
	can_edit: number;
	editing: number;
	items: number;
	downloads: number;
	limited: number;
	extension: string | null;
	itemId: string | null;
	steering: number;
	preview: MemberAccess["preview"] | null;
	control: MemberAccess["control"] | null;
};

/** Owner-only projection. Access comes from the guest views, with the matching rules shown separately. */
export async function memberAccess(
	tx: SqliteExecutor,
	channel: string,
	project: string,
	member: string,
	policy: RolePolicy,
	resources: Resources,
	target: SharingTarget,
	previewId?: string,
): Promise<MemberAccess> {
	const row = await tx.get<AccessRow>(
		`SELECT g.id,m.session_hash AS session,m.direct AND m.channel_id=? AS direct,m.role AS configured,
   g.role,g.can_edit,g.editing,g.items,g.downloads,m.read_only AND m.channel_id=? AS limited,
   m.resource_extension AS extension,m.resource_id AS itemId,
   g.id=g.principal AND g.history!='none' AND EXISTS (
    SELECT 1 FROM tome_app_shared_resources WHERE member=g.id AND extension=':session' AND resource='agent' AND access='edit'
   ) AS steering, g.control,
   (SELECT access FROM tome_app_shared_resources WHERE member=g.id AND g.id=g.principal AND extension=':preview' AND resource=?) AS preview
   FROM tome_app_members m LEFT JOIN tome_app_guest_access g ON g.principal=m.id AND g.channel_id=?
   WHERE m.id=? AND m.expires>? AND (m.channel_id=? OR g.id IS NOT NULL)`,
		channel,
		channel,
		previewId ?? "",
		channel,
		member,
		Date.now(),
		channel,
	);
	if (!row) throw unavailable();
	const { names, projects, assignments, explain, readOnly } = await memberRoles(tx, channel, project, member, policy);
	const projectNames = new Map<string, string>();
	for (const [name, matches] of Map.groupBy(projects, (p) => p.name)) {
		for (const { id } of matches) projectNames.set(`project:${id}`, matches.length > 1 ? `${name} (${id})` : name);
	}
	const selected =
		target.scope === "resource"
			? target
			: row.extension && row.itemId
				? { scope: "resource" as const, extension: row.extension, id: row.itemId }
				: undefined;
	const { access, matched } = explain(selected ?? { scope: "conversation" });
	const sources: MemberAccess["sources"] = [];
	if (readOnly) sources.push({ scope: "conversation", kind: "limit", role: "viewer" });
	if (row.direct)
		sources.push({
			scope: "conversation",
			kind: row.limited ? "limit" : "direct",
			role: row.configured,
			...(row.configured === "collaborator" && !row.limited && { allowsEditing: true }),
		});
	const edits = !!(row.id && !row.extension && row.can_edit && row.editing && row.items);
	const exceptions = new Map<string, string>();
	if (
		!selected &&
		!edits &&
		row.can_edit &&
		row.items &&
		row.id &&
		row.session &&
		assignments.some((grant) => grant.resource.startsWith("["))
	) {
		const { resources: items } = await available(tx, resources, { member: row.id, sessionHash: row.session });
		for (const { extension, id, title, access } of items) {
			if (access === "edit")
				exceptions.set(resourceOf(channel, project, { scope: "resource", extension, id }), title);
		}
	}
	for (const grant of [...matched, ...assignments.filter((grant) => exceptions.has(grant.resource))]) {
		const item = exceptions.get(grant.resource) ?? projectNames.get(grant.resource);
		const scope =
			grant.resource === workspace
				? "workspace"
				: grant.resource.startsWith("project:")
					? "project"
					: grant.resource.startsWith("conversation:")
						? "conversation"
						: "resource";
		const group = grant.subject.kind === "group" ? names.get(grant.subject.id) : undefined;
		const role = grant.kind === "block" ? "blocked" : grant.role;
		sources.push({
			scope,
			kind: group ? "group" : grant.source === "manual" ? "direct" : "invitation",
			role: delegatedAdministrators.some((a) => a.id === role) ? "admin" : role,
			...(policy.allows(role, "resource.edit") && { allowsEditing: true }),
			...(group && { label: group }),
			...(item && { item }),
		});
	}
	const rules = await tx.all<{ team: string; project: string | null; chat: string | null; role: string }>(
		`SELECT team,project,chat,role FROM tome_app_access_rules WHERE member=? AND
  (chat=? OR (chat IS NULL AND (project IS NULL OR project IN (SELECT ancestor FROM tome_app_lineage WHERE project=?))))`,
		member,
		channel,
		project,
	);
	for (const rule of rules) {
		const item = rule.project && projectNames.get(`project:${rule.project}`);
		sources.push({
			scope: rule.chat ? "conversation" : rule.project ? "project" : "workspace",
			kind: rule.role === "editor" ? "rule" : "limit",
			role: rule.role,
			...(rule.role === "editor" && row.id !== member && { allowsEditing: true }),
			...(rule.team && { label: rule.team }),
			...(item && { item }),
		});
	}
	const file = selected?.extension === "file";
	if (row.id && (!row.can_edit || !row.items || (file && !row.downloads))) {
		const limits = await tx.all<{
			scope: "workspace" | "project" | "conversation";
			project: string | null;
			posting: number;
			history: number;
			downloads: number;
		}>(
			`SELECT 'workspace' AS scope,NULL AS project,posting,history,downloads FROM tome_app_workspace_limits
    UNION ALL SELECT 'project',project,posting,history,downloads FROM tome_app_sharing_limits WHERE project IN (SELECT ancestor FROM tome_app_lineage WHERE project=?)
    UNION ALL SELECT 'conversation',NULL,posting,history,downloads FROM tome_app_chat_limits WHERE channel=?`,
			project,
			channel,
		);
		for (const limit of limits) {
			const item = limit.project && projectNames.get(`project:${limit.project}`);
			const source = { scope: limit.scope, kind: "limit" as const, ...(item && { item }) };
			if (!limit.posting) sources.push({ ...source, role: "viewer" });
			if (!limit.history) sources.push({ ...source, role: "history" });
			if (file && !limit.downloads) sources.push({ ...source, role: "downloads" });
		}
	}
	let item: MemberAccess["item"];
	if (selected) {
		const { extension, id } = selected;
		const grants = await tx.all<{ kind: "direct" | "audience"; role: string }>(
			`SELECT 'direct' AS kind,access AS role FROM tome_app_resource_grants WHERE member=? AND channel=? AND extension=? AND resource=?
   UNION ALL SELECT 'audience',access FROM tome_app_audience WHERE channel=? AND extension=? AND resource=?`,
			member,
			channel,
			extension,
			id,
			channel,
			extension,
			id,
		);
		for (const grant of grants) sources.push({ scope: "resource", ...grant });
		item = "none";
		if (row.id && row.session) {
			const granted = await available(tx, resources, { member: row.id, sessionHash: row.session });
			if (extension === "file") item = granted.files.some((file) => file.id === id) ? "read" : "none";
			else item = granted.resources.find((view) => view.extension === extension && view.id === id)?.access ?? "none";
		}
	}
	const discussion = !row.id || row.extension ? "none" : row.role === "collaborator" ? "post" : "read";
	return {
		discussion,
		edits,
		...(exceptions.size > 0 && { editableItems: [...exceptions.values()] }),
		steer: !!row.steering,
		preview: row.preview ?? "none",
		control: row.control ?? "none",
		readOnly,
		joined: !!row.session,
		manage:
			!!row.id && (selected ? item !== "none" : !row.extension) && access.permissions.includes("sharing.manage"),
		...(item && { item }),
		sources,
	};
}

export async function updateMemberRole(
	tx: SqliteExecutor,
	channel: string,
	memberId: string,
	update: Static<typeof ChangeRoleSchema>,
) {
	const expected = update.expected;
	if (expected) {
		const current = await tx.get<Pick<Member, "role" | "control" | "history">>(
			"SELECT role,control,history FROM tome_app_members WHERE id=? AND channel_id=? AND expires>?",
			memberId,
			channel,
			Date.now(),
		);
		if (!current) throw unavailable();
		if (
			current.role !== expected.role ||
			current.control !== expected.control ||
			current.history !== expected.history
		)
			throw new HttpError(409, "These permissions changed. Review the current settings and try again.");
	}
	const changedRole = update.role !== expected?.role ? update.role : null;
	const changed = await tx.get(
		"UPDATE tome_app_members SET role=?,control=?,history=?,read_only=CASE WHEN direct THEN coalesce(?='viewer',read_only) ELSE read_only END WHERE id=? AND channel_id=? AND expires>? RETURNING id",
		update.role,
		update.control ?? "none",
		update.history ?? "none",
		changedRole,
		memberId,
		channel,
		Date.now(),
	);
	if (!changed) throw unavailable();
	if (changedRole === "viewer" || !update.history || update.history === "none")
		await tx.run(
			"DELETE FROM tome_app_resource_grants WHERE member=? AND channel=? AND extension=':session'",
			memberId,
			channel,
		);
	if (changedRole === "viewer")
		await tx.run(
			"UPDATE tome_app_resource_grants SET access='read' WHERE member=? AND channel=? AND extension=':preview' AND access='edit'",
			memberId,
			channel,
		);
}
