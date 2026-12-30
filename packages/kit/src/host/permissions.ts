import type { SqliteExecutor } from "../sqlite/index.ts";
import { validateSqliteSchemaPrefix } from "../sqlite/schema-prefix.ts";
import type { TSchema } from "typebox";
export {
	rolePolicy,
	pluginRoles,
	resolveRoles,
	explainRoles,
	type RoleRequest,
	roleAssignments,
	type RoleDefinition,
	type RolePolicy,
	type RoleResource,
	type RoleSubject,
	type RoleAssignment,
} from "./roles.ts";

/** A resource offered by a plugin, with an ID unique within its channel and service. */
export type SharedItem = {
	id: string;
	title: string;
	actions?: readonly {
		id: string;
		label: string;
		apply(text: string, actor: { member: string; channel: string; id: string }): string;
	}[];
} & (
	| { kind?: "text"; readOnly?: boolean }
	| { kind: "json"; schema: TSchema; readOnly?: boolean }
	| { kind: "download"; filename: string }
);

/** List and read channel resources in a host transaction. Provide write to support edits. */
export interface SharedResources<Transaction> {
	list: (tx: Transaction, channel: string) => Promise<readonly SharedItem[]>;
	read: (tx: Transaction, channel: string, id: string) => Promise<string | Uint8Array>;
	write?: (tx: Transaction, channel: string, id: string, text: string) => Promise<void>;
}

/** Maps each service name to its active instance and the resources it provides. */
export type ResourceRegistry<Transaction> = ReadonlyMap<
	string,
	{ api: SharedResources<Transaction>; instance: string }
>;

function validId(value: unknown): value is string {
	return typeof value === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(value);
}

/** Validate identifiers and actions before exposing the resource list to guests. */
export async function listResources<Transaction>(api: SharedResources<Transaction>, tx: Transaction, channel: string) {
	const all = await api.list(tx, channel);
	const seen = new Set<string>();
	for (const item of all) {
		if (!validId(item.id) || seen.has(item.id)) throw new Error("Invalid or duplicate shared resource ID.");
		if (item.actions !== undefined) {
			const ids = new Set<string>();
			if (!Array.isArray(item.actions) || !item.actions.length || !canEditResource(api, item))
				throw new Error("Shared actions require a writable item.");
			for (const action of item.actions) {
				if (
					!validId(action.id) ||
					ids.has(action.id) ||
					typeof action.label !== "string" ||
					!action.label.trim() ||
					action.label.length > 96 ||
					typeof action.apply !== "function"
				)
					throw new Error("Invalid or duplicate shared action.");
				ids.add(action.id);
			}
		}
		seen.add(item.id);
	}
	return all;
}

/** Return the public action descriptions without exposing their implementations. */
export function resourceActions(item: SharedItem) {
	return item.actions?.map(({ id, label }) => ({ id, label }));
}

/** Check that the resource allows edits and its service can persist them. */
export function canEditResource<Transaction>(api: SharedResources<Transaction>, item: SharedItem) {
	return !!api.write && item.kind !== "download" && !item.readOnly;
}

/** Check that a proposed permission and action list fit the current resource. */
export function canGrantResource<Transaction>(
	api: SharedResources<Transaction>,
	item: SharedItem,
	access: "read" | "edit" | "blocked",
	actions?: readonly string[],
) {
	return (
		(access !== "edit" || canEditResource(api, item)) &&
		(actions === undefined ||
			(access === "edit" &&
				validSelection(actions) &&
				actions.every((id) => item.actions?.some((a) => a.id === id))))
	);
}

/** Resolve the effective access after applying a grant to the current item. */
export function resourceAccess<Transaction>(
	api: SharedResources<Transaction>,
	item: SharedItem,
	grant: "read" | "edit",
	allowed?: readonly string[],
): { access: "read" | "edit"; actions?: { id: string; label: string }[] } {
	if (!canEditResource(api, item) || grant !== "edit") return { access: "read" };
	const actions = resourceActions(item)?.filter((action) => !allowed || allowed.includes(action.id));
	if (allowed && !actions?.length) return { access: "read" };
	return actions ? { access: "edit", actions } : { access: "edit" };
}
/** One principal's explicit grant in a host-selected scope. Expiry and inheritance belong to the host. */
export interface GrantKey {
	readonly channel: string;
	readonly member: string;
	readonly extension: string;
	readonly resource: string;
}
export type ResourceGrant =
	{ access: "read" | "blocked"; actions?: never } | { access: "edit"; actions?: readonly string[] };
function validSelection(value: unknown): value is string[] {
	return (
		Array.isArray(value) &&
		value.length > 0 &&
		value.length <= 64 &&
		value.every(validId) &&
		new Set(value).size === value.length
	);
}
/** SQL NULL is unrestricted. Corrupt or obsolete stored restrictions must fail closed. */
export function grantActions(value: string | null): string[] | undefined {
	if (value === null) return;
	try {
		const decoded: unknown = JSON.parse(value);
		return validSelection(decoded) ? decoded : [];
	} catch {
		return [];
	}
}
/** Manage scoped grants using the host's transaction so a permission check and a write cannot race. */
export function resourceGrants(name: string) {
	validateSqliteSchemaPrefix(name);
	const table = `"${name}"`;
	const where = "member=? AND channel=? AND extension=? AND resource=?";
	const args = (key: GrantKey) => [key.member, key.channel, key.extension, key.resource];
	return {
		schema: `CREATE TABLE IF NOT EXISTS ${table}(
   member TEXT NOT NULL, channel TEXT NOT NULL, extension TEXT NOT NULL, resource TEXT NOT NULL,
   access TEXT NOT NULL CHECK(access IN ('read','edit','blocked')),
   actions TEXT CHECK(actions IS NULL OR (access='edit' AND json_type(actions)='array')),
   PRIMARY KEY(channel,member,extension,resource));`,
		async set(tx: SqliteExecutor, key: GrantKey, grant: ResourceGrant | undefined): Promise<void> {
			if (!grant) {
				await tx.run(`DELETE FROM ${table} WHERE ${where}`, ...args(key));
				return;
			}
			if (grant.actions !== undefined && (grant.access !== "edit" || !validSelection(grant.actions)))
				throw new Error("Invalid resource action selection");
			await tx.run(
				`INSERT INTO ${table}(member,channel,extension,resource,access,actions) VALUES(?,?,?,?,?,?)
    ON CONFLICT(channel,member,extension,resource) DO UPDATE SET access=excluded.access,actions=excluded.actions`,
				...args(key),
				grant.access,
				grant.actions ? JSON.stringify(grant.actions) : null,
			);
		},
		async get(tx: SqliteExecutor, key: GrantKey): Promise<ResourceGrant | undefined> {
			const row = await tx.get<{ access: string; actions: string | null }>(
				`SELECT access,actions FROM ${table} WHERE ${where}`,
				...args(key),
			);
			if (!row) return;
			if (row.access !== "edit") return { access: row.access === "read" ? "read" : "blocked" };
			const actions = grantActions(row.actions);
			if (!actions) return { access: "edit" };
			return actions.length ? { access: "edit", actions } : { access: "read" };
		},
	};
}
