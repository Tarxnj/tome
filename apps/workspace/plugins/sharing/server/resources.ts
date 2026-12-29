import {
	resourceGrants,
	grantActions,
	canGrantResource,
	canEditResource,
	listResources,
	resourceAccess,
	resourceActions,
} from "@tome/kit/permissions";
import { Check } from "typebox/value";
import { sendDownloadHeaders, sharedFiles } from "./files.js";
import { createHash } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	FileGrantSchema,
	ResourceGrantSchema,
	ResourceEditSchema,
	type ResourceAccess,
	type ResourceGrant,
	type SharedDiscussion,
	type GuestDiscussion,
} from "@tome/shared";
import type { SharedResources, SharedItem, ResourceRegistry } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";

const grantsTable = resourceGrants("tome_app_resource_grants");
export type Resources = ResourceRegistry;
const missing = () => new HttpError(404, "Resource unavailable.");
export async function canGrant(
	tx: SqliteExecutor,
	apps: Resources,
	channel: string,
	extension: string,
	id: string,
	access: ResourceGrant,
	actions?: string[],
) {
	if (extension === "file")
		return (
			access !== "edit" &&
			!!(await tx.get("SELECT 1 FROM tome_app_attachments WHERE channel_id=? AND id=?", channel, id))
		);
	const api = apps.get(extension)?.api;
	if (!api) return false;
	const item = (await listResources(api, tx, channel)).find((item) => item.id === id);
	return !!item && canGrantResource(api, item, access, actions);
}

function checkedText(item: SharedItem, text: string | Uint8Array) {
	if (typeof text !== "string") throw missing();
	if (item.kind === "json") {
		let value: unknown;
		try {
			value = JSON.parse(text);
		} catch {
			throw new HttpError(400, "Expected valid JSON.");
		}
		if (!Check(item.schema, value)) throw new HttpError(400, "The record does not match this item’s schema.");
	}
	return text;
}

export async function choices(tx: SqliteExecutor, apps: Resources, channel: string) {
	const result: NonNullable<SharedDiscussion["resources"]> = [];
	if (!apps.size) return result;
	const grants = await tx.all<{
		member: string;
		extension: string;
		resource: string;
		access: ResourceGrant;
		actions: string | null;
	}>(
		"SELECT g.* FROM tome_app_resource_grants g JOIN tome_app_members m ON m.id=g.member WHERE g.channel=? AND m.expires>?",
		channel,
		Date.now(),
	);
	for (const [extension, { api }] of apps) {
		for (const item of await listResources(api, tx, channel)) {
			const { id, title, kind } = item;
			const actions = resourceActions(item);
			const members = grants.filter((g) => g.extension === extension && g.resource === id);
			result.push({
				extension,
				id,
				title,
				...(kind !== undefined && { kind }),
				editable: canEditResource(api, item),
				...(actions && { actions }),
				grants: Object.fromEntries(members.map((g) => [g.member, g.access])),
				actionGrants: Object.fromEntries(
					members.flatMap((g) => (g.actions !== null ? [[g.member, grantActions(g.actions) ?? []]] : [])),
				),
			});
		}
	}
	return result;
}

export async function changeGrant(
	{ method, req, res }: ApiRequest,
	db: SqliteDatabase,
	apps: Resources,
	channel: string,
	member: string,
	extension: string,
	id: string,
) {
	if (method !== "PUT" && method !== "DELETE") throw missing();
	let access: ResourceGrant | undefined;
	let actions: string[] | undefined;
	if (method === "PUT") {
		const body = await readJsonBody(req, 8192);
		if (extension === "file") access = parseSchema(FileGrantSchema, body).access ?? "read";
		else {
			({ access, actions } = parseSchema(ResourceGrantSchema, body));
			if (actions && access !== "edit") throw new HttpError(400, "Choose edit access for selected actions.");
		}
	}
	await db.transaction(async (tx) => {
		if (access && !(await canGrant(tx, apps, channel, extension, id, access, actions))) throw missing();
		await setResourceGrant(tx, channel, member, extension, id, access, actions);
	});
	sendJson(res, 200, { ok: true });
	return channel;
}

export async function setResourceGrant(
	tx: SqliteExecutor,
	channel: string,
	member: string,
	extension: string,
	id: string,
	access: ResourceGrant | undefined,
	actions?: string[],
) {
	if (
		!(await tx.get(
			"SELECT 1 FROM tome_app_guest_access WHERE principal=? AND channel_id=? AND expires>?",
			member,
			channel,
			Date.now(),
		))
	)
		throw missing();
	await grantsTable.set(
		tx,
		{ channel, member, extension, resource: id },
		!access ? undefined : access === "edit" && actions ? { access, actions } : { access },
	);
}

type GuestSession = { member: string; sessionHash: string };
type EffectiveGrantRow = {
	principal: string;
	extension: string;
	resource: string;
	access: ResourceAccess;
	channel_id: string;
	downloads: number;
	actions: string | null;
};
const effective = `SELECT principal,extension,resource,access,channel_id,downloads,
 (SELECT actions FROM tome_app_resource_grants g WHERE g.member=r.principal AND g.channel=r.channel_id
 AND g.extension=r.extension AND g.resource=r.resource) AS actions
 FROM tome_app_shared_resources r WHERE member=? AND session_hash=? AND expires>?`;
function effectiveAccess(api: SharedResources, item: SharedItem, grant: EffectiveGrantRow) {
	return resourceAccess(api, item, grant.access, grantActions(grant.actions));
}
export type GuestItem = { extension: string; id: string; editable: boolean };

/** Compute the guest view and the maximum item grants they can delegate from the same records. */
export async function available(tx: SqliteExecutor, apps: Resources, guest: GuestSession) {
	const now = Date.now();
	const files = await tx.all<{ id: string; filename: string }>(
		`SELECT a.id,a.filename ${sharedFiles}`,
		guest.member,
		guest.sessionHash,
		now,
	);
	const items: GuestItem[] = files.map(({ id }) => ({ extension: "file", id, editable: false }));
	const result: NonNullable<GuestDiscussion["resources"]> = [];
	const grants = apps.size ? await tx.all<EffectiveGrantRow>(effective, guest.member, guest.sessionHash, now) : [];
	for (const [extension, { api }] of apps) {
		const selected = grants.filter((g) => g.extension === extension);
		if (!selected[0]) continue;
		for (const item of await listResources(api, tx, selected[0].channel_id)) {
			const { id, title, kind } = item;
			const grant = selected.find((g) => g.resource === id);
			if (!grant || (kind === "download" && !grant.downloads)) continue;
			const access = effectiveAccess(api, item, grant);
			result.push({ extension, id, title, ...(kind !== undefined && { kind }), ...access });
			// An item role grants every action. A narrower selection can only be delegated as read access.
			items.push({ extension, id, editable: access.access === "edit" && grant.actions === null });
		}
	}
	return { resources: result, files, items };
}

export async function sharedResource(
	{ method, req, res }: ApiRequest,
	db: SqliteDatabase,
	apps: Resources,
	guest: GuestSession,
	extension: string,
	id: string,
) {
	const service = apps.get(extension);
	if (!service || (method !== "GET" && method !== "PUT")) throw missing();
	const { api, instance } = service;

	const edit = method === "PUT" ? parseSchema(ResourceEditSchema, await readJsonBody(req, 400000)) : undefined;
	const handle = async (tx: SqliteExecutor) => {
		const grant = await tx.get<EffectiveGrantRow>(
			`${effective} AND extension=? AND resource=?`,
			guest.member,
			guest.sessionHash,
			Date.now(),
			extension,
			id,
		);
		if (!grant) throw missing();
		const channel = grant.channel_id;
		const revision = (text: string) =>
			createHash("sha256")
				.update(JSON.stringify([instance, channel, id, text]))
				.digest("hex");
		const item = (await listResources(api, tx, channel)).find((item) => item.id === id);
		if (!item) throw missing();
		if (item.kind === "download") {
			if (edit || !grant.downloads) throw missing();
			const bytes = await api.read(tx, channel, id);
			if (!(bytes instanceof Uint8Array)) throw missing();
			return { filename: item.filename, bytes };
		}
		const { access, actions } = effectiveAccess(api, item, grant);
		if (edit) {
			if (access !== "edit" || !api.write) throw new HttpError(403, "Read-only resource.");
			const current = checkedText(item, await api.read(tx, channel, id));
			if (revision(current) !== edit.revision)
				throw new HttpError(409, "This text changed. Reopen it before saving.");
			let next: string;
			if ("action" in edit) {
				const action = item.actions?.find((action) => action.id === edit.action);
				if (!action) throw missing();
				if (!actions?.some((item) => item.id === action.id)) throw new HttpError(403, "This action is not shared.");
				next = action.apply(current, { member: grant.principal, channel, id });
				if (typeof next !== "string" || next.length > 65536) throw new HttpError(400, "Invalid action result.");
			} else {
				if (item.actions) throw new HttpError(403, "Choose an available action.");
				next = edit.text;
			}
			await api.write(tx, channel, id, checkedText(item, next));
		}
		const text = checkedText(item, await api.read(tx, channel, id));
		return { access, text, revision: revision(text), actions };
	};
	const result = !edit && db.readTransaction ? await db.readTransaction(handle) : await db.transaction(handle);
	if (result.bytes) {
		sendDownloadHeaders(res, result.filename);
		res.end(result.bytes);
		return;
	}
	sendJson(res, 200, result);
}
