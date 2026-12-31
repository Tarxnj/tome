import { documentScalarRank } from "./document-selection.ts";
import type { DocumentSelection } from "./document-contracts.ts";

export type SelectionSql = {
	conditions: string[];
	params: (string | number)[];
	order: string;
	orderParams: string[];
};

function simpleName(field: string) {
	return typeof field === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(field);
}

// Keep JSON strings, numbers and booleans distinct. Rows and filter values use the same JSON encoder.
export function sqliteSelection({ keys, filters, order, after }: DocumentSelection): SelectionSql | undefined {
	if (filters.length > 32) return undefined;
	const conditions: string[] = [];
	const params: (string | number)[] = [];
	if (keys) {
		conditions.push("d.doc_key IN (SELECT value FROM json_each(?))");
		params.push(JSON.stringify(keys));
	}
	for (const { field, values } of filters) {
		if (!simpleName(field)) return undefined;
		conditions.push("(d.value_json -> ?) IN (SELECT value FROM json_each(?))");
		params.push(`$.${field}`, JSON.stringify(values.map((value) => JSON.stringify(value))));
	}
	if (!order) {
		if (after) {
			conditions.push("d.doc_key > ?");
			params.push(after.key);
		}
		return { conditions, params, order: "d.doc_key", orderParams: [] };
	}
	if (!simpleName(order.field)) return undefined;
	const path = `$.${order.field}`;
	const desc = order.direction === "desc";
	const direction = desc ? "DESC" : "ASC";
	const rank =
		"CASE json_type(d.value_json, ?) WHEN 'text' THEN 3 WHEN 'integer' THEN 2 WHEN 'real' THEN 2 WHEN 'true' THEN 1 WHEN 'false' THEN 1 ELSE 0 END";
	const item = "coalesce(json_extract(d.value_json, ?), 0)";
	if (after) {
		const { key } = after;
		const value = after.value ?? null;
		const type = documentScalarRank(value);
		// Parse the cursor through the same JSON reader. SQLite can retain more
		// digits of an integer than a directly bound JavaScript double.
		const bound = JSON.stringify(value);
		const cursor = "(?, coalesce(json_extract(?, '$'), 0))";
		const tuple = `(${rank}, ${item})`;
		conditions.push(`(${tuple} ${desc ? "<" : ">"} ${cursor} OR (${tuple} = ${cursor} AND d.doc_key > ?))`);
		params.push(path, path, type, bound, path, path, type, bound, key);
	}
	return {
		conditions,
		params,
		order: `${rank} ${direction}, ${item} ${direction}, d.doc_key`,
		orderParams: [path, path],
	};
}
