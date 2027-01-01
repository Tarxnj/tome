import { documentOrdering, documentScalarRank } from "./document-selection.ts";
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
export function sqliteSelection(request: DocumentSelection): SelectionSql | undefined {
	const { keys, filters, after } = request;
	const fields = documentOrdering(request);
	if (filters.length > 32 || fields.length > 8) return undefined;
	const conditions: string[] = [];
	const params: (string | number)[] = [];
	if (keys) {
		conditions.push("d.doc_key IN (SELECT value FROM json_each(?))");
		params.push(JSON.stringify(keys));
	}
	for (const { field, values, op } of filters) {
		if (!simpleName(field)) return undefined;
		const path = `$.${field}`;
		const item = "json_extract(d.value_json, ?)";
		const kind = "json_type(d.value_json, ?)";
		const first = values[0];
		switch (op) {
			case undefined:
			case "notIn": {
				const found = "(d.value_json -> ?) IN (SELECT value FROM json_each(?))";
				conditions.push(op ? `NOT coalesce(${found}, 0)` : found);
				params.push(path, JSON.stringify(values.map((value) => JSON.stringify(value))));
				break;
			}
			case "isNull":
			case "isNotNull":
				conditions.push(`coalesce(${kind}, 'null') ${op === "isNull" ? "=" : "!="} 'null'`);
				params.push(path);
				break;
			case "lt":
			case "lte":
			case "gt":
			case "gte": {
				const cmp = { lt: "<", lte: "<=", gt: ">", gte: ">=" }[op];
				const type = typeof first === "string" ? "= 'text'" : "IN ('integer', 'real')";
				conditions.push(`${kind} ${type} AND ${item} ${cmp} json_extract(?, '$')`);
				params.push(path, path, JSON.stringify(first));
				break;
			}
			case "startsWith":
			case "endsWith":
			case "contains":
				conditions.push(`${kind}='text'`);
				params.push(path);
				if (first === "") break;
				if (op === "endsWith") {
					// Compare bytes so embedded NULs count, just as they do in a string selector.
					conditions.push(`substr(CAST(${item} AS BLOB), -length(CAST(? AS BLOB)))=CAST(? AS BLOB)`);
					params.push(path, String(first), String(first));
				} else {
					conditions.push(`instr(${item}, ?) ${op === "startsWith" ? "= 1" : "> 0"}`);
					params.push(path, String(first));
				}
		}
	}
	const orderParams: string[] = [];
	const order: string[] = [];
	const rank =
		"CASE json_type(d.value_json, ?) WHEN 'text' THEN 3 WHEN 'integer' THEN 2 WHEN 'real' THEN 2 WHEN 'true' THEN 1 WHEN 'false' THEN 1 ELSE 0 END";
	const item = "coalesce(json_extract(d.value_json, ?), 0)";
	let boundary = "d.doc_key > ?";
	for (const { field, direction, value } of fields) {
		if (!simpleName(field)) return undefined;
		const path = `$.${field}`;
		const sql = direction === "desc" ? "DESC" : "ASC";
		order.push(`${rank} ${sql}, ${item} ${sql}`);
		orderParams.push(path, path);
		if (after) {
			// Read both sides through JSON so large integers retain the same precision.
			const type = documentScalarRank(value);
			const bound = JSON.stringify(value);
			params.push(path, path, type, bound, path, path, type, bound);
		}
	}
	if (after) {
		const cursor = "(?, coalesce(json_extract(?, '$'), 0))";
		const tuple = `(${rank}, ${item})`;
		for (const { direction } of fields.toReversed()) {
			const op = direction === "desc" ? "<" : ">";
			boundary = `(${tuple} ${op} ${cursor} OR (${tuple} = ${cursor} AND ${boundary}))`;
		}
		conditions.push(boundary);
		params.push(after.key);
	}
	order.push("d.doc_key");
	return { conditions, params, order: order.join(", "), orderParams };
}
