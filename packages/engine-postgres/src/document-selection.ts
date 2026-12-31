import type { DocumentSelection } from "@tome/agent";
import { captureDocumentSelection, documentKey, documentScalarRank, documentScopeId } from "@tome/agent/store/records";
import type { PostgresValue } from "./database.ts";

/** Read the last committed version before filtering. A rejected page falls back to the portable reader. */
export function selectionQuery(prefix: string, request: DocumentSelection) {
	const { scope, name, limit, keys, filters, order, after } = captureDocumentSelection(request);
	// PostgreSQL text and jsonb cannot represent a NUL or unpaired surrogate.
	if (filters.length > 32 || JSON.stringify([filters, order, after]).includes("\\u")) return undefined;
	const params: PostgresValue[] = [scope.kind, documentScopeId(scope), name];
	const bind = (value: PostgresValue) => {
		params.push(value);
		return `$${params.length}`;
	};
	const keyFilter = keys
		? `AND document_key IN (SELECT json_array_elements_text(${bind(JSON.stringify(keys.map((key) => documentKey({ scope, name, key }))))}::json))`
		: "";
	const conditions = ["body->'retired' = 'false'::jsonb"];
	for (const { field, values } of filters) {
		conditions.push(
			`body->'value'->${bind(field)}::text IN (SELECT jsonb_array_elements(${bind(JSON.stringify(values))}::jsonb))`,
		);
	}
	const field = order ? `coalesce(body->'value'->${bind(order.field)}::text,'null'::jsonb)` : "'null'::jsonb";
	const desc = order?.direction === "desc";
	const direction = desc ? "DESC" : "ASC";
	const key = 'row_key COLLATE "C"';
	if (after) {
		const last = bind(after.key);
		if (order) {
			const value = after.value ?? null;
			const position = `(${bind(documentScalarRank(value))}::int, ${bind(typeof value === "number" ? value : Number(value === true))}::double precision, ${bind(typeof value === "string" ? value : "")}::text COLLATE "C")`;
			const cursor = '(kind, quantity, label COLLATE "C")';
			conditions.push(
				`(${cursor} ${desc ? "<" : ">"} ${position} OR (${cursor} = ${position} AND ${key} > ${last}))`,
			);
		} else conditions.push(`${key} > ${last}`);
	}
	const statement = `WITH latest AS (
		SELECT DISTINCT ON (document_key) document_key, seq, record_json
		FROM ${prefix}documents WHERE scope_kind=$1 AND scope_id=$2 AND (document_key::json->>2)=$3
			${keyFilter} ORDER BY document_key, seq DESC
	), records AS MATERIALIZED (
		SELECT *, (document_key::json->>3) AS row_key,
			CASE WHEN strpos(record_json,chr(92)||'u')=0 THEN record_json::jsonb END AS body FROM latest
	), fields AS (
		SELECT *, ${field} AS item FROM records
	), ranked AS (
		SELECT *, CASE jsonb_typeof(item) WHEN 'string' THEN 3 WHEN 'number' THEN 2 WHEN 'boolean' THEN 1 ELSE 0 END AS kind,
			CASE WHEN jsonb_typeof(item)='number' THEN item::double precision WHEN item='true'::jsonb THEN 1 ELSE 0 END AS quantity,
			CASE WHEN jsonb_typeof(item)='string' THEN item#>>'{}' ELSE '' END AS label FROM fields
	)
	SELECT document_key, seq, record_json, body IS NULL AS unsupported
	FROM ranked WHERE body IS NULL OR (${conditions.join(" AND ")})
	ORDER BY unsupported DESC, kind ${direction}, quantity ${direction}, label COLLATE "C" ${direction}, ${key}
	LIMIT ${bind(limit)}`;
	return { statement, params, scope, name };
}
