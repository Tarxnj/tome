import type { TSchema } from "typebox";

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
	list(tx: Transaction, channel: string): Promise<readonly SharedItem[]>;
	read(tx: Transaction, channel: string, id: string): Promise<string | Uint8Array>;
	write?(tx: Transaction, channel: string, id: string, text: string): Promise<void>;
}

/** Maps each service name to its active instance and the resources it provides. */
export type ResourceRegistry<Transaction> = ReadonlyMap<
	string,
	{ api: SharedResources<Transaction>; instance: string }
>;

const validId = /^[a-zA-Z0-9_-]{1,96}$/;

/** Validate identifiers and actions before exposing the resource list to guests. */
export async function listResources<Transaction>(api: SharedResources<Transaction>, tx: Transaction, channel: string) {
	const all = await api.list(tx, channel);
	const seen = new Set<string>();
	for (const item of all) {
		if (!validId.test(item.id) || seen.has(item.id)) throw new Error("Invalid or duplicate shared resource ID.");
		if (item.actions) {
			const ids = new Set<string>();
			if (!item.actions.length || !canEditResource(api, item))
				throw new Error("Shared actions require a writable item.");
			for (const action of item.actions) {
				if (!validId.test(action.id) || ids.has(action.id) || !action.label.trim() || action.label.length > 96)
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
		(!actions || (access === "edit" && actions.every((id) => item.actions?.some((a) => a.id === id))))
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
