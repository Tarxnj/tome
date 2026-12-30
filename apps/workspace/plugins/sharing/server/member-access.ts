import type { RolePolicy } from "@tome/kit/permissions";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { MemberAccess, SharingTarget } from "@tome/shared";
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
): Promise<MemberAccess> {
	const row = await tx.get<AccessRow>(
		`SELECT g.id,m.session_hash AS session,m.direct AND m.channel_id=? AS direct,m.role AS configured,
   g.role,g.can_edit,g.editing,g.items,g.downloads,m.read_only AND m.channel_id=? AS limited,
   m.resource_extension AS extension,m.resource_id AS itemId,
   g.id=g.principal AND g.history!='none' AND EXISTS (
    SELECT 1 FROM tome_app_shared_resources WHERE member=g.id AND extension=':session' AND resource='agent' AND access='edit'
   ) AS steering
   FROM tome_app_members m LEFT JOIN tome_app_guest_access g ON g.principal=m.id AND g.channel_id=?
   WHERE m.id=? AND m.expires>? AND (m.channel_id=? OR g.id IS NOT NULL)`,
		channel,
		channel,
		channel,
		member,
		Date.now(),
		channel,
	);
	if (!row) throw unavailable();
	const { names, projects, assignments, explain } = await memberRoles(tx, channel, project, member, policy);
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
	if (row.direct)
		sources.push({ scope: "conversation", kind: row.limited ? "limit" : "direct", role: row.configured });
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
		joined: !!row.session,
		manage:
			!!row.id && (selected ? item !== "none" : !row.extension) && access.permissions.includes("sharing.manage"),
		...(item && { item }),
		sources,
	};
}
