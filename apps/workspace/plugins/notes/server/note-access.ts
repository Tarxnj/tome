import { createHash } from "node:crypto";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { NoteGroup } from "@tome/shared";
import { HttpError } from "@tome/kit/http";

export type NoteReader = { id: string; channel: string; name: string };
export type NoteScope = { channel: string } | { member: string; sessionHash: string };

export async function authorizeNotes(tx: SqliteExecutor, scope: NoteScope) {
	let guest: NoteReader | undefined;
	if ("member" in scope) {
		guest = await tx.get<NoteReader>(
			"SELECT id,name,channel_id AS channel FROM tome_app_guest_access WHERE id=? AND session_hash=? AND expires>?",
			scope.member,
			scope.sessionHash,
			Date.now(),
		);
		if (!guest) throw new HttpError(401, "Access ended.");
	} else if (!(await tx.get("SELECT 1 FROM tome_app_channels WHERE id=? AND started_by='user'", scope.channel)))
		throw new HttpError(404, "Note group not found.");
	const channel = "channel" in scope ? scope.channel : guest?.channel;
	if (!channel) throw new HttpError(404, "Note group not found.");
	return { channel, guest };
}

// Project membership can change without a write to this group. Check it in the same transaction as the edit.
export async function describeAudience(
	tx: SqliteExecutor,
	channel: string,
	group: Pick<NoteGroup, "id" | "access" | "audience" | "members">,
) {
	const readers =
		group.access === "private"
			? []
			: await tx.all<NonNullable<NoteGroup["members"]>[number] & { notebooks: number; editable: number | null }>(
					`SELECT m.principal AS id,m.name,m.notebooks,m.can_edit AND m.editing AS editable,
					coalesce(g.access,'none') AS access FROM tome_app_guest_access m
					LEFT JOIN tome_app_resource_grants g ON m.principal=g.member AND g.channel=m.channel_id
					AND g.extension=':notes' AND g.resource=? WHERE m.channel_id=? AND m.expires>? ORDER BY m.name,m.principal`,
					group.id,
					channel,
					Date.now(),
				);
	if (group.access !== "private") group.members = readers.map(({ id, name, access }) => ({ id, name, access }));
	const permissions = readers
		.filter((r) => r.notebooks && r.access !== "blocked" && (group.access !== "selected" || r.access !== "none"))
		.map((r) => [r.id, r.access, r.editable ? "collaborator" : "viewer"]);
	group.audience = createHash("sha256")
		.update(JSON.stringify([group.access, permissions]))
		.digest("hex");
	return group.audience;
}
