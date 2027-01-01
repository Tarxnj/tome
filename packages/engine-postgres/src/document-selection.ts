import type { DocumentSelection } from "@tome/agent";
import {
	captureDocumentSelection,
	documentOrdering,
	documentKey,
	documentScalarRank,
	documentScopeId,
} from "@tome/agent/store/records";
import type { PostgresValue } from "./database.ts";

/** Read the last committed version before filtering. A rejected page falls back to the portable reader. */
export function selectionQuery(prefix: string, request: DocumentSelection) {
	const page = captureDocumentSelection(request);
	const { scope, name, limit, keys, filters, after } = page;
	const ordering = documentOrdering(page);
	// PostgreSQL text and jsonb cannot represent a NUL or unpaired surrogate.
	if (filters.length > 32 || ordering.length > 8 || JSON.stringify([filters, ordering, after]).includes("\\u"))
		return undefined;
	const params: PostgresValue[] = [scope.kind, documentScopeId(scope), name];
	const bind = (value: PostgresValue) => {
		params.push(value);
		return `$${params.length}`;
	};
	const keyFilter = keys
		? `AND document_key IN (SELECT json_array_elements_text(${bind(JSON.stringify(keys.map((key) => documentKey({ scope, name, key }))))}::json))`
		: "";
	const conditions = ["body->'retired' = 'false'::jsonb"];
	for (const { field, values, op } of filters) {
		const item = `(body->'value'->${bind(field)}::text)`;
		const first = values[0];
		switch (op) {
			case undefined:
			case "notIn": {
				const found = `${item} IN (SELECT jsonb_array_elements(${bind(JSON.stringify(values))}::jsonb))`;
				conditions.push(op ? `NOT coalesce(${found}, false)` : found);
				break;
			}
			case "isNull":
			case "isNotNull":
				conditions.push(`coalesce(${item},'null'::jsonb) ${op === "isNull" ? "=" : "<>"} 'null'::jsonb`);
				break;
			case "lt":
			case "lte":
			case "gt":
			case "gte": {
				const cmp = { lt: "<", lte: "<=", gt: ">", gte: ">=" }[op];
				const text = typeof first === "string";
				const type = text ? "string" : "number";
				const value = text ? `(${item}#>>'{}') COLLATE "C"` : `${item}::double precision`;
				const bound = text ? `${bind(first)}::text` : `${bind(Number(first))}::double precision`;
				conditions.push(`CASE WHEN jsonb_typeof(${item})='${type}' THEN ${value} ${cmp} ${bound} ELSE false END`);
				break;
			}
			case "contains":
			case "startsWith":
			case "endsWith": {
				const needle = `${bind(String(first))}::text`;
				const value = `(${item}#>>'{}') COLLATE "C"`;
				conditions.push(`jsonb_typeof(${item})='string'`);
				if (op === "endsWith") conditions.push(`right(${value}, length(${needle})) = ${needle}`);
				else conditions.push(`strpos(${value}, ${needle}) ${op === "startsWith" ? "= 1" : "> 0"}`);
			}
		}
	}
	const key = 'row_key COLLATE "C"';
	const fields = ["*"];
	const ranks = ["*"];
	const sort: string[] = [];
	const comparisons: { cursor: string; op: string; position: string }[] = [];
	for (const [i, { field, direction, value }] of ordering.entries()) {
		const item = `item${i}`;
		fields.push(`coalesce(body->'value'->${bind(field)}::text, 'null'::jsonb) AS ${item}`);
		ranks.push(
			`CASE jsonb_typeof(${item}) WHEN 'string' THEN 3 WHEN 'number' THEN 2 WHEN 'boolean' THEN 1 ELSE 0 END AS kind${i}`,
			`CASE WHEN jsonb_typeof(${item})='number' THEN ${item}::double precision WHEN ${item}='true'::jsonb THEN 1 ELSE 0 END AS quantity${i}`,
			`CASE WHEN jsonb_typeof(${item})='string' THEN ${item}#>>'{}' ELSE '' END AS label${i}`,
		);
		const tuple = [`kind${i}`, `quantity${i}`, `label${i} COLLATE "C"`];
		for (const field of tuple) sort.push(`${field} ${direction === "desc" ? "DESC" : "ASC"}`);
		if (after) {
			const position = `(${bind(documentScalarRank(value))}::int, ${bind(typeof value === "number" ? value : Number(value === true))}::double precision, ${bind(typeof value === "string" ? value : "")}::text COLLATE "C")`;
			const cursor = `(${tuple.join(", ")})`;
			const op = direction === "desc" ? "<" : ">";
			comparisons.push({ cursor, op, position });
		}
	}
	if (after) {
		let boundary = `${key} > ${bind(after.key)}`;
		for (const { cursor, op, position } of comparisons.reverse())
			boundary = `(${cursor} ${op} ${position} OR (${cursor} = ${position} AND ${boundary}))`;
		conditions.push(boundary);
	}
	sort.push(key);
	const statement = `WITH latest AS (
		SELECT DISTINCT ON (document_key) document_key, seq, record_json
		FROM ${prefix}documents WHERE scope_kind=$1 AND scope_id=$2 AND (document_key::json->>2)=$3
			${keyFilter} ORDER BY document_key, seq DESC
	), records AS MATERIALIZED (
		SELECT *, (document_key::json->>3) AS row_key,
			CASE WHEN strpos(record_json,chr(92)||'u')=0 THEN record_json::jsonb END AS body FROM latest
	), fields AS (
		SELECT ${fields.join(", ")} FROM records
	), ranked AS (
		SELECT ${ranks.join(", ")} FROM fields
	)
	SELECT document_key, seq, record_json, body IS NULL AS unsupported
	FROM ranked WHERE body IS NULL OR (${conditions.join(" AND ")})
	ORDER BY unsupported DESC, ${sort.join(", ")}
	LIMIT ${bind(limit)}`;
	return { statement, params, scope, name };
}
